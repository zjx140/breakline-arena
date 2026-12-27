import http from 'node:http'
import https from 'node:https'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {isIP} from 'node:net'
import {fileURLToPath} from 'node:url'
import {WebSocketServer} from 'ws'
import {SignalRooms} from './src/signalling.js'
import {Accounts} from './server/accounts.mjs'
import {accountApi} from './server/api.mjs'
import {grants} from './server/settlement.mjs'

// One origin for the page, login, receipts and WebRTC discovery. Gameplay
// always runs on a peer and can continue when this service is unavailable.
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
const page=readFileSync(new URL('./index.html',import.meta.url),'utf8')
  .replace('<head>','<head><meta name="breakline-center" content="1">')
const dir=env.BREAKLINE_DATA_DIR??fileURLToPath(new URL('./.breakline/center',import.meta.url))
const store=new Accounts(resolve(dir,'accounts.sqlite'))
const rooms=new SignalRooms(grants(store))
const {api,identify}=accountApi(store,!!origin,(game,route)=>
  [...rooms.rooms.values()].some(room=>room.game===game&&room.peers.has(route)))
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
  verifyClient:({req})=>{
    const ok=allowed(req,true)
    req.account=ok&&identify(req)
    return !!req.account
  }})
sockets.on('connection',(ws,req)=>rooms.connect(ws,clientAddress(req),req.account))
setInterval(()=>rooms.check(sockets.clients),1500).unref()
setInterval(()=>store.cleanup(),3600000).unref()
server.on('error',err=>{console.error(err.message);process.exit(1)})
server.listen(Number(env.PORT||5173),host,()=>{
  console.log('BREAKLINE  '+(origin?.origin??'http://127.0.0.1:'+server.address().port))
})
