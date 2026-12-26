import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {setup,overview,parseRepo,pin,inspect,change,history,branches,stashes,commitPreview,parseTree,remoteInfo,allowedFile} from '../ui/git-ops.mjs'
const temp=mkdtempSync('/private/tmp/flux-git-'),dir=temp+"/repo ' sample"
mkdirSync(dir)
const env={...process.env,HOME:temp,GIT_CONFIG_NOSYSTEM:'1',GIT_AUTHOR_NAME:'Flux Tests',GIT_COMMITTER_NAME:'Flux Tests',GIT_AUTHOR_EMAIL:'test@example.invalid',GIT_COMMITTER_EMAIL:'test@example.invalid'}
function shell(script,fail=false){
  const r=spawnSync('/bin/sh',['-s'],{input:'{\n'+script+'\n} </dev/null\n',encoding:'utf8',cwd:dir,env})
  assert.equal(r.status===0,!fail,r.stderr+' '+r.stdout+' '+script)
  return r.stdout
}
const run=(script,fail)=>shell(setup(dir)+script,fail)
const state=()=>parseRepo(run(overview))
const perform=(op,x,fail)=>{const r=state();return run(pin(r)+change(r,op,x),fail)}
const commit=message=>perform('commit',{message,tree:parseTree(run(commitPreview(state()))).tree})
const file="one ' [a] $(echo sample).txt"
const write=text=>writeFileSync(dir+'/'+file,text+'\n')
const stage=()=>perform('stage',{path:file})
try{
  shell('git init -q -b main && git init -q --bare ../origin.git && git remote add origin ../origin.git')
  assert.equal(state().head,'unborn')
  write('base')
  assert.equal(state().files[0].path,file)
  assert.match(run(inspect('new',file)),/base/)
  stage();assert.equal(state().files[0].staged,true)
  perform('unstage',{path:file});stage()
  commit("init ' ok")
  const old=state()
  perform('create',{name:'feature/ui'})
  run(pin(old)+overview,true)
  write('feature');stage();commit('feature')
  const feature=state().head
  assert.match(run(branches),/feature\/ui/)
  perform('switch',{name:'main'})
  write('main');stage()
  const plan=parseTree(run(commitPreview(state())))
  write('later');stage()
  perform('commit',{tree:plan.tree,message:'stale'},true)
  commit('main')
  perform('merge',{id:feature},true)
  assert.ok(state().merging&&state().files[0].conflict)
  assert.match(run(inspect('work',file)),/<<<<<<< HEAD/)
  perform('abort')
  perform('merge',{id:feature},true)
  write('resolved');stage();commit('resolve')
  assert.match(run(history),/resolve/)
  assert.match(run(inspect('log',feature)),/feature/)
  perform('delete',{name:'feature/ui'})
  write('temp')
  perform('stash',{message:'draft'})
  const [name,id]=run(stashes).split('\t')
  assert.match(run(inspect('stash',id)),/temp/)
  perform('apply',{name,id});perform('drop',{name,id})
  perform('stash',{message:'draft'})
  const [latest,newId]=run(stashes).split('\t')
  perform('pop',{name:latest,id:newId})
  stage();commit('recovered')
  const remote='origin'
  assert.match(run(remoteInfo(remote,true)),/origin.git/)
  perform('push',{remote})
  shell('git clone -q -b main ../origin.git ../other && cd ../other && echo remote >other.txt && git add other.txt && git commit -qm remote && git push -q')
  perform('fetch',{remote});perform('pull',{remote})
  assert.equal(readFileSync(dir+'/other.txt','utf8'),'remote\n')
  for(const path of ['../test','.git/config','.env','.flux-backups/1/original','/another'])assert.throws(()=>allowedFile(dir,path))
  for(const value of ['--force','../abc','test\nx'])assert.throws(()=>change(state(),'create',{name:value}))
  assert.throws(()=>change(state(),'push',{remote:'elsewhere'}))
  console.log('PASS real Git staging, diff, branch graph, conflict, abort, commit guards, stash and isolated push/fetch/pull')
}finally{rmSync(temp,{recursive:true,force:true})}
