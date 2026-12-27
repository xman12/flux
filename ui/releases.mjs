import './releases.css'
const date=seconds=>new Date(seconds*1000).toLocaleString('ru-RU')
export function releases({$,button,el,call,notice,blocked}){
  const box=$('#releases'),top=el('div',box,'','row rel-top')
  el('strong',top,'Обновления и диагностика')
  el('div',top,'','space')
  button(top,'X','',()=>{if(!busy)box.close()}).id='relClose'
  const tabs=el('div',box,'','row rel-tabs'),page=el('div',box,'','rel-page'),foot=el('div',box,'','rel-foot')
  let state,index=0,busy=false
  const label=(title,value,cls='')=>{
    const row=el('div',page,'','row rel-line')
    el('div',row,title,'space')
    el('div',row,value,cls)
    return row
  }
  function status(text,bad=false){foot.textContent=text;foot.classList.toggle('bad',bad)}
  function showVersion(){
    $('#releaseButton').textContent='Flux '+state.current.split(' ')[0]
    $('#releaseButton').classList.toggle('available',!!state.latest.available&&!state.failure)
  }
  async function run(fn){
    if(busy)return
    busy=true;page.inert=tabs.inert=true
    try{await fn()}catch(e){status(e.message||String(e),true)}
    finally{busy=false;page.inert=tabs.inert=false}
  }
  function action(parent,icon,text,op,id,extra={}){
    const b=button(parent,icon,text,()=>run(async()=>{
      if(['releaseInstall','releaseRollback','releaseRestore'].includes(op)&&blocked())throw Error('Сначала сохраните файлы и завершите задачи агента.')
      if(op==='releaseCheck')return check(false)
      const next=await call(op,extra)
      if(next===true)return
      state=next
      await draw()
      if(op==='releaseBackup')status('Копия сохранена на Mac')
    }))
    if(id)b.id=id
    return b
  }
  async function check(auto){
    status('Проверяю GitHub Releases…')
    try{
      state=await call('releaseCheck')
      if(auto&&state.latest.available)notice('Доступен Flux '+state.latest.version+' · Откройте «Обновления и диагностика».')
    }catch(e){
      state=await call('releaseStatus')
      if(!auto)status(e.message,true)
    }
    showVersion()
    if(box.open)await draw()
  }
  function updates(){
    const row=el('div',page,'','row rel-card')
    const title=el('div',row,'','space')
    el('strong',title,'Flux '+state.current)
    el('p',title,'macOS · '+state.arch+' · '+(state.installed?'Установлено':'Запуск вне Applications'))
    action(row,'RefreshCw','Проверить обновления','releaseCheck','relCheck').className='primary'
    const auto=el('label',page,'','row')
    const toggle=el('input',auto)
    toggle.type='checkbox';toggle.id='relAuto';toggle.checked=state.automatic
    auto.append('Проверять GitHub Releases раз в сутки, пока Flux открыт')
    toggle.onchange=()=>run(async()=>{
      state=await call('releaseAuto',{enabled:toggle.checked})
      if(state.automatic&&due())await check(false)
      else await draw()
    })
    label('Источник','github.com/xman12/flux')
    label('Последняя проверка',state.last?date(state.last):'Ещё не выполнялась')
    if(state.last&&!state.failure){
      label(state.latest.available?'Доступное обновление':'Новых версий нет',state.latest.version||'','good')
      if(state.latest.notes)el('pre',page,state.latest.notes)
      if(state.latest.available)action(page,'ArrowDown','Скачать DMG в браузере','releaseDownload','relDownload').className='primary'
    }
    el('h3',page,'Установка и откат')
    el('p',page,state.installed?'Откройте DMG, нажмите «Выбрать Flux.app» и укажите приложение на диске. Перед заменой Flux проверит сборку и сохранит текущую версию и настройки.':'Для первой установки перенесите Flux.app в «Программы» и запустите оттуда. Обновление и откат доступны для установленных копий.')
    const bar=el('div',page,'','row')
    action(bar,'Folder','Выбрать Flux.app…','releaseInstall','relInstall').disabled=!state.installed
    action(bar,'RotateCcw',state.previous?'Откат · '+state.previous:'Нет предыдущей версии','releaseRollback','relRollback').disabled=!state.installed||!state.previous
    el('p',page,'Откат заменяет только приложение. Для настроек есть отдельная вкладка.')
    if(state.failure)status(state.failure,true)
  }
  function backups(){
    const row=el('div',page,'','row')
    el('strong',row,'Резервные копии настроек','space')
    action(row,'Folder','Открыть папку','releaseFolder')
    action(row,'Save','Создать копию','releaseBackup','relBackup').className='primary'
    el('p',page,'Хранятся 10 последних копий. Включены профили моделей, SSH и MCP, рабочие пространства, персонализация, мониторинг, сценарии и расписания. Ключи из Связки ключей, индексы, история терминала и файлы проектов не копируются.')
    el('p',page,'Новые копии зашифрованы ключом из Связки ключей этого Mac. Старые копии могут быть открытыми. После восстановления заново разрешите доступ ИИ и MCP и настройте расписания.')
    if(!state.backups.length)el('p',page,'Пока нет копий.')
    for(const entry of state.backups){
      const row=label(date(entry.date)+' · '+entry.reason,Math.ceil(entry.bytes/1024)+' КБ')
      action(row,'RotateCcw','Восстановить…','releaseRestore',null,{key:entry.id})
    }
  }
  async function diagnosis(){
    const data=await call('releaseDiagnostics')
    label('Приложение',state.path)
    for(const r of data.rows)label(r.title,r.value,r.ok?'good':'bad')
    action(page,'RefreshCw','Повторить проверку','releaseStatus')
    el('p',page,'Диагностика локальная. Доступность серверов, API и репозиториев не проверяется.')
    el('h3',page,'Аварийные отчёты macOS')
    if(data.reports.length)el('pre',page,data.reports.join('\n'))
    else el('p',page,'Доступных отчётов Flux не найдено.')
    action(page,'Folder','Открыть DiagnosticReports','releaseReports')
  }
  function logs(){
    const row=el('div',page,'','row')
    el('strong',row,'События Flux','space')
    action(row,'RefreshCw','Обновить','releaseStatus')
    action(row,'Trash2','Очистить журнал','releaseClear')
    el('p',page,'Последние 150 записей на этом Mac. Нештатное завершение может означать сбой, принудительный выход или отключение питания. Отчёты macOS доступны в «Диагностике».')
    el('pre',page,state.log.join('\n')||'Журнал пуст')
  }
  const pages=[['Версия',updates],['Копии настроек',backups],['Диагностика',diagnosis],['Журнал',logs]]
  async function draw(){
    showVersion()
    status('Данные остаются на Mac. Для проверки выпусков используется GitHub.')
    page.replaceChildren();tabs.replaceChildren()
    pages.forEach(([title],i)=>{
      const b=el('button',tabs,title,i===index?'on':'')
      b.onclick=()=>run(async()=>{index=i;await draw()})
    })
    await pages[index][1]()
    page.scrollTop=0
  }
  function show(){
    if($('dialog[open]'))return
    box.showModal()
    run(async()=>{index=0;state=await call('releaseStatus');await draw()})
  }
  const due=()=>Date.now()/1000-state.last>=86400
  function poll(){
    if(!box.open)run(async()=>{
      state=await call('releaseStatus')
      showVersion()
      if(state.automatic&&due())await check(true)
    })
  }
  box.oncancel=e=>{if(busy)e.preventDefault()}
  $('#releaseButton').onclick=show
  poll();setInterval(poll,3600000)
  return {show}
}
