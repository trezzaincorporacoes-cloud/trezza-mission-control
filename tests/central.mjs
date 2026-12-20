import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const src=readFileSync(new URL('../main.js',import.meta.url),'utf8')
const sha=s=>createHash('sha256').update(s).digest('hex')
class TFile{constructor(path,text){Object.assign(this,{path,text,stat:{size:text.length}})}}
const ticket=(Date.now()+60000)+'.'+'c'.repeat(64)
function fixture(desktop=false){
 const files=new Map(),store=new Map(),calls=[]
 const marker=sha('sample')
 const name='Teste.md',path='TREZZA Agentes/'+name
 const state={name,marker,operation:'test',state:'Em execução',revision:sha('original')}
 const f={store,files,calls,state,path,ready:false}
 const vault={getAbstractFileByPath:k=>files.get(k),createFolder:k=>files.set(k,{}),
   create:async(p,t)=>{assert.ok(!files.has(p));const file=new TFile(p,t);files.set(p,file);return file},
   read:async file=>file.text,process:async(file,fn)=>{file.text=fn(file.text)}}
 const sdk={Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{},TFile,Platform:{isIosApp:!desktop,isDesktopApp:desktop},
  requestUrl:async req=>{
   calls.push(req)
   if(f.transport)return f.transport(req)
   if(f.denied)return {status:401}
   if(req.method==='POST'){
     if(f.offline)throw Error('offline')
     state.state='Aguardando aprovação'
     state.revision=sha('saved')
   }
   return {status:200,json:{...state}}
  }}
 const mod={}
 Function('require','module','document',src)(()=>sdk,mod,{})
 f.start=()=>{
   const app=new mod.exports()
   app.app={vault,secretStorage:{getSecret:k=>store.get(k),setSecret:(k,v)=>store.set(k,v)},workspace:{onLayoutReady:cb=>{f.ready=cb}}}
   app.addCommand=()=>{};app.addSettingTab=tab=>{f.tab=tab}
   app.registerObsidianProtocolHandler=(name,fn)=>{if(name==='trezza-queue')f.queue=fn;else f.callback=fn}
   app.onload()
   return app
 }
 f.app=f.start()
 f.pair=async()=>{
   store.set('trezza-api-pending','d'.repeat(64))
   await f.callback({challenge:sha('d'.repeat(64)),ticket})
 }
 f.seed=()=>f.app.execute('sample',{name,op:'test'},'Pendente')
 return f
}
test('pareamento inválido não abre a nota nem consulta a rede',async()=>{
 const f=fixture()
 await f.callback({challenge:sha('x'),ticket})
 assert.equal(f.calls.length,0)
 assert.equal(f.files.size,0)
})
test('autorização recusada preserva cofre',async()=>{
 const f=fixture();f.denied=true
 await f.pair()
 assert.ok(!f.store.has('trezza-api-device'))
 assert.equal(f.files.size,0)
})
test('retoma após queda, sem recriar nota ou enviar texto',async()=>{
 const f=fixture();await f.seed()
 const original=f.files.get(f.path).text
 f.offline=true
 await f.pair()
 const updated=f.files.get(f.path).text
 assert.equal(f.files.size,3)
 assert.ok([...f.files.values()].some(x=>x.text===original))
 assert.match(updated,/^RETORNO: [A-F0-9]{8}$/m)
 f.offline=false
 await f.start().central()
 assert.equal(f.state.state,'Aguardando aprovação')
 await f.start().central()
 assert.equal(f.files.get(f.path).text,updated)
 const posts=f.calls.filter(x=>x.method==='POST')
 assert.equal(posts.length,2)
 assert.equal(posts[0].body,posts[1].body)
 assert.deepEqual(Object.keys(JSON.parse(posts[0].body)),['operation','code','revision'])
 assert.ok(f.calls.every(x=>x.url==='https://trezza-os.vercel.app/api/obsidian'))
})
test('não recria nota ausente ou desconhecida',async()=>{
 const f=fixture()
 await f.pair()
 assert.equal(f.files.size,0)
 f.files.set(f.path,new TFile(f.path,'privado'))
 await f.app.central()
 assert.equal(f.files.get(f.path).text,'privado')
 assert.ok(f.calls.every(x=>x.method==='GET'))
})
export {fixture}
test('mantém a autorização iniciada e só permite conferir depois do vínculo',async()=>{
 const f=fixture()
 const elements=[]
 const box={empty(){elements.length=0},createDiv(){return box},createEl(tag,attrs){
   const e={tag,createEl:box.createEl,textContent:attrs?.text,removeAttribute(k){delete this[k]}}
   elements.push(e)
   return e
 }}
 const pending='b'.repeat(64)
 f.store.set('trezza-api-pending',pending)
 f.tab.containerEl=box
 await f.tab.display()
 const link=elements.find(e=>e.tag==='a')
 const run=elements.find(e=>e.textContent==='Conferir retorno')
 assert.equal(link.href,'https://trezza-os.vercel.app/api/obsidian/pair#'+sha(pending))
 assert.equal(link.hidden,false)
 assert.equal(run.hidden,true)
 await f.app.central()
 assert.equal(f.calls.length,0)
 assert.equal(link.href,'https://trezza-os.vercel.app/api/obsidian/pair#'+sha(pending))
 assert.equal(run.hidden,true)
 await f.seed()
 await f.callback({ticket,challenge:sha(pending)})
 assert.equal(link.hidden,true)
 assert.equal(run.hidden,false)
 assert.equal(f.state.state,'Aguardando aprovação')
})
