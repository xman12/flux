import assert from 'node:assert/strict'
import {parseProfile,permission,output,catalogue,argObject} from '../ui/mcp-data.mjs'
import {runAgent} from '../ui/agent.mjs'
const t={name:'echo',description:'Test',signature:'abc',inputSchema:{type:'object'}}
const s={id:'host-1',scope:'A',name:'Test',grants:[{name:'echo',signature:'abc',mode:'agent'}]}
const sessions=new Map([[s.id,{session:'abc',tools:[t]}]])
assert.equal(permission(s,{...t,signature:'changed'}),'off')
assert.equal(catalogue([s],sessions,'B').tools.length,0)
assert.equal(catalogue([s],new Map(),'A').tools.length,0)
assert.equal(catalogue([{...s,grants:[]}],sessions,'A').tools.length,0)
assert.throws(()=>parseProfile({address:'node',args:[],transport:'stdio',name:'test'}))
assert.throws(()=>parseProfile({address:'https://demo:pass@host/mcp',transport:'http',name:'test'}))
assert.throws(()=>argObject('[]'))
assert.throws(()=>argObject('{'))
assert.ok(!output({content:[{type:'text',text:'api_key=fixture'}]}).content.includes('fixture'))
assert.ok(output({isError:true,content:[]}).error)
const {tools,map}=catalogue([s],sessions,'A')
let called=0
const result=await runAgent('check',{tools,exec:{mcp:(name,raw)=>{
  assert.equal(map.get(name).t,t)
  assert.deepEqual(argObject(raw),{value:1})
  called++;return {content:'ok'}
}},chat:async msgs=>msgs.length===2?{tool_calls:[{name:tools[0].function.name,id:'1',arguments:'{"value":1}'}]}:JSON.parse(msgs.at(-1).content).content})
assert.equal(result.answer,'ok');assert.equal(called,1)
console.log('PASS MCP profiles, workspace isolation, signature invalidation, argument checks, redaction and agent dispatch')
