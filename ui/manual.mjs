import {overflowed} from './remote.mjs'
// Only use terminal echo, never buffered keystrokes, as the command text.
const auth=/password|passphrase|парол[ья]|verification code|passcode|one.time|authenticator|yes\/no|enter pin|код подтверждения/i
const sensitive=/\b(?:passwd|sshpass|private.key)\b/i
const promptEnd=/[$#%>❯➜λ›»❱➤➔→❮⚡❥\uE0B0-\uE0BF]$/u
const arrowPrompt=/^(?:➜|❯|λ)\s+\S/
function cursor(term){
  const b=term.buffer.active
  const y=b.baseY+b.cursorY
  const text=b.getLine(y)?.translateToString(false,0,b.cursorX)||''
  return {y,text}
}
function returnedPrompt(job,text){
  const value=text.trimEnd()
  if(!value||value==='>'||/\d%$/.test(value))return false
  if(text.endsWith(job.prefix)||value===job.prefix.trimEnd())return true
  if(arrowPrompt.test(value))return true
  // The host, user, path and even theme may change between two prompts.
  return promptEnd.test(value)&&(text!==value||/[@:]/.test(value)||value.at(-1)===job.prefix.trimEnd().at(-1))
}

export function observeManual(term,{enabled,target,complete,notify,precise=()=>false,directory=()=>undefined}){
  let pending=null,generation=0
  function discard(reason=''){
    if(!pending)return
    clearTimeout(pending.timer)
    clearTimeout(pending.slow)
    pending.marker.dispose()
    pending=null
    notify(false,reason)
  }
  function reset(){
    generation++
    discard()
  }
  // Cache only visible echo after the terminal advances past the command.
  term.onLineFeed?.(()=>{
    const job=pending
    if(!job?.submitted||job.echo!==undefined||job.marker.isDisposed)return
    const b=term.buffer.normal,row=job.marker.line
    if(b.baseY+b.cursorY<=row)return
    job.echo=b.getLine(row)?.translateToString(true)
  })
  function finish(){
    const job=pending
    if(!job?.submitted||!job.ready)return
    const {y,text}=cursor(term)
    const b=term.buffer.normal
    const lost=overflowed(term,job.marker)
    const first=lost?0:job.marker.line
    if(first<0||y<=first||job.marker.isDisposed&&!lost)return discard('Вывод недоступен')
    let command=lost?job.echo||'':b.getLine(first)?.translateToString(true)||''
    let row=first+1
    while(!lost&&row<y&&b.getLine(row)?.isWrapped&&command.length<=4096){
      command+=b.getLine(row++).translateToString(true)
    }
    const prefix=job.prefix.trimEnd()
    // Some themes redraw a short prompt on Enter. Accept an alternate
    // prefix only when the shell also signalled a new command boundary.
    if(command.startsWith(job.prefix)){
      command=command.slice(job.prefix.length)
      if(/^\s/.test(command))return discard('Пропущено · начальный пробел')
    }else if(command.startsWith(prefix))command=command.slice(prefix.length)
    else if(job.promptEnd||job.reopened)command=command.replace(/^.{0,160}?[$#%❯➜➤>]\s+/u,'')
    else return discard('Строка изменилась')
    const cmd=command.trim()
    if(!cmd||cmd.length>4096)return discard('Нет видимой команды')
    if(auth.test(cmd)||sensitive.test(cmd)||/\b(?:env|printenv|history|ssh-add|security|token|secret|api[_-]?key)\b|\.env\b|\.ssh\//i.test(cmd))return discard('Пропущено · секреты')
    let out=''
    for(let i=Math.max(row,y-500);i<y;i++){
      const line=b.getLine(i)
      if(line)out+=(line.isWrapped?'':'\n')+line.translateToString(true)
    }
    if(text.endsWith(job.prefix))out+='\n'+text.slice(0,-job.prefix.length)
    if(/-----BEGIN [^-]*PRIVATE KEY-----|\b(?:password|passphrase|verification code|пароль):/i.test(out))return discard('Пропущено · секреты')
    const block={ssh:true,manual:true,cmd,out:(lost||y-row>500||out.length>30000?'… начало пропущено\n':'')+out.trim().slice(-30000),code:job.code??null,time:Date.now()-job.start}
    if(job.dir!==undefined)block.dir=job.dir
    discard()
    // Same foreground OpenSSH process before submitting and after completion.
    Promise.all([job.target,target()]).then(([start,end])=>{
      if(generation!==job.generation||!enabled())return
      if(start<0&&start===end)complete(block)
      else if(start<0)notify(false,'Сеанс сменился')
    }).catch(()=>{})
  }
  function inspect(){
    const job=pending
    if(!job?.submitted)return
    if(!enabled()||term.buffer.active.type!=='normal'||job.marker.isDisposed&&!overflowed(term,job.marker))return discard()
    clearTimeout(job.timer)
    job.ready=false
    const {y,text}=cursor(term)
    if(y<=job.marker.line)return
    if(auth.test(text))return discard('Пропущено · авторизация')
    // Silence alone is never treated as completion. Prefer explicit shell
    // signals. A client can leave paste mode disabled after running a program.
    if(precise()&&job.code==null)return
    if(!job.promptEnd&&job.code==null&&!job.reopened&&!returnedPrompt(job,text))return
    if(!text.trim()&&!job.promptEnd)return
    job.ready=true
    job.timer=setTimeout(finish,job.promptEnd||job.reopened?160:350)
  }
  term.parser.registerOscHandler(133,data=>{
    const [event,status]=data.split(';')
    if(!pending?.submitted)return false
    if(event==='B')pending.promptEnd=true
    if(event==='D'&&/^\d{1,3}$/.test(status))pending.code=Number(status)
    return false
  })
  // Readline and ZLE commonly restore bracketed paste when ready to read.
  // Keep the terminal's own handlers in control of the mode.
  for(const flag of ['l','h']){
    term.parser.registerCsiHandler({prefix:'?',final:flag},params=>{
      if(pending?.submitted&&params.includes(2004)){
        if(flag==='l')pending.closed=true
        else if(pending.closed)pending.reopened=true
      }
      return false
    })
  }
  term.onWriteParsed(inspect)
  term.buffer.onBufferChange(reset)
  function input(text){
    if(!enabled()||term.buffer.active.type!=='normal')return discard()
    // Focus, cursor position, device and colour replies are not user input.
    if(/^\x1b(?:\[(?:I|O|[?>]?[\d;]+[Rc]|\?[\d;]+\$y)|\](?:10|11|12|4);)/.test(text))return
    if(pending?.ready)finish()
    if(pending?.submitted||text.includes('\x03')||text.includes('\x04'))return discard()
    if(!pending){
      const {text:prefix}=cursor(term)
      // Learn the actual prompt before the first key is echoed, including
      // custom prompts without a conventional final punctuation character.
      if(!prefix.trim()||auth.test(prefix)||/^\s*[>?:]\s*$/.test(prefix))return
      const marker=term.registerMarker()
      if(!marker)return
      pending={prefix,marker,generation,dir:directory()}
    }
    if(!/[\r\n]/.test(text))return
    if(!/^[^\r\n]*[\r\n]$/.test(text))return discard()
    const job=pending
    job.submitted=true
    job.start=Date.now()
    job.target=target().catch(()=>0)
    job.target.then(pid=>{
      if(job!==pending)return
      if(pid>=0)return discard()
      notify(true,'Жду вывод…')
      job.slow=setTimeout(()=>{
        if(job===pending)notify(true,'Жду приглашение SSH')
      },4000)
    })
  }
  return {input,reset,get waiting(){return !!pending?.submitted}}
}
