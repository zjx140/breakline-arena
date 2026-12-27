import http from 'node:http'
import {readFileSync} from 'node:fs'
import {WebSocketServer} from 'ws'
import {SignalRooms} from '../src/signalling.js'

// Isolated loopback fixture for the protocol-only scenarios which inject
// anonymous v1.3 clients. Account integration tests boot the real server.
const file=readFileSync(new URL('../index.html',import.meta.url))
const rooms=new SignalRooms()
const server=http.createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store')
  if(req.method!=='GET')return res.writeHead(405).end()
  if(req.url==='/presence'){
    if(req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return res.writeHead(403).end()
    const held=rooms.presence(req.headers['x-breakline-player'])
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'})
    return res.end(JSON.stringify(held??null))
  }
  if(!['/','/index.html'].includes(req.url.split('?')[0]))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
  res.end(file)
})
const sockets=new WebSocketServer({server,path:'/signal',maxPayload:32768,
  verifyClient:({origin,req})=>origin==='http://'+req.headers.host})
sockets.on('connection',(ws,req)=>rooms.connect(ws,req.socket.remoteAddress))
setInterval(()=>rooms.check(sockets.clients),1500).unref()
server.on('error',err=>{console.error(err.message);process.exit(1)})
server.listen(Number(process.env.PORT||5173),'127.0.0.1',()=>{
  const port=server.address().port
  console.log('BREAKLINE  http://127.0.0.1:'+port)
})
