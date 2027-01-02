import {createHash,randomBytes} from 'node:crypto'
import {REJOIN_SECONDS,ROOM_SIZE,ROOM_WAIT_MS,bonusSettings} from './rules.js'
import {nameOf} from './gear.js'
import {roundCount} from './rounds.js'
import {protocol,stunUrl,directDescription,directCandidate} from './direct.js'
import {sameRoster} from './mesh-gate.js'

const token=()=>randomBytes(16).toString('hex')
const valid=value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value)
const identity=key=>typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)?
  createHash('sha256').update(key).digest('hex'):null
const accountKey=account=>createHash('sha256').update('account:'+account.id).digest('hex')
const routeFor=(room,key)=>createHash('sha256').update(room.game+key).digest('hex').slice(0,32)
const send=(ws,msg)=>{if(ws.readyState===1)ws.send(JSON.stringify(msg))}
const remaining=room=>room.started?0:Math.max(0,Math.min(ROOM_WAIT_MS,(room.startAt??0)-Date.now()))
const slotOrder=[0,5,1,6,2,7,3,8,4,9]
function seatFor(room,id){
  const used=new Set([...room.peers.values()].map(p=>p.slot))
  const free=slotOrder.filter(i=>!used.has(i))
  const blue=free.filter(i=>i<5),red=free.filter(i=>i>=5)
  return room.lineup?.[id]??(blue.length>=red.length?blue[0]:red[0])
}
function publicRules(r={}){
  return {mapId:typeof r?.mapId==='string'?r.mapId.slice(0,24):'harbor',
    roundCount:roundCount(r?.roundCount),difficulty:[0,1,2].includes(r?.difficulty)?r.difficulty:1,
    bonusRule:bonusSettings(r?.bonusRule)}
}

export class SignalRooms{
  rooms=new Map()
  online=new Map()
  holds=new Map()
  constructor(authority,network={}){
    this.authority=authority
    this.network={...network,stun:stunUrl(network.stun)}
  }
  playing(id){return this.online.get(accountKey({id}))?.room}
  hold(room,key){
    const known=this.holds.get(key)
    const held=known?.room===room?known:this.holds.get(routeFor(room,key))
    return held?.room===room&&held.until>Date.now()?held:null
  }
  seats(room,key){
    let used=room.peers.size
    const now=Date.now(),route=routeFor(room,key)
    for(const [held,h] of this.holds)if(h.room===room&&h.until>now&&held!==key&&held!==route)used++
    return used
  }
  describe(room,id){
    const key=accountKey({id}),used=this.seats(room,key)
    const waiting=remaining(room)>0
    return {code:room.code,listing:room.listing,mapId:room.details?.mapId,rounds:room.details?.rounds,
      host:room.peers.get(room.leader)?.nickname,humans:room.peers.size,waiting,
      ...(!waiting&&!room.live?{connecting:true}:{}),
      free:waiting?Math.max(0,ROOM_SIZE-used):Number(!!this.hold(room,key))}
  }
  presence(key,account){
    const id=account?accountKey(account):identity(key)
    if(!id||!this.holds.size)return null
    for(const room of this.rooms.values()){
      const held=this.hold(room,id)
      if(held)return {code:room.code,remaining:held.until-Date.now()}
    }
    return null
  }
  connect(ws,address,account){
    ws.account=account
    ws.address=address
    ws.lastSeen=ws.started=ws.rateAt=Date.now()
    ws.messages=0
    ws.on('pong',()=>ws.lastSeen=Date.now())
    ws.on('error',()=>ws.terminate())
    ws.on('close',()=>this.remove(ws))
    ws.on('message',(raw,binary)=>{
      if(ws.readyState!==1)return
      try{
        const now=Date.now()
        if(now-ws.rateAt>=1000){
          ws.rateAt=now
          ws.messages=0
        }
        if(binary||++ws.messages>600||raw.length>32768)return ws.close(4008,'连接数据超出限制')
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
        if(m.type==='launch'){
          // No gameplay goes through the directory. The current referee
          // closes admission, including when all sockets have parked.
          if(ws.id!==room.leader||m.term!==room.term)return
          // Admission and sealing share the same transaction. A player
          // joining while the host sleeps must take part in the check.
          if(room.started||!sameRoster(m.ids,room.peers))return this.roster(room)
          room.started=true
          room.lineup=Object.fromEntries([...room.peers].map(([key,p])=>[key,p.slot]))
          // A parked lobby has no RTC channels to wake its neighbors.
          // Invalidate all old lobby leases' roster versions together.
          if(this.network.parkAfter)room.epoch=token()
          // A player absent at launch never spawned or paid an entry fee.
          for(const [key,hold] of this.holds)if(hold.room===room)this.holds.delete(key)
          return this.roster(room)
        }
        if(!room.started)return
        if(m.type==='running'){
          if(ws.id!==room.leader||m.term!==room.term||room.live)return
          room.live=true
          return this.roster(room)
        }
        if(m.type==='standbys'){
          // The directory only needs the two backup routes.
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
        if((m.type==='offer'||m.type==='answer')&&directDescription(m.sdp))
          send(other,{...route,type:m.type,sdp:m.sdp})
        if(m.type==='ice'&&directCandidate(m.candidate)){
          send(other,{...route,type:'ice',candidate:m.candidate})
          // Some LANs do not resolve .local names. Try the address of
          // this peer's own connection too, never an arbitrary remote IP.
          const parts=m.candidate.split(' ')
          if(!this.network.publicOrigin&&parts[4]?.endsWith('.local')&&parts[2]?.toLowerCase()==='udp'&&parts[7]==='host'&&ws.address){
            parts[4]=ws.address
            send(other,{...route,type:'ice',candidate:parts.join(' ')})
          }
        }
      }catch{ws.close(4002,'房间连接信息无效')}
    })
  }
  hello(ws,m){
    if(this.authority&&(!ws.account||m.account!==ws.account.id))return ws.close(4001,'账号已切换，请重新登录')
    if(m.protocol!==undefined&&m.protocol!==protocol||this.authority&&(m.relay||m.protocol!==protocol&&this.network.publicOrigin))
      return ws.close(4001,'联机版本已更新，请刷新游戏')
    const code=String(m.room??'').trim().toUpperCase(),key=this.authority?accountKey(ws.account):identity(m.key)
    if(m.type!=='hello'||!key||!/^[A-Z0-9]{4,8}$/.test(code)||!valid(m.instance))
      return ws.close(4001,'请检查玩家标识和房间码')
    const prior=this.online.get(key)
    if(prior&&prior.instance!==m.instance&&prior.readyState===1)
      return ws.close(4001,this.authority?'该账号已在另一处对战':'该浏览器已在对战，请勿重复加入')
    let room=this.rooms.get(code)
    if(room&&room.protocol!==protocol)return ws.close(4003,'该战局仍在使用旧版，请换一个房间码')
    if(!m.game){
      if(m.intent==='create'&&room)return ws.close(4001,'房间码已被占用，请换一个')
      if((m.intent==='join'||m.listing||m.friend)&&(!room||m.listing&&room.listing!==m.listing))
        return ws.close(4003,'该战局已结束或更换，请刷新战局列表')
      if(m.friend){
        const friend=[...room.peers.values()].find(p=>p.account?.username===m.friend)
        if(!friend||!this.authority?.friends?.(ws.account.id,friend.account.id))
          return ws.close(4003,'好友已离开或好友关系已变化')
      }
    }
    if(m.returning&&!room&&!m.game)return ws.close(4003,'原房间已关闭')
    if(room&&m.game&&m.game!==room.game)return ws.close(4003,'原场对战已结束')
    if(!room){
      if(this.rooms.size>=24)return ws.close(4001,'房间数量已达上限')
      // The original deadline is persisted with the room. A restored
      // directory may shorten a remaining wait, never grant a new 3 min.
      const duration=valid(m.game)?(Number.isSafeInteger(m.waitMs)?Math.max(0,Math.min(m.waitMs,ROOM_WAIT_MS)):0):ROOM_WAIT_MS
      room={code,protocol,listing:token(),game:valid(m.game)?m.game:token(),peers:new Map(),restoring:valid(m.game),
        startAt:Date.now()+duration,started:duration===0,live:valid(m.game)&&m.waitMs===undefined,
        rules:publicRules(m.rules),
        term:valid(m.game)&&Number.isSafeInteger(m.term)?m.term:1,leader:valid(m.game)&&valid(m.leader)?m.leader:null}
    }
    const id=routeFor(room,key)
    const held=this.hold(room,key)
    if(!room.peers.has(id)&&this.seats(room,key)>=ROOM_SIZE)return ws.close(4001,'房间已满，掉线席位暂时保留')
    if(room.lineup&&!Object.hasOwn(room.lineup,id))return ws.close(4001,'战局已开始，入场已截止')
    if(!remaining(room)&&!m.game&&!room.peers.has(id)&&!held)
      return ws.close(4001,'战局已开始，仅限掉线玩家重连')
    let grant
    if(this.authority){
      try{grant=this.authority.register(ws,room,id,m,!m.game&&!prior&&!held&&remaining(room)>0)}
      catch(e){return ws.close(4003,e.status?e.message:'账号服务暂时不可用')}
      if(grant?.then)return grant.then(result=>this.attach(ws,m,room,key,id,prior,result))
    }
    this.attach(ws,m,room,key,id,prior,grant)
  }
  attach(ws,m,room,key,id,prior,grant){
    const {code}=room
    ws.nickname=grant?.nickname??nameOf(m.nickname)
    const slot=prior?.room===room?prior.slot:undefined
    this.rooms.set(code,room)
    const continued=!!prior&&m.game===room.game&&prior.room===room&&m.instance===prior.instance
    if(prior){
      // A scheduled function rollover replaces only the socket. Keep the
      // room leadership and ordered peer paths intact across the change.
      if(continued){
        prior.room=null
      }else this.remove(prior,true)
      prior.close(4003,'已恢复连接')
      this.rooms.set(code,room)
    }
    ws.key=key
    ws.id=id
    ws.instance=m.instance
    ws.slot=slot??seatFor(room,id)
    if(m.watch)ws.aliveAt=Date.now()
    ws.room=room
    this.holds.delete(key)
    this.holds.delete(id)
    this.online.set(key,ws)
    room.peers.set(id,ws)
    // Replacing one WebSocket must not wake the rest of a stable mesh.
    // A real departure / admission changes the epoch even at equal size.
    if(this.network.parkAfter&&(!continued||!room.epoch))room.epoch=token()
    room.leader??=id
    if(room.restoring&&room.leader===id&&m.game===room.game&&m.term===room.term){
      // After a directory restart only the current referee knows the
      // remaining reservations. Never send account or browser keys.
      delete room.restoring
      const now=Date.now()
      if(Array.isArray(m.reserved))for(const row of m.reserved.slice(0,ROOM_SIZE-1)){
        if(!Array.isArray(row)||this.seats(room,key)>=ROOM_SIZE)break
        const [route,ms]=row
        if(!valid(route)||room.peers.has(route)||!Number.isInteger(ms)||ms<=0||ms>REJOIN_SECONDS*1000)continue
        this.holds.set(route,{room,until:now+ms})
      }
    }
    const network=this.authority?{protocol,stun:this.network.stun,renewAfter:this.network.renewAfter,
      parkAfter:this.network.parkAfter,continued,nickname:ws.nickname}:{}
    send(ws,{type:'welcome',id,game:room.game,leader:room.leader,term:room.term,...network,waitMs:remaining(room),started:room.started,live:room.live,
      paid:grant?.paid?.length?grant.paid:undefined})
    this.roster(room,id)
  }
  roster(room,attached){
    const msg={type:'peers',ids:[...room.peers.keys()],leader:room.leader,term:room.term}
    if(room.started)msg.started=true
    if(room.live)msg.live=true
    msg.rules=room.rules
    msg.waitMs=remaining(room)
    msg.slots=Object.fromEntries([...room.peers].map(([id,p])=>[id,p.slot]))
    if(this.network.parkAfter)Object.assign(msg,{epoch:room.epoch,attached})
    if(room.plan)msg.plan=room.plan
    msg.names=Object.fromEntries([...room.peers].map(([id,p])=>[id,p.nickname]))
    for(const peer of room.peers.values())send(peer,msg)
  }
  remove(ws,explicit=false){
    const room=ws.room
    if(!room||room.peers.get(ws.id)!==ws)return
    ws.room=null
    room.peers.delete(ws.id)
    if(this.network.parkAfter)room.epoch=token()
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
        room.provisional=!!room.live
        if(!room.live){
          room.term++
          room.plan=null
        }
        if(this.rooms.get(room.code)===room)this.authority?.lead(room)
      }
      this.roster(room)
    }
  }
  check(sockets){
    const now=Date.now()
    for(const [key,h] of this.holds)if(h.until<=now)this.holds.delete(key)
    for(const ws of sockets){
      if(!ws.room&&now-ws.started>8000||now-ws.lastSeen>5500||ws.aliveAt&&now-ws.aliveAt>6500){
        this.remove(ws)
        ws.terminate()
      }
      else if(ws.readyState===1)ws.ping()
    }
  }
}
