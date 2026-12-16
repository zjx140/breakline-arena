import http from 'node:http'
import {readFileSync} from 'node:fs'
import {networkInterfaces} from 'node:os'
import {WebSocketServer, WebSocket} from 'ws'
import {Match,inputFor,STEP} from './src/match.js'
import {validateGear} from './src/gear.js'
import {RoomFeed} from './src/room-feed.js'

const file=readFileSync(new URL('./index.html', import.meta.url))
const lan=process.argv.includes('--lan')
const port=Number(process.env.PORT||5173)
const rooms=new Map()
const server=http.createServer((req,res)=>{
  if(req.method!=='GET' || !['/','/index.html'].includes(req.url.split('?')[0]))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
  res.end(file)
})
const sockets=new WebSocketServer({server,path:'/play',maxPayload:2048,
  verifyClient:({origin,req})=>origin==='http://'+req.headers.host})
function send(ws,obj) {
  if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify(obj))
}
function join(ws,msg) {
  const code=String(msg.room||'').trim().toUpperCase()
  if(!/^[A-Z0-9]{4,8}$/.test(code))return ws.close(4001,'房间码需要 4 至 8 位字母或数字')
  let room=rooms.get(code)
  if(!room||room.sim.finished){
    if(rooms.size>=24) return ws.close(4001,'房间数量已达上限')
    room={sim:Match.fromSettings(msg),feed:new RoomFeed(),users:new Set(),code}
    rooms.set(code,room)
  }
  const p=room.sim.join(msg)
  if(!p) return ws.close(4001,'房间已满，请使用新的房间码')
  ws.room=room;ws.actor=p;ws.cursor=room.feed.subscribe(room.sim);room.users.add(ws)
  send(ws,{type:'ready',id:p.id,code,difficulty:room.sim.difficulty,mapId:room.sim.mapId,bonusRule:room.sim.bonusRule,roundCount:room.sim.roundCount})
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
      if(sim.finished||msg.round!==undefined&&msg.round!==sim.round)return
      if(msg.type==='gear')p.next=validateGear(msg)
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
let last=performance.now(), acc=0,tick=0
setInterval(()=>{
  const now=performance.now()
  acc+=Math.min(.2,(now-last)/1000);last=now
  while(acc>=STEP) {
    tick++;acc-=STEP
    for(const [key,r] of rooms) {
      const sim=r.sim
      for(const ws of r.users) if(now-ws.lastInput>400)delete sim.inputs[ws.actor.id]
      sim.tick()
      if(tick%2&&!sim.finished)continue
      r.feed.capture(sim)
      for(const ws of r.users)if(ws.readyState===WebSocket.OPEN){
        const payload=r.feed.packet(ws.cursor,ws.bufferedAmount)
        if(payload)ws.send(payload)
      }
      if(sim.finished) rooms.delete(key)
    }
  }
},8)
server.on('error',err=>{console.error(err.message);process.exit(1)})
server.listen(port,lan?'0.0.0.0':'127.0.0.1',()=>{
  console.log('BREAKLINE  http://127.0.0.1:'+port)
  if(lan)for(const n of Object.values(networkInterfaces()).flat())
    if(!n.internal&&n.family==='IPv4')console.log('LAN  http://'+n.address+':'+port)
})
