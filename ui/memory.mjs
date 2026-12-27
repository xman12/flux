import {rootOf,serverKey,manifest,pathsFor,readBatch,readSources,chunksOf,vectorText,tokens,pack,rank,compose} from './knowledge.mjs'
import {redact} from './redact.mjs'
import {destination} from './ssh.mjs'
import './memory.css'

const uuid=()=>crypto.randomUUID()
const when=n=>new Date(n).toLocaleString('ru-RU')
export function projectMemory({$,el,button,call,active,panes,profiles,ssh,nextId,notice,render,chat}){
  const box=$('#memory'),popup=$('#memoryReview'),trigger=$('#memoryButton')
  const head=el('div',box,'','row mem-head')
  el('strong',head,'Память проектов')
  const progress=el('div',head,'','space')
  const cancel=button(head,'Square','Отменить',()=>{
    cancelled=true
    if(request)call(request.scan?'workflowStop':'cancel',{id:request.id})
  })
  cancel.hidden=true
  button(head,'X','',()=>{if(!busy)box.close()}).id='memClose'
  const body=el('div',box,'','mem-body'),side=el('div',body,'','mem-side'),main=el('div',body,'','mem-main')
  const foot=el('div',box,'','mem-foot')
  let data,project,chunks=[],busy=false,cancelled=false,request,loadedId,tab='Поиск',fault
  const read=async slot=>JSON.parse(await call('memoryLoad',{slot})||'null')
  const save=(slot,value)=>call('memorySave',{slot,text:JSON.stringify(value)})
  const remove=slot=>call('memoryDelete',{slot})
  const ready=read('catalog').then(raw=>{data=raw||{projects:[],personal:'',servers:[]}}).catch(e=>{fault=e.message})
  const selected=t=>data?.projects.find(p=>p.id===t?.memoryId)
  const server=p=>ssh.all().find(x=>serverKey(x)===p.scope)
  const label=p=>p.scope==='mac'?'Mac':p.host
  const shared=p=>data.servers.find(s=>s.scope===p.scope)
  const noteList=p=>[...p.notes,...(shared(p)?.notes||[])]
  const info=(text,error=false)=>{foot.textContent=text;foot.classList.toggle('mem-error',error)}
  function update(t){
    if(!t||t!==active())return
    const p=selected(t)
    trigger.classList.toggle('mem-active',!!p)
    trigger.title=p?'Память · '+p.name:'Память проектов '+document.documentElement.dataset.memoryKey
    const marker=$('#memoryBadge')
    marker.hidden=!p
    if(p)marker.textContent='Проект · '+p.name+' · ≈'+p.budget+' ток.'
  }
  async function persist(next){
    await save('catalog',next)
    data=next
    project=data.projects.find(p=>p.id===project?.id)
    update(active())
  }
  const store=async(p,extra={})=>{
    await persist({...data,...extra,projects:[p,...data.projects.filter(v=>v.id!==p.id)]})
    project=p
  }
  async function load(p){
    if(loadedId!==p.index){
      const index=p.index?await read(p.index):null
      if(p.index&&index?.project!==p.id)throw Error('Индекс недоступен. Перестройте его.')
      chunks=index?.chunks||[];loadedId=p.index
    }
    return chunks
  }
  async function work(fn){
    if(busy)return
    busy=true;cancelled=false;body.inert=true
    try{await fn()}catch(e){info(e.message||String(e),true)}
    finally{busy=false;body.inert=false;cancel.hidden=true;progress.textContent='';request=null}
  }
  function ensure(){if(cancelled)throw Error('Отменено. Предыдущий индекс сохранён.')}
  async function api(op,args){
    const id=nextId()
    request={id,scan:op==='memoryScan'}
    try{const r=await call(op,{id,...args});ensure();return r}
    finally{request=null}
  }
  function review(title,description,ok,build){
    if(popup.open)throw Error('Завершите предыдущий просмотр.')
    popup.replaceChildren()
    const row=el('div',popup,'','row')
    el('strong',row,title)
    button(row,'X','',()=>popup.close())
    el('p',popup,description)
    const result=build?.(popup)
    const warning=el('p',popup,'','mem-error')
    return new Promise(resolve=>{
      let value=null
      const yes=button(popup,'Check',ok,()=>{
        try{value=result?result():true;popup.close()}catch(e){warning.textContent=e.message}
      })
      yes.id='memConfirm';yes.className='primary'
      popup.addEventListener('close',()=>resolve(value),{once:true})
      popup.showModal()
    })
  }
  function field(parent,title,value='',tag='input'){
    const label=el('label',parent,title),item=el(tag,label)
    item.value=value
    item.spellcheck=false
    return item
  }
  function btn(parent,icon,text,fn,id){
    const b=button(parent,icon,text,()=>work(fn))
    if(id)b.id=id
    return b
  }
  async function show(){
    await ready
    if(fault)return notice('Память недоступна. '+fault)
    if(busy||box.open||popup.open)return
    project=selected(active())||data.projects[0]
    tab='Поиск';box.showModal()
    await work(draw)
  }
  box.oncancel=e=>{if(busy)e.preventDefault()}
  trigger.onclick=show;$('#memoryBadge').onclick=show
  function sidebar(){
    side.replaceChildren()
    btn(side,'Plus','Новый проект',newProject,'memNew')
    for(const p of data.projects){
      const b=btn(side,'Folder',p.name,async()=>{project=p;tab='Поиск';await draw()})
      b.title=p.root;b.classList.toggle('on',project===p)
      el('small',side,label(p)+(selected(active())===p?' · подключён':''))
    }
  }
  async function draw(){
    sidebar()
    main.replaceChildren()
    if(!project)return newProject()
    const p=project
    const row=el('div',main,'','row mem-title')
    el('strong',row,p.name)
    const bound=selected(active())===p
    btn(row,bound?'X':'Sparkles',bound?'Отключить':'Подключить к чату',async()=>{
      active().memoryId=bound?null:p.id
      update(active())
      if(bound){render();return draw()}
      box.close();chat()
    },'memBind').className=bound?'':'primary'
    el('div',main,label(p)+' · '+p.root,'mem-muted')
    const tabs=el('div',main,'','row mem-tabs')
    for(const [name,icon] of [['Поиск','Search'],['Индекс','Folder'],['Знания','Box'],['Правила','Settings']]){
      const b=btn(tabs,icon,name,async()=>{tab=name;await draw()})
      b.classList.toggle('on',tab===name)
    }
    info(p.index?'Файлы · '+p.files+'   Фрагменты · '+p.count+'   '+when(p.time)+' · '+(p.embedding?.model||'Локальный поиск'):'Нет индекса. Можно использовать правила и заметки.')
    if(tab==='Индекс')return indexPage(p)
    if(tab==='Знания')return notesPage(p)
    if(tab==='Правила')return settings(p)
    await load(p)
    searchPage(p)
  }
  function newProject(){
    main.replaceChildren()
    el('h3',main,'Добавить проект')
    const who=field(main,'Источник','','select')
    who.id='memHost'
    el('option',who,'Этот Mac').value=''
    for(const s of ssh.all())el('option',who,s.name+' · '+destination(s)).value=s.id
    const root=field(main,'Абсолютный путь к папке')
    root.id='memRoot'
    const title=field(main,'Название проекта')
    title.id='memName'
    const t=active()
    who.value=t?.server?.id||''
    who.onchange=()=>{
      root.value=who.value?(who.value===t?.server?.id?t.remoteCwd||'':''):t?.node?.dir||t?.dir||''
      if(!root.value.startsWith('/'))root.value=''
      title.value=root.value.split('/').pop()
    }
    who.onchange()
    el('p',main,'Для SSH используется профиль сервера и вход без запроса пароля. Индекс и заметки будут храниться на Mac. Создание проекта не запускает сканирование.')
    btn(main,'Plus','Добавить',async()=>{
      const srv=ssh.find(who.value),scope=serverKey(srv),path=rootOf(root.value)
      if(who.value&&!srv)throw Error('Обновите профиль SSH.')
      const p=data.projects.find(x=>x.scope===scope&&x.root===path)||{id:uuid(),root:path,scope,host:srv?destination(srv):'Mac',name:(title.value.trim()||path.split('/').pop()).slice(0,100),budget:2400,rules:'',notes:[],exclude:'',auto:true}
      await store(p);tab='Индекс';await draw()
    },'memCreate').className='primary'
    info('Память проекта привязывается к папке и выбранной машине.')
  }
  function indexPage(p){
    const group=el('div',main,'','row mem-fields')
    const provider=field(group,'Поиск','','select')
    provider.id='memProvider'
    el('option',provider,'По словам · без API').value=''
    for(const x of profiles())if(x.base)el('option',provider,x.name+' · '+x.base).value=x.uid
    const model=field(group,'ID embedding-модели',p.embedding?.model||'')
    model.id='memModel';model.placeholder='nomic-embed-text'
    provider.value=p.embedding?.uid||''
    provider.onchange=()=>{model.disabled=!provider.value}
    provider.onchange()
    const exclude=field(main,'Исключить пути от корня · по одному файлу или каталогу на строку',p.exclude,'textarea')
    exclude.rows=3
    el('p',main,'Поддерживаются исходники, документация и конфигурации UTF-8. Скрытые пути, ключи, зависимости, ссылки и большие файлы пропускаются. Для Git учитываются правила игнорирования. Повторный запуск заменит снимок после успешной обработки.')
    const bar=el('div',main,'','row')
    btn(bar,'RefreshCw',p.index?'Переиндексировать':'Собрать индекс',async()=>{
      const source=profiles().find(x=>x.uid===provider.value)
      if(provider.value&&!model.value.trim())throw Error('Укажите ID embedding-модели.')
      const embedding=source?{base:source.base,uid:source.uid,model:model.value.trim()}:null
      await build(p,embedding,exclude.value.trim())
    },'memIndex').className='primary'
    if(p.index){
      btn(bar,'Trash2','Удалить индекс',async()=>{
        if(!await review('Удалить индекс?',p.root+' · Правила и заметки останутся.','Удалить'))return
        await store({...p,index:null,embedding:null,pins:[]});await remove(p.index)
        loadedId=null;chunks=[];await draw()
      })
      el('p',main,'При индексации использовано '+(p.usage||0)+' токенов по данным API. Лимиты и цены зависят от провайдера.')
    }
  }
  async function scan(p,text){
    const srv=server(p)
    if(!srv&&p.scope!=='mac')throw Error('SSH-профиль изменился или удалён. Создайте проект для нового подключения.')
    const result=await api('memoryScan',{text,timeout:90,...(srv?{server:srv,dest:'ssh:'+srv.id}:{dest:'mac',cwd:p.root})})
    if(result.code!==0)throw Error(redact(result.reason||result.out.slice(-300)||'Не удалось прочитать проект.'))
    return result.out
  }
  async function embed(cfg,input){
    if(!profiles().some(p=>p.uid===cfg.uid&&p.base===cfg.base))throw Error('Адрес профиля изменился. Обновите индекс.')
    return api('embeddings',{base:cfg.base,model:cfg.model,input})
  }
  async function build(p,embedding,exclude){
    cancel.hidden=false
    progress.textContent='Список файлов…'
    const omit=exclude.split('\n').map(s=>s.trim().replace(/\/+$/,'')).filter(Boolean)
    const paths=pathsFor(await scan(p,manifest(p.root))).filter(x=>!omit.some(s=>x===s||x.startsWith(s+'/')))
    if(!paths.length)throw Error('Нет подходящих файлов. Проверьте путь и исключения.')
    if(paths.length>1200)throw Error('Найдено '+paths.length+' файлов. Исключите часть папок или выберите подкаталог. Лимит 1200 файлов.')
    const next=[],files=[]
    let size=0,usage=0
    for(let i=0;i<paths.length;i+=16){
      progress.textContent='Чтение '+(i+1)+' / '+paths.length
      const batch=paths.slice(i,i+16)
      const group=readSources(await scan(p,readBatch(p.root,batch)),batch)
      for(const f of group){
        size+=new TextEncoder().encode(f.text).length
        next.push(...chunksOf(f));files.push(f.path)
        if(size>6000000||next.length>2400)throw Error('Превышено 6 МБ или 2400 фрагментов. Добавьте исключения.')
      }
    }
    if(!next.length)throw Error('Нет доступных текстовых файлов.')
    if(embedding){
      const cost=next.reduce((n,c)=>n+tokens(vectorText(c)),0)
      cancel.hidden=true
      if(!await review('Создать векторы?',embedding.model+' · '+embedding.base+'\nЭта модель получит текст и пути файлов ('+files.length+'), примерно '+cost+' токенов. Убедитесь, что в них нет секретов. Автоматическое скрытие неполное.','Отправить файлы',parent=>{
        const select=el('select',parent),preview=el('pre',parent)
        for(const file of files)el('option',select,file)
        select.onchange=()=>{preview.textContent=next.filter(c=>c.path===select.value).map(c=>c.text).join('\n')}
        select.onchange()
      }))return
      cancel.hidden=false
      let dimension
      for(let i=0;i<next.length;i+=12){
        progress.textContent='Векторы '+(i+1)+' / '+next.length
        const batch=next.slice(i,i+12)
        const r=await embed(embedding,batch.map(vectorText))
        usage+=r.tokens
        r.vectors.forEach((v,j)=>{
          dimension??=v.length
          if(v.length!==dimension)throw Error('Размерность векторов меняется.')
          batch[j].vector=pack(v)
        })
      }
    }
    ensure()
    cancel.hidden=true
    const index=uuid()
    await save(index,{project:p.id,chunks:next})
    try{await store({...p,index,embedding,exclude,usage,pins:[],files:files.length,count:next.length,time:Date.now()})}
    catch(e){await remove(index);throw e}
    loadedId=index;chunks=next
    if(p.index)await remove(p.index)
    tab='Поиск';await draw()
  }
  async function find(p,query,semantic){
    const source=await load(p)
    let vector
    if(semantic&&p.embedding&&query.trim()){
      const q=redact(query)
      if(!await review('Поиск по смыслу',p.embedding.model+' · '+p.embedding.base+'\nМодель получит поисковый запрос.','Найти',parent=>{el('pre',parent,q)}))return null
      cancel.hidden=false
      const pending=!box.open
      if(pending){
        popup.replaceChildren()
        el('p',popup,'Поиск по смыслу · '+p.embedding.model)
        button(popup,'Square','Отменить',()=>cancel.click())
        popup.oncancel=e=>{e.preventDefault();cancel.click()}
        popup.showModal()
      }
      let result
      try{result=await embed(p.embedding,[q])}
      finally{if(pending){popup.oncancel=null;popup.close();await new Promise(resolve=>popup.addEventListener('close',resolve,{once:true}))}}
      vector=result.vectors[0];pack(vector)
      cancel.hidden=true
      info('Запрос к embedding-модели · '+(result.tokens||'нет данных о')+' ток.')
    }
    return rank(source,query,vector)
  }
  function searchPage(p){
    const row=el('div',main,'','row')
    const q=el('input',row)
    q.id='memQuery';q.placeholder='Функция, фраза, имя файла…'
    const list=el('div',main,'','mem-results')
    const run=async semantic=>{
      const results=await find(p,q.value,semantic)
      if(results)showResults(results)
    }
    const search=btn(row,'Search','Найти',()=>run(false),'memFind')
    if(p.embedding)btn(row,'Sparkles','По смыслу',()=>run(true),'memSemantic')
    q.onkeydown=e=>{if(e.key==='Enter')search.click()}
    function showResults(results){
      list.replaceChildren()
      el('small',list,results.length?'Фрагментов · '+results.length+' · показано до 60':p.index?'Совпадений нет':'Создайте индекс во вкладке «Индекс».')
      for(const c of results.slice(0,60)){
        const card=el('div',list,'','mem-card')
        const line=el('div',card,'','row')
        el('strong',line,c.path+':'+c.line)
        const id=chunks.findIndex(x=>x.path===c.path&&x.line===c.line&&x.text===c.text)
        const b=btn(line,'Paperclip',(project.pins||[]).includes(id)?'Открепить':'Закрепить',async()=>{
          const pins=new Set(project.pins||[])
          if(pins.has(id))pins.delete(id);else pins.add(id)
          await store({...project,pins:[...pins]})
          b.lastChild.textContent=pins.has(id)?'Открепить':'Закрепить'
          info('Закреплено фрагментов · '+pins.size)
        })
        el('pre',card,c.text)
      }
    }
    const pins=new Set(p.pins||[])
    showResults([...chunks.filter((_,i)=>pins.has(i)),...chunks.filter((_,i)=>!pins.has(i))])
  }
  async function editNote(p,old,initial=''){
    const result=await review(old?'Изменить знание':'Новое знание',p.name+' · '+label(p),'Сохранить',parent=>{
      const title=field(parent,'Название',old?.title||'')
      const body=field(parent,'Текст',old?.text||redact(initial),'textarea')
      body.rows=8
      const scope=field(parent,'Где учитывать','','select')
      el('option',scope,'Только этот проект').value='project'
      if(p.scope!=='mac')el('option',scope,'Все проекты этого SSH-сервера').value='server'
      scope.value=old?.scope||'project'
      return ()=>{
        const text=body.value.trim(),name=title.value.trim()
        if(!name||!text||name.length>120||text.length>12000)throw Error('Нужны название до 120 символов и текст до 12 000 символов.')
        if(redact(name+'\n'+text)!==name+'\n'+text)throw Error('Уберите возможные секреты.')
        return {id:old?.id||uuid(),title:name,text,scope:scope.value,time:Date.now()}
      }
    })
    if(result)await changeNote(p,result)
  }
  async function changeNote(p,n,drop=false){
    const notes=p.notes.filter(x=>x.id!==n.id),sharedNotes=(shared(p)?.notes||[]).filter(x=>x.id!==n.id)
    if(!drop)(n.scope==='server'?sharedNotes:notes).unshift(n)
    const servers=data.servers.filter(x=>x.scope!==p.scope)
    if(sharedNotes.length)servers.push({scope:p.scope,notes:sharedNotes})
    await store({...p,notes},{servers})
    if(box.open)await draw()
  }
  function notesPage(p){
    btn(main,'Plus','Добавить знание',()=>editNote(p),'memNote')
    for(const n of noteList(p)){
      const card=el('div',main,'','mem-card'),bar=el('div',card,'','row')
      el('strong',bar,n.title)
      btn(bar,'Pencil','Изменить',()=>editNote(p,n))
      btn(bar,'Trash2','Удалить',async()=>{
        if(await review('Удалить знание?',n.title+(n.scope==='server'?' · Во всех проектах сервера':''),'Удалить'))await changeNote(p,n,true)
      })
      el('small',card,(n.scope==='server'?'Сервер':'Проект')+' · '+when(n.time))
      el('pre',card,n.text)
    }
    if(!noteList(p).length)el('p',main,'Записывайте принятые решения, договорённости и особенности окружения. Ответ ассистента можно сохранить кнопкой «Запомнить» в чате.')
  }
  function settings(p){
    const personal=field(main,'Личные правила для всех подключённых проектов',data.personal,'textarea')
    personal.rows=3
    const rules=field(main,'Правила этого проекта',p.rules,'textarea')
    rules.rows=4
    const budget=field(main,'Бюджет материалов проекта в токенах · оценка от 256 до 32 000',p.budget)
    budget.type='number'
    const wrap=el('label',main,'','row')
    const automatic=el('input',wrap)
    automatic.type='checkbox';automatic.checked=p.auto
    wrap.append('Автоматически подбирать фрагменты к каждому вопросу')
    el('p',main,'Если подбор выключен, в контекст входят правила, знания и закреплённые фрагменты. Перед отправкой можно проверить и сократить текст.')
    const bar=el('div',main,'','row')
    btn(bar,'Trash2','Удалить проект',async()=>{
      if(!await review('Удалить проект?',p.root+'\nБудут удалены локальный индекс, правила и заметки проекта. Исходные файлы и общие правила останутся.','Удалить'))return
      const projects=data.projects.filter(x=>x.id!==p.id)
      const servers=data.servers.filter(s=>projects.some(x=>x.scope===s.scope))
      if(servers.length<data.servers.length&&!await review('Удалить общие знания сервера?','Это последний проект сервера. Его общие заметки тоже будут удалены.','Удалить'))return
      if(p.index)await remove(p.index)
      await persist({...data,projects,servers})
      for(const t of panes())if(t.memoryId===p.id)t.memoryId=null
      render();chunks=[];loadedId=null;project=projects[0];tab='Поиск';await draw()
    },'memDelete')
    btn(bar,'Save','Сохранить',async()=>{
      const n=Number(budget.value)
      if(!Number.isInteger(n)||n<256||n>32000)throw Error('Проверьте бюджет.')
      const text=personal.value+'\n'+rules.value
      if(text.length>16000||redact(text)!==text)throw Error('Сократите правила или уберите секреты.')
      await store({...p,budget:n,auto:automatic.checked,rules:rules.value},{personal:personal.value})
      info('Правила сохранены')
    },'memSave').className='primary'
  }
  async function prepare(t,question,profile,role){
    const p=selected(t)
    if(!p)return {text:'',id:null}
    if(busy||popup.open||box.open)throw Error('Завершите работу с памятью проекта.')
    busy=true
    cancelled=false
    try{
      const source=await load(p)
      const hits=p.auto&&source.length?await find(p,question,!!p.embedding):[]
      if(hits===null)return null
      const text=compose({rules:[data.personal,p.rules].filter(Boolean).join('\n'),notes:noteList(p),pinned:(p.pins||[]).map(i=>source[i]).filter(Boolean),hits,overview:p.auto?source:[],budget:p.budget})
      const approved=await review(p.name+' · '+(role==='agent'?'Агент':'Чат'),label(p)+' · '+p.root+'\n'+profile.model+' · '+profile.base+'\nПроверьте материалы. Вложение добавится к запросу. '+(role==='agent'?'Агент использует его для плана и последующих шагов.':''),'Продолжить',parent=>{
        const body=field(parent,'Материалы проекта',text,'textarea')
        body.rows=13
        const meter=el('p',parent)
        body.oninput=()=>{meter.textContent='≈ '+tokens(body.value)+' / '+p.budget+' ток. · '+(body.value.length+question.length)+' / '+profile.budget+' симв. без истории и служебных инструкций'}
        body.oninput()
        return ()=>{
          if(tokens(body.value)>p.budget||body.value.length+question.length>profile.budget)throw Error('Сократите вложение или увеличьте лимит.')
          return {id:p.id,text:redact(body.value),scope:p.scope,root:p.root}
        }
      })
      return approved
    }finally{busy=false;request=null;cancel.hidden=true}
  }
  return {show,update,prepare,selected,remember:async(t,m)=>{
    const p=selected(t)
    if(!p||busy)return
    try{await editNote(p,null,m.content);update(t)}catch(e){notice(e.message)}
  }}
}
