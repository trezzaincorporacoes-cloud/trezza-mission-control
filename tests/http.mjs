import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const code=readFileSync(new URL('../main.js',import.meta.url),'utf8')
class TFile {
  constructor(path,text){this.path=path;this.text=text;this.stat={size:text.length}}
}
function fixture(transport) {



  const files=new Map()
  const id='rec00000000000000'
  const name='Teste.md'
  const job={protocol:'trezza-notes-v1',op:'test',name}
  const row={Origem:'ChatGPT','Responsável':'Tecnologia',Status:'Pendente',Resultado:'Anterior',Contexto:JSON.stringify(job)}

  const mod={}
  const sdk={PluginSettingTab:class{},Modal:class{},Plugin:class{},Platform:{isIosApp:true},TFile,requestUrl:transport,Notice:class{}}
  Function('require','module','document',code)(()=>sdk,mod,{})
  const app=new mod.exports()
  let ready
  app.app={workspace:{onLayoutReady:fn=>{ready=fn}},secretStorage:{getSecret:k=>({'trezza-airtable':'fixture','trezza-destino':'https://airtable.com/app00000000000000/tbl00000000000000/'+id,'trezza-nota':name}[k]||null)},
    vault:{on:()=>{},getAbstractFileByPath:p=>files.get(p),createFolder:p=>files.set(p,{}),
    create:async(p,x)=>{assert.ok(!files.has(p));const f=new TFile(p,x);files.set(p,f);return f},
    read:async f=>f.text,process:async(f,fn)=>{f.text=fn(f.text)}}}
  app.registerDomEvent=app.registerEvent=app.addCommand=()=>{}
  app.addSettingTab=()=>{}
  app.legacyLoad()
  return {app,id,row,files,path:'TREZZA Agentes/'+name}
}
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('GET e PATCH HTTP, recusa, retomada e retorno sem duplicar Markdown',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'test-md-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  let blocked=true
  const calls=[]
  const server=createServer(async(req,res)=>{
    const send=(status,body)=>{calls.push([req.method,status]);res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
    if(req.url!=='/v0/app00000000000000/tbl00000000000000/'+id || req.headers.authorization!=='Bearer fixture')return send(401,{})
    if(req.method==='PATCH'){
      let raw=''
      for await(const chunk of req)raw+=chunk
      const payload=JSON.parse(raw)
      assert.deepEqual(Object.keys(payload),['fields'])
      assert.deepEqual(Object.keys(payload.fields).sort(),['Resultado','Status'])
      assert.equal(req.headers['content-type'],'application/json')
      if(blocked)return send(403,{error:{type:'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND'}})
      Object.assign(row,payload.fields)
    }
    send(200,{id,fields:row})
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const {id,row,app,path,files}=fixture(async({url,...options})=>{
    assert.equal(new URL(url).origin,'https://api.airtable.com')
    const response=await fetch('http://127.0.0.1:'+server.address().port+new URL(url).pathname,options)
    return {status:response.status,json:await response.json()}
  })
  const local=join(dir,'Teste.md')
  const vault=app.app.vault
  vault.create=async(p,x)=>{
    assert.equal(p,path)
    await writeFile(local,x,{flag:'wx'})
    const file=new TFile(p,x)
    files.set(p,file)
    return file
  }
  vault.read=()=>readFile(local,'utf8')
  await app.run()
  assert.match(app.lastReport,/403/)
  assert.equal(row.Status,'Pendente')
  const original=await vault.read()
  blocked=false
  await app.run()
  assert.equal(row.Status,'Em execução')
  assert.equal(await vault.read(),original)
  await writeFile(local,original+'RETORNO: ABCD1234\n')
  await app.run()
  assert.equal(row.Status,'Aguardando aprovação')
  assert.match(row.Resultado,/ABCD1234/)
  assert.ok(row.Resultado.startsWith('Anterior\n'))
  assert.equal(row.Resultado.split('\n').length,3)
  await app.run()
  assert.deepEqual(await readdir(dir),['Teste.md'])
  assert.deepEqual(calls.filter(([m])=>m==='PATCH').map(x=>x[1]),[403,200,200])
  console.log(calls.map(x=>x.join(' ')).join(' | '))
})
