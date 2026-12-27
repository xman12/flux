import {strict as assert} from 'node:assert'
import {setTimeout as delay} from 'node:timers/promises'
import {observeManual} from '../ui/manual.mjs'

const csi={}
let marker,feed,parsed,osc,bufferChange,lines=[],pid=-42
const results=[]
const b={type:'normal',baseY:0,get cursorY(){return lines.length-1},get cursorX(){return lines.at(-1).length},
  getLine:i=>({translateToString:trim=>trim?lines[i].trimEnd():lines[i]})}
const term={
  modes:{bracketedPasteMode:false},
  buffer:{normal:b,active:b,onBufferChange:handler=>bufferChange=handler},
  registerMarker:()=>marker={line:b.cursorY,dispose(){}},
  onLineFeed:handler=>feed=handler,
  parser:{registerCsiHandler:({final},fn)=>csi[final]=fn,registerOscHandler:(n,handler)=>{assert.equal(n,133);osc=handler}},
  onWriteParsed:handler=>parsed=handler
}
const manual=observeManual(term,{enabled:()=>true,target:async()=>pid,complete:block=>results.push(block),notify:()=>{}})
function submit(prompt){
  manual.reset()
  lines=[prompt]
  manual.input('raw text must never be recorded')
  manual.input('\r')
}
submit('Password: ')
assert.equal(manual.waiting,false)
submit('user@host:~$ ')
lines=['user@host:~$ sudo ls','[sudo] password for user: ']
parsed()
assert.equal(manual.waiting,false)
submit('# ')
bufferChange()
assert.equal(manual.waiting,false)
submit('user@host:~$ ')
lines=['user@host:~$ download','90%']
parsed()
await delay(430)
assert.equal(results.length,0)
lines.push('done','user@host:~$ ')
parsed()
manual.input('p')
await delay(0)
assert.equal(results[0].cmd,'download')
assert.equal(results[0].out,'90%\ndone')
assert.equal(results[0].code,null)
submit('user@host:~$ ')
lines=['user@host:~$ printf hello','hellouser@host:~$ ']
parsed()
manual.input('x')
await delay(0)
assert.equal(results[1].out,'hello')
submit('user@host:~$ ')
lines=['user@host:~$ whoami','admin','user@host:~$ ']
pid=-43
parsed()
manual.input('x')
await delay(0)
assert.equal(results.length,2)
manual.reset()
lines=['custom → ']
osc('B')
manual.input('false\r')
lines=['custom → false','custom → ']
osc('D;1')
osc('B')
parsed()
await delay(430)
assert.equal(results[2].code,1)
assert.equal(results[2].out,'')
console.log('PASS prompt detection, hidden input, progress, process changes and OSC 133')
submit('dynamic 12:45 ⎇ main ')
lines=['❯ echo ready','ready','dynamic 12:46 ⎇ main ']
csi.l([2004])
manual.input('\x1b[?1;2c')
manual.input('\x1b]11;rgb:ffff/ffff/ffff\x07')
csi.h([2004])
parsed()
await delay(220)
assert.equal(results[3].cmd,'echo ready')
assert.equal(results[3].out,'ready')
submit('custom shell ')
lines=['custom shell whoami','alice','custom shell ']
parsed()
await delay(420)
assert.equal(results[4].cmd,'whoami')
assert.equal(results[4].out,'alice')
submit('alice@box:~$ ')
lines=['alice@box:~$ sleep 3','alice@box:~$ ']
parsed()
manual.reset()
await delay(420)
assert.equal(results.length,5)
console.log('PASS prompt redraw, terminal replies, plain prompts and cancelled wait')
submit('alice@box:~$ ')
lines=['alice@box:~$ seq 1 15000','1']
feed()
marker.isDisposed=true
marker.line=-1
b.baseY=12000
lines=['15000','alice@box:~$ ']
b.getLine=i=>({translateToString:()=>lines[i-b.baseY]??'more'})
parsed()
await delay(420)
assert.equal(results.at(-1).cmd,'seq 1 15000')
assert.match(results.at(-1).out,/начало пропущено[\s\S]*15000$/)
console.log('PASS visible SSH echo and output tail after scrollback eviction')
