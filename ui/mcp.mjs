import {parseProfile,endpoint,permission,argObject,catalogue,output} from './mcp-data.mjs'
import {redact} from './redact.mjs'
import './mcp.css'

const uuid=()=>crypto.randomUUID()
const safe=e=>redact(String(e?.message||e)).slice(0,600)
export function mcpCenter({$,button,el,call,current,active,saveLayout,notice,approve,restricted,stopTask}){
  const box=$('#mcp'),review=$('#mcpReview')
  const head=el('div',box,'','row mcp-head')
  el('strong',head,'Центр MCP')
  const context=el('div',head,'','space')
  const cancel=button(head,'Square','Остановить',()=>{if(inFlight)disconnect(inFlight)})
  cancel.hidden=true
  button(head,'X','',()=>{if(!busy)box.close()}).id='mcpClose'
  box.oncancel=e=>{if(busy)e.preventDefault()}
  const body=el('div',box,'','mcp-body'),side=el('div',body,'','mcp-side'),main=el('div',body,'','mcp-main')
  const foot=el('div',box,'','mcp-foot')
  const sessions=new Map(),issues=new Map(),results=new Map(),pending=new Set()
  let db,selected,busy=false,inFlight,page='tools',queue=Promise.resolve()
  const ready=call('mcpLoad').then(raw=>{db=JSON.parse(raw)}).catch(e=>notice(safe(e)))
  const scope=()=>current().mcpId
  const servers=()=>db.servers.filter(s=>s.scope===scope())
  const get=id=>db.servers.find(s=>s.id===id)
  const status=(v,bad=false)=>{foot.textContent=v;foot.classList.toggle('bad',bad)}
  function update(fn,extra={}){
    const job=queue.then(async()=>{
      const next=fn(db)
      await call('mcpSave',{text:JSON.stringify(next),...extra})
      db=next
    })
    queue=job.catch(()=>{})
    return job
  }
  function save(s,extra={}){
    return update(d=>({...d,servers:[s,...d.servers.filter(x=>x.id!==s.id)]}),{server:s.id,...extra})
  }
  function disconnect(id){
    const old=sessions.get(id)
    sessions.delete(id)
    return call('mcpStop',{server:id,session:old?.session}).catch(e=>notice(safe(e)))
  }
  window.mcpLost=(id,session,reason)=>{
    if(sessions.get(id)?.session!==session)return
    sessions.delete(id);issues.set(id,safe(reason))
    if(box.open&&!busy&&page==='tools'){draw();status(safe(reason),true)}
    else if(get(id)?.scope===scope())notice('MCP · '+get(id).name+' · '+safe(reason))
  }
  function action(parent,icon,label,fn,id){
    const b=button(parent,icon,label,async()=>{
      if(busy)return
      busy=true;body.inert=true
      try{await fn()}catch(e){status(safe(e),true)}
      finally{busy=false;body.inert=false;cancel.hidden=true;inFlight=null}
    })
    if(id)b.id=id
    return b
  }
  function confirm(title,detail,accept){
    review.replaceChildren()
    el('strong',review,title)
    el('pre',review,detail)
    const row=el('div',review,'','row')
    button(row,'X','Отмена',()=>review.close('no'))
    button(row,'Check',accept,()=>review.close('yes')).className='primary'
    review.returnValue='no'
    return new Promise(resolve=>{
      review.addEventListener('close',()=>resolve(review.returnValue==='yes'),{once:true})
      review.showModal()
    })
  }
  const route=(p,id=selected)=>{page=p;selected=id;draw()}
  function draw(){
    context.textContent=current().name
    side.replaceChildren();main.replaceChildren()
    action(side,'Plus','Добавить сервер',()=>route('edit',null),'mcpNew')
    action(side,'History','Журнал вызовов',()=>route('log'),'mcpLog').classList.toggle('on',page==='log')
    el('small',side,'СЕРВЕРЫ · '+servers().length)
    for(const s of servers()){
      const b=action(side,s.transport==='http'?'Server':'Terminal',s.name,()=>route('tools',s.id))
      b.classList.toggle('on',selected===s.id&&page!=='log')
      el('small',side,sessions.has(s.id)?'● Подключён':issues.has(s.id)?'Ошибка подключения':'Отключён',sessions.has(s.id)?'connected':'')
    }
    status('Серверы и разрешения действуют только в этом пространстве. Подключение выполняется вручную.')
    if(page==='log')return logs()
    const s=servers().find(x=>x.id===selected)
    if(page==='edit'||!s)return form(s)
    const state=sessions.get(s.id)
    const row=el('div',main,'','row')
    el('strong',row,s.name,'space')
    action(row,'Pencil','Изменить',()=>route('edit'),'mcpEdit')
    action(row,'Trash2','Удалить',async()=>{
      if(!await confirm('Удалить сервер?',s.name+' · '+s.address+'\nПрофиль, его разрешения и токен будут удалены.','Удалить'))return
      await disconnect(s.id)
      await update(d=>({...d,servers:d.servers.filter(x=>x.id!==s.id)}))
      route('tools',servers()[0]?.id||null)
    },'mcpDelete')
    el('pre',main,endpoint(s))
    const actions=el('div',main,'','row')
    action(actions,'RefreshCw',state||issues.has(s.id)?'Переподключить':'Подключить',()=>connect(s),'mcpConnect').className='primary'
    if(!state){
      el('p',main,'После подключения Flux запросит список инструментов. По умолчанию доступ ко всем инструментам закрыт.')
      if(issues.has(s.id))status(issues.get(s.id),true)
      return
    }
    action(actions,'Activity','Проверить',async()=>{
      const start=Date.now()
      await request(s,'mcpPing',{session:state.session})
      status('Сервер ответил на ping за '+(Date.now()-start)+' мс')
    },'mcpPing')
    action(actions,'Square','Отключить',async()=>{await disconnect(s.id);draw()},'mcpDisconnect')
    el('p',main,state.name+' '+state.release+' · MCP '+state.version+' · Инструменты · '+state.tools.length+' · '+state.ms+' мс')
    const q=el('input',main);q.placeholder='Поиск по названию или описанию'
    const list=el('div',main)
    function filter(){
      list.replaceChildren()
      const items=state.tools.filter(t=>(t.name+' '+(t.description||'')).toLowerCase().includes(q.value.toLowerCase()))
      let shown=0
      function batch(){
        for(const t of items.slice(shown,shown+30))toolCard(list,s,state,t)
        shown+=30
        if(shown<items.length)button(list,'Plus','Показать ещё',b=>{b.remove();batch()})
      }
      batch()
      if(!items.length)el('p',list,'Инструменты не найдены')
    }
    q.oninput=filter;filter()
    status('Доступ агента раскрывает модели имя, описание и схему. Каждый вызов требует подтверждения.')
  }
  function form(s){
    el('strong',main,s?'Изменить подключение':'Новое подключение')
    const field=(title,id,value='',type='input')=>{
      const item=el(type,el('label',main,title))
      item.id=id;item.value=value;item.spellcheck=false
      return item
    }
    const name=field('Название','mcpName',s?.name)
    const transport=field('Транспорт','mcpTransport','','select')
    el('option',transport,'Streamable HTTP · удалённый или локальный').value='http'
    el('option',transport,'stdio · программа на Mac').value='stdio'
    transport.value=s?.transport||'http'
    const address=field('Адрес сервера или абсолютный путь к программе','mcpAddress',s?.address)
    const args=field('Аргументы запуска · массив строк JSON','mcpArgs',JSON.stringify(s?.args||[]),'textarea')
    const token=field('Bearer-токен · Связка ключей macOS. Оставьте пустым, чтобы сохранить прежний для этого адреса.','mcpToken')
    token.type='password';token.autocomplete='off'
    const clear=field('Удалить сохранённый токен ','mcpClear');clear.type='checkbox'
    const hint=el('p',main)
    transport.onchange=()=>{
      const local=transport.value==='stdio'
      address.placeholder=local?'/opt/homebrew/bin/node':'https://example.org/mcp'
      args.parentElement.hidden=!local;token.parentElement.hidden=local;clear.parentElement.hidden=local||!s
      hint.textContent=local?'Запускайте только доверенные программы. Процесс получит права вашего пользователя Mac. Аргументы хранятся открыто, не указывайте секреты.':'Для внешнего сервера нужен HTTPS. HTTP в локальной сети передаёт данные без шифрования.'
    }
    transport.onchange()
    const row=el('div',main,'','row')
    if(s)action(row,'X','Отмена',()=>route('tools'))
    action(row,'Save','Сохранить',async()=>{
      const params=parseProfile({name:name.value,transport:transport.value,address:address.value,args:transport.value==='stdio'?JSON.parse(args.value):[]})
      const profile={...params,scope:scope(),id:s?.id||uuid(),grants:[]}
      if(s&&!await confirm('Обновить сервер?',s.name+' · Текущее подключение будет закрыто, разрешения сброшены.','Обновить'))return
      if(s)await disconnect(s.id)
      const secret=clear.checked?'':token.value||undefined
      await save(profile,profile.transport==='http'?{secret}:{})
      token.value='';issues.delete(profile.id);route('tools',profile.id)
    },'mcpSave').className='primary'
  }
  async function request(s,op,extra={}){
    inFlight=s.id;cancel.hidden=false
    status('Ожидание ответа · '+s.name)
    try{return await call(op,{server:s.id,...extra})}
    catch(e){sessions.delete(s.id);issues.set(s.id,safe(e));draw();throw e}
    finally{inFlight=null;cancel.hidden=true}
  }
  async function connect(s){
    const local=s.transport==='stdio'
    if(!await confirm(local?'Запустить процесс на Mac?':'Подключиться к серверу?',s.name+'\n'+endpoint(s)+'\n\n'+(local?'Программа работает с правами вашего пользователя вне каталога агента. Запускайте только проверенные серверы.':'Сервер получит запрос и сохранённый для него токен, если он задан.'),'Подключить'))return
    if(sessions.has(s.id))await disconnect(s.id)
    const start=Date.now()
    const state=await request(s,'mcpOpen')
    sessions.set(s.id,{...state,ms:Date.now()-start})
    issues.delete(s.id);draw()
  }
  function toolCard(list,s,state,t){
    const card=el('div',list,'','mcp-card'),bar=el('div',card,'','row')
    el('strong',bar,t.name,'space')
    const mode=el('select',bar,'','mcp-mode')
    for(const [key,label] of [['off','Запрещён'],['manual','Только вручную'],['agent','Агент и вручную']])el('option',mode,label).value=key
    mode.value=permission(get(s.id),t)
    const hint=el('p',card,t.description||'Без описания')
    if(t.annotations?.destructiveHint===true)el('strong',card,'Сервер отметил действие как разрушительное','bad')
    const details=el('details',card)
    el('summary',details,'Схема и ручной вызов')
    el('pre',details,JSON.stringify(t.inputSchema,null,2))
    const args=el('textarea',details,'','mcp-args');args.rows=3;args.value='{}'
    const invoke=action(details,'Terminal','Вызвать…',async()=>{
      const a=argObject(args.value)
      const value=await run({s,t,session:state},a,null)
      outputBox.textContent=value.error||value.content
      status(value.error?'Ошибка вызова':'Результат получен',!!value.error)
    })
    invoke.className='mcp-invoke';invoke.disabled=mode.value==='off'
    const outputBox=el('pre',details,'','mcp-output')
    mode.onchange=async()=>{
      if(busy)return
      busy=true;body.inert=true
      try{
        const old=get(s.id)
        const grants=old.grants.filter(g=>g.name!==t.name)
        if(mode.value!=='off')grants.push({name:t.name,signature:t.signature,mode:mode.value})
        await save({...old,grants})
        status('Доступ сохранён · '+t.name)
      }catch(e){status(safe(e),true)}
      finally{
        mode.value=permission(get(s.id),t);invoke.disabled=mode.value==='off';busy=false;body.inert=false
      }
    }
    if(get(s.id).grants.some(g=>g.name===t.name&&g.signature!==t.signature))hint.prepend('Описание изменилось. Нужна повторная проверка. ')
  }
  async function run({s,t,session},args,agent){
    const verify=()=>{
      const latest=get(s.id)
      if(!latest||latest.scope!==scope()||sessions.get(s.id)!==session||permission(latest,t)==='off'||
         agent&&(permission(latest,t)!=='agent'||active()!==agent.pane||restricted(agent.pane)||agent.pane.agentAbort))
        throw stopTask('Подключение, пространство или разрешение MCP изменилось.')
    }
    verify()
    if(pending.has(s.id))throw Error('Сервер занят.')
    pending.add(s.id)
    const text=JSON.stringify(args,null,2)
    const detail=s.name+' · '+endpoint(s)+'\n'+t.name+'\n'+text+'\n\nДействие выполняется с правами MCP-сервера. Отменить его последствия автоматически нельзя.'
    const event={id:uuid(),at:Date.now(),scope:s.scope,server:s.name,name:t.name,source:agent?'Агент':'Вручную',status:'Отклонено',ms:0}
    let start
    try{
      const ok=agent?await approve(agent.pane,'mcp',{path:'Модель · '+agent.model,content:detail}):await confirm('Вызвать инструмент MCP?',detail,'Выполнить')
      if(!ok)throw stopTask('Вызов MCP отклонён.')
      if(agent)await agent.ensure()
      verify()
      start=Date.now()
      if(agent)agent.pane.mcpCancel=()=>disconnect(s.id)
      else{inFlight=s.id;cancel.hidden=false;status('Выполняется · '+t.name)}
      const raw=await call('mcpInvoke',{server:s.id,session:session.session,name:t.name,args})
      const value=output(raw)
      event.status=value.error?'Ошибка':'Готово'
      results.set(event.id,value.error||value.content)
      if(agent){await agent.ensure();verify()}
      return value
    }catch(e){
      if(start){event.status='Сбой · проверьте результат';results.set(event.id,safe(e))}
      throw stopTask(safe(e))
    }finally{
      if(agent)agent.pane.mcpCancel=null
      pending.delete(s.id)
      if(start)event.ms=Date.now()-start
      try{await update(d=>({...d,events:[event,...d.events].slice(0,250)}))}catch(e){notice(safe(e))}
      for(const id of results.keys())if(!db.events.some(e=>e.id===id))results.delete(id)
      if(!agent&&!sessions.has(s.id))draw()
    }
  }
  function logs(){
    const row=el('div',main,'','row')
    el('strong',row,'Журнал вызовов','space')
    action(row,'Trash2','Очистить',async()=>{
      if(!await confirm('Очистить журнал?',current().name,'Удалить'))return
      const id=scope()
      const removed=db.events.filter(e=>e.scope===id)
      await update(d=>({...d,events:d.events.filter(e=>e.scope!==id)}))
      removed.forEach(e=>results.delete(e.id));draw()
    })
    el('p',main,'После перезапуска остаются время, названия, источник, статус и длительность. Текст результатов хранится только до закрытия Flux.')
    for(const e of db.events.filter(e=>e.scope===scope())){
      const card=el('details',main,'','mcp-card')
      el('summary',card,e.server+' · '+e.name+' · '+e.status)
      el('p',card,new Date(e.at).toLocaleString('ru-RU')+' · '+e.source+' · '+e.ms+' мс')
      el('pre',card,results.get(e.id)||'Нет текста результата')
    }
  }
  async function show(){
    await ready
    if(!db)return notice('Настройки MCP недоступны.')
    if($('dialog[open]'))return
    if(!scope()){current().mcpId=uuid();saveLayout()}
    selected=servers().find(s=>s.id===selected)?.id||servers()[0]?.id
    route('tools');box.showModal()
  }
  function agent(pane,model,ensure){
    if(!db||!scope()||restricted(pane)||pane!==active())return {tools:[]}
    const {tools,map}=catalogue(db.servers,sessions,scope())
    return {tools,invoke:(name,raw)=>{
      if(!map.has(name))throw stopTask('Неизвестный инструмент MCP.')
      return run(map.get(name),argObject(raw),{pane,model,ensure})
    }}
  }
  function remove(space){
    if(!space.mcpId||!db)return
    const id=space.mcpId
    for(const s of db.servers.filter(s=>s.scope===id))disconnect(s.id)
    update(d=>({servers:d.servers.filter(s=>s.scope!==id),events:d.events.filter(e=>e.scope!==id)})).catch(e=>notice(safe(e)))
  }
  $('#mcpButton').onclick=show
  return {show,agent,remove}
}
