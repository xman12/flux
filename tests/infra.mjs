import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,symlinkSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {command,inventory,rows,configPath,readCron,writeCron,recommendations} from '../ui/infra-ops.mjs'
import {backupScript,changeScript,historyScript,parseChange,parseSnapshot,parseHistory,snapshotScript} from '../ui/admin.mjs'
const unit={name:'web.service',state:'failed'}
const ctr={name:'api',id:'aabbccddeeff',status:'Up (unhealthy)'}
assert.equal(command('services','restart',unit),'systemctl restart web.service')
assert.equal(command('docker','stop',ctr),'docker stop aabbccddeeff')
assert.equal(recommendations({units:[unit],containers:[ctr]}).length,2)
assert.equal(recommendations({units:[{...unit,name:'evil;bad.service'}]}).length,0)
assert.match(command('compose','up -d',{name:'web',file:'/srv/one.yml,/srv/two.yml'}),/config --quiet && docker compose/)
assert.equal(rows('services','web.service loaded failed failed test')[0].bad,true)
assert.equal(rows('docker','CTR aabbccddeeff api running Up 1 day')[0].name,'api')
assert.equal(rows('compose','[{"Name":"demo","Status":"running","ConfigFiles":"/home/app.yaml"}]')[0].file,'/home/app.yaml')
const processRow=rows('processes','199 test 1.2 0.1 Sun Dec  8 13:15:12 2024 test')[0]
assert.equal(processRow.ram,0.1)
assert.match(command('processes','TERM',processRow),/lstart=.*kill -TERM 199/)
assert.match(command('packages','install',{manager:'apt',name:'curl'}),/apt-get/)
assert.match(command('packages','upgrade',{manager:'dnf'}),/dnf/)
assert.match(command('groups','add',{name:'developers',member:'ops',id:'1004'}),/gpasswd -a ops developers/)
assert.match(command('users','delete',{name:'ops',id:'1001'}),/userdel ops$/)
for(const [key,verb,row] of [['users','delete',{name:'root',id:'0'}],['users','delete',{name:'sys',id:'4'}],['docker','stop',{id:'-f'}],['compose','stop',{name:'a',file:'-f bad'}],['services','reload',{name:'x;z.service'}],['processes','TERM',{...processRow,pid:'1'}],['packages','install',{manager:'apt',name:'--help'}],['groups','add',{name:'ops',member:'a b',id:'1001'}]])assert.throws(()=>command(key,verb,row))
for(const path of ['/etc/../shadow','/etc/.ssh/key','/etc/private.key'])assert.throws(()=>configPath(path))
for(const text of Object.values(inventory))assert.equal(spawnSync('/bin/sh',['-n'],{input:text}).status,0)
const root=mkdtempSync('/private/tmp/flux-infra-')
try{
  const path=root+'/service.conf'
  const fake=`crontab(){
    if test "$1" = -l; then
      if test -f table; then cat table; else echo 'no crontab for example' >&2; return 1; fi
    else cp "$1" table; fi
}
sha256sum(){ shasum -a 256; }
`
  function run(script){
    const r=spawnSync('/bin/sh',['-s'],{input:fake+'{\n'+script+'\n} </dev/null\n',encoding:'utf8',cwd:root,env:{...process.env,HOME:root}})
    return {code:r.status,out:r.stdout+r.stderr}
  }
  assert.equal(parseSnapshot(run(readCron)).digest,'missing')
  const cron='0 3 * * * /opt/check\n'
  assert.equal(run(writeCron('missing',cron)).code,0)
  const before=parseSnapshot(run(readCron))
  assert.equal(before.content,cron)
  assert.notEqual(run(writeCron('missing','other\n')).code,0)
  const reply=run(writeCron(before.digest,'# disabled\n'))
  assert.equal(reply.code,0)
  assert.equal(readFileSync(reply.out.trim().split(': ')[1],'utf8'),cron)
  writeFileSync(path,'original\n')
  const id=randomUUID(),digest=parseChange(run(backupScript(root,path,id)))
  const list=parseHistory(run(historyScript(root,path)))
  assert.equal(list[0].digest,digest)
  writeFileSync(path,'changed\n')
  const expected=parseSnapshot(run(snapshotScript(root,path))).digest
  const script=changeScript({root,path,id:randomUUID(),expected,undo:{id,before:digest}})
  assert.equal(parseChange(run(script)),digest)
  assert.equal(readFileSync(path,'utf8'),'original\n')
  assert.throws(()=>parseChange(run(script)))
  symlinkSync(path,root+'/link')
  assert.throws(()=>parseChange(run(backupScript(root,root+'/link',randomUUID()))))
  console.log('PASS infrastructure command rules, process identity, simulated cron, conflict and verified config restore')
}finally{rmSync(root,{recursive:true,force:true})}
