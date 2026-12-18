const {Plugin, Platform, Notice, requestUrl, TFile} = require('obsidian')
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

module.exports = class Trezza extends Plugin {
  onload() {
    if (!Platform.isIosApp || !this.app.secretStorage) return
    this.app.workspace.onLayoutReady(()=>{
      if (this.stopped) return
      this.run()
      this.registerDomEvent(document,'visibilitychange',()=>{
        if (!document.hidden && Date.now()-this.last > 3600000) this.run()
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
  async run() {
    if (this.busy || this.stopped) return
    this.busy=true
    this.last=Date.now()
    try {
      const secrets=this.app.secretStorage
      const target=secrets.getSecret('trezza-destino')
      if (!target) { new Notice('TREZZA · Instalado. Configure o destino local para conectar.'); return }
      const match=/^https:\/\/airtable\.com\/(app[A-Za-z0-9]{14})\/(tbl[A-Za-z0-9]{14})\/(rec[A-Za-z0-9]{14})$/.exec(target.trim())
      guard(match)
      const [,base,table,testId]=match
      const url=endpoint+base+'/'+table+'/'
      const token=secrets.getSecret('trezza-airtable')
      if (!token) { new Notice('TREZZA · Credencial local ausente.'); return }
      // Outras missões exigem autorização local vinculada ao hash do contexto.
      const grant=secrets.getSecret('trezza-missao') || testId
      const [id,digest]=grant.split(':')
      guard(/^rec[A-Za-z0-9]{14}$/.test(id))
      const api=async fields=>{
        guard(!this.stopped)
        const r=await requestUrl({
          url:url+id,
          headers:{Authorization:'Bearer '+token},method:fields?'PATCH':'GET',
          ...(fields?{contentType:'application/json',body:JSON.stringify({fields:{Status:fields[status],Resultado:fields[result]}})}:{})
        })
        guard(r.status===200 && r.json.id===id)
        const f=r.json.fields
        return {[ctx]:f.Contexto,[status]:f.Status,[result]:f.Resultado,
          Origem:f.Origem,Responsável:f['Responsável']}
      }
      const row=await api()
      if (!allowed.has(row[status])) return
      guard(row.Origem==='ChatGPT' && row.Responsável==='Tecnologia')
      const job=JSON.parse(row[ctx])
      const testName=secrets.getSecret('trezza-nota')
      guard(job.protocol==='trezza-notes-v1')
      if (id===testId) guard(testName && job.op==='test' && job.name===testName)
      else guard(job.op!=='test' && job.name!==testName && digest===await hash(row[ctx]))
      guard(!this.stopped)
      const [next,message]=await this.execute(id,job,row[status],base,table)
      if (row[status]===next && row[result]===message) return
      await delay(300)
      const current=await api()
      for (const key of [ctx,status,result,'Origem','Responsável']) guard(current[key]===row[key])
      await delay(300)
      const saved=await api({[status]:next,[result]:message})
      guard(saved[status]===next && saved[result]===message)
      new Notice('TREZZA · Resultado registrado para conferência.')
    } catch {
      new Notice('TREZZA · Operação não confirmada. Confira a nota, a missão e o acesso.')
    } finally { this.busy=false }
  }
  async execute(id,job,phase,base,table) {
    const v=this.app.vault
    guard(typeof job.name==='string' && /^[\p{L}\p{N} _—–()-]{1,100}\.md$/u.test(job.name))
    const path=dir+'/'+job.name
    const marker='<!-- trezza:'+await hash(id)+' -->'
    if (!v.getAbstractFileByPath(dir) && ['test','create'].includes(job.op)) await v.createFolder(dir)
    let file=v.getAbstractFileByPath(path)
    if (job.op==='test' || job.op==='create') {
      const body=marker+'\n# '+job.name.slice(0,-3)+'\n'+(job.op==='test'?
        '\nAcrescente uma linha RETORNO: seguida de um espaço e oito letras maiúsculas ou números inventados. Nunca use senha ou código de autenticação.\n':'')
      if (!file) { guard(phase==='Pendente' && !this.stopped); file=await v.create(path,body) }
      guard(file instanceof TFile && file.path===path)
      const text=await v.read(file)
      guard(text.startsWith(body))
      if (job.op==='test') {
        const matches=[...text.matchAll(/^RETORNO: ([A-Z0-9]{8})\r?$/gm)]
        guard(matches.length<=1)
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
      const backup=dir+'/Backup '+(await hash(id)).slice(0,20)+'.md'
      const copy=v.getAbstractFileByPath(backup) || await v.create(backup,text)
      guard(copy instanceof TFile && await v.read(copy)===text)
      await v.process(file,old=>{guard(old===text);return old+suffix})
    }
    const updated=await v.read(file)
    guard(updated.endsWith(suffix) && await hash(updated.slice(0,-suffix.length))===job.version)
    return ['Aguardando aprovação','Acréscimo verificado · '+await hash(updated)]
  }
}
