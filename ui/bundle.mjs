import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'

// Convert Flux's dark UI colours to paired tokens at build time. Keep xterm's
// own styles, explicit ANSI colours, shadows and dialog backdrops intact.
function daylight(hex){
  const accents={'101216':'f8fafc','16191e':'ffffff','87e2c3':'08755f','989fae':'586778','292d34':'d7dfe7','12211e':'ffffff',
    'ff8891':'b42540','85b5ff':'215bb0','efd48b':'835600','77dcd3':'00686a','c8a4fc':'7041a1','6b7280':'626b79','5b6472':'69727e'}
  if(accents[hex])return accents[hex]
  const rgb=hex.match(/../g).map(s=>parseInt(s,16))
  const mean=rgb.reduce((a,b)=>a+b)/3
  const base=mean<96?Math.min(255,278-mean*1.35):Math.max(42,199-mean*.7)
  return rgb.map(n=>Math.max(0,Math.min(255,Math.round(base+(n-mean)*(mean<96?.68:1.15)))).toString(16).padStart(2,'0')).join('')
}
await build({entryPoints:['ui/main.js'],bundle:true,minify:true,outfile:process.argv[2],plugins:[{
  name:'flux-themes',setup(b){
    b.onLoad({filter:/\/ui\/[^/]+\.css$/},async({path})=>{
      const tokens=new Map()
      const css=(await readFile(path,'utf8')).replace(/(\{[^{}]*\})/g,block=>block.replace(/#([\da-f]{6})\b|(?<!-)\bwhite\b(?!-)|#ffffff0d/gi,color=>{
        if(color==='#ffffff0d')return 'var(--hover,#ffffff0d)'
        const hex=color==='white'?'ffffff':color.slice(1).toLowerCase()
        tokens.set(hex,daylight(hex))
        return 'var(--ui-'+hex+','+color+')'
      }))
      return {contents:css+'\n:root[data-light]{'+[...tokens].map(([k,v])=>'--ui-'+k+':#'+v).join(';')+'}',loader:'css'}
    })
  }
}]})
