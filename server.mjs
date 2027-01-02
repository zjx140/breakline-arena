import http from 'node:http'
import https from 'node:https'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {isIP} from 'node:net'
import {fileURLToPath} from 'node:url'
import {WebSocketServer} from 'ws'
import {SignalRooms} from './src/signalling.js'
import {defaultStun} from './src/direct.js'
import {Accounts,digest} from './server/accounts.mjs'
import {accountApi} from './server/api.mjs'
import {grants} from './server/settlement.mjs'
import {Social} from './server/social.mjs'

// The simulation stays in the referee's browser on both transports.
const env=process.env
const origin=env.BREAKLINE_ORIGIN?new URL(env.BREAKLINE_ORIGIN):null
if(origin&&(origin.protocol!=='https:'||origin.origin+'/'!==origin.href))
  throw Error('BREAKLINE_ORIGIN 应为完整 HTTPS 入口，例如 https://game.example.com')
const tls=env.BREAKLINE_TLS_KEY||env.BREAKLINE_TLS_CERT
if(tls&&(!origin||!env.BREAKLINE_TLS_KEY||!env.BREAKLINE_TLS_CERT))
  throw Error('启用 HTTPS 需要同时设置 BREAKLINE_ORIGIN、BREAKLINE_TLS_CERT 和 BREAKLINE_TLS_KEY')
const host=env.BREAKLINE_HOST??(tls?'0.0.0.0':'127.0.0.1')
if(!origin&&host!=='127.0.0.1')throw Error('对外提供账号登录需要配置 BREAKLINE_ORIGIN 和 HTTPS')
if(process.argv.includes('--lan')&&!origin)
  console.warn('当前为本机测试入口。联机请在中心服务器配置 HTTPS，所有玩家从同一网址进入。')
// Keep the standalone build offline-capable, but let online clients start
// before downloading the lobby background and all fifteen map previews.
const artwork=new Map()
const page=readFileSync(new URL('./index.html',import.meta.url),'utf8')
  .replace('<head>','<head><meta name="breakline-center" content="1">')
  .replace(/data:(image|video)\/(png|webp|mp4);base64,([A-Za-z0-9+/=]+)/g,(_,kind,format,encoded)=>{
    const url='/art/'+digest(encoded)+'.'+format
    artwork.set(url,{type:kind+'/'+format,bytes:Buffer.from(encoded,'base64')})
    return url
  })
const dir=env.BREAKLINE_DATA_DIR??fileURLToPath(new URL('./.breakline/center',import.meta.url))
const store=new Accounts(resolve(dir,'accounts.sqlite'))
const stun=env.BREAKLINE_STUN||(origin?defaultStun:undefined)
const rooms=new SignalRooms(grants(store),{publicOrigin:!!origin,stun})
const social=new Social(store,rooms)
rooms.authority.friends=(a,b)=>social.relation(a,b)?.accepted
const {api,identify}=accountApi(store,!!origin,(game,route)=>
  [...rooms.rooms.values()].some(room=>room.game===game&&room.peers.has(route)),social)
function allowed(req,requireOrigin){
  const host=req.headers.host
  if(origin?host!==origin.host:!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host??''))return false
  return (!requireOrigin&&!req.headers.origin)||req.headers.origin===(origin?.origin??'http://'+host)
}
function clientAddress(req){
  const address=req.headers['x-breakline-client']
  return origin&&!tls&&env.BREAKLINE_TRUST_PROXY==='1'&&typeof address==='string'&&isIP(address)?
    address:req.socket.remoteAddress
}
function handler(req,res){
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; script-src-attr 'none'")
  req.clientAddress=clientAddress(req)
  if(!allowed(req,req.method==='POST')||!req.url?.startsWith('/')||req.url.startsWith('//'))return res.writeHead(403).end()
  let url
  try{url=new URL(req.url,'http://localhost')}catch{return res.writeHead(400).end()}
  if(url.pathname.startsWith('/api/'))return api(req,res,url)
  if(req.method!=='GET'&&req.method!=='HEAD')return res.writeHead(405).end()
  if(url.pathname==='/healthz')return res.writeHead(200,{'Content-Type':'text/plain'}).end('ok')
  const image=artwork.get(url.pathname)
  if(image){
    if(image.type==='video/mp4'){
      const size=image.bytes.length
      res.setHeader('Accept-Ranges','bytes')
      const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??'')
      if(range){
        const start=Number(range[1]),end=range[2]?Math.min(size-1,Number(range[2])):size-1
        if(start>=size||end<start)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end()
        res.writeHead(206,{'Content-Type':image.type,'Content-Length':end-start+1,
          'Content-Range':'bytes '+start+'-'+end+'/'+size,'Cache-Control':'public,max-age=31536000,immutable'})
        return res.end(image.bytes.subarray(start,end+1))
      }
      res.setHeader('Content-Length',size)
    }
    res.writeHead(200,{'Content-Type':image.type,'Cache-Control':'public,max-age=31536000,immutable'})
    return res.end(image.bytes)
  }
  if(url.pathname==='/presence'){
    const user=identify(req)
    if(!user||user.id!==req.headers['x-breakline-account'])return res.writeHead(401).end()
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'})
    return res.end(JSON.stringify(rooms.presence(null,user)??null))
  }
  if(!['/','/index.html'].includes(url.pathname))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
  res.end(page)
}
const server=tls?https.createServer({key:readFileSync(env.BREAKLINE_TLS_KEY),cert:readFileSync(env.BREAKLINE_TLS_CERT)},handler):
  http.createServer(handler)
const sockets=new WebSocketServer({server,path:'/signal',maxPayload:32768,
  perMessageDeflate:{serverNoContextTakeover:true,clientNoContextTakeover:true,
    threshold:1024,zlibDeflateOptions:{level:2}},
  verifyClient:({req})=>{
    const ok=allowed(req,true)
    req.account=ok&&identify(req)
    return !!req.account&&sockets.clients.size<320
  }})
sockets.on('connection',(ws,req)=>{
  ws.authenticated=()=>identify(req)?.id===req.account.id
  rooms.connect(ws,clientAddress(req),req.account)
})
setInterval(()=>rooms.check(sockets.clients),1500).unref()
setInterval(()=>{
  social.prune()
  for(const ws of sockets.clients)if(!ws.authenticated()){
    rooms.remove(ws)
    ws.close(4001,'登录已失效，请重新登录')
  }
},10000).unref()
setInterval(()=>store.cleanup(),3600000).unref()
server.on('error',err=>{console.error(err.message);process.exit(1)})
server.listen(Number(env.PORT||5173),host,()=>{
  console.log('BREAKLINE  '+(origin?.origin??'http://127.0.0.1:'+server.address().port))
})
