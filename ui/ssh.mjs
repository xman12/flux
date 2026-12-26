export const destination=p=>(p.user?p.user+'@':'')+(p.host.includes(':')?'['+p.host+']':p.host)+(p.port?':'+p.port:'')
export function sshGroups(profiles,query=''){
  const groups=new Map()
  for(const p of [...profiles].sort((a,b)=>a.group.localeCompare(b.group)||a.name.localeCompare(b.name))){
    if(![p.name,p.group,destination(p)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))continue
    if(!groups.has(p.group))groups.set(p.group,[])
    groups.get(p.group).push(p)
  }
  return groups
}
export function promptDirectory(line){
  const match=line.match(/(?:^|[@\w.\]-]):?((?:~|\/)[^\r\n\x1b$#%]{0,500})[$#%]\s*$/u)
  return match?.[1]||''
}
export function oscDirectory(data){
  const path=data.match(/^file:\/\/[^/]*(\/.*)$/)?.[1]
  if(!path||path.length>4096||/[\p{Cc}\p{Cf}]/u.test(path))return ''
  try{
    const decoded=decodeURIComponent(path)
    return /[\p{Cc}\p{Cf}]/u.test(decoded)?'':decoded
  }catch{return path}
}

export function sshManager({$,el,button,call,connect,changed}){
  let profiles=[],editing='',oldGroup='',saving=false
  const dialog=$('#sshManager'),form=$('#sshEdit'),error=$('#sshError')
  const search=$('#sshSearch'),list=$('#sshList')
  const find=id=>profiles.find(p=>p.id===id)
  const blank=()=>({id:crypto.randomUUID(),name:'',group:'',host:'',user:'',port:'',key:'',bash:false,production:false})
  function page(id){
    error.textContent=''
    for(const n of ['sshHome','sshEdit','sshAliases','sshGroup'])$('#'+n).hidden=n!==id
  }
  function confirm(title,text,label,action){
    const d=$('#sshConfirm')
    if(d.open)return
    $('#sshConfirm .heading').textContent=title
    $('#sshConfirm p').textContent=text
    $('#sshConfirm button').onclick=()=>d.close()
    const yes=$('#sshConfirm .primary')
    yes.textContent=label
    yes.onclick=()=>{d.close();action()}
    d.showModal()
  }
  async function save(next){
    if(saving)return
    saving=true
    try{
      await call('saveSSH',{text:JSON.stringify(next)})
      profiles=next
      changed()
      search.value=''
      home()
    }catch(e){error.textContent=e.message}
    finally{saving=false}
  }
  function edit(p){
    editing=p.id
    page('sshEdit')
    for(const field of form.querySelectorAll('input')){
      if(field.type==='checkbox')field.checked=!!p[field.name]
      else field.value=p[field.name]
    }
    form.elements.namedItem('name').focus()
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const p={...blank(),id:editing}
    for(const field of form.querySelectorAll('input'))p[field.name]=field.type==='checkbox'?field.checked:field.value.trim()
    p.name ||= p.host
    if(p.port)p.port=String(Number(p.port))
    save([...profiles.filter(item=>item.id!==editing),p])
  }
  $('#sshGroup').onsubmit=e=>{
    e.preventDefault()
    const group=$('#groupName').value.trim()
    save(profiles.map(p=>p.group===oldGroup?{...p,group}:p))
  }
  function render(){
    list.replaceChildren()
    const groups=sshGroups(profiles,search.value)
    for(const [name,items] of groups){
      const label=el('div',list,(name||'Без группы')+' · '+items.length,'heading')
      button(label,'Pencil','',()=>{
        oldGroup=name
        page('sshGroup')
        $('#groupName').value=name;$('#groupName').select()
      }).title='Изменить группу'
      for(const p of items){
        const row=el('div',list,'','space-entry')
        const open=button(row,'Server','',()=>{dialog.close();connect(p,$('#sshPlacement').value)})
        open.className='space-open'
        open.title='Подключить '+destination(p)
        const info=el('div',open,'','space-info')
        el('div',info,p.name,'space-name')
        el('small',info,destination(p)+(p.production?' · PRODUCTION':'')+(p.bash?' · Bash':''))
        button(row,'Pencil','',()=>edit(p)).title='Изменить сервер'
        const del=button(row,'Trash2','',()=>confirm('Удалить сервер?',p.name+' · '+destination(p)+'\nОткрытые соединения продолжат работать.','Удалить',()=>save(profiles.filter(item=>item!==p))))
        del.title='Удалить сервер';del.className='remove'
      }
    }
    if(!groups.size)el('p',list,profiles.length?'Ничего не найдено.':'Добавьте сервер или импортируйте подключения из ~/.ssh/config.','space-note')
  }
  function home(){
    page('sshHome')
    const names=$('#sshGroups')
    names.replaceChildren()
    for(const name of new Set(profiles.map(p=>p.group).filter(Boolean)))el('option',names).value=name
    render();search.focus()
  }
  function show(){
    dialog.showModal();search.value='';home()
  }
  $('#sshButton').onclick=show
  $('#sshClose').onclick=()=>dialog.close()
  $('#sshNew').onclick=()=>edit(blank())
  search.oninput=render
  for(const b of dialog.querySelectorAll('.sshBack'))b.onclick=home
  $('#sshImport').onclick=async()=>{
    error.textContent=''
    try{
      const names=await call('importSSH')
      const aliases=names.filter(name=>!profiles.some(p=>p.host.toLowerCase()===name.toLowerCase()))
      if(!aliases.length){error.textContent='Новых явных имён Host в ~/.ssh/config нет.';return}
      page('sshAliases')
      const out=$('#aliasList');out.replaceChildren()
      for(const name of aliases){
        const label=el('label',out,'','row')
        const box=el('input',label)
        box.type='checkbox';box.value=name;box.checked=true
        label.append(name)
      }
    }catch(e){error.textContent='Не удалось прочитать ~/.ssh/config. '+e.message}
  }
  $('#sshAliases').onsubmit=e=>{
    e.preventDefault()
    const group=$('#importGroup').value.trim()
    const add=Array.from($('#aliasList').querySelectorAll(':checked'),b=>({...blank(),host:b.value,name:b.value,group}))
    if(add.length)save(profiles.concat(add))
    else error.textContent='Выберите хотя бы один сервер.'
  }
  return {find,show,confirm,all:()=>profiles.slice(),async load(){profiles=JSON.parse(await call('loadSSH'))}}
}
