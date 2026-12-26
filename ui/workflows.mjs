import {diagnostics} from './admin.mjs'
import {redact} from './redact.mjs'

const placeholder=/\{\{([a-zA-Z_][a-zA-Z_0-9]{0,39})\}\}/g
const unsafe=/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
export function parameters(source){
  return [...new Set(Array.from(source.matchAll(placeholder),m=>m[1]))]
}
export function steps(source){
  const list=source.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'))
  if(!list.length||list.length>32)throw Error('Добавьте от 1 до 32 шагов.')
  for(const line of list){
    if(unsafe.test(line)||line.length>4000)throw Error('Проверьте длину и управляющие символы в шаге.')
    if(/[{}]{2}/.test(line.replace(placeholder,'')))throw Error('Формат параметра — {{name}}.')
    // Limit parameterized commands to simple literal argv. Values never become shell syntax.
    if(parameters(line).length){
      const tokens=line.split(/ +/)
      if(!/^[a-zA-Z0-9_./+-]+$/.test(tokens[0])||tokens.slice(1).some(token=>
        !/^[a-zA-Z0-9_./:@%+=,-]+$/.test(token)&&!/^\{\{\w+\}\}$/.test(token)))
        throw Error('В шаге с параметрами используйте простую команду и отдельные аргументы без кавычек, например ls -la {{path}}.')
    }
  }
  return list
}
export function compile(source,values){
  return steps(source).map(line=>line.replace(placeholder,(_,key)=>{
    const value=Object.hasOwn(values,key)?values[key]:null
    if(typeof value!=='string'||!value.trim()||value.length>512||unsafe.test(value)||value.startsWith('-'))
      throw Error('Проверьте параметр '+key+'. Значение не должно начинаться с дефиса.')
    return "'"+value.replaceAll("'","'\\''")+"'"
  }))
}
export function planFor(item,values,servers){
  const commands=compile(item.source,values)
  if(!item.targets.length||item.targets.length>20)throw Error('Выберите от 1 до 20 целей.')
  if(!Number.isInteger(item.timeout)||item.timeout<1||item.timeout>3600)throw Error('Таймаут шага от 1 до 3600 секунд.')
  const hosts=item.targets.map(dest=>{
    if(dest==='mac'){
      if(!item.cwd.startsWith('/')||unsafe.test(item.cwd))throw Error('Задайте абсолютный путь на Mac.')
      return {dest,cwd:item.cwd,label:'Mac · '+item.cwd}
    }
    const server=servers.find(p=>'ssh:'+p.id===dest)
    if(!server)throw Error('Сервер удалён. Проверьте цели.')
    if(server.production&&commands.some(c=>!diagnostics.includes(c)))throw Error('Для production доступны только стандартные команды диагностики.')
    return {dest,server,label:server.name+' · '+(server.user?server.user+'@':'')+server.host+(server.port?':'+server.port:'')+(server.production?' · PRODUCTION':'')}
  })
  return {commands,hosts,timeout:item.timeout}
}
export function nextTime(rule,now){
  if(rule.kind==='once')return null
  if(rule.kind==='interval'){
    if(!Number.isInteger(rule.minutes)||rule.minutes<1||rule.minutes>525600)throw Error('Интервал от 1 до 525600 минут.')
    return rule.next+(Math.floor((now-rule.next)/60000/rule.minutes)+1)*60000*rule.minutes
  }
  if(rule.kind!=='daily')throw Error('Неизвестный тип расписания.')
  const date=new Date(now),first=new Date(rule.start)
  date.setHours(first.getHours(),first.getMinutes(),0,0)
  if(+date<=now)date.setDate(date.getDate()+1)
  return +date
}
export function parseDraft(answer){
  const json=JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))
  if(!Array.isArray(json.steps)||!json.steps.every(x=>typeof x==='string'&&!unsafe.test(x))||
     typeof json.name!=='string'||!json.name.trim()||unsafe.test(json.name))throw Error('Модель вернула некорректный сценарий.')
  const source=steps(json.steps.join('\n')).join('\n')
  if(redact(source)!==source)throw Error('В ответе обнаружены возможные секреты.')
  return {name:json.name.slice(0,80),source}
}
export async function execute(plan,control,run,update){
  let failed=false
  for(const host of plan.hosts){
    for(const [index,text] of plan.commands.entries()){
      if(control.stopped)return 'Остановлено'
      const row={host:host.label,index:index+1,started:Date.now(),state:'В работе'}
      update(row)
      try{
        const result=await run({...host,text,timeout:plan.timeout})
        row.code=result.code
        row.output=redact(result.out)
        row.state=result.reason|| (result.code===0?'Успешно':'Ошибка')
      }catch(e){row.output=redact(e.message||String(e));row.state='Ошибка'}
      row.elapsed=Date.now()-row.started
      update(row)
      if(control.stopped)return 'Остановлено'
      if(row.state!=='Успешно'){failed=true;break}
    }
  }
  return failed?'Ошибка':'Успешно'
}
