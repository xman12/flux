import assert from 'node:assert/strict'
import {group,space,initialLayout,leaves,splitPane,removePane,minimum,ratioFor,readLayout} from '../ui/workspace.mjs'
const layout=initialLayout(),s=layout.spaces[0],g=s.groups[0],left=g.root
left.dir="/tmp/folder 'with spaces'"
const right=splitPane(g,left,'x')
right.mode='classic'
const below=splitPane(g,right,'y')
assert.deepEqual(leaves(g.root),[left,right,below])
assert.equal(g.focus,2)
assert.equal(below.dir,left.dir)
assert.deepEqual(minimum(g.root),[476,326])
assert.equal(ratioFor(g.root,1000,500),.5)
assert.ok(ratioFor(g.root,1000,0)>.2)
g.root.ratio=.37
s.groups.push(group('/tmp'))
layout.spaces.push(space('Серверы'))
layout.current=1
const raw=JSON.stringify(layout)
assert.deepEqual(readLayout(raw),layout)
assert.ok(removePane(g,right))
assert.equal(g.focus,1)
assert.equal(g.root.b,below)
assert.ok(removePane(g,left))
assert.equal(g.root,below)
assert.equal(removePane(g,below),false)
below.command='never restore'
below.dir='relative'
assert.deepEqual(readLayout(JSON.stringify(layout)).spaces[0].groups[0].root,{mode:'classic',dir:''})
assert.throws(()=>readLayout('{"version":1,"spaces":[]}'))
assert.throws(()=>readLayout('invalid'))
console.log('PASS workspace split tree, focus, sizes, safe layout roundtrip and collapse')
