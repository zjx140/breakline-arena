import http from 'node:http'
import {WebSocketServer} from 'ws'
import {digest} from './accounts.mjs'
import {Postgres} from './postgres.mjs'
import {Directory} from './directory.mjs'
import {accountApi} from './api.mjs'
import {Social} from './social.mjs'
import {defaultStun} from '../src/direct.js'

export function cloudServer({url,local=false,renewAfter=240000,parkAfter=8000,stun}){
  const db=new Postgres(url)
  const social=new Social(db)
  const directory=new Directory(db,social,{publicOrigin:true,renewAfter,parkAfter,stun:stun??(local?undefined:defaultStun)})
  const {api,identify,secret}=accountApi(db,!local,null,social)
  function allowed(req,required){
    const host=req.headers.host
    if(!host||!/^[a-z0-9.-]+(?::\d+)?$/i.test(host))return false
    const origin=(local?'http://':'https://')+host
    return (!required&&!req.headers.origin)||req.headers.origin===origin
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    if(!allowed(req,req.method==='POST'))return res.writeHead(403).end()
    req.clientAddress=local?req.socket.remoteAddress:
      (req.headers['x-vercel-forwarded-for']??req.headers['x-forwarded-for']??'unknown').split(',')[0].trim()
    try{
      const path=new URL(req.url,'https://localhost')
      if(path.pathname==='/api/center'){
        const op=path.searchParams.get('op')
        path.pathname=op==='healthz'||op==='presence'?'/'+op:'/api/'+op
      }
      await db.init()
      if(path.pathname==='/healthz'&&req.method==='GET'){
        await db.get('SELECT id FROM arena_directory WHERE id=1')
        return res.writeHead(200,{'Content-Type':'text/plain'}).end('ok')
      }
      if(path.pathname==='/presence'&&req.method==='GET'){
        const user=await identify(req)
        if(!user||user.id!==req.headers['x-breakline-account'])return res.writeHead(401).end()
        const held=(await directory.read()).presence(null,user)
        return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(held))
      }
      if(path.pathname.startsWith('/api/'))return await api(req,res,path)
      res.writeHead(404).end()
    }catch(e){
      console.error('Center request failed',e.code??e.name)
      if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json'})
      res.end('{"error":"正在连接云数据库，请稍后重试"}')
    }
  })
  const sockets=new WebSocketServer({server,maxPayload:32768,
    perMessageDeflate:{serverNoContextTakeover:true,clientNoContextTakeover:true,
      threshold:1024,zlibDeflateOptions:{level:2}},
    verifyClient:({req},done)=>{
      if(!allowed(req,true)||sockets.clients.size>=250)return done(false,403)
      db.init().then(()=>identify(req)).then(user=>{
        if(!user)return done(false,401)
        req.account=user
        done(true)
      },()=>done(false,503))
    }})
  sockets.on('connection',(ws,req)=>directory.connect(ws,req.account,digest(secret(req))))
  return {server,sockets,db,directory}
}
