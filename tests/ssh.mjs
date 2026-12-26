import {strict as assert} from 'node:assert'
import {destination,oscDirectory,promptDirectory,sshGroups} from '../ui/ssh.mjs'
import {initialLayout,readLayout} from '../ui/workspace.mjs'
const profiles=[{name:'Один',user:'root',host:'::1',group:'Dev',port:'2222'},{name:'Два',host:'demo',group:'Prod'}]
assert.equal(destination(profiles[0]),'root@[::1]:2222')
assert.equal(sshGroups(profiles,'prod').get('Prod')[0].name,'Два')
assert.equal(sshGroups(profiles,'ROOT').size,1)
assert.equal(oscDirectory('file://box/home/a%20b'),'/home/a b')
assert.equal(oscDirectory('file://box/tmp/%1B'),'')
assert.equal(promptDirectory('alice@server:~/deploy$ '),'~/deploy')
assert.equal(promptDirectory('root@host:/srv/www# '),'/srv/www')
assert.equal(promptDirectory('Password: '),'')
const data=initialLayout()
Object.assign(data.spaces[0].groups[0].root,{ssh:'demo',dir:'/server/path',password:'fake'})
assert.deepEqual(readLayout(JSON.stringify(data)).spaces[0].groups[0].root,{dir:'',mode:'blocks',ssh:'demo'})
console.log('PASS SSH groups, address display, prompt directory, OSC 7 and safe layout')
