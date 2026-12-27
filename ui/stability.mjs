// Grants are scoped to one workspace and an exact profile destination.
const key=p=>JSON.stringify([p.uid,p.base,p.model])
export function allowed(space,p,kind){
  return !!(p?.uid&&p.base&&p.model&&space.grants?.[key(p)]?.includes(kind))
}
export function permit(space,p,kind,on){
  if(!p?.uid||!p.base||!p.model)return
  const grants=space.grants??={}
  const flags=new Set(grants[key(p)])
  if(on)flags.add(kind)
  else flags.delete(kind)
  if(flags.size)grants[key(p)]=[...flags]
  else delete grants[key(p)]
}
export function enqueue(t,item){
  // Preserve already accepted work in order. Never silently evict it.
  if(t.queue.length>=32){t.skipped++;return false}
  t.queue.push(item)
  return true
}
export function appendChat(t,m){
  t.chat.push(m)
  let size=0
  for(let i=t.chat.length-1;i>=0;i--){
    const row=t.chat[i]
    size+=(row.content?.length||0)+(row.context?.length||0)
    if(i<t.chat.length-1&&(size>2000000||t.chat.length-i>200)){
      t.chat.splice(0,i+1)
      t.trimmed=true
      break
    }
  }
}
