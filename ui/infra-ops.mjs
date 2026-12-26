import {normalizeFile,encode} from './admin.mjs'

const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
function check(s,re){
  if(typeof s!=='string'||!re.test(s)||/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s))throw Error('Проверьте имя, путь или идентификатор.')
  return s
}
const account=s=>check(s,/^[a-z_][a-z0-9_-]{0,31}$/)
const unit=s=>check(s,/^[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*\.service$/)
const pkg=s=>check(s,/^[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,150}[a-zA-Z0-9+_]$|^[a-zA-Z0-9]$/)
const container=s=>check(s,/^[a-f0-9]{12,64}$/)
const allowed=(s,list)=>{
  if(!list.includes(s))throw Error('Действие недоступно.')
  return s
}
export const inventory={
  docker:'docker ps -a --no-trunc --format "CTR {{.ID}} {{.Names}} {{.State}} {{.Status}}"',
  compose:'docker compose ls --all --format json',
  services:'LC_ALL=C SYSTEMD_COLORS=0 systemctl list-units --all --type=service --plain --no-legend --no-pager --full',
  processes:'LC_ALL=C ps -eo pid=,user=,pcpu=,pmem=,lstart=,comm=',
  packages:`export LC_ALL=C
if command -v apt-get >/dev/null; then echo FLUX_APT; apt list --upgradable 2>/dev/null
elif command -v dnf >/dev/null; then echo FLUX_DNF; dnf -q --cacheonly check-update; r=$?; test "$r" = 0 || test "$r" = 100
else echo 'Нужен APT или DNF'; exit 1; fi`,
  users:`awk -F: '{print $1,$3,$4,$6,$7}' /etc/passwd`,
  groups:`awk -F: '{print $1,$3,$4}' /etc/group`
}
export function rows(key,out){
  const lines=out.trim().split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
  if(key==='compose'){
    const json=JSON.parse(lines.find(x=>x.startsWith('['))||out)
    return json.map(x=>({name:x.Name,info:x.Status,file:x.ConfigFiles}))
  }
  return lines.flatMap(line=>{
    const [a,b,c,d,...rest]=line.split(/\s+/)
    switch(key){
      case 'docker':return a==='CTR'&&d?[{id:b,name:c,info:[d,...rest].join(' ')}]:[]
      case 'services':return a.endsWith('.service')?[{name:a,info:c+' · '+d+' · '+rest.join(' '),bad:c==='failed'}]:[]
      case 'processes':return /^\d+$/.test(a)&&rest.length>=6?[{name:rest.slice(5).join(' '),pid:a,user:b,cpu:Number(c),ram:Number(d),start:rest.slice(0,5).join(' ')}]:[]
      case 'users':return /^\d+$/.test(b)?[{name:a,id:b,info:'UID '+b+' · GID '+c+' · '+[d,...rest].join(' ')}]:[]
      case 'groups':return /^\d+$/.test(b)?[{name:a,id:b,info:'GID '+b+' · '+(c||'Нет дополнительных участников')}]:[]
      case 'packages':
        if(out.includes('FLUX_APT'))return a.includes('/')?[{name:a.split('/')[0],info:line.slice(a.length)}]:[]
        return /\.(x86_64|noarch|aarch64|i686|ppc64le|s390x)$/.test(a)?[{name:a,info:b+' · '+c}]:[]
      default:return []
    }
  })
}
export function command(key,verb,row={}){
  const {name,id}=row
  switch(key){
    case 'services':return 'systemctl '+allowed(verb,['start','stop','restart','reload','enable','disable'])+' '+unit(name)
    case 'docker':return 'docker '+allowed(verb,['start','stop','restart','pause','unpause'])+' '+container(id)
    case 'compose':{
      const project=check(name,/^[a-z0-9][a-z0-9_-]{0,99}$/)
      const files=row.file.split(',').map(path=>{
        check(path,/^\/[^,]+\.ya?ml$/)
        if(path.split('/').includes('..'))throw Error('Укажите полный путь.')
        return '-f '+quote(path)
      })
      const prefix='docker compose -p '+project+' '+files.join(' ')
      return prefix+' config --quiet && '+prefix+' '+allowed(verb,['up -d','start','stop','restart','pull'])
    }
    case 'processes':{
      const pid=check(row.pid,/^[1-9][0-9]{0,8}$/)
      if(+pid<=1)throw Error('Системный процесс защищён.')
      check(row.start,/^[A-Za-z0-9: ]{18,30}$/)
      return `test "$(LC_ALL=C ps -p ${pid} -o lstart= | awk '{$1=$1;print}')" = ${quote(row.start)} && kill -${allowed(verb,['TERM','KILL'])} ${pid}`
    }
    case 'packages':{
      const apt=allowed(row.manager,['apt','dnf'])==='apt'
      if(verb==='refresh')return apt?'apt-get update':'dnf makecache --refresh'
      if(verb==='upgrade')return apt?'DEBIAN_FRONTEND=noninteractive apt-get -y --no-remove upgrade':'dnf -y upgrade'
      const action=allowed(verb,['install','remove','update'])
      const target=pkg(name)
      if(apt){
        const mode=action==='remove'?'remove':action==='update'?'--no-remove --only-upgrade install':'--no-remove install'
        return 'DEBIAN_FRONTEND=noninteractive apt-get -y '+mode+' '+quote(target)
      }
      return 'dnf -y '+(action==='update'?'upgrade':action)+' '+quote(target)
    }
    case 'users':
    case 'groups':{
      const user=key==='users',n=account(name)
      if(n==='root')throw Error('root защищён.')
      if(verb==='create')return (user?'useradd -m ':'groupadd ')+n
      check(id,/^[1-9]\d{3,9}$/)
      if(id==='65534')throw Error('Системная запись защищена.')
      const guard=user?'test "$(id -u '+n+')" = '+id+' && test "$(id -u)" != '+id:
        'test "$(getent group '+n+' | cut -d: -f3)" = '+id
      let action
      if(verb==='delete')action=(user?'userdel ':'groupdel ')+n
      else if(user)action='usermod '+(allowed(verb,['lock','unlock'])==='lock'?'-L ':'-U ')+n
      else{
        const member=account(row.member)
        if(member==='root')throw Error('root защищён.')
        action='gpasswd '+(allowed(verb,['add','remove'])==='add'?'-a ':'-d ')+member+' '+n
        return guard+' && test "$(id -u '+member+')" -ge 1000 && '+action
      }
      return guard+' && '+action
    }
    default:throw Error('Неизвестный раздел.')
  }
}
export function configPath(path){
  check(path,/^\/[^/]+\/.+/)
  if(path.includes('//')||path.split('/').includes('.'))throw Error('Укажите полный путь без сокращений.')
  const root=path.slice(0,path.lastIndexOf('/'))
  return {root,path:normalizeFile(root,path)}
}
const cronRead=`export LC_ALL=C
umask 077
work=$(mktemp -d) || exit 1
trap 'rm -f "$work/current" "$work/error" "$work/new"; rmdir "$work"' EXIT
readcron(){
  if crontab -l >"$work/current" 2>"$work/error"; then
    hash=$(sha256sum <"$work/current") || exit 1
    hash=${'$'}{hash%% *}
  elif grep -q '^no crontab for ' "$work/error"; then hash=missing; : >"$work/current"
  else cat "$work/error" >&2; exit 1; fi
}
readcron`
export const readCron=cronRead+`
test "$(wc -c <"$work/current")" -le 60000 || { echo 'Слишком большой crontab'; exit 1; }
printf 'FLUXOLD %s:' "$hash"
base64 <"$work/current" || exit 1
printf ':FLUXEND\\n'`
export function writeCron(expected,source){
  check(expected,/^(missing|[a-f0-9]{64})$/)
  if(/[\0\r]/.test(source)||new TextEncoder().encode(source).length>60000)throw Error('Нужен текст до 60 000 байт с переносами LF.')
  return cronRead+`
test "$hash" = ${expected} || { echo 'Расписание изменилось. Обновите список.'; exit 1; }
printf '%s' '${encode(source)}' | base64 -d >"$work/new" || exit 1
backup=$(mktemp -d "$HOME/.flux-cron-XXXXXXXX") || exit 1
cp "$work/current" "$backup/crontab" || exit 1
echo "Копия: $backup/crontab"
readcron
test "$hash" = ${expected} || exit 1
crontab "$work/new" || exit 1
readcron
cmp "$work/current" "$work/new" || { echo 'Проверьте результат записи.'; exit 1; }`
}
export function recommendations(snapshot){
  const actions=[]
  for(const u of snapshot?.units||[])if(u.state==='failed'){
    try{actions.push({label:'Запустить '+u.name,key:'services',text:command('services','start',u)})}catch{}
  }
  for(const c of snapshot?.containers||[])if(c.status.includes('(unhealthy)')||c.state==='exited'&&/Exited \([1-9]/.test(c.status)){
    try{actions.push({label:'Перезапустить '+c.name,key:'docker',text:command('docker','restart',c)})}catch{}
  }
  return actions.slice(0,20)
}
