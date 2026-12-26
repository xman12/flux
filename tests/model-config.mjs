import assert from 'node:assert/strict'
import {migrateConfig,resolveProfile,agentContext,contextFor,measure,formatStats,layoutUses} from '../ui/model-config.mjs'
import {readLayout,initialLayout} from '../ui/workspace.mjs'
const config=migrateConfig({index:1,profiles:[{base:'http://localhost/v1',model:'a'},{base:'https://test.example',model:'b'}]})
assert.equal(resolveProfile(config,null,'agent').model,'b')
const layout=initialLayout(),leaf=layout.spaces[0].groups[0].root
leaf.routes={auto:'legacy-0',agent:'missing'}
assert.equal(resolveProfile(config,leaf,'auto').model,'a')
assert.equal(resolveProfile(config,leaf,'agent').model,'')
assert.equal(layoutUses(readLayout(JSON.stringify(layout)),'legacy-0'),true)
const p={...config.profiles[0],budget:2000,inPrice:1,outPrice:3}
const history=Array.from({length:25},(_,i)=>[{...p,role:'user',content:'question '+i},{...p,role:'assistant',content:'reply '+i+' '+'x'.repeat(650)}]).flat()
history.push({...p,uid:'different',role:'user',content:'no-leak'},{...p,uid:'different',role:'assistant',content:'no-leak'})
const c=contextFor(history,p,'system','current')
assert.ok(c.context.used<=2000&&c.context.excluded>0&&c.context.recap)
assert.ok(!JSON.stringify(c.messages).includes('no-leak'))
assert.ok(c.messages.at(-2).content.startsWith('reply 24'))
assert.throws(()=>contextFor(history,p,'system','X'.repeat(2010)))
const round=[{role:'assistant',content:'',tool_calls:[{id:'a'}]},{role:'tool',content:'X'.repeat(1200)}]
const a=agentContext([{content:'s'},{content:'u'},...round,...round],p)
assert.equal(a.messages.length,4)
assert.equal(a.context.excluded,1)
assert.ok(formatStats([measure(p,{seconds:2,prompt_tokens:100,completion_tokens:200})]).includes('≈ $0.0007'))
assert.equal(measure(p,{seconds:1,cost:0}).cost,0)
assert.equal(measure(p,{seconds:1}).cost,null)
console.log('PASS profile migration, pane roles, history isolation, bounded context, agent rounds and pricing')
