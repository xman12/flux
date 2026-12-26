import {redact} from './redact.mjs'
export {redact}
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
  if(t.server||t.sshHost)return redact('SSH: '+(t.server?.host||t.sshHost)+'\nУдалённый каталог: '+(t.remoteCwd||'неизвестен')+'\nЭкран терминала:\n'+text.trim()).slice(-12000)
  const state=t.running?'Активная локальная команда: '+t.running.cmd:'Последний код выхода zsh: '+(t.code??'—')
  return redact('Локальный каталог: '+(t.dir||'~')+'\n'+state+'\nЭкран терминала:\n'+text.trim()).slice(-12000)
}
export function singleLine(cmd){
  return cmd.length>0 && new TextEncoder().encode(cmd).length<=2000 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(cmd)
}
