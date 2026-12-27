import {rpc} from './mcp-fixture.mjs'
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
  if(req.url==='/flux-release'){
    const name='Flux-99.0.0-4-'+(process.arch==='arm64'?'arm64':'x86_64')+'.dmg'
    res.end(JSON.stringify({tag_name:'v99.0.0',draft:false,prerelease:false,body:'Тестовый выпуск для проверки центра обновлений.',assets:[{name,browser_download_url:'https://github.com/xman12/flux/releases/download/v99.0.0/'+name}]}))
    return
  }
  if(req.url==='/mcp'){
    if(req.method==='DELETE'){res.writeHead(204);res.end();return}
    const m=JSON.parse(data)
    if(m.method!=='initialize'&&(req.headers['mcp-session-id']!=='test-session'||req.headers['mcp-protocol-version']!=='2025-11-25')){
      res.writeHead(400);res.end();return
    }
    const message=rpc(m)
    if(!message){res.writeHead(202);res.end();return}
    if(m.method==='initialize'){
      res.writeHead(200,{'Content-Type':'application/json','Mcp-Session-Id':'test-session'})
      res.end(JSON.stringify(message));return
    }
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    res.end(': event\r\n\r\ndata: '+JSON.stringify(message)+'\r\n\r\n');return
  }
  const body=JSON.parse(data)
  if(body.tools&&body.messages[1]?.content.includes('mcp-agent-case')){
    const fn=body.tools.find(t=>t.function.name.startsWith('mcp_'))
    const message=body.messages.some(m=>m.role==='tool')?{content:body.messages.at(-1).content.includes('fixture-answer-agent')?'mcp-agent-ok':'mcp-bad-result'}:
      fn?{content:'',tool_calls:[{id:'mcp-once',type:'function',function:{name:fn.function.name,arguments:'{"text":"agent"}'}}]}:{content:'mcp-missing'}
    res.end(JSON.stringify({choices:[{message}]}));return
  }
  if(req.url==='/v1/embeddings'&&body.model==='local-vector'){
    res.end(JSON.stringify({data:body.input.map((x,index)=>({index,embedding:[0.5,0.12]})).reverse(),usage:{total_tokens:12}}));return
  }
  if(body.messages[0]?.content?.startsWith('Ты помогаешь разобраться в проекте')){
    const valid=['combined','always-explain','prefer-queue','explain-project'].every(x=>body.messages.at(-1).content.includes(x))
    res.end(JSON.stringify({choices:[{message:{content:valid?'project-memory-ok':'bad-memory'}}]}));return
  }
  if(body.messages[0]?.content?.startsWith('Составь сообщение коммита')){
    res.end(JSON.stringify({choices:[{message:{content:body.messages.at(-1).content.includes('combined')?'Merge combined config':'wrong input'}}]}));return
  }
  if(body.messages[0]?.content?.startsWith('Редактируй фрагмент файла')&&body.messages.at(-1).content.includes('<<<<<<<')){
    res.end(JSON.stringify({choices:[{message:{content:'combined\n'}}]}));return
  }
  if(body.messages[0]?.content?.startsWith('Ты помогаешь администрировать Linux')){
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({analysis:'infra-ai-ok',action:0,command:'ignored'})}}]}));return
  }
  if(body.messages[0]?.content?.startsWith('Разбери состояние Linux')){
    const valid=body.messages.at(-1).content.includes('monitor-line-2')&&!data.includes('sensitive-fixture')
    res.end(JSON.stringify({choices:[{message:{content:valid?'monitor-ai-ok':'monitor-ai-failed'}}]}));return
  }
  if(body.messages[0]?.content?.startsWith('Создай сценарий Flux')){
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({name:'Пример',steps:['echo {{word}}']})}}]}));return
  }
  if(body.messages[0]?.content?.startsWith('Редактируй фрагмент файла')){
    res.end(JSON.stringify({choices:[{message:{content:'print(2)'}}]}));return
  }
  const prompt=body.messages.at(-1).content
  if(body.messages.some(m=>!['assistant','user','system','tool'].includes(m.role)||(!m.tool_calls&&typeof m.content!=='string'))){
    res.writeHead(400);res.end('bad history');return
  }
  if(body.messages[0]?.content?.startsWith('Составь короткий план администрирования')){
    res.end(JSON.stringify({choices:[{message:{content:'1. Осмотреть проект\n2. Выполнить задачу\n3. Проверить результат'}}]}));return
  }
  if(body.tools&&body.messages[1]?.content?.includes('admin-change')){
    if(body.messages.some(m=>m.role==='tool')){
      const result=JSON.parse(prompt)
      res.end(JSON.stringify({choices:[{message:{content:result.serviceChecked?'admin-verified':'admin-failed'}}]}));return
    }
    res.end(JSON.stringify({choices:[{message:{content:'',tool_calls:[
      {id:'change',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'flux-service-test.conf',content:'mode=new\n'})}}
    ]}}]}))
    return
  }
  if(body.model==='stream-demo'){
    if(!body.stream||!body.stream_options?.include_usage||body.messages.some(m=>m.content?.includes('pane-unique')&&m.role==='assistant')){
      res.writeHead(400);res.end('bad model request');return
    }
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'})
    const event=object=>res.write('data: '+JSON.stringify(object)+'\n\n')
    const delta=chunk=>event({choices:[{index:0,delta:chunk}]})
    res.write(': heartbeat\n\n')
    if(body.tools){
      delta({tool_calls:[{index:0,id:'probe',function:{name:'flux_probe',arguments:'{"value":'}}]})
      delta({tool_calls:[{index:0,function:{arguments:'"OK"}'}}]})
    }else{
      delta({content:'Поток начался'})
      if(prompt.includes('slow-stream'))await new Promise(r=>setTimeout(r,1400))
      if(prompt.includes('test-stream'))await new Promise(r=>setTimeout(r,650))
      delta({content:' и завершён'})
    }
    event({choices:[{delta:{},finish_reason:body.tools?'tool_calls':'stop'}]})
    event({choices:[],usage:{prompt_tokens:110,completion_tokens:19,total_tokens:129,cost:0.00042}})
    res.end('data: [DONE]\n\n');return
  }
  if(body.model==='agent-demo'&&body.tools&&body.messages[1].content.includes('agent-routing')){
    res.end(JSON.stringify({choices:[{message:{content:'agent-routing-ok'}}]}));return
  }
  if(body.model==='auto-demo'&&!body.tools&&prompt.includes('auto-routing')){
    res.end(JSON.stringify({choices:[{message:{content:'auto-routing-ok'}}]}));return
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
  if(prompt.includes('cd /private/tmp && false')&&prompt.includes('loopback-managed · /private/tmp')&&prompt.includes('Код выхода: 1')){
    res.end(JSON.stringify({choices:[{message:{content:'managed-analysis-ok'}}]}));return
  }
  if(prompt.includes('echo passive-test')&&prompt.includes('loopback-managed · /srv/test')&&prompt.includes('вручную')){
    res.end(JSON.stringify({choices:[{message:{content:'passive-analysis-ok'}}]}));return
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
