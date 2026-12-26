import {roles,makeProfile,nameOf,layoutUses,formatStats} from './model-config.mjs'

export function modelManager({$,el,call,nextId,config,current,layout,profile,apply,blocked}){
  const prefs=$('#prefs'),provider=$('#provider'),base=$('#base'),model=$('#model'),key=$('#key'),remove=$('#remove'),notice=$('#notice')
  const models=$('#models'),form=$('#providerForm'),scope=$('#routeScope'),probe=$('#probe'),result=$('#probeResult')
  const lists=new Map(),jobs=new Set()
  let draft,revision=0
  function invalidate(){
    revision++
    for(const id of jobs)call('cancel',{id})
    jobs.clear()
    notice.textContent=result.textContent=''
    probe.disabled=$('#refresh').disabled=false
  }
  async function request(op,args){
    const id=nextId()
    jobs.add(id)
    try{return await call(op,{id,...args})}finally{jobs.delete(id)}
  }
  function showModels(ids=[]){
    models.replaceChildren(new Option(ids.length?'Выберите модель ('+ids.length+')':'Список не загружен',''),...ids.map(id=>new Option(id,id)))
    models.disabled=!ids.length
    if(ids.includes(model.value))models.value=model.value
    models.title=models.value
  }
  function warning(){
    $('#warning').hidden=!/^http:/i.test(base.value)||/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/i.test(base.value)
  }
  function load(p){
    invalidate()
    draft=p
    $('#changeEndpoint').hidden=true
    $('#approveEndpoint').checked=false
    $('#contextOptions').open=false
    const list=config().profiles.slice()
    if(!list.includes(p))list.push(p)
    provider.replaceChildren(...list.map(x=>new Option(nameOf(x),x.uid)))
    provider.value=p.uid
    $('#profileName').value=p.name
    base.value=p.base;model.value=p.model;key.value=''
    remove.checked=key.disabled=false
    $('#deleteProvider').disabled=!config().profiles.includes(p)
    for(const k of ['stream','includeUsage','compact'])$('#'+k).checked=p[k]
    $('#includeUsage').disabled=!p.stream
    for(const k of ['budget','inPrice','outPrice'])$('#'+k).value=p[k]??''
    showModels(lists.get(p.base));warning()
  }
  function page(tab){
    invalidate()
    for(const [name,id] of [['editModels','providerForm'],['pickRoles','routesForm'],['statsTab','modelStats']]){
      $('#'+name).classList.toggle('on',tab===name)
      $('#'+id).hidden=tab!==name
    }
    if(tab==='pickRoles')selectors()
    if(tab==='statsTab')stats()
  }
  function open(tab='editModels'){
    scope.value=current().node.routes?'pane':'global'
    load(profile(current(),current().agentMode?'agent':'chat'))
    page(tab)
    prefs.showModal()
  }
  $('#prefs .heading button').onclick=()=>prefs.close()
  prefs.onclose=()=>{key.value='';invalidate()}
  for(const name of ['editModels','pickRoles','statsTab'])$('#'+name).onclick=()=>page(name)
  $('#roleSummary').onclick=()=>open('pickRoles')
  provider.onchange=()=>load(config().profiles.find(p=>p.uid===provider.value)||draft)
  $('#newProvider').onclick=()=>{load(makeProfile(crypto.randomUUID()));$('#profileName').select()}
  $('#copyProvider').onclick=()=>{load({...draft,uid:crypto.randomUUID(),name:draft.name.slice(0,70)+' · копия'});model.select()}
  $('#deleteProvider').onclick=()=>{
    const c=config()
    if(c.profiles.length<=1||Object.values(c.routes).includes(draft.uid)||layoutUses(layout(),draft.uid)){
      notice.textContent='Профиль используется. Сначала измените назначения в общих настройках и панелях.'
      return
    }
    notice.replaceChildren('Удалить «'+draft.name+'»? Ключ в связке сохранится. ')
    const uid=draft.uid
    const b=el('button',notice,'Удалить')
    b.type='button'
    b.onclick=async()=>{
      try{
        const next={...c,profiles:c.profiles.filter(p=>p.uid!==uid)}
        await persist(next)
        load(profile(current(),'chat'))
      }catch(e){notice.textContent=e.message}
    }
  }
  function confirmEndpoint(){
    const c=config()
    const changed=c.profiles.includes(draft)&&draft.base&&draft.base.replace(/\/+$/,'')!==credentials().base
    const used=Object.values(c.routes).includes(draft.uid)||layoutUses(layout(),draft.uid)
    $('#changeEndpoint').hidden=!(changed&&used)
    return changed&&used&&!$('#approveEndpoint').checked
  }
  base.oninput=()=>{
    invalidate();warning();key.value='';remove.checked=key.disabled=false;showModels()
    $('#approveEndpoint').checked=false
    confirmEndpoint()
  }
  function updateTitle(){
    provider.selectedOptions[0].text=nameOf({...draft,name:$('#profileName').value,model:model.value})
  }
  $('#profileName').oninput=updateTitle
  key.oninput=()=>{invalidate();showModels()}
  remove.onchange=()=>{invalidate();key.disabled=remove.checked;showModels()}
  model.oninput=()=>{invalidate();updateTitle();models.value=model.value.trim();if(models.selectedIndex<0)models.selectedIndex=0}
  models.onchange=()=>{invalidate();if(models.value)model.value=models.value;models.title=models.value;updateTitle()}
  $('#stream').onchange=()=>{invalidate();$('#includeUsage').disabled=!$('#stream').checked}
  $('#includeUsage').onchange=invalidate
  const credentials=()=>({base:base.value.trim().replace(/\/+$/,''),...(remove.checked?{token:''}:key.value.trim()?{token:key.value.trim()}:{})})
  function values(){
    const p={...draft,name:$('#profileName').value.trim(),base:credentials().base,model:model.value.trim()}
    for(const k of ['budget','inPrice','outPrice'])p[k]=$('#'+k).value===''?null:Number($('#'+k).value)
    for(const k of ['stream','includeUsage','compact'])p[k]=$('#'+k).checked
    return p
  }
  $('#refresh').onclick=async()=>{
    invalidate()
    const rev=revision,args=credentials()
    notice.textContent='Загрузка…'
    $('#refresh').disabled=true
    try{
      const list=await request('models',args)
      if(rev!==revision)return
      const ids=[...new Set(list.filter(id=>typeof id==='string'&&id.trim()))]
      lists.set(args.base,ids)
      if(ids.length===1&&!model.value.trim())model.value=ids[0]
      showModels(ids);updateTitle()
      notice.textContent=ids.length===1?'Сервер вернул одну модель. Другой ID можно указать вручную.':ids.length?'Моделей на сервере: '+ids.length:'Список пуст. Укажите ID вручную.'
      if(ids.length)models.focus()
    }catch(e){if(rev===revision)notice.textContent=e.message}
    finally{if(rev===revision)$('#refresh').disabled=false}
  }
  probe.onclick=async()=>{
    if(!base.reportValidity()||!model.reportValidity())return
    invalidate()
    const rev=revision,args=credentials(),p=values()
    probe.disabled=true
    const tests=[
      ['Список моделей',async()=>{
        const list=await request('models',args)
        if(rev===revision){lists.set(args.base,list);showModels(list)}
        return list.length+' · '+(list.includes(p.model)?'ID найден':'ID отсутствует в списке')
      }],
      ['Чат',async()=>{
        const r=await request('chat',{...p,...args,messages:[{role:'user',content:'Flux connection check. Reply OK.'}]})
        if(typeof r!=='string')throw Error('Нет текстового ответа')
        return 'Получен ответ'
      }],
      ['Инструменты',async()=>{
        const tool={type:'function',function:{name:'flux_probe',description:'Return the requested check value',parameters:{type:'object',properties:{value:{type:'string'}},required:['value']}}}
        const r=await request('chat',{...p,...args,tools:[tool],messages:[{role:'user',content:'Call flux_probe with value OK. Do not reply with text.'}]})
        const check=r.tool_calls?.find(c=>c.name==='flux_probe')
        if(!check||JSON.parse(check.arguments)?.value!=='OK')throw Error('Модель не вернула ожидаемый вызов. Поддержка не подтверждена.')
        return 'Вызов получен без выполнения'
      }]
    ]
    for(const [title,run] of tests){
      if(rev!==revision)return
      const row=el('div',result,title+' · проверка…')
      const start=performance.now()
      try{row.textContent=title+' · '+await run()+' · '+Math.round(performance.now()-start)+' мс';row.className='ok'}
      catch(e){row.textContent=title+' · '+e.message;row.className='bad'}
    }
    if(rev===revision)probe.disabled=false
  }
  async function persist(c,args={},routes){
    if(blocked())throw Error('Дождитесь окончания запросов модели или остановите их.')
    await call('save',{...args,text:JSON.stringify(c)})
    apply(c,routes)
  }
  form.addEventListener('invalid',e=>{
    if(e.target.closest('#contextOptions'))$('#contextOptions').open=true
  },true)
  form.onsubmit=async e=>{
    e.preventDefault()
    const p=values(),c=config()
    if(confirmEndpoint()){
      notice.textContent='Подтвердите смену адреса. Этот профиль уже назначен моделям в Flux.'
      return
    }
    if(!p.name||!p.model||!p.base){notice.textContent='Заполните название, адрес и ID модели.';return}
    const profiles=c.profiles.slice(),index=profiles.indexOf(draft)
    if(index<0)profiles.push(p)
    else profiles[index]=p
    try{
      await persist({...c,profiles},credentials())
      load(p)
      page('pickRoles')
      notice.textContent='Профиль «'+p.name+'» сохранён. Проверьте назначения моделей.'
    }catch(e){notice.textContent=e.message}
  }
  function selectors(){
    const view=$('#roleSelectors'),c=config()
    const pane=scope.value==='pane'
    view.replaceChildren()
    for(const [role,title] of Object.entries(roles)){
      const label=el('label',view,title),select=el('select',label),detail=el('div',label)
      select.id='route-'+role
      const global=resolve(c.routes[role])
      if(pane)select.add(new Option('Общая · '+nameOf(global),''))
      for(const p of c.profiles){
        if(p.base&&p.model||p.uid===global.uid)select.add(new Option(nameOf(p),p.uid))
      }
      select.value=pane?current().node.routes?.[role]||'':global.uid
      function resolve(uid){return c.profiles.find(p=>p.uid===uid)}
      select.onchange=()=>detail.textContent=(resolve(select.value)||global).base
      select.onchange()
    }
  }
  scope.onchange=selectors
  $('#routesForm').onsubmit=async e=>{
    e.preventDefault()
    const routes={}
    for(const k of Object.keys(roles)){
      const uid=$('#route-'+k).value
      if(uid)routes[k]=uid
    }
    try{
      if(scope.value==='pane')await persist(config(),{},routes)
      else await persist({...config(),routes})
      prefs.close()
    }catch(e){notice.textContent=e.message}
  }
  function stats(){
    const view=$('#modelStats'),groups=new Map()
    view.replaceChildren()
    el('p',view,'Текущая панель · с момента открытия')
    for(const r of current().metrics||[]){
      const key=r.name+' · '+r.model+' · '+r.base
      if(!groups.has(key))groups.set(key,[])
      groups.get(key).push(r)
    }
    if(!groups.size)el('p',view,'Завершённых запросов пока нет.')
    for(const [name,records] of groups){
      const card=el('div',view,'','stats-card')
      el('strong',card,name)
      el('p',card,formatStats(records))
      const missing=records.filter(r=>r.cost==null).length
      if(missing)el('div',card,'Без данных о стоимости: '+missing)
    }
    el('p',view,'Скорость учитывает время ожидания. Стоимость из API имеет приоритет. Знак ≈ означает расчёт по тарифу профиля. Данные диагностики не учитываются.','space-note')
  }
  return open
}
