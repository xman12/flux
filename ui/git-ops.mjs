import {normalizeFile} from './admin.mjs'

const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
const bad=/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFD]/u
function safe(s){
  if(typeof s!=='string'||!s||bad.test(s))throw Error('Проверьте значение. Не допускаются управляющие символы.')
  return s
}
function ref(s){
  if(safe(s).startsWith('-')||s==='HEAD'||s.includes('..')||s.includes('@{')||/[ ~^:?*\[\\]/.test(s))throw Error('Недопустимое имя ссылки Git.')
  return quote(s)
}
function hash(s){
  if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s))throw Error('Неизвестный объект Git.')
  return s
}
export function fileArg(path){
  if(safe(path).startsWith('/')||path.split('/').some(x=>!x||x==='.'||x==='..'||/^\.git$/i.test(x)))throw Error('Недопустимый путь.')
  return quote(path)
}
export function allowedFile(root,path){
  fileArg(path)
  return normalizeFile(root,root+'/'+path)
}
export function setup(dir){
  if(!safe(dir).startsWith('/'))throw Error('Введите абсолютный путь к репозиторию.')
  return `export LC_ALL=C GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0 GIT_LITERAL_PATHSPECS=1 GIT_PAGER=cat GIT_EDITOR=false GIT_MERGE_AUTOEDIT=no
export GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes'
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_COMMON_DIR
CDPATH=; cd -P ${quote(dir)} || exit 1
g(){ git -c color.ui=false -c core.quotePath=false --no-pager "$@"; }
root=$(g rev-parse --show-toplevel) || exit 1
cd -P "$root" || exit 1
head=$(g rev-parse --verify HEAD 2>/dev/null || echo unborn)
branch=$(g symbolic-ref -q --short HEAD || echo '')
conflict(){ echo 'Состояние Git изменилось. Обновите репозиторий.'; exit 1; }
`
}
// Keep machine-readable fields separate from paths, including names with spaces.
export const overview=`merge=no
test ! -f "$(g rev-parse --git-path MERGE_HEAD)" || merge=yes
remotes=$(g remote) || exit 1
printf 'FLUXGIT\\000%s\\000%s\\000%s\\000%s\\000%s\\000' "$root" "$head" "$branch" "$merge" "$remotes"
g status --porcelain=v1 -z --branch --no-renames --untracked-files=all || exit 1
printf 'FLUXEND\\000'`
export function parseRepo(out){
  const parts=out.split('\0'),i=parts.indexOf('FLUXGIT')
  if(i<0||parts.at(-2)!=='FLUXEND')throw Error('Неполный ответ Git.')
  const [root,head,branch,merging,names,summary]=parts.slice(i+1,i+7)
  if(!safe(root).startsWith('/')||!summary?.startsWith('## '))throw Error('Не удалось определить рабочее дерево Git.')
  if(head!=='unborn')hash(head)
  const files=[]
  for(const entry of parts.slice(i+7,-2)){
    const state=entry.slice(0,2),path=entry.slice(3)
    if(entry[2]!==' '||!path)throw Error('Некорректный вывод git status.')
    const conflict=['DD','AU','UD','UA','DU','AA','UU'].includes(state)
    const staged=!conflict&&![' ','?'].includes(state[0])
    const work=!conflict&&state[1]!==' '
    const internal=path.split('/').some(x=>x==='.flux-backups'||x.startsWith('.flux-stage-'))
    if(!internal||staged||conflict)files.push({path,state,conflict,staged,work,internal})
  }
  return {root,head,branch,merging:merging==='yes',remotes:names.split('\n').filter(Boolean),summary:summary.slice(3),files}
}
export function pin(repo){
  return `test "$root" = ${quote(repo.root)} && test "$head" = ${quote(repo.head)} && test "$branch" = ${quote(repo.branch)} || conflict\n`
}
export const history="g log --graph --all --topo-order -150 --date=short --format='%H%x09%ad%x09%an%x09%s%x09%d'"
export const branches="g for-each-ref --format='%(refname)%09%(objectname)%09%(upstream:short)%09%(upstream:track)%09%(symref)' refs/heads refs/remotes"
export const stashes="g stash list --format='%gd%x09%H%x09%gs'"
export const cached='g diff --cached --no-ext-diff --no-textconv'
export function inspect(kind,value){
  if(kind==='log')return 'g show --no-ext-diff --no-textconv --format=fuller '+hash(value)
  if(kind==='stash')return 'g stash show --no-ext-diff --no-textconv -p '+hash(value)
  const arg=fileArg(value)
  if(kind==='index')return cached+' -- '+arg
  if(kind==='new')return 'g diff --no-index --no-ext-diff --no-textconv -- /dev/null '+arg+'; rc=$?; test "$rc" -le 1'
  if(kind==='work')return 'g diff --no-ext-diff --no-textconv -- '+arg
  throw Error('Неизвестное сравнение.')
}
export function change(repo,op,x={}){
  switch(op){
    case 'stage':
      allowedFile(repo.root,x.path)
      return 'g add -- '+fileArg(x.path)
    case 'unstage':return (repo.head==='unborn'?'g rm --cached -- ':'g restore --staged -- ')+fileArg(x.path)
    case 'commit':{
      const message=x.message.trim()
      if(!message||message.length>8000||message.includes('\0'))throw Error('Введите сообщение коммита до 8000 символов.')
      return `test "$(g write-tree)" = ${hash(x.tree)} || conflict\ng commit -m ${quote(message)}`
    }
    case 'create':return 'g switch -c '+ref(x.name)
    case 'switch':return 'g switch --no-guess '+ref(x.name)
    case 'track':return 'g switch --track '+ref(x.name)
    case 'delete':return 'g branch -d -- '+ref(x.name)
    case 'merge':return 'g merge --no-edit '+hash(x.id)
    case 'abort':return 'g merge --abort'
    case 'stash':return 'g stash push -m '+quote(safe(x.message||'Flux'))
    case 'apply':case 'pop':case 'drop':{
      if(!/^stash@\{\d+\}$/.test(x.name))throw Error('Недопустимая запись stash.')
      return `test "$(g rev-parse --verify ${quote(x.name)})" = ${hash(x.id)} || conflict\ng stash ${op} ${quote(x.name)}`
    }
    case 'fetch':case 'pull':case 'push':{
      if(!repo.remotes.includes(x.remote))throw Error('Выберите существующий remote.')
      const remote=ref(x.remote)
      if(op==='fetch')return 'g fetch '+remote
      if(!repo.branch)throw Error('Сначала переключитесь на локальную ветку.')
      const target=ref('refs/heads/'+repo.branch)
      return op==='push'?'g push --set-upstream '+remote+' HEAD:'+target:'g pull --ff-only '+remote+' '+target
    }
    default:throw Error('Действие Git не поддерживается.')
  }
}
export function remoteInfo(remote,push){
  return 'g remote get-url '+(push?'--push ':'')+'--all '+ref(remote)
}
export function commitPreview(repo){
  const merge=repo.merging?'test -f "$(g rev-parse --git-path MERGE_HEAD)" || conflict':''
  return merge+'\ntree=$(g write-tree) || exit 1\nprintf "FLUXTREE %s\\n" "$tree"\n'+cached
}
export function parseTree(out){
  const m=out.match(/^FLUXTREE ([0-9a-f]+)\n/)
  if(!m)throw Error('Не удалось проверить индекс.')
  return {tree:hash(m[1]),diff:out.slice(m[0].length)}
}
