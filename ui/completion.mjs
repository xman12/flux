// Fixed vocabulary only. Never invoke a CLI to discover its options.
const commands=new Map(Object.entries({
  git:'status add commit push pull fetch checkout switch branch diff log clone restore stash merge rebase remote reset show tag init cherry-pick worktree config',
  'git remote':'add remove rename set-url show',
  'git stash':'push pop list apply show drop',
  docker:'ps compose run exec logs build images pull push start stop restart inspect container network volume',
  'docker compose':'up down logs ps build exec run restart stop start pull',
  npm:'install run test start ci init uninstall update list publish audit cache',
  pnpm:'install run add remove dev build test exec dlx',
  yarn:'install add remove run dev build test',
  go:'run build test mod get install fmt vet clean env version',
  'go mod':'tidy download init vendor verify edit',
  brew:'install search list info update upgrade uninstall services',
  kubectl:'get describe logs exec apply delete config rollout port-forward',
  cargo:'run build test check fmt clippy add update clean'
}))
const options=new Map(Object.entries({
  'git status':'--short --branch --porcelain --ignored -s -b',
  'git commit':'-m --message --amend --no-edit --signoff -a',
  'git log':'--oneline --graph --all --decorate --stat --author --since',
  'git diff':'--staged --cached --stat --name-only',
  'git push':'--set-upstream --tags --dry-run -u',
  'git branch':'--all --list --show-current -a',
  'docker compose up':'-d --detach --build --no-build',
  'docker ps':'-a --all --format --quiet',
  'npm install':'--save-dev --global --dry-run -D -g',
  ls:'-la -l -a -lh -al -R', grep:'-i -r -n -v -E --color', curl:'-I -L -o -H --silent --verbose'
}))

export function suggestions(text,cursor,history,res,auto){
  const prefix=text.slice(0,cursor),items=[],seen=new Set([prefix])
  function add(start,word,label,kind){
    const line=prefix.slice(0,start)+word
    if(seen.has(line)||/[\x00-\x1f\x7f]/.test(word))return
    seen.add(line)
    items.push({start,word,label,kind,tail:line.startsWith(prefix)?line.slice(prefix.length):''})
  }
  if(auto&&prefix.length>=2){
    for(const line of history){
      if(line.startsWith(prefix))add(0,line,line,'История')
      if(items.length===4)break
    }
  }
  const segment=prefix.split(/[|;&\n]/).pop().trimStart().replace(/^sudo\s+/,'')
  const token=segment.match(/\S*$/)[0]
  const command=segment.slice(0,segment.length-token.length).trim().replace(/\s+/g,' ')
  const flag=token.startsWith('-')
  const list=(flag?options:commands).get(command)
  for(const word of list?.split(' ')||[]){
    if(word.startsWith(token))add(cursor-token.length,word,word,flag?'Флаг':'Подкоманда')
  }
  const typed=prefix.slice(res.start)
  if(!auto||!res.words.includes(typed)){
    for(const name of res.words){
      // Escape shell syntax while retaining an initial ~/ for home expansion.
      const word=name.replace(/[^\p{L}\p{M}\p{N}_./+-]/gu,(ch,i)=>ch==='~'&&!i&&name.startsWith('~/')&&typed.startsWith('~')?ch:'\\'+ch)
      add(res.start,word,name,name.endsWith('/')?'Каталог':command||name.includes('/')?'Файл':'Команда')
    }
  }
  return items
}
