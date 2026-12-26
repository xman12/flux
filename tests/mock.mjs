import http from 'node:http'
import {startSSH} from './openssh.mjs'
import {randomBytes} from 'node:crypto'
const user='test-'+randomBytes(12).toString('hex')
const sshPort=await startSSH(user)
let step=0,loads=0
const server=http.createServer(async(req,res)=>{
  if(req.url==='/v1/models?after=gamma'){
    res.end(JSON.stringify({data:['alpha','beta','beta'].map(id=>({id}))}))
    return
  }
  if(req.url==='/v1/models'){
    const ids=loads++===0?['gamma']:['only']
    res.end(JSON.stringify({has_more:loads===1,data:ids.map(id=>({id}))}))
    return
  }
  let data=''
  for await(const part of req)data+=part
  const body=JSON.parse(data)
  const prompt=body.messages.at(-1).content
  if(body.messages.some(m=>!['assistant','user','system','tool'].includes(m.role)||(!m.tool_calls&&typeof m.content!=='string'))){
    res.writeHead(400);res.end('bad history');return
  }
  if(!body.tools&&prompt.includes('локальном zsh на Mac')&&prompt.includes('flux-local-check')&&body.messages.some(m=>m.content==='agent-done')){
    res.end(JSON.stringify({choices:[{message:{content:'local-auto-ok'}}]}));return
  }
  if(body.tools&&/^(disconnect-check|cancel-check)/.test(body.messages[1].content)){
    const command=body.messages[1].content.startsWith('cancel')?'sleep 20':'echo unexpected-after-ssh'
    res.end(JSON.stringify({choices:[{message:{content:'',tool_calls:[
      {id:'check',type:'function',function:{name:'run_command',arguments:JSON.stringify({command})}}
    ]}}]}))
    return
  }
  if(body.tools&&body.messages.some(m=>m.role==='user'&&String(m.content).includes('агент-ssh'))){
    if(!body.messages[0].content.includes('по SSH (Darwin')){res.writeHead(400);res.end('bad OS');return}
    const hasTool=body.messages.some(m=>m.role==='tool')
    if(!hasTool){
      res.end(JSON.stringify({choices:[{message:{content:'',tool_calls:[
        {id:'ssh-1',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:process.cwd()+'/dist/test-home/agent-ssh.txt',content:'agent-ssh-created\n'})}},
        {id:'ssh-2',type:'function',function:{name:'run_command',arguments:JSON.stringify({command:'printf "agent-ssh-run\\n"'})}}
      ]}}]}))
    }else{
      res.end(JSON.stringify({choices:[{message:{content:'agent-ssh-done'}}]}))
    }
    return
  }
  if(body.tools&&body.messages.some(m=>m.role==='user'&&String(m.content).includes('агент-тест')&&m.content.includes('test-attachment'))){
    const hasTool=body.messages.some(m=>m.role==='tool')
    if(!hasTool){
      res.end(JSON.stringify({choices:[{message:{content:'',tool_calls:[
        {id:'call-1',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:process.cwd()+'/dist/test-home/agent-created.txt',content:'agent-created\n'})}},
        {id:'call-2',type:'function',function:{name:'run_command',arguments:JSON.stringify({command:'printf "agent-run\\n"'})}}
      ]}}]}))
    }else{
      res.end(JSON.stringify({choices:[{message:{content:'agent-done'}}]}))
    }
    return
  }
  if(step>=6){
    const value=step===6?'ssh-first':'ssh-second'
    if(!prompt.includes('echo '+value+'\n'+value)||!prompt.includes('вручную')||prompt.includes('hidden-login')){
      res.writeHead(400);res.end('bad real SSH context');return
    }
    step++
    res.end(JSON.stringify({choices:[{message:{content:'checked '+value}}]}))
    return
  }
  const expected=['flux-42','agent-74','без контекста','agent-74','slow-finish','second-response'][step]
  if(step>=4&&(!prompt.includes(step===4?'check-one':'check-two')||!prompt.includes('вручную')||/hidden-login|Код выхода|manual@server|should-not-send/.test(prompt)||(step===5&&prompt.includes('slow-finish')))){
    res.writeHead(400);res.end('bad manual context');return
  }
  if(step===3&&(!prompt.includes('SSH')||!prompt.includes('Код выхода: 0')||/after-marker|flux-42|778;|fixture-ok/.test(prompt))){
    res.writeHead(400);res.end('bad SSH context');return
  }
  if(req.url!='/v1/chat/completions'||!expected||!prompt.includes(expected)||prompt.includes('secret_value')||(step===2&&prompt.includes('Экран терминала'))){
    res.writeHead(400);res.end('bad context');return
  }
  const content=['```sh\nprintf "agent-%d\\n" 74\n```','result checked','without context','SSH result checked','first manual checked','second manual checked'][step++]
  if(step===5)await new Promise(r=>setTimeout(r,1500))
  res.end(JSON.stringify({choices:[{message:{content}}]}))
})
server.listen(0,'127.0.0.1',()=>console.log(server.address().port,sshPort,user))
