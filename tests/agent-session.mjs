import assert from 'node:assert/strict'
import {commandWait,chatHistory,needsPreview,resetTask} from '../ui/agent-session.mjs'
import {scopedRemotePath} from '../ui/agent-remote.mjs'
const t={running:{cmd:'slow'},agentRunning:true,agentAuto:true}
await assert.rejects(commandWait(t,'slow',()=>{},5),/время/)
assert.equal(t.agentWait,null)
assert.equal(t.interrupt,t.running)
assert.ok(t.agentAbort)
resetTask(t)
assert.equal(t.agentAuto,false)
await assert.rejects(commandWait(t,'x',()=>Promise.reject(Error('closed'))),/closed/)
assert.equal(await commandWait(t,'x',()=>t.agentWait.resolve(5)),5)
const p={base:'http://192.168.31.106:8888/v1',model:'test'}
assert.ok(needsPreview(p.base))
assert.ok(!needsPreview('http://127.0.0.1:8080/v1'))
assert.deepEqual(chatHistory([{...p,role:'user',content:'x'},{...p,role:'agent'},{...p,role:'assistant',content:'y'},{...p,model:'other',role:'user',content:'z'}],p),[{role:'user',content:'x'},{role:'assistant',content:'y'}])
for(const path of ['../other','/project2','/etc/passwd','.env.local','.ssh/id_rsa','key.pem'])assert.throws(()=>scopedRemotePath('/project',path))
assert.equal(scopedRemotePath('/project','src/file'),'/project/src/file')
console.log('PASS agent session timeout, task scope, provider preview and history')
