import {defaults,palette,presets,settingsFor,validate,terminalOptions,signal,colors} from './appearance-data.mjs'
import './appearance.css'
const copy=value=>JSON.parse(JSON.stringify(value))
export function appearance({$,el,button,call,layout,current,panes,fit,sync,notice,models}){
  let actions=[],fonts=[],data,draft,page,scope,dirty=false,zoom=0,broken=false
  const box=$('#appearance'),top=el('div',box,'','row look-top')
  el('strong',top,'Персонализация')
  el('div',top,'','space')
  const target=el('select',top);target.id='lookScope'
  const body=el('div',box,'','look-body'),side=el('div',body,'','look-side'),main=el('div',body,'','look-main')
  const footer=el('div',box,'','row look-bottom'),msg=el('div',footer,'','space')
  const fresh=()=>({version:1,global:defaults(actions),spaces:[]})
  const currentProfile=()=>settingsFor(data,current().name)
  const options=()=>terminalOptions({...currentProfile(),size:zoom||currentProfile().size})
  const warn=e=>{msg.textContent=e.message||String(e);msg.className='space look-warn'}
  const info=s=>{msg.textContent=s;msg.className='space'}
  function change(){dirty=true;info('Есть несохранённые изменения')}
  async function load(){
    const initial=await call('appearanceInfo')
    actions=initial.actions;fonts=[...new Set(['Menlo','Monaco','Courier New',...initial.fonts])].filter(s=>/^[\p{L}\p{N} ._-]{1,90}$/u.test(s))
    data=fresh()
    if(initial.saved)try{data=validate(JSON.parse(initial.saved),actions)}catch{
      broken=true;notice('Не удалось прочитать персонализацию. Используются исходные настройки.')
    }
  }
  function apply(p){
    const root=document.documentElement
    root.toggleAttribute('data-light',p.light)
    const opts=terminalOptions({...p,size:zoom||p.size})
    root.dataset.closeKey=p.keys[1]
    root.dataset.memoryKey=p.keys[23]
    root.style.setProperty('--term-font',opts.fontFamily)
    root.style.setProperty('--term-size',opts.fontSize+'px')
    root.style.setProperty('--term-height',String(p.height))
    colors.forEach((key,i)=>root.style.setProperty('--term-'+key,p.colors[i]))
    for(const t of panes()){
      if(!current().groups.includes(t.group))continue
      t.frame.querySelector('.pane-bar button').title='Закрыть панель '+p.keys[1]
      t.term.options=opts
      if(t.ta)sync(t)
    }
    const ids=['plus',null,'search','toggle','history',null,'settings',null,null,null,'splitRight','splitDown',null,null,'spaces','sshButton','files',null,'automationButton','automationButton','monitorButton','infraButton','gitButton','memoryButton','history','lookButton','mcpButton']
    for(const id of new Set(ids.filter(Boolean))){
      const node=$('#'+id)
      node.title=actions.map((a,i)=>ids[i]===id?a.title+' '+p.keys[i]:'').filter(Boolean).join(' · ')
    }
    requestAnimationFrame(fit)
  }
  async function activate(next=data,save=false){
    const p=settingsFor(next,current().name)
    await call('appearanceApply',{keys:p.keys,opacity:p.opacity,light:p.light,text:save?JSON.stringify(next):''})
    data=next;zoom=0;apply(currentProfile())
  }
  function switchTo(){
    zoom=0
    const p=currentProfile()
    apply(p)
    call('appearanceApply',{keys:p.keys,opacity:p.opacity,light:p.light}).catch(e=>notice(e.message))
  }
  function adjust(n){
    zoom=n===9?0:Math.min(32,Math.max(10,(zoom||currentProfile().size)+(n===7?1:-1)))
    apply(currentProfile())
  }
  function workspace(oldName,newName,duplicate=false){
    const old=data.spaces.find(s=>s.name===oldName)
    if(!old||broken)return
    if(!newName)data.spaces=data.spaces.filter(s=>s!==old)
    else if(duplicate)data.spaces.push({name:newName,profile:copy(old.profile)})
    else old.name=newName
    call('appearanceSave',{text:JSON.stringify(data)}).catch(e=>notice(e.message))
  }
  function completed(t,block){
    const space=layout().spaces.find(s=>s.groups.includes(t.group))
    if(!space)return
    const p=settingsFor(data,space.name)
    const {notify,tone}=signal(p,block)
    if(!notify&&!tone)return
    const result=block.code==null?'Завершено':block.code?'Ошибка '+block.code:'Готово'
    const text=space.name+' · '+(block.ssh?'SSH':'Mac')+' · '+result+' · '+Math.round(block.time/1000)+' с'
    if(notify)notice(text)
    call('commandNotice',{notify,tone,system:p.system,text}).catch(e=>notice(e.message))
  }
  function select(parent,title,values,value,fn,id){
    const label=el('label',parent,title),s=el('select',label)
    if(id)s.id=id
    for(const [key,name] of values)el('option',s,name).value=key
    s.value=value
    s.onchange=()=>{fn(s.value);change()}
    return s
  }
  const pairs=values=>values.map(v=>[v,v])
  function toggle(parent,title,p,key){
    const label=el('label',parent,'','row')
    const input=el('input',label)
    input.type='checkbox';input.checked=p[key];input.id='look-'+key
    label.append(title)
    input.onchange=()=>{p[key]=input.checked;change()}
  }
  function range(parent,title,p,key,min,max,step,suffix=''){
    const label=el('label',parent),row=el('div',label,'','row')
    el('div',row,title,'space')
    const out=el('strong',row,p[key]+suffix)
    const input=el('input',label)
    Object.assign(input,{type:'range',min,max,step,value:p[key],id:'look-'+key})
    input.oninput=()=>{p[key]=+input.value;out.textContent=p[key]+suffix;change();sample(p)}
  }
  function sample(p){
    const card=$('#lookSample')
    if(!card)return
    card.replaceChildren()
    const opts=terminalOptions(p)
    Object.assign(card.style,{fontFamily:opts.fontFamily,fontSize:p.size+'px',lineHeight:String(p.height),background:p.colors[0],color:p.colors[1]})
    for(const [text,i] of [['~/flux ',10],['❯ ',2],['git status\n',1],['On branch ',1],['main\n',8],['✓ ',6],['working tree clean ',1],[{block:'█',bar:'▏',underline:'▁'}[p.cursor],2]])el('span',card,text).style.color=p.colors[i]
  }
  function visual(p){
    const preview=el('pre',main);preview.id='lookSample'
    sample(p)
    const grid=el('div',main,'','look-grid')
    select(grid,'Оформление Flux',[['dark','Тёмное'],['light','Светлое']],p.light?'light':'dark',v=>{
      p.light=v==='light'
      if(['Flux','Бумага'].some(n=>palette(n).join()===p.colors.join()))p.colors=palette(p.light?'Бумага':'Flux')
      draw()
    },'lookTheme')
    select(grid,'Шрифт терминала',pairs([...new Set([p.font,...fonts])]),p.font,v=>{p.font=v;sample(p)},'lookFont')
    range(grid,'Размер',p,'size',10,32,1,' пт')
    range(grid,'Интервал строк',p,'height',1,2,.02)
    range(grid,'Непрозрачность окна',p,'opacity',65,100,1,'%')
    select(grid,'Форма курсора',[['bar','Черта'],['block','Блок'],['underline','Подчёркивание']],p.cursor,v=>{p.cursor=v;sample(p)})
    toggle(main,'Мигающий курсор',p,'blink')
    el('p',main,'Сочетание сброса масштаба возвращает заданный размер. Если шрифт недоступен, используется Menlo.')
  }
  function scheme(p){
    const row=el('div',main,'','row')
    for(const name of Object.keys(presets)){
      const b=button(row,'Box',name,()=>{p.colors=palette(name);change();draw()})
      b.classList.toggle('on',palette(name).join()===p.colors.join())
    }
    el('pre',main).id='lookSample';sample(p)
    const labels=['Фон','Текст','Курсор','Выделение','Чёрный','Красный','Зелёный','Жёлтый','Синий','Пурпурный','Голубой','Белый']
    for(const [start,end,title] of [[0,4,'Терминал'],[4,12,'ANSI'],[12,20,'Яркие ANSI']]){
      el('strong',main,title)
      const grid=el('div',main,'','look-colors')
      for(let i=start;i<end;i++){
        const label=el('label',grid,'','row'),input=el('input',label)
        Object.assign(input,{type:'color',value:p.colors[i],title:p.colors[i]})
        label.append(labels[i>=12?i-8:i])
        input.oninput=()=>{input.title=p.colors[i]=input.value;change();sample(p);row.querySelector('.on')?.classList.remove('on')}
      }
    }
  }
  function shortcuts(p){
    el('p',main,'Выберите модификаторы и клавишу. Прочерк снимает назначение. Системные сочетания могут перехватываться macOS.')
    actions.forEach(({title,key},i)=>{
      const row=el('div',main,'','row look-key')
      el('div',row,title,'space')
      const flags=select(row,'',pairs(['⌘','⇧⌘','⌥⌘','⌥⇧⌘']),p.keys[i].slice(0,-1)||'⌘',update)
      const code=select(row,'',[['','—'],...pairs([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789,=-[]/;'."])],p.keys[i].slice(-1),update)
      function update(){p.keys[i]=code.value?flags.value+code.value:''}
      button(row,'RotateCcw','',()=>{p.keys[i]=key;flags.value=key.slice(0,-1);code.value=key.slice(-1);change()}).title='Вернуть '+key
    })
  }
  function alerts(p){
    toggle(main,'Показывать завершение долгих команд Mac и SSH',p,'notify')
    const seconds=el('input',el('label',main,'Порог в секундах · от 1 до 86 400'))
    Object.assign(seconds,{type:'number',min:1,max:86400,value:p.seconds,id:'lookSeconds'})
    seconds.oninput=()=>{p.seconds=+seconds.value;change()}
    toggle(main,'Уведомления macOS в фоне',p,'system')
    el('p',main,'В активном окне появится баннер Flux. В фоне значок в Dock привлечёт внимание. В уведомления не включаются команды и вывод.')
    const row=el('div',main,'','row')
    select(row,'Звук при ненулевом коде выхода',[['','Без звука'],...pairs(['Basso','Glass','Ping','Pop'])],p.tone,v=>p.tone=v,'lookTone')
    button(row,'Activity','Прослушать',()=>call('commandNotice',{tone:p.tone||'Basso'}))
    el('p',main,'Звук ошибки не зависит от длительности команды. Для точных кодов по SSH включите интеграцию Bash.')
  }
  function transfer(){
    el('p',main,'JSON содержит оформление, клавиши и уведомления, включая имена пространств с отдельными профилями. Ключи, данные серверов, команды, модели и история чата в файл не попадают.')
    button(main,'Save','Экспортировать JSON…',async()=>{
      try{if(await call('appearanceExport',{text:JSON.stringify(validate(draft,actions))}))info('Настройки экспортированы')}catch(e){warn(e)}
    })
    button(main,'Folder','Импортировать JSON…',async()=>{
      try{
        const raw=await call('appearanceImport')
        if(!raw)return
        const next=validate(JSON.parse(raw),actions)
        next.spaces=next.spaces.filter(s=>layout().spaces.some(x=>x.name===s.name))
        draft=next;scope='';target.value='';dirty=true;draw()
        info('Загружен черновик. Отдельных профилей · '+draft.spaces.length+'. Для замены настроек нажмите «Сохранить».')
      }catch(e){warn(e)}
    })
    el('p',main,'Профили сопоставляются по имени. Импорт применится только после сохранения. Чтобы отказаться от изменений, нажмите «Отмена».')
    button(main,'Settings','Открыть настройки моделей',()=>{box.close();models()}).disabled=dirty
  }
  const sections=[['Внешний вид','PanelRight',visual],['Цвета терминала','Box',scheme],['Сочетания клавиш','Command',shortcuts],['Уведомления','Activity',alerts],['Импорт и экспорт','Folder',transfer]]
  function draw(){
    side.replaceChildren();main.replaceChildren()
    sections.forEach(([title,icon],i)=>{
      const b=button(side,icon,title,()=>{page=i;draw()})
      b.classList.toggle('on',i===page)
    })
    const p=settingsFor(draft,scope)
    if(scope&&page!==4){
      const inherited=p===draft.global
      const bar=el('div',main,'','row')
      el('div',bar,inherited?'Применяются общие настройки':'Свой профиль','space')
      button(bar,inherited?'Copy':'RotateCcw',inherited?'Настроить отдельно':'Вернуть общие',()=>{
        if(inherited)draft.spaces.push({name:scope,profile:copy(p)})
        else draft.spaces=draft.spaces.filter(s=>s.name!==scope)
        change();draw()
      }).id='lookOverride'
      if(inherited)return
    }
    sections[page][2](p)
    main.scrollTop=0
  }
  function show(){
    if(!data||$('dialog[open]'))return
    draft=copy(data);dirty=false;page=0;scope=''
    target.replaceChildren()
    el('option',target,'Общие настройки').value=''
    for(const s of layout().spaces)el('option',target,'Пространство · '+s.name).value=s.name
    target.onchange=()=>{scope=target.value;draw()}
    info('Изменения применятся после сохранения')
    draw();box.showModal()
  }
  button(footer,'RotateCcw','Сбросить',()=>{
    const p=settingsFor(draft,scope)
    if(scope&&p===draft.global)return info('Пространство уже использует общие настройки')
    Object.assign(p,defaults(actions));change();draw()
  })
  button(footer,'X','Отмена',()=>box.close()).id='lookCancel'
  const save=button(footer,'Check','Сохранить',async()=>{
    save.disabled=true
    try{
      const next=validate(draft,actions)
      if([next.global,...next.spaces.map(s=>s.profile)].some(p=>p.system)&&!await call('allowNotices'))throw Error('Разрешите уведомления Flux в macOS или отключите системные уведомления.')
      await activate(next,true);broken=false;box.close()
    }catch(e){warn(e)}finally{save.disabled=false}
  })
  save.id='lookSave';save.className='primary'
  $('#lookButton').onclick=show
  return {show,load,switchTo,options,adjust,workspace,completed}
}
