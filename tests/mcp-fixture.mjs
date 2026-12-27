import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'

export function rpc(m){
  const reply={jsonrpc:'2.0',id:m.id}
  const tool={name:'echo.test',description:'Возвращает переданный текст',inputSchema:{type:'object',properties:{text:{type:'string'}},required:['text']}}
  switch(m.method){
    case 'initialize':return {...reply,result:{protocolVersion:'2025-11-25',serverInfo:{name:'Flux Fixture',version:'1.0'},capabilities:{tools:{}}}}
    case 'notifications/initialized':return null
    case 'ping':return {...reply,result:{}}
    case 'tools/list':return {...reply,result:m.params.cursor==='second'?{tools:[{...tool,name:'other',description:'Второй инструмент'}]}:{tools:[tool],nextCursor:'second'}}
    case 'tools/call':return {...reply,result:{content:[{type:'text',text:'fixture-answer-'+m.params.arguments.text}]}}
    default:return {...reply,error:{code:-32601,message:'unknown'}}
  }
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
  for await(const line of createInterface({input:process.stdin})){
    const msg=JSON.parse(line)
    if(msg.method==='tools/call'&&msg.params.arguments.text==='slow')continue
    const reply=rpc(msg)
    if(reply)console.log(JSON.stringify(reply))
  }
}
