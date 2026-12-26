// Best effort only. The preview remains editable for non-standard credentials.
export function redact(text){
  return text
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi,'[ключ скрыт]')
    .replace(/(\bBearer\s+)\S+/gi,'$1[скрыто]')
    .replace(/((?:[\w-]*(?:password|passwd|secret|token|api[_-]?key)|authorization|cookie)["']?[ \t]*[:=][ \t]*).*/gi,'$1[скрыто]')
    .replace(/\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w-]{10,}/g,'[скрыто]')
    .replace(/(\w+:\/\/[^\s/:]+:)[^\s@]+@/g,'$1[скрыто]@')
}
export function screen(t){
  if(t.viewMode==='blocks'&&!t.running){
    const parts=(t.recentBlocks||[]).slice(-3).map(b=>'$ '+b.cmd+'\n'+b.out+(b.code==null?'':'\nКод выхода: '+b.code))
    const state='Последний код выхода zsh: '+(t.code??'—')
    return redact('Локальный каталог: '+(t.dir||'~')+'\n'+state+'\nНедавние команды:\n'+parts.join('\n\n')).slice(-12000)
  }
  const buf=t.term.buffer.active
  let text=''
  for(let i=buf.baseY;i<buf.baseY+t.term.rows;i++){
    const line=buf.getLine(i)
    if(line)text+=(line.isWrapped?'':'\n')+line.translateToString(true)
  }
  const state=t.running?'Активная локальная команда: '+t.running.cmd:'Последний код выхода zsh: '+(t.code??'—')
  return redact('Локальный каталог: '+(t.dir||'~')+'\n'+state+'\nЭкран терминала:\n'+text.trim()).slice(-12000)
}
export function singleLine(cmd){
  return cmd.length>0 && new TextEncoder().encode(cmd).length<=2000 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(cmd)
}
