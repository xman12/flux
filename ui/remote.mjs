// The terminal decodes OSC after reassembling PTY chunks. Echoed shell source
// uses printable escapes, so it cannot be mistaken for an actual marker.
export function remoteCommand(cmd,posix=false){
  const token=Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join('')
  const marker="command printf '\\033]778;"+token+";"
  const quoted="'"+cmd.replaceAll("'","'\\''")+"'"
  const line=marker+"begin\\007'; eval "+quoted+"; "+marker+"%s\\007' \"$?\""
  if(!posix)return {token,line}
  // Non-POSIX login shells (fish, csh) cannot run the marker protocol themselves;
  // route it through /bin/sh. The agent always cd's explicitly, so no shell
  // state needs to survive between calls.
  return {token,line:"/bin/sh -c '"+line.replaceAll("'","'\\''")+"'"}
}

// A reset or cleared buffer must never expose an earlier command.
export const scrollback=12000
export function overflowed(term,marker){
  return !!marker?.isDisposed&&term.buffer.normal.baseY>=scrollback&&term.buffer.active?.type==='normal'
}
export function readOutput(term,marker){
  const buf=term.buffer.normal
  const lost=overflowed(term,marker)
  if(!marker||marker.isDisposed&&!lost)return ''
  const end=buf.baseY+buf.cursorY
  const first=lost?0:marker.line
  const from=Math.max(first,end-4096)
  const lines=[]
  let length=0,i=end
  for(;i>=from&&length<100000;i--){
    const line=buf.getLine(i)
    if(!line)continue
    const text=(line.isWrapped?'':'\n')+line.translateToString(true)
    lines.push(text)
    length+=text.length
  }
  const text=lines.reverse().join('').trim()
  const cut=lost||i>=first||text.length>100000
  return (cut?'… начало пропущено · сохранён конец вывода\n':'')+text.slice(-100000)
}

export function cancelFollow(t){
  if(!t.follow)return
  clearTimeout(t.follow.timer)
  t.follow.marker?.dispose()
  t.follow=null
}

export function watchRemote(t,complete){
  t.term.parser.registerOscHandler(778,data=>{
    const f=t.follow
    if(!f?.token||!data.startsWith(f.token+';'))return false
    const action=data.slice(f.token.length+1)
    if(action==='begin'&&!f.marker){
      clearTimeout(f.timer)
      f.marker=t.term.registerMarker()
      f.start=Date.now()
    }else if(f.marker&&/^\d{1,3}$/.test(action)){
      // Never include scrollback from before the command if the buffer was reset.
      const out=f.marker.isDisposed&&!overflowed(t.term,f.marker)?'Вывод вышел за пределы буфера.':readOutput(t.term,f.marker)
      const block={cmd:f.cmd,out,code:Number(action),time:Date.now()-f.start,ssh:true}
      cancelFollow(t)
      complete(t,f,block)
    }
    return true
  })
}
