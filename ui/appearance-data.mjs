export const colors=['background','foreground','cursor','selectionBackground','black','red','green','yellow','blue','magenta','cyan','white','brightBlack','brightRed','brightGreen','brightYellow','brightBlue','brightMagenta','brightCyan','brightWhite']
export const presets={
  Flux:'101216 dee3eb 87e2c3 35475b 2e3436 ff8891 8ce1af efd48b 85b5ff c8a4fc 77dcd3 d3d7cf 788291 ff969f 9befb0 fce699 95c4ff e0bfff 91f3f5 eeeeec',
  Бумага:'fbfcfe 1e2d40 007158 b8daf9 172134 b52439 167345 906100 275aa3 803f9a 126770 9ca9bb 566179 962034 086438 77500c 164b94 73338c 005863 647286',
  Океан:'0c1a28 d3e5f5 6de5ea 264c68 223449 fa788e 79dda7 f7cc7c 79b9ff d59df7 67dce9 c0d3e2 678ca7 ff98a6 9cfaca fce4ac aaccff ebc4ff 93f5ff f8fbff',
  Сумерки:'1e1928 f3e5ff d99bef 514063 3a3149 ff8595 8fe5ba f7ce84 a5a7ff ebaaff 82dced e2d9ed 9488a5 ffabb6 bbfbd4 ffdfa3 c4cbff f5ceff b8efff fffaff'
}
export const palette=name=>presets[name].split(' ').map(x=>'#'+x)
export const defaults=actions=>({light:false,font:'Menlo',size:13,height:1.24,opacity:100,cursor:'bar',blink:true,
  colors:palette('Flux'),keys:actions.map(a=>a.key),notify:true,seconds:30,system:false,tone:''})
export const settingsFor=(data,name)=>data.spaces.find(s=>s.name===name)?.profile||data.global
export const terminalOptions=p=>({fontSize:p.size,fontFamily:'"'+p.font+'", Menlo, monospace',lineHeight:p.height,cursorBlink:p.blink,cursorStyle:p.cursor,theme:Object.fromEntries(colors.map((key,i)=>[key,p.colors[i]]))})
export function signal(p,b){
  return {notify:p.notify&&b.time>=p.seconds*1000,tone:b.code?p.tone:''}
}
export function validate(data,actions){
  function check(condition,reason='Некорректный файл персонализации.'){
    if(!condition)throw Error(reason)
  }
  function profile(p){
    check(p&&typeof p.font==='string'&&/^[\p{L}\p{N} ._-]{1,90}$/u.test(p.font))
    check(['light','blink','notify','system'].every(k=>typeof p[k]==='boolean'))
    check(Number.isInteger(p.size)&&p.size>=10&&p.size<=32&&Number.isFinite(p.height)&&p.height>=1&&p.height<=2)
    check(Number.isInteger(p.opacity)&&p.opacity>=65&&p.opacity<=100)
    check(Number.isInteger(p.seconds)&&p.seconds>=1&&p.seconds<=86400,'Задайте порог от 1 до 86 400 секунд.')
    check(['','Basso','Glass','Ping','Pop'].includes(p.tone)&&['block','bar','underline'].includes(p.cursor))
    check(Array.isArray(p.colors)&&p.colors.length===colors.length&&p.colors.every(c=>typeof c==='string'&&/^#[a-f0-9]{6}$/i.test(c)))
    check(p.colors[0].toLowerCase()!==p.colors[1].toLowerCase(),'Цвета текста и фона совпадают.')
    if(Array.isArray(p.keys)&&p.keys.length===26&&actions.length===27){
      const key=actions[26].key
      p={...p,keys:[...p.keys,p.keys.includes(key)?'':key]}
    }
    check(Array.isArray(p.keys)&&p.keys.length===actions.length)
    const used=new Set('⌘Q ⌘X ⌘C ⌘V ⌘Z ⇧⌘Z ⌘A ⌘H ⌘M ⌥⌘H ⌥⌘Q'.split(' '))
    for(const [i,key] of p.keys.entries()){
      check(typeof key==='string'&&(!key||/^⌥?⇧?⌘[A-Z0-9,=./;'\[\]-]$/.test(key)))
      if(!key)continue
      check(!used.has(key),key+' уже назначено или зарезервировано macOS. Проверьте «'+actions[i].title+'».')
      used.add(key)
    }
    return Object.fromEntries(Object.keys(defaults(actions)).map(k=>[k,p[k]]))
  }
  check(data?.version===1&&Array.isArray(data.spaces))
  const names=new Set()
  const spaces=data.spaces.map(s=>{
    check(typeof s?.name==='string'&&s.name.length>0&&s.name.length<=60&&!names.has(s.name))
    names.add(s.name)
    return {name:s.name,profile:profile(s.profile)}
  })
  return {version:1,global:profile(data.global),spaces}
}
