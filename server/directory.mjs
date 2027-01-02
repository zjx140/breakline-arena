import {EventEmitter} from 'node:events'
import {SignalRooms} from '../src/signalling.js'
import {sameRoster} from '../src/mesh-gate.js'
import {grants} from './settlement.mjs'
import {token,digest,requireValue as check} from './accounts.mjs'
import {InstanceBus} from './bus.mjs'

const controls=new Set(['exit','away','done','standbys','lead','launch','running'])
const traffic=new Set(['offer','answer','ice','dial'])
const lifetime=14000
export const seatInterval=15000
const parkedLifetime=30000
// Use a shared wall clock to spread requests across the room. No client
// clock synchronisation is needed. Full rooms retain the 15s lease cadence.
export function seatSchedule(room,id,now=Date.now()){
  const ids=[...room.peers.keys()].sort()
  const interval=room.started===false?4000:Math.min(seatInterval,ids.length*4000)
  const slot=Math.floor(ids.indexOf(id)*interval/ids.length)
  return {interval,delay:(slot-now%interval+interval)%interval||interval}
}
// Tokens are private to one connection and bound to the authenticated
// session. Only the digest is in the shared room directory.
const seatPin=(session,nonce)=>digest(session+':'+nonce).slice(0,32)

// Persist the directory, not the live simulation or the clients' credentials.
// Each physical socket gets a new pin even when its game route stays the same.
function snapshot(room){
  const peers=Array.from(room.peers.values(),p=>({
    pin:p.pin,node:p.node,account:{id:p.account.id,username:p.account.username},
    id:p.id,key:p.key,nickname:p.nickname,instance:p.instance,slot:p.slot
  }))
  return {...room,peers}
}
function endpoint(hub,fields,send){
  const ws=new EventEmitter()
  if(send)hub.connect(ws,null,fields.account)
  Object.assign(ws,fields,{readyState:1})
  ws.send=raw=>send?.(ws,{raw})
  ws.close=(code,reason)=>{
    if(ws.readyState!==1)return
    ws.readyState=3
    send?.(ws,{code,reason})
  }
  ws.terminate=()=>ws.close(1013,'稍后重连')
  return ws
}
function restore(hub,state,send){
  for(const item of state.rooms??[]){
    const room={...item,peers:new Map()}
    hub.rooms.set(room.code,room)
    for(const fields of item.peers){
      const peer=endpoint(hub,fields,send)
      peer.room=room
      room.peers.set(peer.id,peer)
      hub.online.set(peer.key,peer)
    }
  }
  for(const [key,code,until] of state.holds??[]){
    const room=hub.rooms.get(code)
    if(room&&until>Date.now())hub.holds.set(key,{room,until})
  }
  return hub
}
export class Directory{
  sockets=new Map()
  constructor(db,social,network){
    this.db=db
    this.social=social
    this.network=network
    this.bus=new InstanceBus(db,msg=>this.receive(msg),()=>this.disconnect())
    db.directory=this
  }
  async load(hub,send){
    const {state,live}=await this.db.get(`SELECT state,
      ARRAY(SELECT id FROM arena_nodes WHERE expires>?) AS live FROM arena_directory WHERE id=1`,Date.now())
    const active=new Set(live)
    restore(hub,state,send)
    for(const p of hub.online.values())if(!active.has(p.pin))hub.remove(p)
    return hub
  }
  read(){return this.load(new SignalRooms())}
  // Only UI listings can share this short snapshot. Auth, admission,
  // purchase checks, elections and settlement always read live state.
  listing(){
    const now=Date.now()
    if(!this.list||now>=this.list.until){
      const entry={until:now+750}
      entry.value=this.read().catch(e=>{if(this.list===entry)this.list=null;throw e})
      this.list=entry
    }
    return this.list.value
  }
  async change(socket,m){
    const db=this.db
    let launched=false
    await db.transaction(async()=>{
      const changes=new Map(),leaders=new Set()
      const send=(peer,action)=>{
        if(!changes.has(peer.node))changes.set(peer.node,[])
        changes.get(peer.node).push({pin:peer.pin,...action})
      }
      const auth=grants(db)
      auth.lead=room=>leaders.add(room)
      const hub=await this.load(new SignalRooms(auth,this.network),send)
      if(m?.type==='hello'){
        if(socket.readyState!==1)return
        const account=socket.account
        if(m.friend){
          const friend=hub.rooms.get(String(m.room).trim().toUpperCase())
          const peer=[...friend?.peers.values()??[]].find(p=>p.account.username===m.friend)
          const row=peer&&await this.social.relation(account.id,peer.account.id)
          auth.friends=(a,b)=>a===account.id&&b===peer?.account.id&&row?.accepted
        }
        const p=endpoint(hub,{pin:socket.pin,node:this.bus.id,account},send)
        const prior=hub.playing(account.id)?.peers
        const previous=prior&&[...prior.values()].find(v=>v.account.id===account.id)
        await hub.hello(p,m)
        if(p.room){
          if(previous)await db.run('DELETE FROM arena_nodes WHERE id=?',previous.pin)
          await db.run('INSERT INTO arena_nodes VALUES (?,?)',p.pin,Date.now()+lifetime)
        }
      }else if(socket){
        const p=[...hub.online.values()].find(v=>v.pin===socket.pin)
        if(m?.type==='launch')check(p&&p.id===p.room.leader&&m.term===p.room.term,'仅限当前房主开始战局',403)
        if(p){
          if(socket.account)check(p.account.id===socket.account.id,'不是本人的席位',403)
          if(m)p.emit('message',JSON.stringify(m))
          else hub.remove(p)
          if(m?.type==='launch')launched=!!p.room?.started&&sameRoster(m.ids,p.room.peers)
        }
        if(!p?.room)await db.run('DELETE FROM arena_nodes WHERE id=?',socket.pin)
      }
      for(const room of leaders)if(hub.rooms.has(room.code))await grants(db).lead(room)
      const rooms=Array.from(hub.rooms.values(),snapshot)
      const holds=Array.from(hub.holds,([key,h])=>[key,h.room.code,h.until])
      await db.run('UPDATE arena_directory SET state=? WHERE id=1',JSON.stringify({rooms,holds}))
      await db.run('DELETE FROM arena_nodes WHERE expires<=?',Date.now())
      for(const [node,actions] of changes){
        const local=rooms.filter(room=>room.peers.some(p=>p.node===node))
        await this.bus.publish(node,{rooms:local,actions},true)
      }
    })
    return launched
  }
  receive({rooms,actions}){
    if(rooms){
      this.list=null
      // Refresh each route before delivering its roster.
      const hub=restore(new SignalRooms({},this.network),{rooms},(peer,action)=>{
        const msg={actions:[{pin:peer.pin,...action}]}
        if(peer.node===this.bus.id)this.receive(msg)
        else this.bus.publish(peer.node,msg).catch(()=>this.disconnect())
      })
      for(const peer of hub.online.values()){
        const ws=this.sockets.get(peer.pin)
        if(ws){
          ws.route=peer
          Object.defineProperty(peer,'bufferedAmount',{get:()=>ws.bufferedAmount})
        }
      }
    }
    for(const {pin,raw,code,reason} of actions){
      const ws=this.sockets.get(pin)
      if(ws?.readyState!==1)continue
      if(code)ws.close(code,reason)
      else if(ws.bufferedAmount>2097152)ws.terminate()
      else ws.send(raw)
    }
  }
  disconnect(){
    for(const ws of this.sockets.values())ws.terminate()
  }
  async extend(id,pin,epoch){
    // Re-check membership against the current state. A replaced socket
    // cannot extend the new connection or revive a finished game.
    const now=Date.now()
    const row=await this.db.get(`UPDATE arena_nodes SET expires=?
      WHERE id=? AND expires>? AND EXISTS (
        SELECT 1 FROM arena_directory d
        CROSS JOIN LATERAL jsonb_array_elements(d.state->'rooms') AS r
        CROSS JOIN LATERAL jsonb_array_elements(r->'peers') AS p
        WHERE p->>'pin'=? AND p->'account'->>'id'=? AND
          (r->>'epoch'=? OR (?::text IS NULL AND jsonb_array_length(r->'peers')=10))
      ) RETURNING 1 AS live`,now+parkedLifetime,pin,now,pin,id,epoch,epoch)
    return !!row
  }
  async seat(user,secret,{lease,action,epoch,term,ids}){
    check(typeof lease==='string'&&/^[0-9a-f]{32}$/.test(lease))
    const pin=seatPin(digest(secret),lease)
    if(action==='keep'){
      check(epoch===undefined||typeof epoch==='string'&&/^[0-9a-f]{32}$/.test(epoch))
      return {live:await this.extend(user.id,pin,epoch)}
    }
    check(['exit','away','done','launch'].includes(action))
    if(action==='launch')check(Number.isSafeInteger(term)&&term>0&&Array.isArray(ids))
    const launched=await this.change({pin,account:user},{type:action,term,ids})
    return {ok:action!=='launch'||launched}
  }
  async park(ws,epoch){
    const room=ws.route?.room
    if(ws.readyState!==1||ws.parked||!room||!room.peers.has(ws.route.id))return
    // Older clients can only retire a completely full room. New clients
    // must present the same roster they finished connecting to.
    if(epoch===undefined?room.peers.size!==10:!room.epoch||room.epoch!==epoch)return
    if(!await this.extend(ws.account.id,ws.pin,epoch)||ws.readyState!==1)return
    if(epoch&&ws.route?.room?.epoch!==epoch)return
    ws.parked=true
    ws.send(JSON.stringify({type:'parked',lease:ws.nonce,epoch,...seatSchedule(room,ws.route.id)}))
    ws.close(1000,'parked')
  }
  async heartbeat(){
    if(this.checking||!this.sockets.size)return
    this.checking=true
    try{
      const now=Date.now(),pins=[],sessions=[]
      for(const ws of this.sockets.values()){
        if(now-ws.pongAt>9000||now-ws.aliveAt>11000){ws.terminate();continue}
        if(ws.readyState!==1)continue
        ws.ping()
        if(ws.route){pins.push(ws.pin);sessions.push(ws.sessionHash)}
      }
      if(!pins.length)return
      const [rows,stale]=await Promise.all([
        this.db.all(`UPDATE arena_nodes n SET expires=greatest(n.expires,?) FROM unnest(?::text[],?::text[]) AS p(pin,hash)
          JOIN sessions s ON s.hash=p.hash AND s.expires>? WHERE n.id=p.pin RETURNING n.id`,now+lifetime,pins,sessions,now),
        this.db.get('SELECT 1 FROM arena_nodes WHERE expires<=? LIMIT 1',now)])
      const live=new Set(rows.map(r=>r.id))
      for(const pin of pins)if(!live.has(pin))this.sockets.get(pin)?.close(1013,'重新验证连接')
      if(stale)await this.change()
    }catch(e){
      console.error('Directory lease',e.code??e.name)
      this.disconnect()
    }finally{this.checking=false}
  }
  connect(ws,account,sessionHash){
    ws.account=account
    ws.sessionHash=sessionHash
    ws.nonce=token(16)
    ws.pin=seatPin(sessionHash,ws.nonce)
    ws.pongAt=ws.aliveAt=ws.rateAt=Date.now()
    ws.messages=0
    this.sockets.set(ws.pin,ws)
    this.timer??=setInterval(()=>this.heartbeat(),3000)
    const fail=e=>{
      if(!e.status)console.error('Directory',e.code??e.name)
      if(ws.readyState===1)ws.close(e.status?4003:1013,e.status?e.message:'战局服务暂时不可用')
    }
    let pending=this.bus.start().catch(fail),queued=0
    const update=m=>{
      if(++queued>30)return ws.close(4008,'操作过于频繁')
      pending=pending.then(()=>m.type==='park'?this.park(ws,m.epoch):this.change(ws,m)).catch(fail).finally(()=>queued--)
    }
    ws.on('pong',()=>ws.pongAt=Date.now())
    ws.on('error',()=>ws.terminate())
    ws.on('message',(raw,binary)=>{
      const now=Date.now()
      if(now-ws.rateAt>=1000){ws.rateAt=now;ws.messages=0}
      if(binary||++ws.messages>120||raw.length>32768)return ws.close(4008,'请求过大')
      let m
      try{m=JSON.parse(raw)}catch{return ws.close(4002)}
      if(!ws.started){
        if(m?.type!=='hello')return ws.close(4002)
        ws.started=true
        return update(m)
      }
      if(m?.type==='alive'){ws.aliveAt=now;return}
      if(traffic.has(m?.type))ws.route?.emit('message',raw)
      else if(controls.has(m?.type)||m?.type==='park'&&this.network.parkAfter)update(m)
    })
    ws.once('close',()=>{
      this.sockets.delete(ws.pin)
      if(!this.sockets.size){clearInterval(this.timer);this.timer=null}
      pending.then(()=>ws.started&&!ws.parked&&this.change(ws)).catch(fail).finally(()=>{
        if(!this.sockets.size)this.bus.stop()
      })
    })
  }
}
