import assert from 'node:assert/strict'
import {entry,limit,snapshot,search,defaults} from '../ui/journal-data.mjs'
const now=Date.now(),full={...defaults,mode:'full'}
const make=(cmd,out='',s=full)=>entry({cmd,out,code:0},'Mac','/src',s,now)
for(const cmd of [' echo hidden','ssh server','printenv','cat .env','echo token=private','history','security find-password'])assert.equal(make(cmd),null)
assert.equal(make('pwd','',{...defaults,mode:'off'}),null)
assert.equal(make('pwd','/etc',{...full,exclude:'test\nETC'}),null)
assert.equal(make('pwd','',{...full,exclude:'/SRC'}),null)
const one=make('ls','Alpha\nBeta'),two=entry({cmd:'du',ssh:true,code:1,out:'denied'},'demo','/opt',full,now-2000)
two.star=true
const rows=[one,two,make('pwd','/src',defaults),make('echo hi','hello',{...defaults,mode:'commands'})]
assert.deepEqual(search(rows,{query:'DEMO denied',star:true,result:'fail',dir:'opt'}),[two])
assert.deepEqual(search(rows,{host:'Mac',query:'beta',field:'out'}),[one])
assert.deepEqual(search(rows,{until:now}),[two])
assert.equal(search(rows,{since:now,result:'ok'}).length,3)
assert.equal(limit(rows,full,now+86400000*8).length,0)
assert.equal(limit(Array(1200).fill(one),full).length,1000)
assert.equal(make('echo hi','a'.repeat(25000)).out.length,16000)
assert.ok(!make('echo hi','api_key=redactedValue').out.includes('redactedValue'))
const db=snapshot(rows,full)
assert.equal(db.rows.length,3)
assert.equal(db.rows[2].out,'')
assert.equal(db.rows[1].out,'denied')
console.log('PASS command journal search, date ranges, status, exclusions, private commands, retention and storage modes')
