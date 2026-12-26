import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {probe,limits,defaults,sample,issues,logCommand} from '../ui/metrics.mjs'
const temp=mkdtempSync('/private/tmp/flux-monitor-')
try{
  mkdirSync(temp+'/net')
  const write=(name,text)=>writeFileSync(temp+'/'+name,text+'\n')
  write('stat','cpu 100 0 0 200 0 0 0 0 0 0')
  write('meminfo','MemTotal: 1024000 kB\nMemAvailable: 256000 kB')
  write('net/dev','heading\nheading\neth0: 0 0 0 0 0 0 0 0 0')
  write('uptime','1 0')
  const fixture=`df(){ echo header; echo '/dev/root 500 450 50 90% /'; echo '/dev/data 500 400 100 80% /mnt/back ups'; }
docker(){ echo 'CTR aabbccddeeff api running Up 1 day (unhealthy)'; }
systemctl(){ echo 'web.service loaded failed failed demo'; }
sleep(){ echo 'cpu 180 0 0 220 0 0 0 0 0 0' >stat; echo '2 0' >uptime; echo 'eth0: 1048576 0 0 0 0 0 0 0 2097152' >>net/dev; }
`
  const out=execFileSync('/bin/sh',['-c',fixture+probe.replaceAll('/proc/',temp+'/')],{cwd:temp,encoding:'utf8'})
  const m=sample(out)
  assert.deepEqual([m.cpu,m.ram,m.disk,m.rx,m.tx],[80,75,90,1,2])
  assert.equal(m.disks[0].path,'/')
  assert.equal(m.disks[1].path,'/mnt/back ups')
  assert.ok(m.docker&&m.systemd)
  assert.deepEqual([...issues(m,defaults).keys()],['disk','unit:web.service','docker:aabbccddeeff'])
  assert.ok(issues(m,limits({network:1})).has('network'))
  assert.throws(()=>limits({cpu:101}))
  assert.throws(()=>sample('incomplete'))
  assert.match(logCommand('unit:web.service'),/-u web.service$/)
  for(const name of ['unit:-x.service','unit:web;date.service','docker:abc;date','unit:x.service\necho'])assert.throws(()=>logCommand(name))
  console.log('PASS Linux monitoring probe, rates, thresholds, Docker, systemd and log sources')
}finally{rmSync(temp,{recursive:true,force:true})}
