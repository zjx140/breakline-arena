import http from 'node:http'
import {readFileSync} from 'node:fs'
import {networkInterfaces} from 'node:os'
import {WebSocketServer, WebSocket} from 'ws'
import {Match,MatchClock,inputFor} from './src/match.js'
import {RoomFeed} from './src/room-feed.js'
import {walletId,openBook,readRoomWallet,roomWalletPending,retryRoomWallets} from './src/room-wallet.js'
import {quote,relieve} from './src/economy.js'

const file=readFileSync(new URL('./index.html', import.meta.url))
const lan=process.argv.includes('--lan')
const port=Number(process.env.PORT||5173)
const rooms=new Map()
const activeWallets=new Map()
const server=http.createServer((req,res)=>{
  // A returning player may have missed the last private message. Looking
  // up their own saved balance never enters a match or buys another kit.
  if(req.method==='GET'&&req.url==='/wallet'){
    const id=walletId(req.headers['x-breakline-player'])
    res.setHeader('Cache-Control','private, no-store')
    if(!id||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return res.writeHead(403).end()
    try{
      const saved=readRoomWallet(id)
      if(!saved)return res.writeHead(204).end()
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'})
      return res.end(JSON.stringify({...saved,hostPending:roomWalletPending(id)}))
    }catch{return res.writeHead(503).end()}
  }
  if(req.method!=='GET' || !['/','/index.html'].includes(req.url.split('?')[0]))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
  res.end(file)
})
const sockets=new WebSocketServer({server,path:'/play',maxPayload:2048,
  verifyClient:({origin,req})=>origin==='http://'+req.headers.host})
function send(ws,obj) {
  if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify(obj))
}
function sendWallet(ws){
  if(!ws.walletId)return
  const hostPending=roomWalletPending(ws.walletId)
  if(ws.revision===ws.book.revision&&ws.hostPending===hostPending)return
  send(ws,{type:'wallet',book:{...ws.book.snapshot(),hostPending}})
  ws.revision=ws.book.revision
  ws.hostPending=hostPending
}
function join(ws,msg) {
  const code=String(msg.room||'').trim().toUpperCase()
  if(!/^[A-Z0-9]{4,8}$/.test(code))return ws.close(4001,'房间码需要 4 至 8 位字母或数字')
  const id=walletId(msg.playerKey)
  if(msg.playerKey!==undefined&&!id)return ws.close(4001,'玩家标识无效')
  const other=activeWallets.get(id)
  if(other&&!other.room.sim.finished)return ws.close(4001,'此玩家已在对战中，请先退出原房间')
  let room=rooms.get(code)
  if(!room||room.sim.finished){
    if(rooms.size>=24) return ws.close(4001,'房间数量已达上限')
    room={sim:Match.fromSettings(msg),feed:new RoomFeed(),users:new Set(),books:new Map(),code}
    rooms.set(code,room)
  }
  let book,p
  try{
    book=openBook(id,room.books.get(id))
    if(id&&!room.sim.intermission&&!book.selected){
      // Check the host's actual balance, including changes made in another
      // room. A reconnect within this match keeps the original purchases.
      if(relieve(book.wallet))book.changed()
      const cost=quote(msg).total
      if(cost>book.wallet.balance){
        if(!room.users.size)rooms.delete(code)
        send(ws,{type:'funds',cost,book:{...book.snapshot(),hostPending:roomWalletPending(id)}})
        return ws.close(4001,'配装预算不足')
      }
    }
    p=room.sim.join(msg,book)
  }catch{
    if(!room.users.size)rooms.delete(code)
    return ws.close(4001,'无法读取或保存金币，请检查房主存档目录')
  }
  if(!p) return ws.close(4001,'房间已满，请使用新的房间码')
  if(id){
    room.books.set(id,book)
    activeWallets.set(id,ws)
    ws.walletId=id
    ws.book=book
  }
  ws.room=room;ws.actor=p;ws.cursor=room.feed.subscribe(room.sim);room.users.add(ws)
  send(ws,{type:'ready',id:p.id,code,difficulty:room.sim.difficulty,mapId:room.sim.mapId,bonusRule:room.sim.bonusRule,roundCount:room.sim.roundCount})
  sendWallet(ws)
}
sockets.on('connection',ws=>{
  ws.alive=true
  ws.on('pong',()=>ws.alive=true)
  ws.on('error',()=>ws.terminate())
  ws.on('message',raw=>{
    try{
      const msg=JSON.parse(raw)
      if(!msg||typeof msg!=='object')return
      if(!ws.room) {
        if(msg.type==='join')join(ws,msg)
        return
      }
      const p=ws.actor, sim=ws.room.sim
      if(msg.type==='gear'){
        const result=sim.planGear(p.id,msg)
        if(msg.order!==undefined)send(ws,{type:'gearResult',order:msg.order,error:result.error,cost:result.cost})
        return
      }
      if(sim.finished||msg.round!==undefined&&msg.round!==sim.round)return
      if(msg.type==='shop')sim.shop(p.id,msg)
      if(msg.type==='interact'){
        const message=sim.interact(p.id,msg)
        if(message)send(ws,{type:'inventory',message,life:p.life})
      }
      if(msg.type==='input'&&!sim.intermission&&p.hp>0&&msg.life===p.life&&(msg.version??0)===p.inventoryVersion) {
        const input=inputFor(p,msg),prior=sim.inputs[p.id]
        // A quick press and release may arrive together between host steps.
        if(prior&&ws.inputTick===sim.tickNumber){
          input.jump||=prior.jump
          input.reload||=prior.reload
        }
        sim.inputs[p.id]=input
        ws.inputTick=sim.tickNumber
        ws.lastInput=performance.now()
      }
    }catch{ws.close(4002,'消息格式错误')}
  })
  ws.on('close',()=>{
    if(!ws.room)return
    if(activeWallets.get(ws.walletId)===ws)activeWallets.delete(ws.walletId)
    const r=ws.room
    r.users.delete(ws)
    r.sim.leave(ws.actor.id)
    if(!r.users.size&&rooms.get(r.code)===r) rooms.delete(r.code)
  })
})
setInterval(()=>{
  for(const ws of sockets.clients) {
    if(!ws.alive||!ws.room){ws.terminate();continue}
    ws.alive=false;ws.ping()
  }
},15000).unref()
setInterval(retryRoomWallets,2000).unref()
const simClock=new MatchClock()
let last=performance.now(),tick=0
setInterval(()=>{
  const now=performance.now()
  const steps=simClock.advance((now-last)/1000)
  last=now
  for(let n=0;n<steps;n++) {
    tick++
    for(const [key,r] of rooms) {
      const sim=r.sim
      for(const ws of r.users) if(now-ws.lastInput>400)delete sim.inputs[ws.actor.id]
      try{sim.tick()}catch(error){
        if(!error.code)throw error
        rooms.delete(key)
        for(const ws of r.users)ws.close(4001,'金币存档写入失败，请检查房主磁盘空间')
        continue
      }
      if(tick%2&&!sim.finished)continue
      r.feed.capture(sim)
      for(const ws of r.users)if(ws.readyState===WebSocket.OPEN){
        sendWallet(ws)
        const payload=r.feed.packet(ws.cursor,ws.bufferedAmount)
        if(payload)ws.send(payload)
      }
      if(sim.finished) rooms.delete(key)
    }
  }
},8)
server.on('error',err=>{console.error(err.message);process.exit(1)})
server.listen(port,lan?'0.0.0.0':'127.0.0.1',()=>{
  const boundPort=server.address().port
  console.log('BREAKLINE  http://127.0.0.1:'+boundPort)
  if(lan)for(const n of Object.values(networkInterfaces()).flat())
    if(!n.internal&&n.family==='IPv4')console.log('LAN  http://'+n.address+':'+boundPort)
})
