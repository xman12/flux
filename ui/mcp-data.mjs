import {redact} from './redact.mjs'

export function parseProfile({name,transport,address,args}){
  name=name.trim();address=address.trim()
  if(!name||name.length>80||!address||address.length>2048||/[\p{Cc}\p{Cf}]/u.test(name+address))throw Error('Проверьте название и адрес.')
  if(transport==='stdio'){
    if(!address.startsWith('/'))throw Error('Укажите абсолютный путь к программе на Mac.')
    if(!Array.isArray(args)||args.length>100||args.some(a=>typeof a!=='string'||a.includes('\0')||a.length>4096))throw Error('Аргументы должны быть массивом строк JSON.')
  }else if(transport==='http'){
    const url=new URL(address)
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('Укажите URL без логина, пароля, параметров и фрагмента.')
    args=[]
  }else throw Error('Неизвестный транспорт.')
  if(redact(JSON.stringify([name,address,args]))!==JSON.stringify([name,address,args]))throw Error('Не сохраняйте секреты в параметрах запуска.')
  return {name,transport,address,args}
}
export const endpoint=s=>s.transport==='stdio'?JSON.stringify([s.address,...s.args]):s.address
export function permission(server,tool){
  return server.grants.find(g=>g.name===tool.name&&g.signature===tool.signature)?.mode||'off'
}
export function argObject(text){
  let args
  try{args=JSON.parse(text)}catch{throw Error('Проверьте синтаксис JSON.')}
  if(!args||typeof args!=='object'||Array.isArray(args)||new TextEncoder().encode(text).length>65536)throw Error('Нужен JSON-объект до 64 КиБ.')
  return args
}
export function catalogue(servers,sessions,scope){
  const map=new Map(),tools=[]
  for(const s of servers){
    if(s.scope!==scope)continue
    const session=sessions.get(s.id)
    if(!session)continue
    for(const t of session.tools){
      if(permission(s,t)!=='agent')continue
      const name='mcp_'+s.id.replaceAll('-','')+'_'+session.tools.indexOf(t)
      const description=(s.name+' / '+t.name+' · '+String(t.description||'')).slice(0,1000)
      map.set(name,{s,t,session})
      tools.push({type:'function',function:{name,description,parameters:t.inputSchema}})
    }
  }
  if(tools.length>64||JSON.stringify(tools).length>100000)throw Error('Сократите список инструментов MCP для агента. Лимит 64 инструмента и 100 000 символов схем.')
  return {tools,map}
}
export function output(raw){
  const text=(Array.isArray(raw?.content)?raw.content:[]).map(c=>c?.type==='text'?String(c.text):'[Вложение пропущено]').join('\n')
  const structured=raw?.structuredContent?JSON.stringify(raw.structuredContent,null,2):''
  const value=redact([text,structured].filter(Boolean).join('\n'))
  const content=value.slice(0,16000)+(value.length>16000?'\n… обрезано':'')
  return raw?.isError?{error:content||'Ошибка инструмента'}:{content:content||'Нет текстового результата'}
}
