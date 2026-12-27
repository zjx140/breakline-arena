import {createHash,randomBytes} from 'node:crypto'
import {REJOIN_SECONDS} from './rules.js'

const token=()=>randomBytes(16).toString('hex')
const valid=value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value)
const identity=key=>typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)?
  createHash('sha256').update(key).digest('hex'):null
const accountKey=account=>createHash('sha256').update('account:'+account.id).digest('hex')
const send=(ws,msg)=>{if(ws.readyState===1)ws.send(JSON.stringify(msg))}

// Only short-lived discovery, connection descriptions and membership.
// A peer's public route is different in every room. No client API can
// send gameplay frames, commands, balances or results via this service.
export class SignalRooms{
  rooms=new Map()
  online=new Map()
  holds=new Map()
  constructor(authority){this.authority=authority}
  presence(key,account){
    const id=account?accountKey(account):identity(key),held=this.holds.get(id)
    if(held&&held.until>Date.now()&&this.rooms.get(held.room.code)===held.room)
      return {code:held.room.code,remaining:held.until-Date.now()}
    return null
  }
  connect(ws,address,account){
    ws.account=account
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
        if(m.type==='alive'){ws.aliveAt=Date.now();return}
        if(m.type==='away'){
          this.remove(ws)
          return ws.close(1000)
        }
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
        if(m.type==='standbys'){
          // The directory only needs the two routes. No frame times,
          // network measurements or gameplay state cross this socket.
          if(ws.id!==room.leader||m.term!==room.term||!Number.isSafeInteger(m.version)||
            m.version<=(room.plan?.version??0)||!Array.isArray(m.ids)||m.ids.length>2||
            new Set(m.ids).size!==m.ids.length||!m.ids.every(id=>id!==ws.id&&room.peers.has(id)))return
          room.plan={owner:ws.id,version:m.version,ids:m.ids}
          this.roster(room)
          return
        }
        const reassert=room.provisional&&m.term===room.term&&room.plan?.owner===ws.id
        if(m.type==='lead'&&Number.isSafeInteger(m.term)&&(m.term>room.term||reassert)){
          if(!reassert&&room.leader!==ws.id&&room.peers.has(room.leader))return
          room.term=m.term
          room.leader=ws.id
          room.provisional=false
          room.plan=null
          this.authority?.lead(room)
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
    if(this.authority&&(!ws.account||m.account!==ws.account.id))return ws.close(4001,'账号已切换，请重新登录')
    const code=String(m.room??'').trim().toUpperCase(),key=this.authority?accountKey(ws.account):identity(m.key)
    if(m.type!=='hello'||!key||!/^[A-Z0-9]{4,8}$/.test(code)||!valid(m.instance))
      return ws.close(4001,'请检查玩家标识和房间码')
    const prior=this.online.get(key)
    if(prior&&prior.instance!==m.instance&&prior.readyState===1)
      return ws.close(4001,this.authority?'该账号已在另一处对战':'该浏览器已在对战，请勿重复加入')
    let room=this.rooms.get(code)
    if(m.returning&&!room&&!m.game)return ws.close(4003,'原房间已关闭')
    if(room&&m.game&&m.game!==room.game)return ws.close(4003,'原场对战已结束')
    if(!room){
      if(this.rooms.size>=24)return ws.close(4001,'房间数量已达上限')
      room={code,game:valid(m.game)?m.game:token(),peers:new Map(),
        term:valid(m.game)&&Number.isSafeInteger(m.term)?m.term:1,leader:valid(m.game)&&valid(m.leader)?m.leader:null}
    }
    const id=createHash('sha256').update(room.game+key).digest('hex').slice(0,32)
    if(!room.peers.has(id)&&room.peers.size>=10)return ws.close(4001,'房间已满')
    let grant
    if(this.authority){
      try{grant=this.authority.register(ws,room,id,m)}
      catch(e){return ws.close(4003,e.status?e.message:'账号服务暂时不可用')}
      ws.nickname=grant.nickname
    }
    this.rooms.set(code,room)
    if(prior){
      this.remove(prior,true)
      prior.close(4003,'已恢复连接')
      this.rooms.set(code,room)
    }
    ws.key=key
    ws.id=id
    ws.instance=m.instance
    if(m.watch)ws.aliveAt=Date.now()
    ws.room=room
    this.holds.delete(key)
    this.online.set(key,ws)
    room.peers.set(id,ws)
    room.leader??=id
    send(ws,{type:'welcome',id,game:room.game,leader:room.leader,term:room.term,...grant})
    this.roster(room)
  }
  roster(room){
    const msg={type:'peers',ids:[...room.peers.keys()],leader:room.leader,term:room.term}
    if(room.plan)msg.plan=room.plan
    if(this.authority)msg.names=Object.fromEntries([...room.peers].map(([id,p])=>[id,p.nickname]))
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
      if(room.leader===ws.id){
        room.leader=room.plan?.ids.find(id=>room.peers.has(id))??room.peers.keys().next().value
        room.provisional=true
        if(this.rooms.get(room.code)===room)this.authority?.lead(room)
      }
      this.roster(room)
    }
  }
  check(sockets){
    const now=Date.now()
    for(const [key,h] of this.holds)if(h.until<=now)this.holds.delete(key)
    for(const ws of sockets){
      if(now-ws.lastSeen>5500||ws.aliveAt&&now-ws.aliveAt>6500){
        this.remove(ws)
        ws.terminate()
      }
      else if(ws.readyState===1)ws.ping()
    }
  }
}
