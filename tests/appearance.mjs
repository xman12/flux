import assert from 'node:assert/strict'
import {defaults,palette,presets,validate,settingsFor,terminalOptions,signal} from '../ui/appearance-data.mjs'
const actions=[{title:'Одна',key:'⌘P'},{title:'Другая',key:'⌥⌘['}]
const p=defaults(actions),local={...p,light:true,colors:palette('Бумага'),font:'Monaco',opacity:87,tone:'Ping',seconds:5}
const doc={version:1,global:p,spaces:[{name:'Работа',profile:local}]}
const round=validate(JSON.parse(JSON.stringify(doc)),actions)
assert.deepEqual(round,doc)
assert.equal(settingsFor(round,'Работа').opacity,87)
assert.equal(settingsFor(round,'Другое').opacity,100)
assert.equal(terminalOptions(local).theme.background,'#fbfcfe')
for(const name of Object.keys(presets))validate({...doc,global:{...p,colors:palette(name)}},actions)
for(const invalid of [{keys:['⌘T','⌘T']},{keys:['⌘Q','⌘Y']},{font:'x;script'},{size:99},{seconds:0},{tone:'external'},{colors:['#123456']},{opacity:12},{height:3}]){
  assert.throws(()=>validate({...doc,global:{...p,...invalid}},actions))
}
assert.equal(validate({...doc,global:{...p,apiKey:'private'}},actions).global.apiKey,undefined)
assert.deepEqual(signal(local,{time:4999,code:1}),{notify:false,tone:'Ping'})
assert.deepEqual(signal(local,{time:5000,code:0}),{notify:true,tone:''})
assert.deepEqual(signal({...local,notify:false},{time:9000,code:null}),{notify:false,tone:''})
console.log('PASS personalization JSON round trip, isolation, palettes, hotkey conflicts, notification threshold and error sound policy')
