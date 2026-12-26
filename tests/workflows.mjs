import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {parameters,compile,planFor,nextTime,parseDraft,execute} from '../ui/workflows.mjs'
const source='echo {{label}}\necho {{label}}'
assert.deepEqual(parameters(source),['label'])
const literal="a'b; $(echo bad) *"
assert.equal(execFileSync('/bin/sh',['-c',compile(source,{label:literal})[0]],{encoding:'utf8'}),literal+'\n')
for(const x of ['echo "{{label}}"','echo {{label}}; true','{{label}}','echo {{bad key}}'])assert.throws(()=>compile(x,{label:'word'}))
for(const x of ['','-f','ab\ncd'])assert.throws(()=>compile(source,{label:x}))
assert.deepEqual(parseDraft(JSON.stringify({name:'Test',steps:['uname -a','uptime'],targets:['mac']})),{name:'Test',source:'uname -a\nuptime'})
assert.throws(()=>parseDraft('{"name":"a","steps":["uptime\\nfalse"]}'))
const item={timeout:30,source,targets:['mac','ssh:1'],cwd:'/private/tmp'}
const host={id:'1',host:'test',name:'test'}
assert.throws(()=>planFor(item,{label:'word'},[]))
assert.throws(()=>planFor(item,{label:'word'},[{...host,production:true}]))
const plan=planFor(item,{label:'word'},[host])
let calls=[],control={}
assert.equal(await execute(plan,control,async args=>{
  calls.push(args.dest)
  return {code:args.dest==='mac'?1:0,out:'ok'}
},()=>{}),'Ошибка')
assert.deepEqual(calls,['mac','ssh:1','ssh:1'])
assert.equal(await execute(plan,control,async()=>{control.stopped=true;return {code:0,out:''}},()=>{}),'Остановлено')
assert.equal(nextTime({kind:'once'},123),null)
assert.equal(nextTime({kind:'interval',next:100,minutes:1},121000),180100)
assert.throws(()=>nextTime({kind:'interval',next:0,minutes:0},111))
const now=+new Date(2026,1,1,13,0)
assert.equal(nextTime({kind:'daily',start:now},now+1200),+new Date(2026,1,2,13,0))
console.log('PASS workflow parameters, AI drafts, host policy, stop on error, cancellation and recurrence')
