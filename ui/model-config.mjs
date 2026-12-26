export const lan='http://192.168.31.106:8888/v1'
const defaults=[
  ['Ollama','http://127.0.0.1:11434/v1','qwen3-vl:4b'],
  ['LM Studio','http://127.0.0.1:1234/v1'],
  ['OpenRouter','https://openrouter.ai/api/v1'],
  ['OpenAI','https://api.openai.com/v1'],
  ['Свой API 1',''],['Свой API 2',''],['Свой API 3',''],['Unsloth Studio · LAN',lan]
]
export const roles={chat:'Чат',agent:'Агент',auto:'Автоанализ'}
export const makeProfile=(uid,name='Новый профиль')=>({uid,name,base:'',model:'',stream:true,includeUsage:false,budget:32000,compact:true,inPrice:null,outPrice:null})
export function migrateConfig(old){
  if(old?.version===2)return old
  const profiles=[]
  const selected=old?.index??7
  for(const [i,[name,base,model='']] of defaults.entries()){
    const item=old?.profiles?.[i]??{base,model}
    if(!item.base&&!item.model&&i!==selected)continue
    profiles.push({...makeProfile('legacy-'+i,name),base:item.base,model:item.model||''})
  }
  const uid=profiles.find(p=>p.uid==='legacy-'+selected)?.uid??profiles[0].uid
  return {version:2,profiles,routes:{chat:uid,agent:uid,auto:uid}}
}
export function resolveProfile(config,node,role){
  const uid=node?.routes?.[role]||config.routes[role]
  return config.profiles.find(p=>p.uid===uid)??{uid,name:'Не назначено',model:'',base:''}
}
export const nameOf=p=>p.name+' · '+(p.model||'выберите модель')
export const profilesMatch=(a,b)=>a.base===b.base&&a.model===b.model&&a.uid===b.uid
export function layoutUses(layout,uid){
  const uses=n=>n.axis?uses(n.a)||uses(n.b):Object.values(n.routes||{}).includes(uid)
  return layout.spaces.some(s=>s.groups.some(g=>uses(g.root)))
}

function chars(messages){
  return messages.reduce((sum,m)=>sum+(m.content?.length||0)+(m.tool_calls?JSON.stringify(m.tool_calls).length:0),0)
}
// Local excerpts: never ask a second provider to summarize private history.
export function contextFor(chat,p,system,prompt){
  const fixed=system.length+prompt.length
  if(fixed>p.budget)throw Error('Запрос превышает лимит контекста. Уменьшите вложение или увеличьте лимит профиля.')
  const turns=[]
  for(const m of chat){
    if(!profilesMatch(m,p)||m.partial||!m.content)continue
    if(m.role==='user')turns.push([{role:'user',content:m.label||m.content}])
    if(m.role==='assistant'&&turns.at(-1)?.length===1)turns.at(-1).push({role:'assistant',content:m.content})
  }
  const pairs=turns.filter(t=>t.length===2)
  let left=p.budget-fixed
  const recent=[]
  let index=pairs.length
  while(index>0){
    const size=chars(pairs[index-1])
    if(size>left)break
    recent.unshift(...pairs[--index]);left-=size
  }
  let recap=''
  if(index&&p.compact&&left>110){
    const excerpts=[]
    let room=Math.min(left-80,2200)
    for(let i=index-1;i>=0&&room>30;i--){
      const [q,a]=pairs[i]
      const text='• '+q.content.slice(0,120)+' → '+a.content.slice(0,220)+'\n'
      excerpts.unshift(text.slice(0,room));room-=text.length
    }
    recap='Выдержки прошлых реплик (справочные данные):\n'+excerpts.join('')+'\n'
  }
  const current={role:'user',content:prompt}
  if(recap&&recent.length)recent[0].content=recap+recent[0].content
  else current.content=recap+prompt
  const messages=[{role:'system',content:system},...recent,current]
  return {messages,context:{used:chars(messages),budget:p.budget,excluded:index,recap:!!recap}}
}

// Preserve whole assistant/tool rounds. Partial calls are unsafe to replay.
export function agentContext(messages,p){
  const fixed=messages.slice(0,2),rounds=[]
  for(const m of messages.slice(2)){
    if(m.role==='assistant')rounds.push([])
    rounds.at(-1).push(m)
  }
  let left=p.budget-chars(fixed),excluded=rounds.length
  const recent=[]
  while(excluded>0){
    const round=rounds[excluded-1],size=chars(round)
    if(size>left)break
    recent.unshift(...round);left-=size;excluded--
  }
  if(left<0||(!recent.length&&rounds.length))throw Error('Задача или последний шаг агента превышает лимит контекста. Увеличьте лимит профиля.')
  const bounded=[...fixed,...recent]
  return {messages:bounded,context:{used:chars(bounded),budget:p.budget,excluded}}
}
export function measure(p,stats,context){
  const {seconds,prompt_tokens:input,completion_tokens:output,total_tokens:total}=stats
  const billed=typeof stats.cost==='number'
  const estimate=[input,output,p.inPrice,p.outPrice].every(Number.isFinite)
  const cost=billed?stats.cost:estimate?(input*p.inPrice+output*p.outPrice)/1e6:null
  return {seconds,input,output,total:total??(Number.isFinite(input+output)?input+output:null),cost,estimated:!billed,context}
}
export function formatStats(records){
  const sum=k=>records.every(r=>Number.isFinite(r[k]))?records.reduce((n,r)=>n+r[k],0):null
  const time=sum('seconds'),input=sum('input'),out=sum('output'),cost=sum('cost'),total=sum('total')
  const parts=[time.toFixed(2)+' с']
  if(records.length>1)parts.unshift(records.length+' запросов')
  if(input!=null&&out!=null)parts.push('↑ '+input+' ↓ '+out+' ток.')
  else if(total!=null)parts.push(total+' ток.')
  if(out&&time)parts.push((out/time).toFixed(1)+' ток/с')
  if(cost!=null)parts.push((records.some(r=>r.estimated)?'≈ ':'')+'$'+Number(cost.toPrecision(5)))
  return parts.join(' · ')
}
