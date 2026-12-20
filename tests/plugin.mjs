import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const code=readFileSync(new URL('../main.js',import.meta.url),'utf8')
const sha=s=>createHash('sha256').update(s).digest('hex')
class TFile {
  constructor(path,text){this.path=path;this.text=text;this.stat={size:text.length}}
}
class Element {
  constructor(tag,attrs={}){this.tag=tag;this.attrs=attrs;this.textContent=attrs.text||'';this.value='';this.children=[]}
  empty(){this.children=[]}
  appendText(t){this.textContent+=t}
  createDiv(){return this.createEl('div')}
  createEl(tag,a){const child=new Element(tag,a);this.children.push(child);return child}
  all(tag){return [...(this.tag===tag?[this]:[]),...this.children.flatMap(el=>el.all(tag))]}
}
function fixture() {
  const requests=[]
  const widgets={}

  const files=new Map()
  const id='rec00000000000000'
  const name='Teste.md'
  const job={protocol:'trezza-notes-v1',op:'test',name}
  const row={Origem:'ChatGPT','Responsável':'Tecnologia',Status:'Pendente',Contexto:JSON.stringify(job)}
  const notices=[],writes=[]
  const mod={}
  const api=async req=>{
    requests.push(req.method)
    if(req.url.endsWith('/meta/whoami')) return widgets.identity || {status:403}
    if(req.url.endsWith('/meta/bases')) return widgets.meta || {status:403}
    if(widgets.before) widgets.before(req,row)
    if(widgets.block && req.method==='PATCH'){
      const key=Object.keys(JSON.parse(req.body).fields)[0]
      if(widgets.block.includes(key)) return {status:403,json:{error:{type:'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND',message:'secret private'}}}
    }
    if (widgets.breakAt===requests.length) {
      if(widgets.transport) throw Error('secret request value')
      if(widgets.html) return {status:403,get json(){throw Error('secret html')}}
      return {status:403,json:{error:widgets.response}}
    }
    if(widgets.fail) return {status:widgets.fail}
    assert.ok(req.url.endsWith('/'+id))
    if(req.method==='PATCH'){
      assert.equal(req.headers['Content-Type'],'application/json')
      assert.deepEqual(Object.keys(JSON.parse(req.body)),['fields'])
      const fields=JSON.parse(req.body).fields
      writes.push(fields)
      Object.assign(row,fields)
    }
    return {status:200,json:{id,fields:{...row}}}
  }
  const sdk={PluginSettingTab:class{constructor(){this.containerEl=new Element('div')}},
    Modal:class{open(){widgets.modal=this;this.contentEl=new Element('div');this.onOpen()}},Plugin:class{},Platform:{isIosApp:true},TFile,requestUrl:api,Notice:class{constructor(x){notices.push(x)}}}
  Function('require','module','document',code+'\nmodule.probe=probe')(()=>sdk,mod,{})
  const app=new mod.exports()
  let ready
  app.app={workspace:{onLayoutReady:fn=>{ready=fn}},secretStorage:{getSecret:k=>({'trezza-airtable':'fixture','trezza-destino':'https://airtable.com/app00000000000000/tbl00000000000000/'+id,'trezza-nota':name}[k]||null)},
    vault:{on:()=>{},getAbstractFileByPath:p=>files.get(p),createFolder:p=>files.set(p,{}),
    create:async(p,x)=>{assert.ok(!files.has(p));const f=new TFile(p,x);files.set(p,f);return f},
    read:async f=>f.text,process:async(f,fn)=>{f.text=fn(f.text)}}}
  app.registerDomEvent=app.registerEvent=app.addCommand=()=>{}
  app.addSettingTab=t=>widgets.tab=t
  app.legacyLoad()
  return {probe:()=>mod.probe(app),widgets,requests,app,id,row,job,files,writes,ready:()=>ready(),path:'TREZZA Agentes/'+name}
}
test('abertura no iOS simulado, retorno limitado, sem conclusão automática',async()=>{
  const {app,row,writes,files,path,ready}=fixture()
  ready()
  while(app.busy) await new Promise(r=>setTimeout(r,20))
  assert.equal(row.Status,'Em execução')
  files.get(path).text+='Texto privado\nRETORNO: ABCD1234\n'
  await app.run()
  assert.equal(row.Status,'Aguardando aprovação')
  assert.match(row.Resultado,/ABCD1234/)
  assert.ok(!JSON.stringify(writes).includes('Texto privado'))
  await app.run()
  assert.equal(writes.length,2)
})
test('recusa colisões, desvio do destino e criação sem autorização',async()=>{
  const {app,row,job,files,path,writes}=fixture()
  files.set('TREZZA Agentes',{})
  files.set(path,new TFile(path,'original'))
  await app.run()
  assert.equal(files.get(path).text,'original')
  row.Contexto=JSON.stringify({...job,name:'../outra.md'})
  await app.run()
  assert.equal(writes.length,0)
  assert.equal(files.size,2)
})
test('operações locais de criação, leitura, busca e acréscimo idempotente com backup',async()=>{
  const {app,files}=fixture()
  const name='Ensaio.md', id='rec00000000000001'
  const invoke=(op,extra={})=>app.execute(id,{op,name,...extra},'Pendente')
  await invoke('create')
  const file=files.get('TREZZA Agentes/'+name), original=file.text
  assert.ok((await invoke('read'))[1].includes(sha(original)))
  assert.equal((await invoke('search',{query:'Ensaio'}))[1],'Correspondência localizada')
  const append=version=>app.execute('rec00000000000002',{name,op:'append',version},'Pendente')
  await assert.rejects(append('old'))
  await append(sha(original))
  await append(sha(original))
  assert.equal(file.text.split('[Missão]').length,2)
  assert.equal(files.get('TREZZA Agentes/Backup '+sha('rec00000000000002').slice(0,20)+'.md').text,original)
})

test('sem configuração ou com destino inválido não tenta a rede',async()=>{
  for(const secret of [null,'https://untrusted.invalid']){
    const {app,files,writes,requests}=fixture()
    let calls=0
    app.app.secretStorage.getSecret=()=>{calls++;return secret}
    await app.run()
    assert.equal(requests.length,0)
    assert.equal(files.size,0)
    assert.equal(writes.length,0)
  }
})
const setup=()=>{
  const f=fixture(), map=new Map()
  f.app.app.secretStorage={getSecret:k=>map.get(k)||null,setSecret:(k,v)=>map.set(k,v)}
  const tab=f.widgets.tab
  tab.display()
  const [link,token]=tab.containerEl.all('input')
  const [save,run,disconnect]=tab.containerEl.all('button')
  link.value='https://airtable.com/app00000000000000/tbl00000000000000/'+f.id+'?test=1'
  token.value='patTEST'
  return {...f,tab,link,token,save,run,disconnect,map}
}
test('formulário em branco abre pelo comando e descarta a entrada ao fechar',async()=>{
 const f=setup()
 await f.app.run()
 assert.equal(f.widgets.modal.contentEl.all('input').length,2)
 f.tab.hide()
 assert.equal(f.token.value,'')
 assert.equal(f.requests.length,0)
})
test('salva somente após GET, resolve o nome, oculta token, executa sob demanda e desconecta',async()=>{
 const f=setup()
 assert.equal(f.token.attrs.attr.type,'password')
 await f.save.onclick()
 assert.deepEqual(f.requests,['GET'])
 assert.equal(f.files.size,0)
 assert.equal(f.map.get('trezza-nota'),f.job.name)
 assert.equal(f.token.value,'')
 assert.ok(f.map.get('trezza-destino').endsWith(f.id))
 assert.equal(f.run.disabled,false)
 await f.run.onclick()
 assert.equal(f.row.Status,'Em execução')
 f.tab.display()
 assert.equal(f.tab.containerEl.all('input')[1].value,'')
 assert.ok(!JSON.stringify(f.tab.containerEl).includes('patTEST'))
 f.tab.containerEl.all('button')[2].onclick()
 assert.ok(!f.map.get('trezza-airtable'))
 assert.ok(!f.map.get('trezza-destino'))
})
test('recusa URL externa e token inválido sem conexão',async()=>{
 const f=setup()
 f.link.value='https://evil.invalid/'
 await f.save.onclick()
 assert.equal(f.requests.length,0)
 const g=setup()
 g.token.value='inválido'
 await g.save.onclick()
 assert.equal(g.requests.length,0)
})
test('401, 403, 404, 429 e erro de serviço preservam a configuração',async()=>{
 for(const fail of [401,403,404,429,500]){
   const f=setup()
   f.widgets.fail=fail
   f.map.set('trezza-airtable','anterior')
   await f.save.onclick()
   assert.equal(f.map.get('trezza-airtable'),'anterior')
   assert.equal(f.token.value,'')
   assert.equal(f.files.size,0)
 }
})
test('registro incompatível e tentativa de travessia não salvam',async()=>{
 const f=setup()
 f.row.Contexto=JSON.stringify({...f.job,name:'../secret.md'})
 await f.save.onclick()
 assert.equal(f.map.size,0)
 assert.equal(f.files.size,0)
})
test('403 nas duas leituras e no PATCH são diferenciados e não vazam dados',async()=>{
 for(const [i,stage] of ['Leitura inicial','Releitura','Escrita'].entries()){
   const {app,widgets,files,writes,row}=fixture()
   widgets.breakAt=i+1
   widgets.response={type:'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND',message:'secret https://example.org private "Status"'}
   await app.run()
   assert.ok(app.lastReport.includes(stage))
   assert.ok(app.lastReport.includes('403'))
   assert.ok(app.lastReport.includes('INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND'))
   assert.ok(app.lastReport.includes(i===2?'PATCH':'GET'))
   assert.ok(!/private|secret|example.org|fixture|Bearer|rec000/.test(app.lastReport))
   assert.equal(row.Status,'Pendente')
   assert.equal(writes.length,0)
   assert.equal(files.size,i===0?0:2)
 }
})
test('recupera falha no PATCH sem duplicar a nota nem reconfigurar',async()=>{
 const {app,widgets,files,path,writes}=fixture()
 widgets.breakAt=3
 widgets.response={type:'INVALID_PERMISSIONS',message:'You do not have permission to update records in this table.'}
 await app.run()
 assert.match(app.lastReport,/You do not have permission/)
 assert.match(app.lastReport,/Status, Resultado/)
 const original=files.get(path)
 await app.run()
 assert.equal(files.get(path),original)
 assert.equal(app.lastReport,'')
 assert.equal(writes.length,1)
 assert.deepEqual(Object.keys(writes[0]),['Status','Resultado'])
})
test('não envia Status quando só o resultado mudou',async()=>{
 const {app,row,writes}=fixture()
 await app.run()
 row.Resultado='outro'
 await app.run()
 assert.deepEqual(Object.keys(writes[1]),['Resultado'])
})
test('não envia Resultado quando só o status mudou',async()=>{
 const {app,row,writes}=fixture()
 await app.run()
 row.Status='Pendente'
 await app.run()
 assert.deepEqual(Object.keys(writes[1]),['Status'])
})
test('resposta não JSON e ausência de resposta não expõem erros ou códigos inventados',async()=>{
 for(const scenario of ['html','transport']){
   const {app,widgets}=fixture()
   widgets.breakAt=1;widgets[scenario]=true
   await app.run()
   assert.ok(!app.lastReport.includes('secret'))
   assert.ok(app.lastReport.includes(scenario==='html'?'HTTP 403':'sem resposta HTTP'))
 }
})
for(const blocked of [[],['Status'],['Resultado'],['Status','Resultado']]){
 test('isolamento HTTP 403 em '+(blocked.join(',')||'nenhum campo'),async()=>{
   const f=fixture()
   f.widgets.block=blocked
   f.row.Resultado='private'
   if(blocked.length===2) f.widgets.meta={status:200,json:{bases:[{id:'app00000000000000',permissionLevel:'read'}]}}
   const snap={...f.row}
   const report=await f.probe()
   assert.match(report,/GET registro: HTTP 200/)
   for(const key of ['Status','Resultado']){
     assert.ok(report.includes('PATCH '+key+': HTTP '+(blocked.includes(key)?403:200)))
   }
   assert.ok(report.includes(blocked.length===2?'Perfil na base: read':'Perfil na base: indisponível'))
   assert.ok(!/fixture|rec000|app000|private|secret|Bearer/.test(report))
   assert.deepEqual(f.row,snap)
   assert.equal(f.files.size,0)
   assert.equal(f.requests.filter(x=>x==='PATCH').length,2)
   for(const fields of f.writes) assert.equal(Object.keys(fields).length,1)
   assert.equal(f.writes.length,2-blocked.length)
   assert.match(report,/valores preservados/)
 })
}
test('mudança na missão durante o teste impede gravação',async()=>{
 const f=fixture();f.row.Resultado='private'
 let n=0
 f.widgets.before=()=>{if(++n===2)f.row.Resultado='decisão mais recente'}
 assert.match(await f.probe(),/interrompido/)
 assert.equal(f.writes.length,0)
 assert.equal(f.files.size,0)
})
test('fora de homologação não envia PATCH',async()=>{
 const f=fixture();f.row.Resultado='private'
 f.row.Contexto=JSON.stringify({...f.job,op:'append'})
 assert.match(await f.probe(),/interrompido/)
 assert.deepEqual(f.requests,['GET'])
})
test('homologação preserva backup, retorna uma vez, separa relatórios',async()=>{
 const f=fixture()
 f.row.Resultado='histórico'
 f.widgets.block=['Status','Resultado']
 f.widgets.identity={status:200,json:{scopes:['data.records:read'],email:'private'}}
 await f.app.run()
 const body=f.files.get(f.path).text
 assert.equal(await f.app.run(true),'denied')
 const report=await f.probe()
 assert.match(report,/data.records:write ausente/)
 assert.ok(!report.includes('private'))
 const updated=f.files.get(f.path).text
 assert.match(updated,/RETORNO: [0-9A-F]{8}/)
 assert.ok([...f.files.values()].some(x=>x.text===body))
 f.widgets.block=[]
 assert.equal(await f.app.run(true),'ok')
 assert.equal(f.app.fieldReport,report)
 assert.equal(f.files.get(f.path).text,updated)
 assert.equal(f.row.Status,'Aguardando aprovação')
 await f.app.run()
 assert.equal(f.writes.length,1)
})
test('nova instância reencontra nota e resultado após recusa sem recriar arquivo',async()=>{
 const a=fixture()
 a.widgets.block=['Status','Resultado']
 await a.app.run()
 await a.app.run(true)
 a.app.onunload()
 const b=fixture()
 Object.assign(b.row,a.row)
 for(const [k,v] of a.files)b.files.set(k,v.text?new TFile(k,v.text):{})
 const snapshot=b.files.get(b.path).text
 assert.equal(await b.app.run(true),'ok')
 assert.equal(b.files.size,3)
 assert.equal(snapshot,b.files.get(b.path).text)
 assert.ok(b.row.Resultado.includes(snapshot.match(/^RETORNO: ([A-F0-9]{8})$/m)[1]))
})
