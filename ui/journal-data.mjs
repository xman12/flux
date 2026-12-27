import {redact} from './redact.mjs'
import {skipLocal} from './local.mjs'

export const defaults={mode:'session',days:7,exclude:''}
const lower=s=>s.toLowerCase()
export function excluded(row,patterns){
  const words=patterns.split('\n').map(s=>lower(s.trim())).filter(Boolean)
  if(!words.length)return false
  const body=lower([row.cmd,row.out,row.host,row.dir].join('\n'))
  return words.some(w=>body.includes(w))
}
export function entry(block,host,dir,settings,now=Date.now()){
  const {cmd,out=''}=block
  if(settings.mode==='off'||!cmd?.trim()||cmd.length>4096||/^\s/.test(cmd)||skipLocal(cmd,out)||
    redact(cmd)!==cmd||redact(host)!==host||redact(dir)!==dir||excluded({cmd,out,host,dir},settings.exclude))return null
  const clean=redact(out)
  return {id:crypto.randomUUID(),at:now,host:host.slice(0,320),dir:dir.slice(0,1024),ssh:!!block.ssh,
    cmd,out:clean.slice(-16000),cut:clean.length>16000,code:block.code??null,time:block.time||0,star:false,
    disk:['commands','full'].includes(settings.mode)||settings.mode==='ssh'&&!!block.ssh,output:settings.mode==='full'}
}
export function limit(rows,settings,now=Date.now()){
  const cutoff=now-settings.days*86400000
  let bytes=0
  const kept=[]
  for(const row of rows){
    if(row.at<cutoff||excluded(row,settings.exclude))continue
    row.size??=new TextEncoder().encode(JSON.stringify(row)).length+64
    bytes+=row.size
    if(bytes>5000000||kept.length===1000)break
    kept.push(row)
  }
  return kept
}
export function snapshot(rows,settings){
  return {settings,rows:rows.filter(r=>r.disk).map(r=>({...r,size:undefined,out:r.output?r.out:'',cut:r.output&&r.cut}))}
}
export function search(rows,{query='',field='all',host='',dir='',result='',since=0,until=Infinity,star=false}){
  const words=lower(query.trim()).split(/\s+/)
  return rows.filter(r=>{
    if(r.at<since||r.at>=until||star&&!r.star||host&&r.host!==host||!lower(r.dir).includes(lower(dir.trim())))return false
    if(result&&result!==(r.code==null?'unknown':r.code===0?'ok':'fail'))return false
    const text=lower(field==='all'?[r.cmd,r.out,r.host,r.dir].join('\n'):r[field])
    return words.every(w=>text.includes(w))
  })
}
