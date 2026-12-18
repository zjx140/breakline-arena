// Loopback-only test fixture. Drive the same referee used by the browser
// from deterministic test clocks. This is never part of the LAN launcher.
import {createServer} from 'node:http'
import {randomUUID,createHash} from 'node:crypto'
import {WebSocketServer} from 'ws'
import {PeerRoom} from '../src/peer-room.js'
import {MatchClock} from '../src/match.js'
import {fixturePage} from './fixture-page.mjs'

const html=await fixturePage()
const server=createServer((req,res)=>{
  if(req.url==='/presence')return res.writeHead(200).end('null')
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html)
})
const sockets=new WebSocketServer({server,path:'/play'})
const rooms=new Map()
let next=0
function newRoom(config){
  const peers=new Map()
  const referee=PeerRoom.create(config,{
    buffered:id=>peers.get(id)?.bufferedAmount??0,
    deliver:(id,raw)=>peers.get(id)?.send(raw)
  })
  const room={peers,referee,game:randomUUID()}
  rooms.set(config.room,room)
  return room
}
sockets.on('connection',ws=>{
  ws.on('error',()=>ws.terminate())
  let room,key,code
  ws.on('message',raw=>{
    const msg=JSON.parse(raw)
    if(!room){
      if(msg.type!=='join')return
      code=msg.room
      room=rooms.get(code)??newRoom(msg)
      key=msg.playerKey?createHash('sha256').update(msg.playerKey).digest('hex'):'client-'+(++next)
      const answer=room.referee.join(key,msg,performance.now())
      if(answer.error||answer.funds){room=null;ws.close(4001,'Fixture admission denied');return}
      room.peers.set(key,ws)
      const {difficulty,roundCount,bonusRule,mapId}=room.referee.sim
      ws.send(JSON.stringify({type:'ready',...answer,code,difficulty,mapId,roundCount,bonusRule,game:room.game}))
      return
    }
    const reply=room.referee.command(key,msg,performance.now())
    if(reply)ws.send(JSON.stringify(reply))
  })
  ws.on('close',()=>{
    if(!room||room.peers.get(key)!==ws)return
    room.peers.delete(key)
    room.referee.leave(key,true,performance.now())
    if(!room.peers.size&&rooms.get(code)===room)rooms.delete(code)
  })
})
const clock=new MatchClock()
let last=performance.now(),counter=0
setInterval(()=>{
  const now=performance.now(),steps=clock.advance((now-last)/1000)
  last=now
  for(let n=0;n<steps;n++){
    counter++
    for(const [code,r] of rooms){
      const ref=r.referee
      ref.tick(now)
      if(counter%2&&!ref.sim.finished)continue
      ref.broadcast(now)
      if(ref.sim.finished)rooms.delete(code)
    }
  }
},8)
server.listen(Number(process.env.PORT||0),'127.0.0.1',()=>console.log('Fixture http://127.0.0.1:'+server.address().port))
