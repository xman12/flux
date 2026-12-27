import {parameters,steps,planFor,nextTime,parseDraft,execute} from './workflows.mjs'
import {redact} from './context.js'
import {contextFor} from './model-config.mjs'
import {destination} from './ssh.mjs'
import './automation.css'

const uuid=()=>crypto.randomUUID()
const stamp=time=>new Date(time).toLocaleString('ru-RU')
const localDate=t=>new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,16)
const templates=[['Состояние системы','uptime\ndf -h'],['Содержимое каталога','ls -la {{path}}'],['Версия системы','uname -a']]
const system='Создай сценарий Flux. Верни только JSON вида {"name":"Название","steps":["uptime","df -h"]}. Каждый шаг — одна однострочная команда /bin/sh в отдельном процессе. Для параметров используй {{name}} отдельным аргументом простой команды без кавычек. Не добавляй цели, расписания и секреты.'
export function automation({$,el,button,call,active,servers,profile,nextId,notice,actions}){
  const box=$('#automation'),popup=$('#flowPopup'),palette=$('#palette')
  const heading=el('div',box,'','row wf-head')
  el('strong',heading,'Автоматизация','space')
  const home=button(heading,'Box','Библиотека',()=>navigate(library))
  const calendar=button(heading,'CalendarClock','Расписание',()=>navigate(schedules))
  const logs=button(heading,'History','Журнал',()=>navigate(journal))
  const stop=button(heading,'Square','Стоп',cancelJob)
  stop.hidden=true
  function cancelJob(){
    if(!job)return
    job.stopped=true
    if(job.step)call('workflowStop',{id:job.step})
  }
  button(heading,'X','',leave)
  const body=el('div',box,'','wf-body'),info=el('div',box,'','wf-info')
  const store={items:[],history:[]}
  let ready=false,page,dirty=false,selected,job,details,loading=false,generation
  const outputs=new Map()
  const msg=text=>{info.textContent=text}
  function alert(text){
    msg(text);notice(text)
    $('#automationButton').classList.add('wf-alert')
    call('workflowAlert',{text:'!'})
  }
  async function persist(){
    let text=JSON.stringify(store)
    if(new TextEncoder().encode(JSON.stringify(store.items)).length>600000)throw Error('Сократите библиотеку сценариев или число расписаний.')
    while(store.history.length>1&&new TextEncoder().encode(text).length>950000){
      outputs.delete(store.history.pop().id)
      text=JSON.stringify(store)
    }
    if(new TextEncoder().encode(text).length>950000)throw Error('Библиотека заполнена. Сократите сценарии или очистите журнал.')
    await call('workflowSave',{text})
  }
  function btn(parent,icon,label,fn,id){
    const b=button(parent,icon,label,async()=>{
      try{await fn()}catch(e){(popup.open?popup.querySelector('.wf-error'):info).textContent=e.message||String(e)}
    })
    if(id)b.id=id
    return b
  }
  function field(parent,label,value='',tag='input'){
    const wrap=el('label',parent,'','wf-label')
    el('div',wrap,label)
    const input=el(tag,wrap)
    input.value=value
    input.spellcheck=false
    return input
  }
  function ask(title,desc){
    popup.replaceChildren()
    const head=el('div',popup,'','row')
    el('strong',head,title,'space')
    button(head,'X','',()=>popup.close())
    el('p',popup,desc)
    el('div',popup,'','wf-error')
    if(!popup.open)popup.showModal()
  }
  popup.onclose=()=>{if(generation){call('cancel',{id:generation});generation=null}}
  function navigate(fn){
    if(!dirty)return fn()
    ask('Отбросить несохранённые изменения?','Текущий черновик сценария будет потерян.')
    btn(popup,'Trash2','Отбросить',()=>{dirty=false;popup.close();fn()})
  }
  function leave(){navigate(()=>box.close())}
  box.oncancel=e=>{e.preventDefault();leave()}
  function screen(which){
    page=which;dirty=false
    body.replaceChildren()
    msg('')
    for(const [b,key] of [[home,'library'],[calendar,'calendar'],[logs,'journal']])b.classList.toggle('on',key===page)
  }
  function open(item){
    if(!ready)return notice('Библиотека ещё не загружена.')
    if(!box.open)box.showModal()
    library(item)
  }
  const blank=()=>({id:uuid(),name:'',source:'',targets:[],cwd:active()?.dir||'',timeout:60})
  function library(item=store.items[0]||blank()){
    screen('library')
    const left=el('div',body,'','wf-side'),right=el('div',body,'','wf-content')
    const search=el('input',left)
    search.placeholder='Найти сценарий…'
    const bar=el('div',left,'','row')
    button(bar,'Plus','Создать',()=>navigate(()=>library(blank()))).id='wfNew'
    button(bar,'Sparkles','ИИ',()=>navigate(generate)).id='wfAI'
    const list=el('div',left)
    function draw(){
      list.replaceChildren()
      for(const x of store.items.filter(x=>(x.name+' '+x.source).toLowerCase().includes(search.value.toLowerCase()))){
        const b=button(list,'Terminal',x.name,()=>navigate(()=>library(x)))
        b.classList.toggle('on',item.id===x.id)
        b.title=x.name
      }
      el('small',list,'Шаблоны')
      for(const [name,source] of templates)button(list,'Copy',name,()=>navigate(()=>library({...blank(),name,source})))
    }
    search.oninput=draw;draw()
    const existing=store.items.find(x=>x.id===item.id)
    const top=el('div',right,'','row')
    el('strong',top,existing?'Сценарий':'Новый сценарий','space')
    if(existing){
      button(top,'Copy','Копия',()=>navigate(()=>library({...item,id:uuid(),name:item.name+' · копия',rule:null})))
      button(top,'Trash2','Удалить',()=>{
        ask('Удалить сценарий и расписание?',item.name)
        btn(popup,'Trash2','Удалить',async()=>{
          await remove(item);popup.close();library()
        })
      })
    }
    const name=field(right,'Название',item.name)
    name.id='wfName';name.dataset.item=item.id;name.maxLength=80
    const source=field(right,'Шаги · каждый с новой строки в отдельной оболочке /bin/sh',item.source,'textarea')
    source.id='wfSource';source.rows=6;source.placeholder='uptime\nls -la {{path}}'
    const hint=el('small',right)
    function preview(){
      const keys=parameters(source.value)
      hint.textContent=keys.length?'Параметры формы · '+keys.join(', '):'Параметр формы — {{path}}. При ошибке следующие шаги на этом хосте пропускаются.'
    }
    source.oninput=preview;preview()
    el('h4',right,'Где выполнить')
    const hosts=el('div',right,'','wf-targets')
    const available=[['mac','Mac'],...servers().map(p=>['ssh:'+p.id,p.name+' · '+destination(p)+(p.production?' · Production':'')])]
    for(const [key,label] of available){
      const wrap=el('label',hosts,'','row')
      const check=el('input',wrap)
      check.type='checkbox';check.value=key;check.checked=item.targets.includes(key)
      wrap.append(label)
    }
    if(item.targets.some(key=>!available.some(([id])=>id===key)))el('small',right,'Один из профилей удалён. Проверьте цели.')
    const settings=el('div',right,'','row')
    const cwd=field(settings,'Рабочий каталог Mac',item.cwd)
    const timeout=field(settings,'Таймаут шага, с',item.timeout)
    timeout.type='number';timeout.min=1;timeout.max=3600
    right.oninput=()=>{dirty=true;msg('Несохранённые изменения')}
    if(item.rule)el('p',right,item.rule.paused?'Приостановлено после восстановления. Задайте расписание заново.':'Следующий запуск · '+stamp(item.rule.next)+'. Сохранение изменений отключит расписание.')
    el('small',right,'Сценарии сохраняются на Mac. Не записывайте в них пароли и токены.')
    const row=el('div',right,'','row wf-actions')
    function draft(){
      const x={id:item.id,name:name.value.trim(),source:source.value.trim(),targets:Array.from(hosts.querySelectorAll(':checked'),b=>b.value),cwd:cwd.value.trim(),timeout:Number(timeout.value)}
      if(!x.name||x.name.length>80||redact(x.name+x.source)!==x.name+x.source)throw Error('Введите название и уберите возможные секреты.')
      steps(x.source)
      return x
    }
    btn(row,'Save','Сохранить',async()=>{
      if(existing&&!dirty)return msg('Нет изменений.')
      const x=draft()
      await put(x);library(x);msg('Сохранено')
    },'wfSave')
    btn(row,'CalendarClock','Расписание',()=>{
      if(!existing||dirty)throw Error('Сначала сохраните сценарий.')
      prepare(existing,true)
    },'wfSchedule')
    btn(row,'Play','Запустить',()=>prepare(draft(),false),'wfRun').className='primary'
    if(!existing&&item.source)dirty=true
  }
  async function update(items){
    const prev=store.items
    store.items=items
    try{await persist()}catch(e){store.items=prev;throw e}
  }
  const remove=x=>update(store.items.filter(i=>i.id!==x.id))
  const put=x=>update([x,...store.items.filter(i=>i.id!==x.id)])
  function generate(){
    const p=profile()
    if(!p?.model)return msg('Выберите модель чата.')
    ask('Создать сценарий с ИИ',p.model+' · '+p.base+'\nМодель получит только описание задачи. Проверьте команды перед запуском.')
    const input=field(popup,'Задача','','textarea')
    input.rows=4;input.focus()
    const submit=btn(popup,'Sparkles','Составить черновик',async()=>{
      if(!input.value.trim()||redact(input.value)!==input.value)throw Error('Опишите задачу без секретов.')
      const {messages}=contextFor([],p,system,input.value)
      const id=generation=nextId()
      submit.disabled=true;submit.textContent='Генерирую…'
      try{
        const answer=await call('chat',{id,...p,messages,stream:false})
        if(generation!==id)return
        const draft=parseDraft(answer)
        popup.close();library({...blank(),...draft})
      }finally{if(generation===id)generation=null;submit.disabled=false;submit.textContent='Составить черновик'}
    },'wfGenerate')
    submit.className='primary'
  }
  function prepare(x,schedule){
    ask(x.name,schedule?'Запуски выполняются, пока Flux открыт и Mac не спит. Пропущенные более чем на минуту запуски не повторяются. Параметры расписания сохраняются на Mac.':'Проверьте все цели и команды. SSH открывает отдельное подключение без запроса пароля. Изменения не откатываются автоматически.')
    const fields=parameters(steps(x.source).join('\n')).map(key=>[key,field(popup,key)])
    let kind,start,minutes
    if(schedule){
      kind=field(popup,'Повтор','','select')
      for(const [value,title] of [['once','Однократно'],['daily','Ежедневно'],['interval','Через интервал']])el('option',kind,title).value=value
      start=field(popup,'Первый запуск · местное время')
      start.type='datetime-local';start.step=1;start.value=localDate(Date.now()+300000)
      minutes=field(popup,'Интервал в минутах',60)
      minutes.type='number'
      minutes.parentElement.hidden=true
    }
    const pre=el('pre',popup,'','wf-preview')
    function plan(){
      const values=Object.fromEntries(fields.map(([k,f])=>[k,f.value]))
      const run=planFor(x,values,servers())
      if(schedule&&redact(JSON.stringify(values))!==JSON.stringify(values))throw Error('Уберите секреты из расписания.')
      return run
    }
    function render(){
      if(minutes)minutes.parentElement.hidden=kind.value!=='interval'
      try{
        const p=plan()
        pre.textContent=p.hosts.map(h=>h.label).join('\n')+'\n\n'+p.commands.map((v,i)=>(i+1)+'. '+v).join('\n')
      }catch(e){pre.textContent=e.message}
    }
    for(const f of [...fields.map(([,f])=>f),kind])if(f)f.oninput=render
    render()
    btn(popup,'Check',schedule?'Включить расписание':'Выполнить',async()=>{
      const snapshot=plan()
      if(schedule){
        const next=+new Date(start.value)
        if(!Number.isFinite(next)||next<=Date.now())throw Error('Укажите будущее время.')
        const rule={kind:kind.value,next,start:next,minutes:Number(minutes.value),snapshot}
        nextTime(rule,next)
        const saved={...x,rule}
        await put(saved);popup.close();library(saved)
      }else{
        if(job)throw Error('Дождитесь окончания текущего запуска.')
        popup.close()
        void launch(x.name,snapshot,false)
        if(!dirty)journal()
        else msg('Запущено. Результаты доступны в журнале.')
      }
    },'wfConfirm').className='primary'
  }
  function schedules(){
    screen('calendar')
    const panel=el('div',body,'','wf-content')
    el('h3',panel,'Расписание')
    el('p',panel,'Время на этом Mac. Оставьте Flux открытым. Настройте расписание из сохранённого сценария.')
    for(const x of store.items.filter(i=>i.rule)){
      const r=x.rule,row=el('div',panel,'','row wf-card')
      const desc=el('div',row,'','space')
      el('strong',desc,x.name)
      el('div',desc,(r.paused?'Приостановлено · ':'')+stamp(r.next)+' · '+({once:'Один раз',daily:'Ежедневно',interval:'Каждые '+r.minutes+' мин'})[r.kind])
      el('small',desc,r.snapshot.hosts.map(h=>h.label).join(', '))
      button(row,'Search','Просмотр',()=>{
        ask(x.name,stamp(r.next))
        el('pre',popup,r.snapshot.commands.join('\n'),'wf-preview')
      })
      btn(row,'Square','Отключить',async()=>{await put({...x,rule:null});schedules()},'')
    }
  }
  function journal(){
    screen('journal')
    $('#automationButton').classList.remove('wf-alert')
    call('workflowAlert',{text:''})
    const side=el('div',body,'','wf-side')
    details=el('div',body,'','wf-content')
    el('small',side,'Последние 50 запусков')
    for(const entry of store.history){
      const b=button(side,'History',entry.name,()=>{selected=entry.id;journal()})
      b.classList.toggle('on',entry.id===selected)
      el('small',side,stamp(entry.start)+' · '+entry.state)
    }
    if(!job&&store.history.length)button(side,'Trash2','Очистить',()=>{
      ask('Очистить журнал?','Все записи будут удалены.')
      btn(popup,'Trash2','Очистить',async()=>{store.history=[];outputs.clear();await persist();popup.close();journal()})
    })
    const entry=store.history.find(e=>e.id===selected)||store.history[0]
    if(!entry)return void el('p',details,'Запусков пока нет.')
    selected=entry.id
    const row=el('div',details,'','row')
    el('strong',row,entry.name,'space')
    el('b',row,entry.state,'wf-state')
    if(job?.id===entry.id)button(row,'Square','Остановить',cancelJob).id='wfStop'
    el('p',details,stamp(entry.start)+' · '+(entry.scheduled?'Расписание':'Ручной запуск'))
    if(entry.note)el('p',details,entry.note)
    el('small',details,'Вывод доступен в памяти до выхода. На диск записываются статусы, время и цели.')
    for(const [i,r] of entry.rows.entries()){
      const card=el('div',details,'','wf-card')
      el('strong',card,r.host+' · Шаг '+r.index)
      el('div',card,r.state+(r.code==null?'':' · код '+r.code)+(r.elapsed==null?'':' · '+r.elapsed+' мс'))
      const out=outputs.get(entry.id)?.[i]
      if(out)el('pre',card,out,'wf-preview')
    }
  }
  function refresh(){
    if(!box.open)return
    if(page==='journal')journal()
    if(page==='calendar')schedules()
  }
  function record(name,scheduled,state,note){
    const entry={id:uuid(),name,scheduled,start:Date.now(),state,note,rows:[]}
    store.history.unshift(entry)
    while(store.history.length>50)outputs.delete(store.history.pop().id)
    return entry
  }
  async function launch(name,plan,scheduled){
    const entry=record(name,scheduled,'В работе')
    stop.hidden=false
    const control=job={id:entry.id,stopped:false}
    selected=entry.id
    const out=[]
    outputs.set(entry.id,out)
    let size=0
    try{
      await persist()
      entry.state=await execute(plan,control,async args=>{
        control.step=nextId()
        return call('workflowRun',{...args,id:control.step})
      },row=>{
        if(row.output!==undefined){
          const value=row.output.slice(0,Math.max(0,120000-size))
          out[entry.rows.indexOf(row)]=value+(value.length<row.output.length?'\n… Вывод сокращён':'')
          size+=value.length
          delete row.output
        }else entry.rows.push(row)
        refresh()
      })
    }catch(e){entry.state='Ошибка';entry.note=e.message}
    finally{
      job=null
      stop.hidden=true
      if(entry.state==='Ошибка')alert('Ошибка сценария «'+name+'». Откройте журнал автоматизации.')
      else msg(name+' · '+entry.state)
      refresh()
      try{await persist()}catch(e){alert(e.message)}
    }
  }
  async function tick(){
    if(!ready||loading)return
    loading=true
    try{
      for(const x of store.items){
        const r=x.rule,now=Date.now()
        if(!r||r.paused||r.next>now)continue
        if(job&&now-r.next<=60000)continue
        const next=nextTime(r,now)
        x.rule=next?{...r,next}:null
        const reason=now-r.next>60000?'Пропущено время запуска':''
        if(reason){
          record(x.name,true,'Пропущено',reason)
          alert(x.name+' · '+reason)
        }
        // Advance before executing. A restart must not replay side effects.
        await persist()
        if(!reason&&store.items.includes(x))void launch(x.name,r.snapshot,true)
        if(page==='library'&&box.open&&!dirty&&$('#wfName')?.dataset.item===x.id)library(x)
        refresh()
      }
    }catch(e){alert(e.message)}
    finally{loading=false}
  }
  function showPalette(){
    if(!ready||$('dialog[open]'))return
    palette.replaceChildren()
    const input=el('input',palette)
    input.placeholder='Найти действие или сценарий…'
    const list=el('div',palette)
    let pos=0
    const all=[['Автоматизация',()=>open()],['Журнал автоматизации',()=>{open();journal()}],...actions,
      ...store.items.map(x=>['Сценарий · '+x.name,()=>{open(x);prepare(x,false)}])]
    function highlight(){
      Array.from(list.children).forEach((b,i)=>b.classList.toggle('on',i===pos))
      list.children[pos]?.scrollIntoView({block:'nearest'})
    }
    function draw(){
      pos=0;list.replaceChildren()
      for(const [title,fn] of all.filter(([title])=>title.toLowerCase().includes(input.value.toLowerCase())))
        button(list,'Command',title,()=>{palette.close();fn()})
      highlight()
    }
    input.oninput=draw
    input.onkeydown=e=>{
      if(e.key==='Enter'){e.preventDefault();list.children[pos]?.click()}
      if(['ArrowDown','ArrowUp'].includes(e.key)&&list.children.length){
        e.preventDefault();pos=(pos+list.children.length+(e.key==='ArrowDown'?1:-1))%list.children.length;highlight()
      }
    }
    palette.showModal();draw();input.focus()
  }
  $('#automationButton').onclick=()=>open()
  return {open,showPalette,async init(){
    try{
      const data=JSON.parse(await call('workflowLoad')||'null')
      if(data){
        if(!Array.isArray(data.items)||!Array.isArray(data.history))throw Error('Повреждены данные автоматизации.')
        store.items=data.items;store.history=data.history
        for(const entry of store.history)if(entry.state==='В работе')entry.state='Прервано'
      }
      ready=true
      setInterval(tick,2000);tick()
    }catch(e){alert(e.message)}
  }}
}
