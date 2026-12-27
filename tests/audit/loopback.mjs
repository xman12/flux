import {createServer} from 'node:http'
import {writeFileSync} from 'node:fs'
const server=createServer(async(req,res)=>{
  let text=''
  for await(const part of req)text+=part
  const large=text.includes('large-67')
  if(text.includes('isolated-off-13')||text.includes('isolated-new-24')||(!large&&!text.includes('allowed-35')))writeFileSync('unexpected','1')
  console.log('loopback POST',req.method==='POST','offMarker',text.includes('isolated-off-13'),'newTabMarker',text.includes('isolated-new-24'))
  res.writeHead(200,{'Content-Type':'application/json'})
  res.end(JSON.stringify({choices:[{message:{content:large?'large-output-ok':'local-audit-response'}}]}))
})
server.listen(0,'127.0.0.1',()=>writeFileSync('port',String(server.address().port)))
