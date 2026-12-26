import ssh2 from 'ssh2'
import {spawn} from 'node:child_process'
import {writeFileSync} from 'node:fs'

// One local transport per test. No account login or arbitrary command channel.
export async function startSSH(user){
  let used=false
  const keys=ssh2.utils.generateKeyPairSync('ed25519')
  const server=new ssh2.Server({hostKeys:[keys.private]},client=>{
    client.on('error',()=>{})
    client.on('authentication',ctx=>{
      if(ctx.method==='none'&&ctx.username===user&&!used){used=true;ctx.accept()}
      else ctx.reject()
    })
    client.on('ready',()=>client.on('session',accept=>{
      const session=accept()
      session.on('pty',ok=>ok())
      session.on('shell',ok=>{
        const channel=ok()
        const child=spawn('/usr/bin/python3',['tests/interactive.py'])
        // The typed-command scenario must arrive verbatim; afterwards the
        // channel carries arbitrary agent commands until the shell exits.
        const prefix=Buffer.from('echo ssh-first\recho ssh-second\r')
        let offset=0,free=false
        channel.on('data',data=>{
          if(free)return child.stdin.write(data)
          let i=0
          while(i<data.length&&offset<prefix.length&&data[i]===prefix[offset]){offset++;i++}
          if(i>0)child.stdin.write(data.subarray(0,i))
          if(offset===prefix.length){
            free=true
            const rest=data.subarray(i)
            if(rest.length)child.stdin.write(rest)
            return
          }
          if(i<data.length)return channel.close()
        })
        child.stdout.pipe(channel,{end:false})
        child.stdin.on('error',()=>{})
        child.on('close',()=>{channel.exit(0);channel.end()})
        channel.on('close',()=>child.stdin.end())
      })
    }))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const port=server.address().port
  writeFileSync('dist/fixture/known_hosts','[127.0.0.1]:'+port+' '+keys.public+'\n')
  return port
}
