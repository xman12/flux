import {strict as assert} from 'node:assert'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {historyScript,parseHistory,serviceScript,uploadTransaction,snapshotScript,parseSnapshot,changeScript,parseChange,remoteScript,commandRule,normalizeFile,lineDiff,servicePolicy,planLines} from '../ui/admin.mjs'
const root=mkdtempSync('/private/tmp/flux-admin-')
const path=root+'/service.conf'
function run(text,remote){
  const r=spawnSync('/bin/sh',[],{input:remote?remoteScript(text):text,encoding:'utf8',timeout:4000})
  assert.equal(r.error,undefined)
  return {code:r.status,out:r.stdout,err:r.stderr}
}
try{
  assert.equal(commandRule('id',{readOnly:true}),'allow')
  assert.equal(commandRule('id; echo 1',{readOnly:true}),'deny')
  assert.equal(commandRule('systemctl restart demo',{auto:true}),'deny')
  assert.equal(commandRule('other',{auto:true,production:true}),'deny')
  assert.equal(commandRule('other',{auto:true}),'ask')
  assert.equal(commandRule('other',{service:{}}),'deny')
  assert.deepEqual(planLines('1. Test\n2. Verify'),['Test','Verify'])
  assert.deepEqual(lineDiff('a\nb','a\nc').map(r=>r[0]),[' ','-','+'])
  for(const name of ['../test','.ssh/key','.flux-backups/file','.env.local'])assert.throws(()=>normalizeFile(root,name))
  const transfer=await uploadTransaction('printf ok; #'+ 'x'.repeat(5000),async part=>run(part,false))
  assert.equal(transfer.out,'ok')
  assert.equal(transfer.code,0)
  const broken=await uploadTransaction('printf bad; #'+ 'x'.repeat(2000),async part=>run(part.replace(/printf %s '[^']+' >> data/,'printf %s YQ== >> data'),false))
  assert.notEqual(broken.code,0)
  assert.ok(!broken.out.includes('bad'))
  for(const remote of [false,true]){
    const get=file=>parseSnapshot(run(snapshotScript(root,file),remote))
    const change=(x)=>parseChange(run(changeScript(x),remote))
    const name=root+"/nested/odd 'name;$.txt"
    const created={id:randomUUID(),root,path:name,expected:get(name).digest,content:'Пример\n'}
    const hash=change(created)
    assert.equal(get(name).content,created.content)
    change({...created,id:randomUUID(),expected:hash,undo:{id:created.id,before:'missing'}})
    assert.ok(!existsSync(name))
    writeFileSync(path,'baseline\n')
    const before=get(path)
    const service=servicePolicy(root,{path,check:'! grep -q invalid service.conf',apply:'cp service.conf activated',health:'! grep -q broken activated'})
    const tx=content=>({id:randomUUID(),root,path,expected:before.digest,content,service})
    rmSync(root+'/activated',{force:true})
    assert.throws(()=>parseChange(run(serviceScript(root,{...service,check:'false'},before.digest),remote)),/Проверка/)
    assert.ok(!existsSync(root+'/activated'))
    assert.equal(parseChange(run(serviceScript(root,service,before.digest),remote)),before.digest)
    assert.equal(readFileSync(root+'/activated','utf8'),before.content)
    rmSync(root+'/activated')
    assert.throws(()=>change(tx('invalid')),/восстановлен/)
    assert.equal(get(path).content,before.content)
    assert.ok(!existsSync(root+'/activated'))
    assert.throws(()=>change(tx('broken')),/восстановлен/)
    assert.equal(readFileSync(root+'/activated','utf8'),before.content)
    const request=tx('good\n')
    const after=change(request)
    assert.equal(get(path).content,'good\n')
    assert.equal(readFileSync(root+'/.flux-backups/'+request.id+'/original','utf8'),before.content)
    const versions=parseHistory(run(historyScript(root,path),remote))
    assert.equal(versions.find(v=>v.id===request.id)?.digest,before.digest)
    assert.deepEqual(parseSnapshot(run(historyScript(root,path,request.id),remote)),before)
    assert.throws(()=>parseSnapshot(run(historyScript(root,name,request.id),remote)))
    assert.throws(()=>historyScript(root,path,'../escape'))
    assert.throws(()=>change(tx('conflict')),/изменился/)
    change({...tx(''),expected:after,undo:{id:request.id,before:before.digest}})
    assert.equal(get(path).content,before.content)
    assert.equal(readFileSync(root+'/activated','utf8'),before.content)
    symlinkSync(path,root+'/link'+remote)
    assert.throws(()=>get(root+'/link'+remote),/ссылка/)
  }
}finally{rmSync(root,{recursive:true,force:true})}
console.log('PASS admin policies, diff, snapshots, conflict, validate before apply, health rollback and manual restore in local and remote shells')
