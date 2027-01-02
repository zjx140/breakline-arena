// Two independent connection pools, directories and WebSocket servers.
// Alternate every upgrade and HTTP request, with no session affinity.
import http from 'node:http'
import {readFileSync} from 'node:fs'
import {cloudServer} from '../server/cloud.mjs'

const url=process.env.BREAKLINE_TEST_PG
if(!url||new URL(url).hostname!=='127.0.0.1')throw Error('需要独立的本机测试库')
const instances=[0,1].map(()=>cloudServer({url,local:true,parkAfter:Number(process.env.QA_PARK_AFTER??1750),renewAfter:Number(process.env.QA_RENEW??5000)}))
const page=readFileSync('index.html','utf8').replace('<head>','<head><meta name="breakline-center" content="1">')
await instances[0].db.init()
let api=0,sockets=0
const host=http.createServer((req,res)=>{
  if(req.url==='/'||req.url==='/index.html'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
    return res.end(page)
  }
  instances[api++%2].server.emit('request',req,res)
})
host.on('upgrade',(...args)=>instances[sockets++%2].server.emit('upgrade',...args))
host.listen(Number(process.env.PORT||0),'127.0.0.1',()=>console.log('BREAKLINE  http://127.0.0.1:'+host.address().port))
