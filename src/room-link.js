import {REJOIN_SECONDS} from './rules.js'
import {MatchClock} from './match.js'
import {PeerRoom} from './peer-room.js'
import {PeerMesh} from './peer-mesh.js'

const now=()=>performance.now()
const rank=(handover,key)=>handover?.members.findIndex(m=>m[0]===key&&m[2]===0)??-1

// Browsers form a mesh. Only the elected referee advances the simulation;
// a late join or loss of the discovery server does not fork a live match.
export class RoomLink{
  departed=new Set()
  term=1
  constructor(config,events){
    this.config=config
    this.events=events
    this.mesh=new PeerMesh(config,{
      role:()=>({leader:this.leader,term:this.term}),
      live:()=>this.active,
      welcome:m=>this.welcome(m),
      peers:m=>this.peers(m),
      open:id=>this.open(id),
      message:(id,m)=>this.message(id,m),
      lost:id=>this.lost(id),
      error:reason=>this.fail(reason)
    })
  }
  connect(){
    this.events.socket(this)
    this.started=now()
    this.hide=e=>{
      if(e.persisted||this.closed)return
      for(const key of this.mesh.links.keys())this.mesh.send(key,{type:'dropped'})
      this.stop()
    }
    this.offline=()=>{
      if(!this.latest||this.closed||this.mesh.suspended)return
      // A locally disconnected referee must not continue an isolated
      // simulation while the connected peers elect its successor.
      for(const key of this.mesh.links.keys())this.mesh.send(key,{type:'dropped'})
      this.interrupt()
      clearInterval(this.running)
      this.room?.dispose()
      this.room=null
      this.mesh.suspend()
    }
    this.online=()=>{
      this.wokeAt=now()
      this.mesh.resume()
    }
    window.addEventListener('pagehide',this.hide)
    window.addEventListener('offline',this.offline)
    window.addEventListener('online',this.online)
    this.timer=setInterval(()=>this.check(),250)
    this.mesh.start()
  }
  welcome(m){
    this.id=m.id
    if(this.latest||this.room){
      if(this.room)this.mesh.declare(this.term)
      else if(!this.active&&m.term>=this.term){
        this.term=m.term
        this.leader=m.leader
      }
      return
    }
    this.term=m.term
    this.leader=m.leader
    if(this.id===this.leader){
      this.room=PeerRoom.create(this.config,this)
      this.admit(this.id,this.config)
      if(!this.closed)this.startClock()
    }
  }
  peers(m){
    if(this.room||this.latest)return
    if(m.leader!==this.leader&&m.term>=this.term){
      this.term=m.term
      this.leader=m.leader
      if(this.mesh.has(this.leader))this.open(this.leader)
    }
  }
  open(id){
    this.departed.delete(id)
    if(this.room)this.mesh.send(id,{type:'leader',term:this.term})
    else if(id===this.leader)this.requestSeat()
  }
  requestSeat(){
    const {name,primary,secondary,mods,armorTier,affordable,returning}=this.config
    this.mesh.send(this.leader,{type:'enter',name,primary,secondary,mods,armorTier,affordable,
      returning:!!this.latest||returning})
  }
  admit(id,config){
    if(this.room.cursors.has(id))return
    const result=this.room.join(id,config,now())
    if(result.error||result.funds){
      const reply={type:'rejected',...result}
      if(id===this.id)this.rejected(reply)
      else this.mesh.send(id,reply)
    }
  }
  rejected(m){
    if(m.funds)this.events.receive({type:'funds',cost:m.funds})
    else this.fail(m.error||'未能进入房间')
  }
  message(id,m){
    if(this.closed)return
    if(m.type==='dropped'){
      const link=this.mesh.links.get(id)
      if(link)this.mesh.remove(id,link.key)
      return
    }
    if(m.type==='left'){
      this.departed.add(id)
      if(this.room)this.room.leave(id,true,now())
      else if(id===this.leader)this.interrupt()
      return
    }
    if(m.type==='leader')return this.claim(id,m.term)
    if(this.room){
      if(m.type==='enter')return this.admit(id,m)
      if(m.type==='action'&&m.term===this.term&&typeof m.data==='object'&&JSON.stringify(m.data).length<4096){
        const reply=this.room.command(id,m.data,now())
        if(reply)this.mesh.send(id,reply)
      }
      return
    }
    if(id!==this.leader)return
    if(m.type==='rejected')return this.rejected(m)
    if(m.players&&m.handover)this.frame(m)
    else if(m.type==='gearResult'||m.type==='inventory')this.events.receive(m)
  }
  buffered(id){return id===this.id?0:this.mesh.buffered(id)}
  deliver(id,payload){
    if(id!==this.id)return this.mesh.send(id,payload)
    // Serialize the local view too. It must never mutate the live Match
    // while consuming events, or close links before the last remote send.
    const room=this.room
    queueMicrotask(()=>{
      if(!this.closed&&room===this.room)this.frame(JSON.parse(payload))
    })
  }
  frame(packet){
    if(this.closed||this.active&&this.latest&&packet.frame<=this.latest.frame)return
    const {handover:h,...world}=packet
    if(!h.books){
      const prior=this.latest?.handover
      if(!prior)return
      h.books=prior.books
      h.reports=prior.reports
      h.opening=prior.opening
    }
    const seat=h.members.find(m=>m[0]===this.id)
    if(!seat||seat[2])return
    this.lastFrame=now()
    this.latest=packet
    this.deadline=0
    if(!this.active){
      this.active=true
      this.events.receive({type:'ready',id:seat[1],code:this.config.room,resumed:this.played||this.config.returning})
      this.played=true
    }
    const journal=h.books.find(([key])=>key===this.id)?.[1]
    this.events.receive({...world,gameId:this.mesh.game,reports:h.reports,journal,
      referee:h.members.find(m=>m[0]===this.leader)?.[1]})
    if(world.finished&&!this.closed)this.stop()
  }
  get readyState(){return this.active&&!this.closed?1:0}
  send(msg){
    if(this.readyState!==1)return
    const data=typeof msg==='string'?JSON.parse(msg):msg
    if(this.room){
      const reply=this.room.command(this.id,data,now())
      if(reply)queueMicrotask(()=>{if(!this.closed)this.events.receive(reply)})
    }else this.mesh.send(this.leader,{type:'action',term:this.term,data})
  }
  startClock(){
    const clock=new MatchClock()
    let prior=now()
    this.running=setInterval(()=>{
      const room=this.room
      if(!room||room.sim.finished||this.closed)return
      const time=now(),steps=clock.advance((time-prior)/1000)
      prior=time
      for(let i=0;i<steps;i++){
        room.tick(time)
        if(room.sim.tickNumber%2===0||room.sim.finished)room.broadcast(time)
        if(room.sim.finished)break
      }
    },8)
  }
  lost(id){
    if(this.room)this.room.leave(id,this.departed.has(id),now())
    else if(id===this.leader&&this.latest)this.interrupt()
  }
  interrupt(){
    if(this.closed||this.deadline)return
    this.deadline=now()+REJOIN_SECONDS*1000
    this.active=false
    if(this.played)this.events.interrupted()
  }
  claim(id,term){
    if(!Number.isSafeInteger(term)||term<this.term)return
    const h=this.latest?.handover
    if(h&&!h.members.some(([key])=>key===id))return
    if(term===this.term&&id!==this.leader){
      if(!h||rank(h,id)>=rank(h,this.leader))return
    }
    if(id!==this.leader||term!==this.term){
      const previous=this.leader
      if(this.played)this.interrupt()
      clearInterval(this.running)
      this.room?.dispose()
      this.room=null
      this.term=term
      this.leader=id
      const stale=this.mesh.links.get(previous)
      if(stale&&previous!==id)this.mesh.remove(previous,stale.key)
    }
    if(!this.active)this.requestSeat()
  }
  elect(){
    const h=this.latest.handover
    const next=h.members.find(([key,,held])=>!held&&!this.departed.has(key)&&
      (key===this.id||this.mesh.has(key)))
    if(!next||next[0]!==this.id)return
    const time=now(),room=PeerRoom.resume(this.latest,this,time,Math.max(0,time-this.lastFrame))
    for(const [key,m] of room.members){
      if(this.departed.has(key))room.leave(key,true,time)
      else if(!m.until&&(key===this.id||this.mesh.has(key))){
        room.sim.handoff(room.sim.players[m.id])
        room.attach(key,time)
      }else room.leave(key,false,time)
    }
    this.room=room
    this.leader=this.id
    this.term++
    this.mesh.declare(this.term)
    for(const key of this.mesh.links.keys())this.mesh.send(key,{type:'leader',term:this.term})
    this.startClock()
  }
  check(){
    if(this.closed)return
    const time=now()
    if(!this.played&&time-this.started>15000)return this.fail('直连超时，请确认在同一局域网且设备允许互访')
    if(!this.room&&this.active&&time-this.lastFrame>5000){
      const old=this.mesh.links.get(this.leader)
      if(old)this.mesh.remove(this.leader,old.key)
      this.interrupt()
    }
    if(!this.deadline||this.room)return
    const left=Math.ceil((this.deadline-time)/1000)
    if(left<=0)return this.fail('直连未恢复，已返回大厅')
    if(this.played)this.events.countdown(left)
    if(this.mesh.suspended)return
    if(this.leader===this.id&&time-this.wokeAt>1800&&this.mesh.ws?.readyState===1){
      this.elect()
      return
    }
    if(this.latest&&time-this.lastFrame>350&&(!this.mesh.has(this.leader)||this.departed.has(this.leader))){
      // A single isolated client must not fork an otherwise reachable room.
      if(this.departed.has(this.leader)||!this.mesh.roster.has(this.leader)||
          this.mesh.ws?.readyState!==1&&navigator.onLine)this.elect()
    }
  }
  fail(reason){
    if(this.closed)return
    this.stop()
    this.events.closed(reason)
  }
  stop(quit=false){
    if(this.closed)return
    this.closed=true
    this.active=false
    window.removeEventListener('pagehide',this.hide)
    window.removeEventListener('offline',this.offline)
    window.removeEventListener('online',this.online)
    clearInterval(this.timer)
    clearInterval(this.running)
    if(quit)for(const key of this.mesh.links.keys())this.mesh.send(key,{type:'left'})
    this.mesh.close(this.latest?.finished&&this.room?'done':quit||!this.played?'exit':null)
    this.room?.dispose()
    this.room=this.latest=null
    this.departed.clear()
    this.events.socket(null)
  }
}
