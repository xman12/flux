import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,mkdirSync,symlinkSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {manifest,rootOf,readBatch,readSources,pathsFor,pack,rank,compose,tokens,serverKey,chunksOf} from '../ui/knowledge.mjs'
const root=mkdtempSync('/private/tmp/flux-index-')
function run(s){
  return execFileSync('/bin/sh',['-s'],{input:'{\n'+s+'\n} </dev/null\n',encoding:'utf8',cwd:root})
}
try{
  const path="src/file ' x.js"
  mkdirSync(root+'/src');mkdirSync(root+'/node_modules')
  const write=(f,v)=>writeFileSync(root+'/'+f,v)
  write(path,'function buildWidget() {}\nconst api_key = "private-fixture"')
  write('large.js','x'.repeat(140000))
  write('secret.json','private-fixture')
  write('.env.local','secret')
  write('node_modules/a.js','forbidden')
  write('binary.js','\x00')
  symlinkSync(root+'/'+path,root+'/link.js')
  const paths=pathsFor(run(manifest(root)))
  assert.deepEqual(paths,['binary.js','large.js',path])
  const files=readSources(run(readBatch(root,paths)),paths)
  assert.equal(files.length,1)
  assert.ok(!files[0].text.includes('private-fixture'))
  const chunks=chunksOf(files[0])
  assert.equal(rank(chunks,'widget')[0].path,path)
  const vectors=[{...chunks[0],vector:pack([1,0])},{path:'other.md',line:1,text:'chat',vector:pack([0,1])}]
  assert.equal(rank(vectors,'беседа',[0,1])[0].path,'other.md')
  assert.throws(()=>rank(vectors,'x',[1]))
  assert.throws(()=>pack([0,0]))
  const composed=compose({rules:'Russian',notes:[{title:'note',text:'demo'}],hits:vectors,pinned:chunks,budget:512})
  assert.ok(tokens(composed)<=512)
  assert.equal(composed.split('buildWidget').length,2)
  assert.ok(composed.includes('Russian')&&composed.includes('demo'))
  const summary=compose({notes:[],hits:[],pinned:[],overview:chunks,budget:512})
  assert.ok(summary.includes('buildWidget')&&summary.includes(path)&&tokens(summary)<=512)
  assert.ok(!compose({notes:[],hits:[],pinned:[],budget:512}).includes(path))
  assert.throws(()=>readBatch(root,['../bad.js']))
  assert.throws(()=>rootOf('/'))
  assert.throws(()=>rootOf('/srv/../etc'))
  assert.notEqual(serverKey({id:'s',host:'a'}),serverKey({id:'s',host:'b'}))
  write('.gitignore','binary.js\nlarge.js\n')
  run('git init -q')
  assert.deepEqual(pathsFor(run(manifest(root))),['link.js',path])
  assert.equal(readSources(run(readBatch(root,['link.js'])),['link.js']).length,0)
  console.log('PASS project scan, paths, gitignore, secrets, lexical and vector ranking, isolation and context budget')
}finally{rmSync(root,{recursive:true,force:true})}
