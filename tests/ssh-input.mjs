import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import {observeSSHPrompt,sshDestination,sshHistory,sshWords} from '../ui/ssh-input.mjs'
import {observeManual} from '../ui/manual.mjs'
import {defaults,entry,snapshot} from '../ui/journal-data.mjs'
import {suggestions} from '../ui/completion.mjs'

const {Terminal}=createRequire(import.meta.url)('@xterm/xterm')
const term=new Terminal({allowProposedApi:true})
const prompt=observeSSHPrompt(term,()=>true)
const write=async text=>{
  await new Promise(resolve=>term.write(text,resolve))
  await delay(1)
}
const commands=[]
let dir='/home/a'
const manual=observeManual(term,{enabled:()=>true,directory:()=>dir,target:async()=>-42,
  complete:block=>commands.push(block),notify:()=>{}})
term.onData(text=>{prompt.raw(text);manual.input(text)})
await write('Password: ')
assert.equal(prompt.current(),'')
await write('\r\na@server:~$ ')
assert.equal(prompt.current(),'a@server:~$ ')
term.input('cd /srv/app\r',true)
assert.equal(prompt.current(),'')
dir='/srv/app'
await write('cd /srv/app\r\n\x1b]133;D;0\x07a@server:/srv/app$ \x1b]133;B\x07')
assert.equal(prompt.current(),'a@server:/srv/app$ ')
await delay(200)
assert.equal(commands[0].cmd,'cd /srv/app')
assert.equal(commands[0].dir,'/home/a')
term.input('docker compose ps\r',true)
await write('docker compose ps\r\noutput\r\n\x1b]133;D;0\x07a@server:/srv/app$ \x1b]133;B\x07')
await delay(200)
assert.equal(commands[1].dir,dir)
assert.equal(commands[1].cmd,'docker compose ps')
prompt.raw('\x1b[A')
assert.equal(prompt.current(),'')
await write('echo raw')
assert.equal(prompt.current(),'')
prompt.raw('\r')
await write('\r\n\x1b[?1049h\x1b[Ha@server:~$ ')
assert.equal(prompt.current(),'')
await write('\x1b[?1049l\r\n[sudo] password for a: ')
assert.equal(prompt.current(),'')
await write('\r\ncustom >> \x1b]133;B\x07')
assert.equal(prompt.current(),'custom >> ')
term.dispose()

const settings={...defaults,mode:'ssh'}
const rows=commands.map(c=>entry(c,'a@server',c.dir,settings))
rows[1].after=rows[0].id
const more=(cmd,d,host='a@server',code=0)=>entry({cmd,ssh:true,code},host,d,settings)
const persisted=JSON.parse(JSON.stringify(snapshot([
  more('docker logs x','/other'),more('docker logs x','/other'),more('docker stats',dir),
  more('docker ps',dir,'b@server'),more('docker broken',dir,'a@server',1),
  entry({cmd:'local'},'Mac',dir,settings),...rows
],settings)))
assert.ok(persisted.rows.every(r=>r.ssh&&!r.out))
const history=sshHistory(persisted.rows,'a@server',dir,'cd /srv/app')
assert.deepEqual(history,['docker compose ps','docker stats','docker logs x','cd /srv/app'])
assert.equal(suggestions('cd /s',5,history,sshWords('cd /s'),true)[0].tail,'rv/app')
assert.equal(suggestions('doc',3,history,sshWords('doc'),true)[0].tail,'ker compose ps')
assert.deepEqual(sshHistory(persisted.rows,'other',dir,''),[])
assert.deepEqual(sshHistory(persisted.rows,'SSH',dir,''),[])
assert.equal(sshDestination('ssh -p 2222 -i ~/.ssh/id user@db'),'user@db:2222')
assert.equal(sshDestination('ssh -l root example'),'root@example')
assert.equal(sshDestination('ssh -o HostName=foo demo'),'')
assert.equal(sshDestination('ssh demo uptime'),'')
assert.equal(more('export PASSWORD=test',dir),null)
console.log('PASS SSH prompt, visible echo, source directory, history after restart, transitions and host isolation')
