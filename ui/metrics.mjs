// Fixed probes only. The model never supplies shell commands.
export const probe=[
  'export LC_ALL=C SYSTEMD_COLORS=0',
  'test -r /proc/stat && test -r /proc/meminfo && test -r /proc/net/dev || { echo "Для мониторинга нужен Linux с /proc"; exit 1; }',
  'echo FLUX_MONITOR_1',
  `snap(){ awk '/^cpu / {printf "CPU %.0f %.0f\\n",$2+$3+$4+$5+$6+$7+$8+$9,$5+$6;exit}' /proc/stat; awk 'NR>2 && $1!="lo:" {rx+=$2; tx+=$10} END {printf "NET %.0f %.0f\\n",rx,tx}' /proc/net/dev; awk '{print "TIME",$1}' /proc/uptime; }`,
  'snap','sleep 1','snap',
  `awk '/^MemTotal:/ {t=$2} /^MemAvailable:/ {a=$2} END {if(t && a!="")print "RAM",t,a}' /proc/meminfo`,
  `df -P -k -l -x tmpfs -x devtmpfs -x squashfs 2>/dev/null | awk 'NR>1 && $5 ~ /%$/ && !seen[$1]++ && n++<40 {print "DISK",substr($0,index($0,$5)+length($5)+1), $2,$3,$5}'`,
  'if command -v docker >/dev/null && docker ps -a --format "CTR {{.ID}} {{.Names}} {{.State}} {{.Status}}" 2>/dev/null; then echo DOCKER_OK; fi',
  `if command -v systemctl >/dev/null; then units=$(systemctl list-units --all --type=service --plain --no-legend --no-pager --full 2>/dev/null) && { echo SYSTEMD_OK; printf '%s\\n' "$units" | awk '$1 ~ /[.]service$/ {print "UNIT",$1,$3,$4}'; }; fi`,
  'echo FLUX_MONITOR_END'
].join('; ')

export const defaults={cpu:85,ram:90,disk:90,network:0,interval:30}
export function limits(raw={}){
  const next={}
  for(const key of Object.keys(defaults)){
    const n=raw[key]??defaults[key]
    if(!Number.isInteger(n)||(key==='interval'?![10,30,60,300].includes(n):n<0||n>(key==='network'?1000000:100)))throw Error('Проверьте интервал и пороги.')
    next[key]=n
  }
  return next
}
const percent=(n,total)=>total>0&&n>=0&&n<=total?Math.round(1000*n/total)/10:null
export function sample(out,time=Date.now()){
  const lines=out.split(/\r?\n/)
  const start=lines.indexOf('FLUX_MONITOR_1')
  if(start<0||!lines.includes('FLUX_MONITOR_END'))throw Error('Нет полного ответа Linux. Проверьте /proc, права и объём вывода.')
  const cpu=[],net=[],clock=[],disks=[],containers=[],units=[]
  let ram=null,totalMB=null
  for(const line of lines.slice(start+1)){
    if(line==='FLUX_MONITOR_END')break
    const [kind,a,b,c,...rest]=line.split(/\s+/)
    if(kind==='CPU')cpu.push([+a,+b])
    if(kind==='NET')net.push([+a,+b])
    if(kind==='TIME')clock.push(+a)
    if(kind==='RAM'){ram=percent(a-b,+a);totalMB=Math.round(+a/1024)}
    const d=line.match(/^DISK (.+) (\d+) (\d+) (\d+)%$/)
    if(d)disks.push({path:d[1].trim(),size:+d[2],used:+d[3],percent:+d[4]})
    if(kind==='CTR'&&/^[a-f0-9]{12,64}$/.test(a)&&b&&c)containers.push({id:a,name:b,state:c,status:rest.join(' ')})
    if(kind==='UNIT'&&a?.endsWith('.service')&&c)units.push({name:a,state:b,status:c})
  }
  if(cpu.length!==2||net.length!==2||clock.length!==2)throw Error('Недостаточно данных из /proc.')
  const total=cpu[1][0]-cpu[0][0],idle=cpu[1][1]-cpu[0][1],elapsed=clock[1]-clock[0]
  const rate=i=>elapsed>0&&net[1][i]>=net[0][i]?(net[1][i]-net[0][i])/elapsed/1048576:null
  return {time,cpu:percent(total-idle,total),ram,totalMB,rx:rate(0),tx:rate(1),
    disk:disks.length?Math.max(...disks.map(d=>d.percent)):null,disks,containers,units,
    docker:lines.includes('DOCKER_OK'),systemd:lines.includes('SYSTEMD_OK')}
}
export function issues(m,cfg){
  const active=new Map()
  for(const [k,name] of [['cpu','CPU'],['ram','RAM'],['disk','Диск'],['network','Сеть']]){
    const value=k==='network'?Math.max(m.rx,m.tx):m[k]
    if(cfg[k]&&value>=cfg[k])active.set(k,name+' · '+Number(value.toFixed(2))+(k==='network'?' МиБ/с':'%'))
  }
  for(const u of m.units)if(u.state==='failed')active.set('unit:'+u.name,u.name+' · ошибка')
  for(const c of m.containers)if(['dead','restarting'].includes(c.state)||c.status.includes('(unhealthy)')||/Exited \([1-9]/.test(c.status))active.set('docker:'+c.id,c.name+' · '+c.status)
  return active
}
export function logCommand(source){
  if(source==='journal')return 'exec journalctl --no-pager -n 100 -f -o short-iso'
  if(/^unit:[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*\.service$/.test(source))return logCommand('journal')+' -u '+source.slice(5)
  if(/^docker:[a-f0-9]{12,64}$/.test(source))return 'exec docker logs --tail 100 -f --timestamps '+source.slice(7)
  throw Error('Недопустимый источник логов.')
}
