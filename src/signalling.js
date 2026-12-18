import {createHash,randomBytes} from 'node:crypto'
import {REJOIN_SECONDS} from './rules.js'

const token=()=>randomBytes(16).toString('hex')
const valid=value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value)
const identity=key=>typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)?
  createHash('sha256').update(key).digest('hex'):null
const send=(ws,msg)=>{if(ws.readyState===1)ws.send(JSON.stringify(msg))}

// Only short-lived discovery, connection descriptions and membership.
// A peer's public route is different in every room. No client API can
// send gameplay frames, commands, balances or results via this service.
export class SignalRooms{
  rooms=new Map()
  online=new Map()
  holds=new Map()
  presence(key){
    const id=identity(key),held=this.holds.get(id)
    if(held&&held.until>Date.now()&&this.rooms.get(held.room.code)===held.room)
      return {code:held.room.code,remaining:held.until-Date.now()}
    return null
  }
  connect(ws,address){
    ws.address=address
    ws.lastSeen=Date.now()
    ws.on('pong',()=>ws.lastSeen=Date.now())
    ws.on('error',()=>ws.terminate())
    ws.on('close',()=>this.remove(ws))
    ws.on('message',raw=>{
      if(ws.readyState!==1)return
      try{
        const m=JSON.parse(raw)
        if(!ws.room)return this.hello(ws,m)
        const room=ws.room
        if(m.type==='exit'){
          this.remove(ws,true)
          return ws.close(1000)
        }
        if(m.type==='done'&&ws.id===room.leader){
          this.rooms.delete(room.code)
          for(const member of [...room.peers.values()]){
            this.remove(member,true)
            member.close(1000,'done')
          }
          return
        }
        if(m.type==='lead'&&Number.isSafeInteger(m.term)&&m.term>room.term){
          room.term=m.term
          room.leader=ws.id
          return this.roster(room)
        }
        const other=room.peers.get(m.to)
        if(!other||other===ws)return
        if(m.type==='dial')send(other,{type:'dial',from:ws.id})
        if(!valid(m.link))return
        const route={from:ws.id,link:m.link}
        if((m.type==='offer'||m.type==='answer')&&typeof m.sdp==='string'&&
            m.sdp.length<24000&&m.sdp.startsWith('v=0')&&m.sdp.includes('m=application ')&&!/m=(audio|video) /.test(m.sdp))
          send(other,{...route,type:m.type,sdp:m.sdp})
        if(m.type==='ice'&&typeof m.candidate==='string'&&m.candidate.startsWith('candidate:')&&m.candidate.length<1600){
          send(other,{...route,type:'ice',candidate:m.candidate})
          // Some LANs do not resolve .local names. Try the address of
          // this peer's own connection too, never an arbitrary remote IP.
          const parts=m.candidate.split(' ')
          if(parts[4]?.endsWith('.local')&&parts[2]?.toLowerCase()==='udp'&&parts[7]==='host'&&ws.address){
            parts[4]=ws.address
            send(other,{...route,type:'ice',candidate:parts.join(' ')})
          }
        }
      }catch{ws.close(4002,'房间连接信息无效')}
    })
  }
  hello(ws,m){
    const code=String(m.room??'').trim().toUpperCase(),key=identity(m.key)
    if(m.type!=='hello'||!key||!/^[A-Z0-9]{4,8}$/.test(code)||!valid(m.instance))
      return ws.close(4001,'请检查玩家标识和房间码')
    const prior=this.online.get(key)
    if(prior&&prior.instance!==m.instance&&prior.readyState===1)
      return ws.close(4001,'该浏览器已在对战，请勿重复加入')
    let room=this.rooms.get(code)
    if(m.returning&&!room&&!m.game)return ws.close(4003,'原房间已关闭')
    if(room&&m.game&&m.game!==room.game)return ws.close(4003,'原场对战已结束')
    if(!room){
      if(this.rooms.size>=24)return ws.close(4001,'房间数量已达上限')
      room={code,game:valid(m.game)?m.game:token(),peers:new Map(),
        term:valid(m.game)&&Number.isSafeInteger(m.term)?m.term:1,leader:valid(m.game)&&valid(m.leader)?m.leader:null}
      this.rooms.set(code,room)
    }
    const id=createHash('sha256').update(room.game+key).digest('hex').slice(0,32)
    if(!room.peers.has(id)&&room.peers.size>=10)return ws.close(4001,'房间已满')
    if(prior){
      this.remove(prior,true)
      prior.close(4003,'已恢复连接')
      this.rooms.set(code,room)
    }
    ws.key=key
    ws.id=id
    ws.instance=m.instance
    ws.room=room
    this.holds.delete(key)
    this.online.set(key,ws)
    room.peers.set(id,ws)
    room.leader??=id
    send(ws,{type:'welcome',id,game:room.game,leader:room.leader,term:room.term})
    this.roster(room)
  }
  roster(room){
    const msg={type:'peers',ids:[...room.peers.keys()],leader:room.leader,term:room.term}
    for(const peer of room.peers.values())send(peer,msg)
  }
  remove(ws,explicit=false){
    const room=ws.room
    if(!room||room.peers.get(ws.id)!==ws)return
    ws.room=null
    room.peers.delete(ws.id)
    this.online.delete(ws.key)
    if(!explicit&&room.peers.size)this.holds.set(ws.key,{room,until:Date.now()+REJOIN_SECONDS*1000})
    if(!room.peers.size){
      if(this.rooms.get(room.code)===room)this.rooms.delete(room.code)
      for(const [key,h] of this.holds)if(h.room===room)this.holds.delete(key)
    }else{
      // This is only a hint for subsequent arrivals. Established peers
      // transfer authority over their live WebRTC links, even offline.
      if(room.leader===ws.id)room.leader=room.peers.keys().next().value
      this.roster(room)
    }
  }
  check(sockets){
    const now=Date.now()
    for(const [key,h] of this.holds)if(h.until<=now)this.holds.delete(key)
    for(const ws of sockets){
      if(now-ws.lastSeen>5500)ws.terminate()
      else if(ws.readyState===1)ws.ping()
    }
  }
}
