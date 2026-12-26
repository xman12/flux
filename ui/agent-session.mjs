export function chatHistory(chat,p){
  const history=chat.filter(m=>m.base===p.base&&m.model===p.model&&
    ['user','assistant'].includes(m.role)&&typeof m.content==='string'&&m.content.trim())
    .slice(-12).map(({role,content,label})=>({role,content:label||content}))
  while(history[0]?.role==='assistant')history.shift()
  return history
}

export function needsPreview(base){
  try{return !['localhost','127.0.0.1','[::1]'].includes(new URL(base).hostname)}
  catch{return true}
}

export function commandWait(t,cmd,send,ms=300000){
  return new Promise((resolve,reject)=>{
    function finish(callback,value){
      if(t.agentWait!==slot)return
      clearTimeout(timer)
      t.agentWait=null
      callback(value)
    }
    const slot=t.agentWait={cmd,resolve:v=>finish(resolve,v),reject:e=>finish(reject,e)}
    const timer=setTimeout(()=>{
      t.agentAbort=true
      t.error='Истекло время ожидания команды.'
      t.interrupt=t.running
      slot.reject(new Error(t.error))
    },ms)
    try{Promise.resolve(send()).catch(slot.reject)}catch(e){slot.reject(e)}
  })
}

export function resetTask(t){
  t.agentRunning=false
  t.agentAuto=false
  t.agentCard=t.agentReq=t.agentRoot=t.agentTarget=null
  t.agentRemoteMode=false
}
