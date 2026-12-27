import {performance} from 'node:perf_hooks'
import {rank,pack} from '../../ui/knowledge.mjs'
import {entry,limit,search,snapshot,defaults} from '../../ui/journal-data.mjs'
import {contextFor,makeProfile} from '../../ui/model-config.mjs'
import assert from 'node:assert/strict'
console.log('Node',process.version)
function measure(name,runs,fn){
  fn()
  const ms=[]
  for(let n=0;n<runs;n++){
    const start=performance.now()
    fn()
    ms.push(performance.now()-start)
  }
  ms.sort((a,b)=>a-b)
  console.log(name,{runs,medianMs:+ms[Math.floor(runs/2)].toFixed(2),p95Ms:+ms[Math.ceil(runs*.95)-1].toFixed(2)})
}
const preset={...defaults,mode:'full'}
const rows=limit(Array.from({length:1000},(_,i)=>entry({cmd:'echo '+i,out:'0123456789'.repeat(400),code:0},'Mac','/src',preset)),preset)
assert.equal(rows.length,1000)
console.log('journalBytes',Buffer.byteLength(JSON.stringify(snapshot(rows,preset))))
measure('journalQuery',30,()=>assert.equal(search(rows,{query:'echo 452'}).length,1))
measure('journalFullJSON',30,()=>JSON.stringify(snapshot(rows,preset)))
const vec=Array.from({length:768},(_,i)=>Math.cos(i)),vector=pack(vec)
const chunks=Array.from({length:2400},(_,i)=>({path:'src/f'+i+'.js',line:1,text:'function getItem(id) { return records.get(id) }\n'.repeat(31),vector}))
console.log('projectBytes',chunks.length*chunks[0].text.length)
for(const n of [100,2400]){
  const list=chunks.slice(0,n)
  measure('wordRank'+n,20,()=>rank(list,'get item'))
  measure('hybridRank'+n,20,()=>rank(list,'get item',vec))
}
const p=makeProfile('audit')
const chat=Array.from({length:2000},(_,i)=>({...p,role:i%2?'assistant':'user',content:'abc'.repeat(300)}))
measure('contextFor1000pairs',50,()=>contextFor(chat,p,'system','ask'))
for(const n of [1000,2000,4000,8000]){
  const out='0'.repeat(n)
  measure('singleJournalEntry'+n,7,()=>entry({cmd:'printf',out,code:0},'Mac','/src',defaults))
}
