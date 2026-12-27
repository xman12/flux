import assert from 'node:assert/strict'
import {suggestions} from '../ui/completion.mjs'

const suggest=(text,words=[],hist=[])=>suggestions(text,text.length,hist,{
  start:text.lastIndexOf(' ')+1,words
},true)
const labels=items=>items.map(item=>item.label)
assert.deepEqual(labels(suggest('git sta', ['status','stage'],['git status','git status'])),['git status','stash','stage'])
assert.deepEqual(labels(suggest('pwd && sudo docker compose bu')),['build'])
assert.equal(suggest('git log --on')[0].tail,'eline')
assert.equal(suggest('cat ~/a',['~/a b/'])[0].word,'~/a\\ b/')
assert.equal(suggest('cat my',['my file;$a'])[0].word,'my\\ file\\;\\$a')
assert.deepEqual(suggest('cat x',['x\ny']),[])
assert.deepEqual(suggest('git',['git','git-shell']),[])
assert.equal(suggest('cd ',['dir/'])[0].tail,'dir/')
console.log('PASS completion ranking, flags, paths and deduplication')
