// Only declarative layout data is persisted. Web views, PTYs, prompts, and
// assistant state are associated with these objects via WeakMaps in main.js.
export const pane=(dir='',mode='blocks')=>({dir,mode})
export const group=(dir='')=>({root:pane(dir),focus:0})
export const space=name=>({name,groups:[group()],current:0})
export const initialLayout=()=>({version:1,spaces:[space('Основное')],current:0,sidebar:true})
export const leaves=node=>node.axis?[...leaves(node.a),...leaves(node.b)]:[node]

function replace(node,match,replacement){
  if(node===match)return replacement
  if(!node.axis)return node
  node.a=replace(node.a,match,replacement)
  node.b=replace(node.b,match,replacement)
  return node.a&&node.b?node:node.a||node.b
}
export function splitPane(g,from,axis){
  const next=pane(from.dir,from.mode)
  g.root=replace(g.root,from,{axis,ratio:.5,a:from,b:next})
  g.focus=leaves(g.root).indexOf(next)
  return next
}
export function removePane(g,item){
  const before=leaves(g.root),old=before[g.focus]
  if(before.length===1)return false
  g.root=replace(g.root,item,null)
  const after=leaves(g.root)
  g.focus=old===item?Math.min(g.focus,after.length-1):after.indexOf(old)
  return true
}
export function minimum(node){
  if(!node.axis)return [235,160]
  const [w,h]=minimum(node.a),[x,y]=minimum(node.b)
  return node.axis==='x'?[w+x+6,Math.max(h,y)]:[Math.max(w,x),h+y+6]
}
export function ratioFor(node,size,position){
  const i=node.axis==='x'?0:1
  const a=minimum(node.a)[i],b=minimum(node.b)[i]
  const available=Math.max(a+b,size-6)
  return Math.max(a,Math.min(available-b,position-3))/available
}

function index(n,list){
  if(!list.length)throw Error('empty layout')
  return Number.isInteger(n)&&n>=0&&n<list.length?n:0
}
function readNode(n,depth=0){
  if(depth>100||!n||typeof n!=='object')throw Error('invalid layout')
  if(n.axis==='x'||n.axis==='y'){
    return {axis:n.axis,ratio:n.ratio>0&&n.ratio<1&&Number.isFinite(n.ratio)?n.ratio:.5,
      a:readNode(n.a,depth+1),b:readNode(n.b,depth+1)}
  }
  const item=pane(typeof n.dir==='string'&&n.dir.startsWith('/')&&!n.dir.includes('\0')?n.dir:'',
    n.mode==='classic'?'classic':'blocks')
  if(n.routes)item.routes=Object.fromEntries(['chat','agent','auto'].filter(k=>typeof n.routes[k]==='string').map(k=>[k,n.routes[k]]))
  if(typeof n.ssh==='string'&&n.ssh){item.ssh=n.ssh;item.dir=''}
  return item
}
export function readLayout(raw){
  if(!raw)return initialLayout()
  const data=JSON.parse(raw)
  if(data.version!==1)throw Error('unknown layout')
  const scopes=new Set()
  const spaces=data.spaces.map(s=>{
    const groups=s.groups.map(g=>{
      const root=readNode(g.root)
      return {root,focus:index(g.focus,leaves(root))}
    })
    const item={name:String(s.name||'Основное').slice(0,60),groups,current:index(s.current,groups)}
    if(s.grants&&typeof s.grants==='object'){
      item.grants=Object.fromEntries(Object.entries(s.grants).filter(([k,v])=>k.startsWith('[')&&Array.isArray(v))
        .map(([k,v])=>[k,v.filter(x=>['live','mac','ssh'].includes(x))]))
    }
    if(typeof s.mcpId==='string'&&/^[a-f0-9-]{36}$/i.test(s.mcpId)&&!scopes.has(s.mcpId)){
      item.mcpId=s.mcpId;scopes.add(s.mcpId)
    }
    return item
  })
  return {version:1,spaces,current:index(data.current,spaces),sidebar:data.sidebar!==false}
}
