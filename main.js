const {Plugin, PluginSettingTab, Modal, Platform, Notice, requestUrl, TFile} = require('obsidian')
const endpoint = 'https://api.airtable.com/v0/'
const dir = 'TREZZA Agentes'
const ctx='Contexto', status='Status', result='Resultado'
const allowed = new Set(['Pendente','Em execução'])
function guard(ok) { if (!ok) throw Error('Verificação recusada') }
async function hash(s) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms))

const destination=/^https:\/\/airtable\.com\/(app[A-Za-z0-9]{14})\/(tbl[A-Za-z0-9]{14})\/(?:viw[A-Za-z0-9]{14}\/)?(rec[A-Za-z0-9]{14})\/?(?:[?#].*)?$/
const validName=name=>typeof name==='string' && /^[\p{L}\p{N} _—–()-]{1,100}\.md$/u.test(name)

// Não incluir corpo bruto, URLs, cabeçalhos ou conteúdo de notas no diagnóstico.
const safeTypes=new Set([
  'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND','INVALID_PERMISSIONS','INSUFFICIENT_PERMISSIONS',
  'INVALID_PERMISSIONS_FOR_FIELD','INVALID_PERMISSIONS_FOR_TABLE','INVALID_PERMISSIONS_FOR_RECORD',
  'AUTHENTICATION_REQUIRED','INVALID_AUTHENTICATION_TOKEN','NOT_AUTHORIZED','FORBIDDEN','NOT_FOUND',
  'INVALID_REQUEST_UNKNOWN','INVALID_REQUEST_BODY','INVALID_VALUE_FOR_COLUMN','UNKNOWN_FIELD_NAME',
  'INVALID_MULTIPLE_CHOICE_OPTIONS','INVALID_RECORDS','INVALID_RECORD_ID','INVALID_CELL_VALUE',
  'INVALID_FIELD_NAME','INVALID_REQUEST','RATE_LIMIT_REACHED','PUBLIC_API_BILLING_LIMIT_EXCEEDED',
  'INVALID_COLUMN_VALUE','SERVER_ERROR','MODEL_NOT_FOUND','FIELD_NOT_WRITABLE'
])
const safeMessages=new Set([
  'Invalid permissions, or the requested model was not found. Check that both your user and your token have the required permissions, and that the model names and/or ids are correct.',
  'Invalid permissions, or the requested model was not found.',
  'You do not have permission to update records in this table.',
  'You do not have permission to perform this operation',
  'You are not authorized to perform this operation',
  'Authentication required','Forbidden','Not Found'
])
function safeResponse(response) {
  let error
  try {error=response.json?.error} catch {}
  const type=typeof error==='string'?error:error?.type
  const message=error?.message
  const parts=[]
  if (safeTypes.has(type)) parts.push('error.type = '+type)
  if (safeMessages.has(message)) parts.push('error.message = '+message)
  if (typeof message==='string' && !safeMessages.has(message)) {
    for (const name of [status,result]) {
      if (message.includes('"'+name+'"') || message.includes("'"+name+"'"))
        parts.push('Campo citado pela API: '+name)
    }
  }
  return parts.join('\n') || 'Resposta sem detalhe público reconhecido.'
}

class ConnectionError extends Error {
  constructor(response,stage,fields) {
    const method=fields?'PATCH':'GET'
    const code=response?.status
    const label=code?'HTTP '+code:'sem resposta HTTP'
    const hint=({
      401:'O Airtable recusou a autenticação.',
      403:fields?'Escrita recusada. Verifique as regras de edição da tabela e dos campos.':'Leitura recusada para este registro.',
      404:'Registro não encontrado ou indisponível.',
      422:'O Airtable recusou o formato ou o valor de um campo.',
      429:'Limite do Airtable atingido. Aguarde antes de tentar novamente.'
    })[code] || 'Operação não confirmada. Consulte o diagnóstico.'
    super(method+' · '+label+' · '+stage+'. '+hint)
    this.code=code
    this.detail=response?safeResponse(response):'Sem resposta HTTP'
    this.report=[this.message,fields?'Campos enviados: '+Object.keys(fields).join(', '):'',
      response?safeResponse(response):'Falha de transporte. Não há código HTTP disponível.',
      stage==='Escrita'||stage==='Releitura'?'Etapa local concluída. A confirmação no Airtable está pendente.':''
    ].filter(Boolean).join('\n')
  }
}
async function airtable(base,table,id,token,fields,stage='Teste de conexão',sameValueProbe=false) {
  const method=fields?'PATCH':'GET'
  if (fields) {
    guard(Object.keys(fields).length>0 && Object.keys(fields).every(k=>k===status || k===result))
    if (status in fields) guard(sameValueProbe?allowed.has(fields[status]):['Em execução','Aguardando aprovação'].includes(fields[status]))
    if (result in fields) guard(typeof fields[result]==='string')
  }
  let r
  try {
    r=await requestUrl({
      url:endpoint+base+'/'+table+'/'+id,throw:false,method,
      headers:{Authorization:'Bearer '+token,Accept:'application/json',
        ...(fields?{'Content-Type':'application/json'}:{})},
      ...(fields?{contentType:'application/json',body:JSON.stringify({fields})}:{})
    })
  } catch {throw new ConnectionError(null,stage,fields)}
  if (r.status!==200) throw new ConnectionError(r,stage,fields)
  guard(r.json.id===id && r.json.fields)
  return r.json.fields
}

// Teste explícito da missão de homologação. Nunca lê ou modifica arquivos do cofre.
async function roleFor(base,token) {
  try {
    const response=await requestUrl({url:endpoint+'meta/bases',method:'GET',throw:false,
      headers:{Authorization:'Bearer '+token,Accept:'application/json'}})
    if (response.status!==200) return 'indisponível (metadados HTTP '+response.status+')'
    const role=response.json.bases.find(item=>item.id===base)?.permissionLevel
    if (['none','read','comment','edit','create','owner'].includes(role)) return role
  } catch {}
  return 'indisponível'
}

async function scopesFor(token) {
  try {
    const r=await requestUrl({url:endpoint+'meta/whoami',method:'GET',throw:false,
      headers:{Authorization:'Bearer '+token,Accept:'application/json'}})
    if (r.status===200 && Array.isArray(r.json.scopes)) {
      return ['data.records:read','data.records:write'].map(scope=>
        scope+' '+(r.json.scopes.includes(scope)?'presente':'ausente')).join(' · ')
    }
  } catch {}
  return 'escopos não informados pela API'
}

async function probe(plugin) {
  if (plugin.busy || plugin.configuring || plugin.stopped) return 'Aguarde o fim da consulta.'
  plugin.busy=true
  const lines=['Teste individual · '+new Date().toISOString()]
  try {
    const secrets=plugin.app.secretStorage
    const target=secrets.getSecret('trezza-destino')
    const token=secrets.getSecret('trezza-airtable')
    const name=secrets.getSecret('trezza-nota')
    const match=destination.exec((target||'').trim())
    guard(match && token && validName(name) && !secrets.getSecret('trezza-missao'))
    const [,base,table,id]=match
    const fingerprint=(await hash([base,table,id].join('/'))).slice(0,12)
    lines.push('Destino: '+fingerprint)
    const unchanged=()=>{
      guard(!plugin.stopped && target===secrets.getSecret('trezza-destino') &&
        token===secrets.getSecret('trezza-airtable') && !secrets.getSecret('trezza-missao'))
    }
    const read=()=>{
      unchanged()
      return airtable(base,table,id,token,undefined,'Leitura do teste')
    }
    const first=await read()
    const job=JSON.parse(first[ctx])
    guard(first.Origem==='ChatGPT' && first.Responsável==='Tecnologia' &&
      job.protocol==='trezza-notes-v1' && job.op==='test' && job.name===name &&
      allowed.has(first[status]) && typeof first[result]==='string' && first[result].trim())
    lines.push('GET registro: HTTP 200')
    lines.push('Perfil na base: '+await roleFor(base,token))
    unchanged()
    lines.push(await scopesFor(token))
    const verify=row=>{
      unchanged()
      for (const key of [ctx,status,result,'Origem','Responsável']) guard(row[key]===first[key])
    }
    const codes=[]
    for (const field of [status,result]) {
      await delay(550)
      const row=await read()
      verify(row)
      try {
        const response=await airtable(base,table,id,token,{[field]:row[field]},'Teste '+field,true)
        verify(response)
        codes.push(200)
        lines.push('PATCH '+field+': HTTP 200')
      } catch(e) {
        if (!(e instanceof ConnectionError) || e.code!==403) throw e
        codes.push(e.code)
        lines.push('PATCH '+field+': HTTP 403 · '+e.detail)
      }
    }
    await delay(550)
    verify(await read())
    lines.push('Releitura: valores preservados.')
    if (codes[0]!==codes[1]) lines.push('Recusa isolada em '+(codes[0]===403?status:result)+'.')
    else if (codes[0]===403) lines.push('Ambos recusados. Verificar acesso comum de edição e regras dos dois campos.')
    else lines.push('Valores atuais aceitos. Isto não comprova permissão para mudar valores.')
  } catch (e) {
    lines.push(e instanceof ConnectionError?e.report:'Teste interrompido. Verifique a missão selecionada, o estado e possíveis edições simultâneas.')
  } finally {plugin.busy=false}
  plugin.fieldReport=lines.join('\n')
  return plugin.fieldReport
}

class ProbeModal extends Modal {
  constructor(plugin) {super(plugin.app);this.owner=plugin}
  onOpen() {
    const box=this.contentEl.createDiv({cls:'trezza-connect'})
    box.createEl('h3',{text:'Testar escrita por campo'})
    const info=box.createEl('p',{cls:'trezza-report',attr:{role:'status'}})
    info.textContent='Consulta o perfil se disponível e reenvia Status e Resultado separadamente com os valores atuais da missão de teste. Pode gerar histórico e automações no Airtable. Não edite a missão durante o teste. A nota não será acessada.'
    const button=box.createEl('button',{text:'Executar teste',cls:'mod-cta'})
    button.onclick=async()=>{
      if(button.disabled) return
      button.disabled=true
      info.textContent='Verificando o Airtable…'
      info.textContent=await probe(this.owner)
      button.textContent='Teste encerrado'
    }
  }
  onClose() {this.contentEl.empty()}
}

class DiagnosticModal extends Modal {
  constructor(plugin) {super(plugin.app);this.owner=plugin}
  onOpen() {
    this.contentEl.createEl('h3',{text:'Diagnóstico do Airtable'})
    if (this.owner.fieldReport) this.contentEl.createEl('p',{cls:'trezza-report',text:this.owner.fieldReport})
    this.contentEl.createEl('h4',{text:'Consulta da missão'})
    this.contentEl.createEl('p',{cls:'trezza-report',text:this.owner.lastReport||'Nenhuma falha registrada nesta sessão.'})
  }
  onClose() {this.contentEl.empty()}
}
function renderSettings(container,plugin) {
  container.empty()
  const secrets=plugin.app.secretStorage
  const box=container.createDiv({cls:'trezza-connect'})
  box.createEl('h3',{text:'Conectar ao Airtable'})
  if (!secrets) {
    box.createEl('p',{text:'Atualize o Obsidian para a versão 1.11.4 ou superior.'})
    return ()=>{}
  }
  const existing=()=>secrets.getSecret('trezza-destino')||''
  const saved=()=>!!secrets.getSecret('trezza-airtable')
  function field(label,type,placeholder) {
    const wrap=box.createEl('label',{text:label})
    const input=wrap.createEl('input',{attr:{type,placeholder,autocapitalize:'none',autocorrect:'off',autocomplete:'off',spellcheck:'false'}})
    return input
  }
  const target=field('Link da missão de teste','url','Cole o link do registro no Airtable')
  target.value=existing()
  const token=field('Token pessoal do Airtable','password',saved()?'Salvo • deixe vazio para manter':'Cole o token aqui')
  const help=box.createEl('p')
  help.createEl('a',{text:'Criar token no Airtable',href:'https://airtable.com/create/tokens/new',attr:{target:'_blank',rel:'noopener noreferrer'}})
  help.appendText(' · Limite à base desejada, com data.records:read e data.records:write. O token fica nos segredos do Obsidian, acessíveis a outros plugins.')
  const info=box.createEl('p',{attr:{role:'status','aria-live':'polite'}})
  info.textContent=existing() && saved()?'Configuração salva.':'O teste apenas lê a missão. Nenhuma nota será alterada.'
  const save=box.createEl('button',{text:'Testar e salvar',cls:'mod-cta'})
  const run=box.createEl('button',{text:'Consultar missão autorizada'})
  const clear=box.createEl('button',{text:'Desconectar'})
  const diagnostic=box.createEl('button',{text:'Ver diagnóstico'})
  diagnostic.onclick=()=>new DiagnosticModal(plugin).open()
  const checkAccess=box.createEl('button',{text:'Testar escrita por campo'})
  checkAccess.onclick=()=>new ProbeModal(plugin).open()
  const qualify=box.createEl('button',{text:'Homologar no iPhone'})
  box.createEl('p',{text:'Homologação da nota de teste existente. Faz backup antes de acrescentar um código aleatório, confirma no Airtable e, se houver recusa, testa cada campo com o valor atual. Pode gerar histórico e automações. Não edite durante o teste.'})
  qualify.onclick=async()=>{
    if(plugin.busy || pending || dirty || qualify.disabled) return
    qualify.disabled=true
    info.textContent='Homologando…'
    try {
      const outcome=await plugin.run(true)
      info.textContent=outcome==='denied' ? await probe(plugin) :
        outcome==='ok' ? 'Retorno confirmado por releitura do Airtable.' :
        'Homologação interrompida ou sem missão pendente. Veja o diagnóstico.'
    } finally {refresh()}
  }
  let closed=false, pending=false, dirty=false
  function refresh() {
    target.disabled=token.disabled=save.disabled=pending
    clear.disabled=pending || !(existing() || saved())
    qualify.disabled=checkAccess.disabled=run.disabled=pending || dirty || !existing() || !saved()
  }
  target.oninput=token.oninput=()=>{dirty=true;refresh()}
  refresh()
  save.onclick=async()=>{
    if (pending || plugin.busy) {info.textContent='Aguarde o fim da consulta.';return}
    const match=destination.exec(target.value.trim())
    if (!match) {info.textContent='Cole o link completo do registro, não o da tabela.';return}
    const [,base,table,id]=match
    const value=token.value.trim() || secrets.getSecret('trezza-airtable')
    if (!value || !/^pat[A-Za-z0-9._-]+$/.test(value)) {info.textContent='Cole um token pessoal válido do Airtable.';return}
    pending=plugin.configuring=true
    refresh()
    info.textContent='Verificando acesso à missão…'
    try {
      const row=await airtable(base,table,id,value)
      if (closed || plugin.stopped) return
      let job
      try {job=JSON.parse(row[ctx])} catch {}
      if (row.Origem!=='ChatGPT' || row.Responsável!=='Tecnologia' ||
          job?.protocol!=='trezza-notes-v1' || job.op!=='test' || !validName(job.name)) {
        info.textContent='Registro incompatível. Use a missão de teste do plugin.'
        return
      }
      const canonical='https://airtable.com/'+base+'/'+table+'/'+id
      const changes={'trezza-airtable':value,'trezza-nota':job.name,'trezza-destino':canonical}
      if (existing()!==canonical && secrets.getSecret('trezza-missao')) changes['trezza-missao']=''
      const previous=Object.keys(changes).map(k=>[k,secrets.getSecret(k)||''])
      try {
        for (const [k,v] of Object.entries(changes)) secrets.setSecret(k,v)
        for (const [k,v] of Object.entries(changes)) guard((secrets.getSecret(k)||'')===v)
      } catch {
        for (const [k,v] of previous) secrets.setSecret(k,v)
        info.textContent='Não foi possível salvar nos segredos do Obsidian.'
        return
      }
      plugin.fieldReport=plugin.lastReport=''
      target.value=canonical
      token.placeholder='Salvo • deixe vazio para manter'
      dirty=false
      info.textContent='Leitura confirmada. Toque em Consultar missão autorizada para executar.'
    } catch (e) {
      if (e instanceof ConnectionError) plugin.lastReport=e.report
      info.textContent=e instanceof ConnectionError?e.message:'Conexão não confirmada. Verifique a internet e tente novamente.'
    } finally {
      token.value=''
      pending=plugin.configuring=false
      if (!closed) refresh()
    }
  }
  run.onclick=()=>plugin.run()
  clear.onclick=()=>{
    if (plugin.busy || pending) {info.textContent='Aguarde o fim da consulta.';return}
    try {
      for (const key of ['trezza-destino','trezza-airtable','trezza-nota','trezza-missao']) {
        if (secrets.getSecret(key)) secrets.setSecret(key,'')
      }
      plugin.fieldReport=plugin.lastReport=''
      target.value=token.value=''
      token.placeholder='Cole o token aqui'
      info.textContent='Desconectado. Para revogar o token, acesse o Airtable.'
      refresh()
    } catch {info.textContent='Confira os segredos do Obsidian e revogue o token no Airtable.'}
  }
  return ()=>{closed=true;token.value=''}
}

class ConnectionTab extends PluginSettingTab {
  constructor(plugin) {super(plugin.app,plugin);this.owner=plugin}
  display() {this.cleanup?.();this.cleanup=renderSettings(this.containerEl,this.owner)}
  hide() {this.cleanup?.()}
}
class ConnectionModal extends Modal {
  constructor(plugin) {super(plugin.app);this.owner=plugin}
  onOpen() {this.cleanup=renderSettings(this.contentEl,this.owner)}
  onClose() {this.cleanup?.();this.contentEl.empty()}
}

const centralURL='https://trezza-os.vercel.app/api/obsidian'
const pairedKey='trezza-api-device'
const pendingKey='trezza-api-pending'
const encodeHex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
const queueDevice='trezza-queue-device'
const queuePending='trezza-queue-pending'
const queuePlatform=()=>Platform.isIosApp?'ios':Platform.isDesktopApp?'desktop':null
async function renderQueue(p,box){
  const secrets=p.app.secretStorage
  const section=box.createDiv({cls:'trezza-connect'})
  section.createEl('h3',{text:'Fila de missões · 0.4.0'})
  const info=section.createEl('p',{attr:{role:'status'}})
  p.queueInfo=info
  const saved=secrets.getSecret(queueDevice)
  info.textContent=p.queueStatus||'Autorize o iPhone primeiro. No computador, abra o mesmo cofre após o Sync.'
  const connected=saved && Number(saved.split('.')[1])>Date.now() && !p.queueExpired
  if(connected){
    const run=section.createEl('button',{text:'Consultar próxima missão'})
    run.onclick=()=>p.processQueue()
    const clear=section.createEl('button',{text:'Desvincular fila deste dispositivo'})
    clear.onclick=()=>{
      if(p.busy)return
      secrets.setSecret(queueDevice,'')
      secrets.setSecret(queuePending,'')
      p.queueStatus='Fila desvinculada.'
      p.queueTab?.display()
    }
    return
  }
  try{
    const secret=secrets.getSecret(queuePending)||encodeHex(crypto.getRandomValues(new Uint8Array(32)))
    guard(/^[0-9a-f]{64}$/.test(secret))
    const challenge=await hash(secret)
    if(p.stopped||p.queueInfo!==info)return
    if(!secrets.getSecret(queuePending))secrets.setSecret(queuePending,secret)
    guard(secrets.getSecret(queuePending)===secret)
    section.createEl('strong',{text:'Fila · '+challenge.slice(0,8)})
    const link=section.createEl('a',{text:'Autorizar fila de missões',cls:'external-link trezza-pair',
       attr:{target:'_blank',rel:'noopener noreferrer'}})
    link.href=centralURL+'/pair#queue-'+challenge
    section.createEl('p',{text:'Confira o identificador no painel. A fila cria referências no iPhone e compara a nota de teste sem transmitir seu texto.'})
    const copy=section.createEl('button',{text:'Copiar link da fila para o navegador'})
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(link.href);info.textContent='Abra no navegador deste dispositivo. Não compartilhe o link.'}
      catch{info.textContent='Abra o link de autorização acima.'}
    }
  }catch{info.textContent='Não foi possível preparar a autorização da fila.'}
}
async function queueRequest(device,payload){
  const response=await requestUrl({url:centralURL,throw:false,method:payload?'POST':'GET',
    headers:{Authorization:'Bearer '+device,'X-Trezza-Queue':'v2','X-Trezza-Platform':queuePlatform(),
      ...(payload?{'Content-Type':'application/json'}:{})},
    ...(payload?{body:JSON.stringify(payload),contentType:'application/json'}:{})})
  if(response.status!==200)throw Error('HTTP '+response.status)
  return response.json
}
async function localProof(p,job,check){
  const v=p.app.vault
  guard(/^rec[a-zA-Z0-9]{14}$/.test(job.id)&&/^[a-f0-9]{64}$/.test(job.marker)&&/^[a-f0-9]{64}$/.test(job.revision))
  const marker='<!-- trezza:'+job.marker+' -->'
  if(job.op==='sync'){
    const path=dir+'/TESTE — Integração TREZZA OS.md'
    const file=v.getAbstractFileByPath(path)
    guard(file instanceof TFile && file.path===path && file.stat.size<=131072)
    const text=await v.read(file)
    guard(text.startsWith(marker+'\n') && [...text.matchAll(/^RETORNO: [A-Z0-9]{8}\r?$/gm)].length===1)
    return hash(text)
  }
  guard(job.op==='reference'&&Platform.isIosApp&&await hash(job.id)===job.marker)
  guard(/^https:\/\/airtable\.com\/app\w{14}\/tbl\w{14}\/rec\w{14}$/.test(job.link))
  const path=dir+'/Missão '+job.marker.slice(0,20)+'.md'
  const body=marker+'\n# Mission Control\n\n[Abrir missão no Airtable]('+job.link+')\n'
  check()
  if(!v.getAbstractFileByPath(dir))await v.createFolder(dir)
  check()
  const file=v.getAbstractFileByPath(path)||await v.create(path,body)
  guard(file instanceof TFile&&file.path===path&&await v.read(file)===body)
  return hash(body)
}

class CentralTab extends PluginSettingTab {
  constructor(plugin){super(plugin.app,plugin);this.owner=plugin}
  display(){
    const p=this.owner, box=this.containerEl, secrets=p.app.secretStorage
    box.empty()
    if(queuePlatform() && secrets){
      p.queueTab=this
      renderQueue(p,box)
      if(!Platform.isIosApp)return
    }
    box.createEl('h3',{text:'TREZZA OS · API central'})
    if(!Platform.isIosApp || !secrets){box.createEl('p',{text:'Use o Obsidian atualizado no iPhone.'});return}
    const controls=box.createDiv({cls:'trezza-connect'})
    const info=controls.createEl('p',{attr:{role:'status','aria-live':'polite'}})
    const code=controls.createEl('strong')
    const link=controls.createEl('a',{cls:'external-link trezza-pair',text:'Abrir painel e autorizar',attr:{target:'_blank',rel:'noopener noreferrer'}})
    const fallback=controls.createEl('details')
    fallback.createEl('summary',{text:'O painel não abriu?'})
    const copy=fallback.createEl('button',{text:'Copiar link para o Safari'})
    const hint=fallback.createEl('p',{text:'Use somente no Safari deste iPhone. Não compartilhe o link.'})
    copy.onclick=async()=>{
      if(p.stopped || p.busy || link.hidden || !link.href)return
      try{
        await navigator.clipboard.writeText(link.href)
        hint.textContent='Cole na barra de endereço do Safari deste iPhone. Não compartilhe o link.'
      }catch{hint.textContent='Mantenha o link de autorização pressionado para abrir no navegador.'}
    }
    const run=controls.createEl('button',{text:'Conferir retorno'})
    const help=controls.createEl('p')
    const clear=controls.createEl('button',{text:'Desvincular deste iPhone'})
    let generation=0
    const update=async()=>{
      const current=++generation
      fallback.hidden=link.hidden=run.hidden=code.hidden=clear.hidden=true
      link.removeAttribute('href')
      const device=secrets.getSecret(pairedKey)
      const active=device && Number(device.split('.')[1])>Date.now() && !p.reauthorize
      info.textContent=p.centralStatus || (active?'Dispositivo vinculado.':'Aguardando autorização do painel.')
      help.textContent=''
      if(active){
        clear.hidden=run.hidden=false
        run.disabled=clear.disabled=p.busy
        return
      }
      try{
        const pending=secrets.getSecret(pendingKey)
        const secret=pending||encodeHex(crypto.getRandomValues(new Uint8Array(32)))
        guard(/^[a-f0-9]{64}$/.test(secret))
        const challenge=await hash(secret)
        if(current!==generation || p.refreshCentral!==update || p.stopped)return
        // Prepare the native link before the tap. Keep the verifier in SecretStorage.
        if(!pending && !secrets.getSecret(pendingKey))secrets.setSecret(pendingKey,secret)
        guard(secrets.getSecret(pendingKey)===secret)
        code.textContent='Identificador · '+challenge.slice(0,8)
        help.textContent='Confira o identificador no painel. Autorize este iPhone e volte ao Obsidian. A nota original terá uma cópia antes de qualquer acréscimo. Só o código de teste será enviado.'
        link.href=centralURL+'/pair#'+challenge
        fallback.hidden=link.hidden=code.hidden=false
        clear.hidden=!device
      }catch{info.textContent='Não foi possível preparar a autorização local.'}
    }
    link.onclick=event=>{
      if(p.stopped || p.busy || link.hidden || !secrets.getSecret(pendingKey))event.preventDefault()
    }
    run.onclick=()=>p.central()
    clear.onclick=()=>{
      if(p.busy)return
      secrets.setSecret(pairedKey,'')
      secrets.setSecret(pendingKey,'')
      p.centralStatus='Dispositivo desvinculado.'
      p.reauthorize=false
      generation++
      box.empty()
      box.createEl('p',{text:'Dispositivo desvinculado. Reabra os ajustes para conectar.'})
      this.hide()
    }
    p.statusBox=info
    p.refreshCentral=update
    return update()
  }
  hide(){this.owner.queueInfo=null;this.owner.queueTab=null;this.owner.statusBox=null;this.owner.refreshCentral=null}
}
async function remote(device,data){
  guard(/^[a-f0-9]{64}\.\d{13}\.[a-f0-9]{64}$/.test(device))
  const res=await requestUrl({url:centralURL,method:data?'POST':'GET',throw:false,
    headers:{Authorization:'Bearer '+device,Accept:'application/json',
      ...(data?{'Content-Type':'application/json','X-Trezza-Operation':'v1'}:{})},
    ...(data?{contentType:'application/json',body:JSON.stringify(data)}:{})})
  if(res.status!==200)throw Error('HTTP '+res.status)
  const row=res.json
  guard(row.operation==='test' && validName(row.name) && /^[a-f0-9]{64}$/.test(row.marker) &&
    /^[a-f0-9]{64}$/.test(row.revision))
  return row
}

module.exports = class Trezza extends Plugin {
  onload(){
    this.stopped=false
    this.addSettingTab(new CentralTab(this))
    if(!queuePlatform() || !this.app.secretStorage)return
    const secrets=this.app.secretStorage
    this.registerObsidianProtocolHandler('trezza-queue',async params=>{
      try{
        const secret=secrets.getSecret(queuePending)
        guard(!this.stopped && !this.busy && secret && params.challenge===await hash(secret))
        guard(/^\d{13}\.[a-f0-9]{64}$/.test(params.ticket))
        await this.processQueue(secret+'.'+params.ticket)
      }catch{new Notice('TREZZA · Autorização da fila inválida.')}
    })
    this.addCommand({id:'queue',name:'Consultar próxima missão',callback:()=>this.processQueue()})
    this.app.workspace.onLayoutReady(()=>{
      if(secrets.getSecret(queueDevice))this.processQueue()
      else if(Platform.isIosApp && !this.stopped && secrets.getSecret(pairedKey))this.central()
    })
    if(!Platform.isIosApp)return
    this.registerObsidianProtocolHandler('trezza-pair',async params=>{
      try{
        const secret=secrets.getSecret(pendingKey)
        guard(!this.stopped && !this.busy && secret && params.challenge===await hash(secret))
        guard(/^\d{13}\.[a-f0-9]{64}$/.test(params.ticket))
        await this.central(secret+'.'+params.ticket)
      }catch{new Notice('TREZZA · Autorização inválida ou vencida.')}
    })
    this.addCommand({id:'check',name:'Consultar missão autorizada',callback:()=>this.central()})
  }
  async processQueue(candidate){
    if(this.stopped||this.busy||!queuePlatform())return
    const secrets=this.app.secretStorage
    const device=candidate||secrets.getSecret(queueDevice)
    if(!device)return
    this.busy=true
    const tell=s=>{this.queueStatus=s;if(this.queueInfo)this.queueInfo.textContent=s;if(candidate||this.queueInfo)new Notice('TREZZA · '+s)}
    try{
      const job=await queueRequest(device)
      guard(!this.stopped)
      if(candidate){
        guard(secrets.getSecret(queuePending)===device.split('.')[0])
        secrets.setSecret(queueDevice,device)
        guard(secrets.getSecret(queueDevice)===device)
        secrets.setSecret(queuePending,'')
        this.queueExpired=false
      }
      if(job.idle===true)return tell('Fila vinculada. Sem missão disponível neste dispositivo.')
      const check=()=>guard(!this.stopped&&secrets.getSecret(queueDevice)===device)
      check()
      const digest=await localProof(this,job,check)
      check()
      const saved=await queueRequest(device,{id:job.id,revision:job.revision,digest})
      guard(['Em execução','Aguardando aprovação'].includes(saved.state))
      tell(saved.state==='Em execução'?'Nota conferida no iPhone. Aguardando leitura no computador.':'Evidência registrada. Aguardando aprovação.')
    }catch(e){
      if(e.message==='HTTP 401')this.queueExpired=true
      tell(this.queueExpired?'Autorize a fila novamente.':e.message==='HTTP 409'?'Divergência de versão ou de nota. Nenhum arquivo substituído.':'Fila pendente. Aguarde a sincronização do cofre e confira a conexão.')
    }finally{
      this.busy=false
      if(candidate||this.queueExpired)this.queueTab?.display()
    }
  }
  async central(candidate){
    if(this.stopped||this.busy||!Platform.isIosApp)return
    this.busy=true
    const secrets=this.app.secretStorage
    const tell=text=>{
      this.centralStatus=text
      if(this.statusBox)this.statusBox.textContent=text
      new Notice('TREZZA · '+text)
    }
    try{
      const device=candidate||secrets.getSecret(pairedKey)
      if(!device)return tell('Aguardando autorização. Abra o painel pelo link nos ajustes do plugin.')
      const mission=await remote(device)
      this.reauthorize=false
      guard(!this.stopped && !secrets.getSecret('trezza-missao'))
      if(candidate){
        guard(secrets.getSecret(pendingKey)===device.split('.')[0])
        secrets.setSecret(pairedKey,device)
        guard(secrets.getSecret(pairedKey)===device)
        secrets.setSecret(pendingKey,'')
      }
      if(mission.state==='Aguardando aprovação')return tell('Missão aguardando aprovação. Nenhuma alteração local.')
      guard(allowed.has(mission.state) && secrets.getSecret(pairedKey)===device)
      const [state,entry]=await this.execute(null,{name:mission.name,op:'test'},mission.state,null,null,true,mission.marker)
      const code=/iOS: ([A-Z0-9]{8})\./.exec(entry)?.[1]
      guard(state==='Aguardando aprovação' && code && !this.stopped && secrets.getSecret(pairedKey)===device)
      const saved=await remote(device,{operation:'receipt',code,revision:mission.revision})
      guard(saved.state===state && !this.stopped)
      await delay(1100)
      const verified=await remote(device)
      guard(verified.state===state && verified.revision===saved.revision)
      tell('Retorno confirmado pelo servidor. Aguardando aprovação.')
    }catch(e){
      if(e.message==='HTTP 401')this.reauthorize=true
      tell(e.message==='HTTP 401'?'Autorização vencida ou inválida. Reconecte ao TREZZA OS.':
        e.message==='HTTP 409'?'Missão alterada. Confirmação suspensa.':
        'Confirmação pendente. Confira a conexão e a nota original.')
    }finally{this.busy=false;await this.refreshCentral?.()}
  }
  legacyLoad() {
    this.stopped=false
    this.addCommand({id:'probe',name:'Testar escrita por campo',callback:()=>new ProbeModal(this).open()})
    this.addCommand({id:'diagnostic',name:'Ver diagnóstico do Airtable',callback:()=>new DiagnosticModal(this).open()})
    this.addSettingTab(new ConnectionTab(this))
    this.addCommand({id:'configure',name:'Configurar Airtable',callback:()=>new ConnectionModal(this).open()})
    if (!Platform.isIosApp || !this.app.secretStorage) return
    this.app.workspace.onLayoutReady(()=>{
      if (this.stopped) return
      if (this.app.secretStorage.getSecret('trezza-destino')) this.run()
      this.registerDomEvent(document,'visibilitychange',()=>{
        if (!document.hidden && this.app.secretStorage.getSecret('trezza-destino') && Date.now()-this.last > 3600000) this.run()
      })
      this.registerEvent(this.app.vault.on('modify',file=>{
        if (file.path !== dir+'/'+this.app.secretStorage.getSecret('trezza-nota')) return
        clearTimeout(this.timer)
        this.timer=setTimeout(()=>this.run(),3000)
      }))
    })
    this.addCommand({id:'check',name:'Consultar missão autorizada',callback:()=>this.run()})
  }
  onunload() { this.stopped=true; clearTimeout(this.timer) }
  async run(qualify=false) {
    if (!Platform.isIosApp || this.busy || this.configuring || this.stopped) return
    this.busy=true
    this.last=Date.now()
    try {
      const secrets=this.app.secretStorage
      const target=secrets.getSecret('trezza-destino')
      if (!target) { new ConnectionModal(this).open(); return }
      const match=destination.exec(target.trim())
      guard(match)
      const [,base,table,testId]=match
      const token=secrets.getSecret('trezza-airtable')
      if (!token) { new ConnectionModal(this).open(); return }
      // Outras missões exigem autorização local vinculada ao hash do contexto.
      const grant=secrets.getSecret('trezza-missao') || testId
      if (qualify) guard(grant===testId && !secrets.getSecret('trezza-missao'))
      const [id,digest]=grant.split(':')
      guard(/^rec[A-Za-z0-9]{14}$/.test(id))
      const api=async (stage,fields)=>{
        guard(!this.stopped && secrets.getSecret('trezza-airtable')===token &&
          secrets.getSecret('trezza-destino')===target && (secrets.getSecret('trezza-missao')||testId)===grant)
        return airtable(base,table,id,token,fields,stage)
      }
      const row=await api('Leitura inicial')
      if (!allowed.has(row[status])) { new Notice('TREZZA · Missão sem execução pendente.'); return }
      guard(row.Origem==='ChatGPT' && row.Responsável==='Tecnologia')
      const job=JSON.parse(row[ctx])
      const testName=secrets.getSecret('trezza-nota')
      guard(job.protocol==='trezza-notes-v1')
      if (id===testId) guard(testName && job.op==='test' && job.name===testName)
      else guard(job.op!=='test' && job.name!==testName && digest===await hash(row[ctx]))
      guard(!this.stopped)
      const [next,entry]=await this.execute(id,job,row[status],base,table,qualify)
      const previous=row[result]??''
      guard(typeof previous==='string')
      const message=!previous ? entry :
        previous.split(/\r?\n/).includes(entry) ? previous : previous+'\n'+entry
      guard(message.length<=100000)
      if (row[status]===next && row[result]===message) {new Notice('TREZZA · Sem alteração na nota.');return}
      await delay(300)
      const current=await api('Releitura')
      for (const key of [ctx,status,result,'Origem','Responsável']) guard(current[key]===row[key])
      const changes={}
      if (current[status]!==next) changes[status]=next
      if (current[result]!==message) changes[result]=message
      const saved=await api('Escrita',changes)
      guard(saved[status]===next && saved[result]===message)
      if (qualify) {
        await delay(400)
        const check=await api('Releitura')
        guard(check[status]===next && check[result]===message && check[ctx]===row[ctx])
      }
      this.lastReport=''
      new Notice('TREZZA · Resultado registrado para conferência.')
      return 'ok'
    } catch (e) {
      if (e instanceof ConnectionError) {
        this.lastReport=e.report+' · '+new Date().toISOString()
        new Notice(e.message+' Abra Ver diagnóstico.',10000)
        if (qualify && e.code===403 && e.report.includes('PATCH')) return 'denied'
        return
      }
      new Notice('TREZZA · Operação não confirmada. Confira a nota, a missão e o acesso.')
    } finally { this.busy=false }
  }
  async execute(id,job,phase,base,table,qualify=false,markerHash=null) {
    const v=this.app.vault
    guard(validName(job.name))
    const path=dir+'/'+job.name
    const marker='<!-- trezza:'+(markerHash||await hash(id))+' -->'
    if (qualify) guard(job.op==='test' && v.getAbstractFileByPath(path) instanceof TFile)
    if (!v.getAbstractFileByPath(dir) && ['test','create'].includes(job.op)) await v.createFolder(dir)
    let file=v.getAbstractFileByPath(path)
    if (job.op==='test' || job.op==='create') {
      const body=marker+'\n# '+job.name.slice(0,-3)+'\n'+(job.op==='test'?
        '\nAcrescente uma linha RETORNO: seguida de um espaço e oito letras maiúsculas ou números inventados. Nunca use senha ou código de autenticação.\n':'')
      if (!file) { guard(phase==='Pendente' && !this.stopped); file=await v.create(path,body) }
      guard(file instanceof TFile && file.path===path)
      let text=await v.read(file)
      guard(text.startsWith(body))
      if (qualify && text===body) {
        const backup=dir+'/Backup '+(markerHash||await hash(id)).slice(0,20)+'.md'
        const copy=v.getAbstractFileByPath(backup) || await v.create(backup,text)
        guard(copy instanceof TFile && await v.read(copy)===text && !this.stopped)
        const code=Array.from(crypto.getRandomValues(new Uint8Array(4)),x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()
        const updated=text+'RETORNO: '+code+'\n'
        await v.process(file,old=>{guard(!this.stopped && old===text);return updated})
        text=await v.read(file)
        guard(text===updated)
      }
      if (job.op==='test') {
        const matches=[...text.matchAll(/^RETORNO: ([A-Z0-9]{8})\r?$/gm)]
        guard(matches.length<=1 && (!qualify || matches.length===1))
        if (!matches.length) return ['Em execução','Nota local criada ou reencontrada no iOS. Aguardando linha de retorno.']
        return ['Aguardando aprovação','Retorno da nota de teste no iOS: '+matches[0][1]+'. Conferir no ChatGPT e verificar Sync.']
      }
      return ['Aguardando aprovação','Criação verificada · '+await hash(text)]
    }
    guard(file instanceof TFile && file.path===path && file.stat.size<=131072)
    const text=await v.read(file)
    if (job.op==='read') return ['Aguardando aprovação','Leitura verificada · SHA-256 '+await hash(text)]
    if (job.op==='search') {
      guard(typeof job.query==='string' && job.query.trim() && job.query.length<=100)
      return ['Aguardando aprovação',text.includes(job.query)?'Correspondência localizada':'Sem correspondência']
    }
    guard(job.op==='append')
    const suffix='\n'+marker+'\n[Missão](https://airtable.com/'+base+'/'+table+'/'+id+')\n'
    if (!text.endsWith(suffix)) {
      guard(!text.includes(marker) && await hash(text)===job.version)
      const backup=dir+'/Backup '+(markerHash||await hash(id)).slice(0,20)+'.md'
      const copy=v.getAbstractFileByPath(backup) || await v.create(backup,text)
      guard(copy instanceof TFile && await v.read(copy)===text)
      await v.process(file,old=>{guard(old===text);return old+suffix})
    }
    const updated=await v.read(file)
    guard(updated.endsWith(suffix) && await hash(updated.slice(0,-suffix.length))===job.version)
    return ['Aguardando aprovação','Acréscimo verificado · '+await hash(updated)]
  }
}
