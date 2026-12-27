import {sshHistory} from './ssh-input.mjs'
import {defaults,entry,limit,snapshot,search} from './journal-data.mjs'
import './journal.css'

export function createJournal({$,el,button,call,preview,replay}){
  const box=$('#journal'),prefs=$('#journalPrefs')
  let rows=[],settings={...defaults},selection,fault='',writing=false,dirty=false,loaded=false
  const head=el('div',box,'','row')
  el('strong',head,'История команд')
  const count=el('small',head)
  el('div',head,'','space')
  button(head,'Settings','Хранение',configure).id='journalOptions'
  button(head,'X','',()=>box.close()).id='journalClose'
  const top=el('div',box,'','row')
  const q=el('input',top)
  q.id='journalQuery';q.type='search';q.placeholder='Команда, вывод, сервер или путь…'
  function select(parent,items){
    const s=el('select',parent)
    for(const [v,title] of items)el('option',s,title).value=v
    return s
  }
  const field=select(top,[['all','Везде'],['cmd','В командах'],['out','В выводе']])
  const host=select(top,[['','Все хосты']])
  const result=select(top,[['','Любой статус'],['fail','С ошибкой'],['ok','Успешные'],['unknown','Без кода']])
  const filters=el('div',box,'','row')
  const dir=el('input',filters);dir.placeholder='Часть пути к каталогу'
  function date(title){
    const label=el('label',filters,title,'row'),d=el('input',label)
    d.type='date';return d
  }
  const from=date('С'),to=date('по')
  const stars=button(filters,'Paperclip','Закреплённые',b=>{b.classList.toggle('on');refresh()})
  button(filters,'RotateCcw','Сбросить',()=>{
    q.value=dir.value=host.value=result.value=from.value=to.value=''
    field.value='all';stars.classList.remove('on');refresh()
  })
  const body=el('div',box,'','journal-body')
  const list=el('div',body,'','journal-list'),detail=el('div',body,'','journal-detail')
  const status=el('div',box,'','journal-status')
  function message(){
    status.textContent=fault|| (writing?'Сохранение…':({off:'Сбор выключен',session:'Только в памяти',ssh:'На диске · только команды SSH',commands:'На диске · команды без вывода',full:'На диске · команды и вывод'})[settings.mode]+'   ·   Срок хранения до '+settings.days+' дн.   ·   До 1 000 записей или 5 МБ')
  }
  async function save(){
    dirty=true
    if(!loaded||writing||fault.startsWith('Чтение'))return
    writing=true;message()
    try{
      while(dirty){
        dirty=false
        await call('memorySave',{slot:'journal',text:JSON.stringify(snapshot(rows,settings))})
      }
      fault=''
    }catch(e){fault='Ошибка сохранения. '+e.message}
    finally{writing=false;message()}
  }
  const ready=call('memoryLoad',{slot:'journal'}).then(text=>{
    if(text){
      const db=JSON.parse(text)
      if(!Array.isArray(db.rows)||!['session','off','commands','full','ssh'].includes(db.settings.mode))throw Error('Неверный формат')
      settings=db.settings
      rows=limit(db.rows,settings)
      if(rows.length!==db.rows.length)dirty=true
    }
    loaded=true
    if(dirty)save()
  }).catch(e=>{fault='Чтение истории недоступно. '+e.message})
  function prune(){
    const next=limit(rows,settings)
    if(next.length===rows.length)return
    rows=next;save()
    if(box.open)refresh()
  }
  setInterval(prune,60000)
  function record(block,hostName,path,previous){
    if(!loaded)return
    const row=entry(block,hostName,path,settings)
    if(!row)return
    if(previous&&row.ssh&&rows.some(r=>r.id===previous&&r.host===row.host))row.after=previous
    const before=rows.length
    rows=limit([row,...rows],settings)
    if(row.disk||rows.length<=before&&settings.mode!=='session')save()
    if(box.open){hosts();refresh()}
    return row
  }
  function hosts(){
    const prev=host.value
    host.replaceChildren()
    el('option',host,'Все хосты').value=''
    for(const h of new Set(rows.map(r=>r.host)))el('option',host,h)
    host.value=prev
    if(host.selectedIndex<0)host.value=''
  }
  const stamp=r=>new Date(r.at).toLocaleString('ru-RU')
  const label=r=>r.code==null?'Без кода':r.code?'Ошибка '+r.code:'Успешно'
  function refresh(){
    const end=to.value?new Date(to.value+'T00:00'):null
    if(end)end.setDate(end.getDate()+1)
    const matches=search(rows,{query:q.value,field:field.value,host:host.value,dir:dir.value,result:result.value,
      since:from.value?+new Date(from.value+'T00:00'):0,until:end?+end:Infinity,star:stars.classList.contains('on')})
    count.textContent=matches.length+' из '+rows.length
    list.replaceChildren();detail.replaceChildren()
    if(!matches.length){
      el('p',detail,rows.length?'Совпадений нет. Измените условия поиска.':'Здесь появятся завершённые команды из всех панелей Mac и SSH. Параметры записи доступны в разделе «Хранение».')
      return
    }
    const current=matches.find(r=>r.id===selection)||matches[0]
    let page=0
    function more(){
      for(const row of matches.slice(page,page+60)){
        const b=el('button',list)
        b.classList.toggle('on',row===current)
        el('span',b,(row.star?'◆  ':'')+row.cmd)
        el('small',b,row.host+' · '+stamp(row)+' · '+label(row),row.code?'journal-fail':'')
        b.onclick=()=>{
          list.querySelector('.on')?.classList.remove('on');b.classList.add('on')
          showRow(row)
        }
      }
      page+=60
    }
    do{more()}while(page<=matches.indexOf(current))
    list.onscroll=()=>{if(page<matches.length&&list.scrollTop+list.clientHeight>=list.scrollHeight-60)more()}
    list.querySelector('.on')?.scrollIntoView({block:'nearest'})
    showRow(current)
  }
  function showRow(row){
    selection=row.id
    detail.replaceChildren()
    const bar=el('div',detail,'','row')
    el('strong',bar,label(row),row.code?'journal-fail':'')
    el('small',bar,(row.time/1000).toFixed(2)+' с · '+stamp(row))
    el('div',bar,'','space')
    button(bar,'Paperclip',row.star?'Открепить':'Закрепить',()=>{row.star=!row.star;if(row.disk)save();refresh()}).id='journalPin'
    button(bar,'Trash2','Удалить',()=>confirmDelete('Удалить запись из общего журнала? '+row.host+' · '+row.cmd,()=>{
      rows=rows.filter(r=>r!==row);hosts();refresh();if(row.disk)save()
    })).id='journalRemove'
    el('p',detail,row.host+' · '+(row.dir||'каталог неизвестен'))
    el('pre',detail,row.cmd,'journal-cmd')
    const actions=el('div',detail,'','row')
    button(actions,'Copy','Команда',async b=>{await call('copy',{text:row.cmd});b.textContent='Скопировано'})
    if(row.out)button(actions,'Copy','Вывод',async b=>{await call('copy',{text:row.out});b.textContent='Скопировано'})
    button(actions,'Sparkles','В чат',()=>{
      box.close()
      preview((row.host+' · '+row.dir+'\n$ '+row.cmd+'\n'+label(row)+'\n'+row.out).slice(0,16000))
    })
    if(!/[\r\n\x00-\x1f]/.test(row.cmd))button(actions,'Terminal','Повторить…',()=>{box.close();replay(row)})
    el('p',detail,row.disk?row.output?'На диске с выводом':'На диске только команда и метаданные':'Только в этом сеансе')
    if(row.out)el('pre',detail,(row.cut?'… начало пропущено\n':'')+row.out)
    else el('p',detail,'Нет сохранённого вывода')
  }
  function confirmDelete(title,fn){
    const dialog=$('#journalConfirm')
    dialog.replaceChildren()
    el('p',dialog,title)
    const bar=el('div',dialog,'','row')
    button(bar,'X','Отмена',()=>dialog.close())
    button(bar,'Trash2','Удалить',()=>{dialog.close();fn()}).className='primary'
    dialog.showModal()
  }
  function configure(){
    prefs.replaceChildren()
    const bar=el('div',prefs,'','row')
    el('strong',bar,'Хранение общей истории')
    el('div',bar,'','space')
    button(bar,'X','',()=>prefs.close())
    const mode=select(el('label',prefs,'Новые команды'),[['off','Отключить сбор'],['session','Только в памяти'],['ssh','Сохранять только команды SSH без вывода'],['commands','Сохранять команды без вывода'],['full','Сохранять команды и вывод']])
    mode.id='journalMode';mode.value=settings.mode
    const days=select(el('label',prefs,'Срок хранения'),[1,7,30,90].map(n=>[n,n+' дн.']))
    days.value=settings.days
    const exclude=el('textarea',el('label',prefs,'Исключить совпадения в командах, выводе, путях и хостах · по одной подстроке на строку'))
    exclude.rows=4;exclude.maxLength=2000;exclude.value=settings.exclude
    el('p',prefs,'Файл на Mac без шифрования. Скрытие секретов неполное. Список исключений тоже хранится на диске. Не вводите в него пароли.')
    el('p',prefs,'Новые ограничения применяются и к старым записям, включая закреплённые. Отключение записи на диск удалит дисковую историю. Блоки панели и история оболочки управляются отдельно.')
    const actions=el('div',prefs,'','row')
    button(actions,'Trash2','Очистить журнал',()=>confirmDelete('Удалить все записи общего журнала из памяти и с диска?',async()=>{
      rows=[];hosts();refresh();await save();prefs.close()
    }))
    button(actions,'Save','Применить',async()=>{
      settings={mode:mode.value,days:Number(days.value),exclude:exclude.value.trim()}
      rows=limit(rows,settings)
      for(const r of rows){
        r.disk=r.disk&&(['commands','full'].includes(settings.mode)||settings.mode==='ssh'&&r.ssh)
        r.output=r.output&&settings.mode==='full'
      }
      hosts();refresh();await save();prefs.close()
    }).id='journalSave'
    prefs.showModal()
  }
  for(const input of [field,q,host,result,dir,from,to])input.oninput=refresh
  async function show(){
    await ready
    if($('dialog[open]'))return
    prune();hosts();message();box.showModal();refresh();q.select()
  }
  function predictions(host,dir,previous){
    if(!loaded||settings.mode==='off')return []
    return sshHistory(rows,host,dir,rows.find(r=>r.id===previous)?.cmd||'')
  }
  return {record,show,predictions,configure,mode:()=>settings.mode,enabled:()=>loaded&&settings.mode!=='off'}
}
