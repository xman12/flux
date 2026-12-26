import {strict as assert} from 'node:assert'
import {execFileSync} from 'node:child_process'
import {remoteCommand,watchRemote,cancelFollow} from '../ui/remote.mjs'

for(const shell of ['/bin/sh','/bin/bash','/bin/zsh']){
  const cmd="printf '%s' 'one; $HOME'; sleep 0.1; printf 'two'; (exit 17)"
  const {line,token}=remoteCommand(cmd)
  const out=execFileSync(shell,['-c',line],{encoding:'utf8'})
  assert.equal(out,'\x1b]778;'+token+';begin\x07one; $HOMEtwo\x1b]778;'+token+';17\x07')
  const posix=remoteCommand(cmd,true)
  assert.ok(posix.line.startsWith("/bin/sh -c '"))
  const pout=execFileSync(shell,['-c',posix.line],{encoding:'utf8'})
  assert.equal(pout,'\x1b]778;'+posix.token+';begin\x07one; $HOMEtwo\x1b]778;'+posix.token+';17\x07')
}
let receive,results=[]
const t={term:{
  parser:{registerOscHandler:(id,handler)=>{assert.equal(id,778);receive=handler}},
  registerMarker:()=>({line:1,dispose(){}}),
  buffer:{normal:{baseY:0,cursorY:1,getLine:i=>({translateToString:()=>i?'only current':'private'})}}
}}
watchRemote(t,(_,f,block)=>results.push(block))
t.follow={token:'a',cmd:'first'}
receive('a;begin')
cancelFollow(t)
receive('a;0')
t.follow={token:'b',cmd:'second'}
receive('b;1')
receive('b;begin')
receive('a;0')
assert.equal(results.length,0)
receive('b;17')
receive('b;17')
assert.equal(results.length,1)
assert.equal(results[0].code,17)
assert.equal(results[0].out,'only current')
console.log('PASS sh/bash/zsh quoting, delays, failure codes, cancellation and duplicate markers')
