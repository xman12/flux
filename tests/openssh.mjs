import {manifest,readBatch} from '../ui/knowledge.mjs'
import {setup,overview,pin,branches,change} from '../ui/git-ops.mjs'
import {inventory,readCron} from '../ui/infra-ops.mjs'
import {probe,logCommand} from '../ui/metrics.mjs'
import ssh2 from 'ssh2'
import {spawn,spawnSync} from 'node:child_process'
import {randomBytes} from "node:crypto"
import {writeFileSync,readFileSync} from 'node:fs'

// One local transport per test. No account login or arbitrary command channel.
export async function startSSH(user){
  const managed='flux-'+randomBytes(20).toString('hex')
  const script=readFileSync('shell/ssh.bash','utf8')
  const expected=`exec bash -c 'exec bash --rcfile <(printf "%s" "$1") -i' flux '${script.replaceAll("'","'\\''")}'`
  let used=false,remaining=28,probes=0
  const keys=ssh2.utils.generateKeyPairSync('ed25519')
  const server=new ssh2.Server({hostKeys:[keys.private]},client=>{
    let managedSession=false
    client.on('error',()=>{})
    client.on('authentication',ctx=>{
      if(ctx.method==='none'&&ctx.username===user&&!used){used=true;ctx.accept()}
      else if(ctx.method==='none'&&ctx.username===managed&&remaining>0){remaining--;managedSession=true;ctx.accept()}
      else ctx.reject()
    })
    client.on('ready',()=>client.on('session',accept=>{
      const session=accept()
      session.on('pty',ok=>ok())
      if(managedSession){
        session.on('shell',ok=>{
          const channel=ok()
          channel.write('demo@box:/srv/test$ ')
          let input=''
          channel.on('data',data=>{
            input+=data.toString()
            if(!'echo passive-test\r'.startsWith(input))return channel.close()
            channel.write(data)
            if(input.endsWith('\r'))channel.write('\npassive-test\r\ndemo@box:/srv/test$ ')
          })
        })
        session.on('exec',(ok,reject,info)=>{
          if(info.command==='/bin/sh -s'){
            const channel=ok()
            let data=''
            channel.on('data',chunk=>{
              data+=chunk.toString()
              if(!data.endsWith('\n'))return
              const wrapped=text=>"exec /bin/sh -c '"+text.replaceAll("'","'\\''")+"' </dev/null\n"
              const infra=text=>'{\n'+text+'\n} </dev/null\n'
              if(data.startsWith('{\n')&&!data.endsWith('} </dev/null\n'))return
              const root=process.env.FLUX_GIT_FIXTURE+'-ssh'
              if(process.env.FLUX_GIT_FIXTURE&&data.startsWith('{\n'+setup(root))){
                const head=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim()
                const main={root,head,branch:'main'}
                const scripts=[overview,pin(main)+branches,pin(main)+change(main,'create',{name:'ui/demo'}),pin({...main,branch:'ui/demo'})+branches]
                // Only execute the four fixed scripts in this disposable clone.
                const allowed=scripts.map(s=>infra(setup(root)+s)).find(s=>s===data)
                if(!allowed)return channel.close()
                const r=spawnSync('/bin/sh',['-s'],{input:allowed,cwd:root})
                channel.write(Buffer.concat([r.stdout,r.stderr]))
                channel.exit(r.status);channel.end();return
              }
              if(process.env.FLUX_GIT_FIXTURE&&data.startsWith('{\nexport LC_ALL=C\nCDPATH=')){
                const safe=[manifest(root),readBatch(root,['config.txt'])].map(infra).find(s=>s===data)
                if(!safe)return channel.close()
                const r=spawnSync('/bin/sh',['-s'],{input:safe,cwd:root})
                channel.write(Buffer.concat([r.stdout,r.stderr]));channel.exit(r.status);channel.end();return
              }
              const ops=new Map([
                ['systemctl start web.service','started-fixture'],
                [inventory.services,'web.service loaded active running Example Web\nssh.service loaded active running Secure Shell'],
                [inventory.processes,'321 test 3.2 7.5 Sun Dec  8 13:15:12 2024 example\n322 test 9.2 2.5 Sun Dec  8 13:15:12 2024 worker'],
                [inventory.docker,'CTR aabbccddeeff api running Up 1 day'],
                [inventory.compose,'[{"Name":"example","Status":"running","ConfigFiles":"/srv/compose.yaml"}]'],
                [inventory.users,'ops 1002 1002 /home/ops /bin/sh'],
                [inventory.groups,'developers 1003 ops'],
                [inventory.packages,'FLUX_APT\ncurl/stable 8.0 amd64'],
                [readCron,'FLUXOLD missing::FLUXEND']
              ])
              for(const [text,output] of ops)if(data===infra(text)){
                channel.write(output+'\n');channel.exit(0);channel.end();return
              }
              if(data===wrapped(probe)||data===infra(probe)){
                channel.write(`FLUX_MONITOR_1
CPU 100 20
NET 0 0
TIME 1
CPU 200 ${++probes===3?40:76}
NET 2097152 1048576
TIME 2
RAM 8388608 2097152
DISK / 104857600 96468992 92%
DISK /srv 419430400 67108864 16%
CTR aabbccddeeff api running Up 1 day (unhealthy)
DOCKER_OK
SYSTEMD_OK
UNIT web.service failed failed
UNIT ssh.service active running
FLUX_MONITOR_END
`)
                channel.exit(0);channel.end();return
              }
              if(data===wrapped(logCommand('unit:web.service'))){
                channel.write('monitor-line-1 token=sensitive-fixture\n')
                setTimeout(()=>{if(!channel.destroyed){channel.write('monitor-line-2\n');channel.exit(0);channel.end()}},450)
                return
              }
              if(data!=="exec /bin/sh -c 'echo '\\''workflow-ok'\\''' </dev/null\n")return channel.close()
              channel.write('workflow-ssh-ok\n');channel.exit(0);channel.end()
            })
            return
          }
          if(info.command!==expected){console.error('Unexpected SSH integration invocation');return reject()}
          const channel=ok()
          const child=spawn('/usr/bin/python3',['tests/interactive.py',expected])
          const allowed=Buffer.from('cd /private/tmp && false\rdrop-test\r')
          let offset=0
          channel.on('data',data=>{
            if(!data.equals(allowed.subarray(offset,offset+data.length)))return channel.close()
            offset+=data.length
            if(offset===allowed.length)return client.end()
            child.stdin.write(data)
          })
          child.stdout.pipe(channel,{end:false})
          child.stdin.on('error',()=>{})
          child.on('close',()=>{channel.exit(0);channel.end()})
          channel.on('close',()=>child.stdin.end())
        })
        return
      }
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
  writeFileSync('dist/fixture/config','Include "'+process.cwd()+'/dist/fixture/hosts-*.inc" \nHost * !skip\n  ConnectTimeout 4\n',{mode:0o600})
  writeFileSync('dist/fixture/hosts-test.inc','Host loopback-managed\n  HostName 127.0.0.1\n  Port '+port+'\n  User '+managed+'\n  UserKnownHostsFile "'+process.cwd()+'/dist/fixture/known_hosts"\n',{mode:0o600})
  return port
}
