import {redact} from './redact.mjs'
import {skipLocal} from './local.mjs'

// Identify simple interactive invocations only. Never pool unknown SSH sessions.
export function sshDestination(cmd){
  const words=cmd.trim().split(/\s+/)
  if(!/^(?:\/usr\/bin\/)?ssh$/.test(words.shift()))return ''
  let port='',user=''
  while(words[0]?.startsWith('-')){
    const flag=words.shift()
    if(flag==='--')break
    if(/^-[46AaCfGgKkMNnqsTtVvXxYy]+$/.test(flag))continue
    const option=flag.match(/^-(p|l|i|F|J|o)(.*)$/)
    if(!option)return ''
    const value=option[2]||words.shift()
    if(!value)return ''
    if(option[1]==='p')port=value
    if(option[1]==='l')user=value
    if(option[1]==='o'&&/^(user|port|hostname|proxycommand|proxyjump)($|=)/i.test(value))return ''
  }
  if(words.length!==1||!/^([\w.-]+@)?[\w.:-]+$/.test(words[0])||
     user&&!/^[\w.-]+$/.test(user)||port&&!/^\d+$/.test(port))return ''
  const [host,login]=words[0].split('@').reverse()
  return ((user||login)?(user||login)+'@':'')+(host.includes(':')?'['+host+']':host)+(port?':'+port:'')
}

// Match a clean shell prompt at the cursor. A password, debugger, REPL,
// continuation line or fullscreen program must keep direct terminal input.
export function shellPrompt(term,marked=false){
  const b=term.buffer.active
  if(b.type!=='normal'||!b.cursorX)return ''
  const row=b.getLine(b.baseY+b.cursorY)
  if(!row||row.translateToString(true,b.cursorX).trim())return ''
  const line=row.translateToString(false,0,b.cursorX)
  if(!line.trim()||/password|passphrase|парол|verification|passcode|authenticator|enter pin|yes\/no|код подтверждения/i.test(line))return ''
  if(marked)return line
  if(!/[$#%❯➜λ›»❱➤➔→❮⚡❥\uE0B0-\uE0BF]\s*$/u.test(line))return ''
  return term.modes.bracketedPasteMode||/^[\w.-]+@[\w.-]+[: ]/.test(line)||/^\[[\w.-]+@[\w.-]+ .+\]/.test(line)?line:''
}

// Journal rows are newest first. Prioritize a repeated transition, then the
// current directory, frequency and recency. Never suggest untrusted controls.
export function sshHistory(rows,host,dir,previous){
  if(!host||host==='SSH')return []
  const scores=new Map()
  const predecessors=new Set(rows.filter(r=>r.ssh&&r.host===host&&r.cmd===previous).map(r=>r.id))
  for(const row of rows){
    if(!row.ssh||row.host!==host||row.code!=null&&row.code!==0)continue
    const cmd=row.cmd
    if(!cmd||cmd.length>1024||/[\p{Cc}\p{Cf}]/u.test(cmd)||skipLocal(cmd,'')||redact(cmd)!==cmd)continue
    const item=scores.get(cmd)||{count:0,local:false,next:false}
    item.count++
    if(dir&&dir===row.dir)item.local=true
    if(previous&&row.after&&predecessors.has(row.after)&&(!dir||row.dir===dir))item.next=true
    scores.set(cmd,item)
  }
  const score=x=>Number(x.next)*100+Number(x.local)*20+Math.log2(x.count)
  return [...scores].sort((a,b)=>score(b[1])-score(a[1])).map(([cmd])=>cmd)
}

// A raw keystroke (e.g. Up for readline history) gives the whole line to SSH.
// After Enter, wait for terminal output before considering another local edit.
export function observeSSHPrompt(term,connected){
  let marked=false,boundary=false,direct=false,waiting=false
  function reset(){
    marked=boundary=direct=waiting=false
  }
  term.parser.registerOscHandler(133,data=>{
    if(connected())boundary=data.split(';')[0]==='B'
    return false
  })
  term.buffer.onBufferChange(reset)
  term.onWriteParsed(()=>{
    if(!connected())return reset()
    marked=boundary
    boundary=false
    if(marked)direct=false
    waiting=false
  })
  function raw(text){
    if(!connected()||/^\x1b(?:\[(?:I|O|[?>]?[\d;]+[Rc]|\?[\d;]+\$y)|\])/.test(text))return
    marked=false
    waiting=/[\r\n\x03\x04]/.test(text)
    direct=!waiting
  }
  return {raw,reset,current:()=>connected()&&!direct&&!waiting?shellPrompt(term,marked):''}
}

// No PATH scans on the Mac and no background probes on the server.
export function sshWords(prefix){
  const token=prefix.match(/[^\s|;&]+$/)?.[0]||''
  const start=prefix.length-token.length
  const head=prefix.slice(0,start).split(/[|;&]/).pop().trim()
  const commands=['cd','ls','pwd','cat','less','tail','grep','find','mkdir','cp','mv','chmod','chown',
    'git','docker','systemctl','journalctl','sudo','ssh','curl','top','htop','df','du','ps','ip','ss','tar','vim','nano','npm','go','kubectl']
  const words=token&&(!head||head==='sudo')?commands.filter(w=>w.startsWith(token)):[]
  return {start,words}
}
