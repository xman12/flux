import assert from 'node:assert/strict'
import {allowed,permit,enqueue,appendChat} from '../ui/stability.mjs'
import {initialLayout,readLayout,space} from '../ui/workspace.mjs'
import {redact} from '../ui/redact.mjs'
import {readOutput} from '../ui/remote.mjs'

const p={uid:'a',base:'http://127.0.0.1:8080/v1',model:'test'}
const layout=initialLayout(),s=layout.spaces[0]
for(const kind of ['live','mac','ssh'])assert.equal(allowed(s,p,kind),false)
permit(s,p,'mac',true)
const saved=readLayout(JSON.stringify(layout)).spaces[0]
assert.ok(allowed(saved,p,'mac'))
for(const kind of ['live','ssh'])assert.ok(!allowed(saved,p,kind))
for(const change of [{uid:'b'},{base:'https://example.com/v1'},{model:'other'}])assert.ok(!allowed(saved,{...p,...change},'mac'))
assert.ok(!allowed(space('Other'),p,'mac'))
permit(saved,p,'mac',false)
assert.ok(!allowed(saved,p,'mac'))
console.log('PASS independent workspace grants, restart, route changes and opt-out')
const t={queue:[],skipped:0,chat:[]}
for(let i=0;i<50;i++)assert.equal(enqueue(t,i),i<32)
assert.deepEqual(t.queue,Array.from({length:32},(_,i)=>i))
assert.equal(t.skipped,18)
for(let i=0;i<210;i++)appendChat(t,{content:String(i)})
assert.equal(t.chat.length,200)
assert.ok(t.trimmed)
for(let i=0;i<3;i++)appendChat(t,{content:'x'.repeat(800000)})
assert.equal(t.chat.length,2)
console.log('PASS bounded FIFO, skip count and chat limits')
const b={baseY:12000,cursorY:1,getLine:i=>({translateToString:()=>i===12001?'END':String(i)})}
const term={buffer:{normal:b,active:{type:'normal'}}}
assert.match(readOutput(term,{isDisposed:true}),/^… начало пропущено.*[\s\S]*END$/)
b.baseY=0
assert.equal(readOutput(term,{isDisposed:true}),'')
assert.equal(readOutput(term,{line:1}),'1')
for(const x of ['AAA_API_TOKEN=abc','some-password: abc','apiKey=abc','https://user:abc@example.org','cookie=abc'])assert.ok(!redact(x).includes('abc'))
console.log('PASS overflow tail, cleared buffer isolation and masked credentials')
