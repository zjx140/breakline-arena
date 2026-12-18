import http from 'node:http'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {networkInterfaces} from 'node:os'
import {WebSocketServer, WebSocket} from 'ws'
import {Match,MatchClock,inputFor} from './src/match.js'
import {RoomFeed} from './src/room-feed.js'
import {walletId,openBook,readRoomWallet,roomWalletPending,retryRoomWallets} from './src/room-wallet.js'
import {quote,relieve} from './src/economy.js'
import {REJOIN_SECONDS} from './src/rules.js'
import {RoomStore} from './src/room-store.js'

const file=readFileSync(new URL('./index.html', import.meta.url))
const lan=process.argv.includes('--lan')
const port=Number(process.env.PORT||5173)
const rooms=new Map()
let store
function newRoom(code,sim,books=new Map()){
  return {code,sim,books,feed:new RoomFeed(),users:new Set(),held:new Set(),savedAt:-Infinity}
}
function restoreRooms(port){
  store=new RoomStore(port)
  for(const {code,sim,books,seats} of store.load()){
    const room=newRoom(code,sim,books)
    room.hasSave=true
    for(const {id,index,ticket,until} of seats){
      const remaining=until-Date.now()
      if(remaining<=0||sessions.has(id)){sim.leave(index);continue}
      const s={id,actor:sim.players[index],ticket,room,book:books.get(id),socket:null,
        restored:true,until:performance.now()+remaining}
      room.held.add(s)
      sessions.set(id,s)
    }
    if(room.held.size){
      rooms.set(code,room)
      console.log('已暂停并恢复房间 #'+code+'，等待原玩家重连')
    }else store.discard(code)
  }
}
// One account controls at most one active or temporarily held seat.
// Neither the account key nor the reconnect ticket enters a public frame.
const sessions=new Map()
const server=http.createServer((req,res)=>{
  // A returning player may have missed the last private message. Looking
  // up their own saved balance never enters a match or buys another kit.
  if(req.method==='GET'&&req.url==='/wallet'){
    const id=walletId(req.headers['x-breakline-player'])
    res.setHeader('Cache-Control','private, no-store')
    if(!id||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return res.writeHead(403).end()
    try{
      const session=sessions.get(id)
      const saved=readRoomWallet(id)??session?.book.wallet
      if(!saved)return res.writeHead(204).end()
      const remaining=session&&!session.socket?session.until-performance.now():0
      const reservation=remaining>0?{code:session.room.code,remaining}:undefined
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'})
      return res.end(JSON.stringify({...saved,reservation,hostPending:roomWalletPending(id)}))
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
  const {id,book}=ws.session
  if(!id)return
  const hostPending=roomWalletPending(id)
  if(ws.revision===book.revision&&ws.hostPending===hostPending)return
  send(ws,{type:'wallet',book:{...book.snapshot(),hostPending}})
  ws.revision=book.revision
  ws.hostPending=hostPending
}
function removeEmpty(room){
  if(!room.users.size&&!room.held.size&&rooms.get(room.code)===room){
    rooms.delete(room.code)
    store.discard(room.code)
  }
}
function release(session){
  const {room,id,actor}=session
  if(id&&sessions.get(id)===session)sessions.delete(id)
  room.held.delete(session)
  if(!room.sim.finished&&room.sim.players[actor.id]===actor)room.sim.leave(actor.id)
  removeEmpty(room)
  if(rooms.get(room.code)===room)store.save(room,true)
}
function detach(ws,explicit=false){
  const session=ws.session
  if(!session||session.socket!==ws)return
  const {room,id,actor}=session
  ws.session=null
  session.socket=null
  room.users.delete(ws)
  if(explicit||!id||room.sim.finished||rooms.get(room.code)!==room)return release(session)
  room.sim.handoff(actor,REJOIN_SECONDS)
  session.until=performance.now()+REJOIN_SECONDS*1000
  room.held.add(session)
  store.save(room,true)
}
function expire(room,now){
  for(const session of room.held){
    const remaining=Math.ceil((session.until-now)/1000)
    if(remaining<=0)release(session)
    else session.actor.takeover=remaining
  }
}
function attach(ws,session,resumed){
  const {room,actor,id,ticket}=session
  if(resumed){
    room.held.delete(session)
    room.sim.handoff(actor)
  }
  session.socket=ws
  ws.session=session
  ws.cursor=room.feed.subscribe(room.sim)
  room.users.add(ws)
  if(id)sessions.set(id,session)
  const {difficulty,mapId,bonusRule,roundCount}=room.sim
  store.save(room,true)
  send(ws,{type:'ready',id:actor.id,code:room.code,difficulty,mapId,bonusRule,roundCount,resumed,ticket,restored:session.restored})
  session.restored=false
  sendWallet(ws)
}
function join(ws,msg) {
  const code=String(msg.room||'').trim().toUpperCase()
  if(!/^[A-Z0-9]{4,8}$/.test(code))return ws.close(4001,'房间码需要 4 至 8 位字母或数字')
  const id=walletId(msg.playerKey)
  if(msg.playerKey!==undefined&&!id)return ws.close(4001,'玩家标识无效')
  let room=rooms.get(code)
  if(room?.held.size){
    expire(room,performance.now())
    room=rooms.get(code)
  }
  const previous=sessions.get(id)
  const same=previous&&previous.room===room&&!room.sim.finished
  // An automatic retry must never open a new game or buy a second kit.
  if((msg.returning&&!same)||(msg.resume!==undefined&&(!same||msg.resume!==previous.ticket)))
    return ws.close(4003,'原席位已释放或本场已结束，请返回大厅')
  if(previous&&!previous.room.sim.finished){
    if(previous.socket){
      // The old TCP connection can outlive a network outage. Only a retry
      // from the same session may retire it before heartbeat detection.
      if(previous.socket.readyState===WebSocket.OPEN&&!msg.resume)
        return ws.close(4001,'此玩家已在对战中，请先退出原房间')
      const old=previous.socket
      detach(old)
      old.close(4003,'已在新连接恢复对战')
    }
    if(same){
      // A manual return after closing or refreshing the page invalidates
      // delayed retries from the previous browser tab.
      if(!msg.resume)previous.ticket=randomUUID()
      return attach(ws,previous,true)
    }
  }
  if(!room||room.sim.finished){
    if(rooms.size>=24) return ws.close(4001,'房间数量已达上限')
    room=newRoom(code,Match.fromSettings(msg))
    rooms.set(code,room)
  }
  if(!room.sim.players.some(p=>p.bot&&!p.takeover))
    return ws.close(4001,room.held.size?'房间已满，掉线玩家的席位仍在保留中':'房间已满，请使用新的房间码')
  let book,p
  try{
    book=openBook(id,room.books.get(id))
    if(id&&!room.sim.intermission&&!book.selected){
      // Check the host's actual balance, including changes made in another
      // room. A reconnect within this match keeps the original purchases.
      if(relieve(book.wallet))book.changed()
      const cost=quote(msg).total
      if(cost>book.wallet.balance){
        removeEmpty(room)
        send(ws,{type:'funds',cost,book:{...book.snapshot(),hostPending:roomWalletPending(id)}})
        return ws.close(4001,'配装预算不足')
      }
    }
    p=room.sim.join(msg,book)
  }catch{
    removeEmpty(room)
    return ws.close(4001,'无法读取或保存金币，请检查房主存档目录')
  }
  if(!p) return ws.close(4001,'房间已满，请使用新的房间码')
  if(previous&&!previous.socket)release(previous)
  if(id)room.books.set(id,book)
  attach(ws,{room,id,actor:p,book,ticket:id?randomUUID():undefined},false)
}
sockets.on('connection',ws=>{
  ws.connectedAt=ws.lastSeen=performance.now()
  ws.on('pong',()=>ws.lastSeen=performance.now())
  ws.on('error',()=>ws.terminate())
  ws.on('message',raw=>{
    try{
      const msg=JSON.parse(raw)
      if(!msg||typeof msg!=='object'||ws.readyState!==WebSocket.OPEN)return
      ws.lastSeen=performance.now()
      if(!ws.session) {
        if(msg.type==='resume'&&!msg.resume)return ws.close(4003,'缺少原对局的重连信息')
        if(msg.type==='join'||msg.type==='resume')join(ws,msg)
        if(msg.type==='leave'){
          const held=sessions.get(walletId(msg.playerKey))
          if(held&&held.ticket===msg.ticket){
            if(!held.socket)release(held)
            else{
              const stale=held.socket
              detach(stale,true)
              stale.close(4003,'已退出对局')
            }
          }
          ws.close(1000)
        }
        return
      }
      if(msg.type==='leave'){
        detach(ws,true)
        return ws.close(1000,'leave')
      }
      const p=ws.session.actor, sim=ws.session.room.sim
      if(msg.type==='gear'){
        const result=sim.planGear(p.id,msg)
        if(!result.error)store.save(ws.session.room,true)
        if(msg.order!==undefined)send(ws,{type:'gearResult',order:msg.order,error:result.error,cost:result.cost})
        return
      }
      if(sim.finished||msg.round!==undefined&&msg.round!==sim.round)return
      if(msg.type==='shop')sim.shop(p.id,msg)
      if(msg.type==='interact'){
        const {inventoryVersion,refillDelay}=p
        const message=sim.interact(p.id,msg)
        if(p.inventoryVersion!==inventoryVersion||p.refillDelay!==refillDelay)store.save(ws.session.room,true)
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
  ws.on('close',(code,reason)=>detach(ws,code===1000&&reason.toString()==='leave'))
})
setInterval(()=>{
  const now=performance.now()
  for(const ws of sockets.clients) {
    if(ws.session?.room.sim.finished&&now-ws.session.room.finishedAt>5000){
      ws.close(1000,'finished')
    }else if(ws.session?now-ws.lastSeen>5000:now-ws.connectedAt>8000){
      detach(ws)
      ws.terminate()
    }else if(ws.readyState===WebSocket.OPEN)ws.ping()
  }
},1500).unref()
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
      if(r.held.size)expire(r,now)
      // While everyone is offline only the real-time reservation clock runs.
      if(!r.users.size)continue
      let online=false
      for(const ws of r.users){
        if(now-ws.lastInput>400)delete sim.inputs[ws.session.actor.id]
        if(now-ws.lastSeen<2500)online=true
      }
      if(!online)continue
      try{sim.tick()}catch(error){
        if(!error.code)throw error
        rooms.delete(key)
        store.discard(key)
        for(const s of r.held)release(s)
        for(const ws of r.users)ws.close(4001,'金币存档写入失败，请检查房主磁盘空间')
        continue
      }
      store.save(r)
      if(tick%2&&!sim.finished)continue
      r.feed.capture(sim)
      for(const ws of r.users)if(ws.readyState===WebSocket.OPEN){
        sendWallet(ws)
        const payload=r.feed.packet(ws.cursor,ws.bufferedAmount)
        if(payload)ws.send(payload)
      }
      if(sim.finished){
        rooms.delete(key)
        for(const s of r.held)release(s)
        // Let slow clients consume the final wallet and result frame first.
        r.finishedAt=now
      }
    }
  }
},8)
server.on('error',err=>{console.error(err.message);process.exit(1)})
function shutdown(){
  for(const room of rooms.values())store.save(room,true)
  process.exit(0)
}
process.once('SIGINT',shutdown)
process.once('SIGTERM',shutdown)
server.listen(port,lan?'0.0.0.0':'127.0.0.1',()=>{
  const boundPort=server.address().port
  console.log('BREAKLINE  http://127.0.0.1:'+boundPort)
  restoreRooms(boundPort)
  if(lan)for(const n of Object.values(networkInterfaces()).flat())
    if(!n.internal&&n.family==='IPv4')console.log('LAN  http://'+n.address+':'+boundPort)
})
