import {REJOIN_SECONDS,STEP} from './rules.js'
import {MatchClock} from './match.js'
import {PeerRoom} from './peer-room.js'
import {PeerMesh} from './peer-mesh.js'

const now=()=>performance.now()
const rank=(handover,key)=>handover?.members.findIndex(m=>m[0]===key&&m[2]===0)??-1
const backupWait=1800
const recentTicks=Math.ceil(.4/STEP)

// Browsers form a mesh. Only the elected referee advances the simulation;
// a late join or loss of the discovery server does not fork a live match.
export class RoomLink{
  departed=new Set()
  recent=[]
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
    if(m.approvalKey)this.approvalKey=m.approvalKey
    if(m.nickname)this.config.name=m.nickname
    if(this.latest||this.room){
      if(this.room)this.mesh.declare(this.term)
      // The directory may point to a provisional successor while a fast
      // reconnect is in progress. Only a new term confirms a transfer.
      else if(!this.active&&m.term>this.term){
        this.election=null
        this.terminal=null
        this.vacant=null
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
    else{
      // A reopened channel does not mean its owner is still simulating.
      this.mesh.send(id,{type:'follower',term:this.term,cached:!!this.latest})
      if(id===this.leader)this.requestSeat()
    }
  }
  requestSeat(){
    const {name,primary,secondary,mods,armorTier,affordable,returning}=this.config
    this.mesh.send(this.leader,{type:'enter',name,primary,secondary,mods,armorTier,affordable,
      returning:!!this.latest||returning})
  }
  admit(id,config){
    if(this.room.cursors.has(id))return
    if(this.config.account&&this.mesh.names?.[id])config={...config,name:this.mesh.names[id]}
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
    if(m.type==='follower'){
      if(!this.room&&this.latest&&id===this.leader&&m.term===this.term){
        this.vacant={id,cached:m.cached===true}
        this.interrupt()
      }
      return
    }
    if(m.type==='recover'||m.type==='backup')return this.recover(id,m)
    if(m.type==='terminal'){
      // Keep a relayed result only as insurance. While the referee is live,
      // its own ordered stream remains the sole source of accepted frames.
      if(!this.room&&!this.terminal&&this.latest&&m.term===this.term&&m.leader===this.leader&&
        rank(this.latest.handover,id)>=0&&PeerRoom.compatible(m.state,this.latest,id,this.id,true)){
        this.terminal=m.state
        if(this.deadline)this.check()
      }
      return
    }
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
    if(world.finished&&!this.room&&this.terminal!==packet){
      // If the referee dies partway through its final broadcast, the first
      // recipient can still finish the match for the other connected seats.
      const relay=JSON.stringify({type:'terminal',term:this.term,leader:this.leader,state:packet})
      for(const [id,,held] of h.members)
        if(!held&&id!==this.leader&&id!==this.id)this.mesh.send(id,relay)
    }
    if(this.terminal?.frame<=packet.frame)this.terminal=null
    this.election=null
    this.vacant=null
    if(world.round!==this.latest?.round||world.intermission||world.finished)this.recent=[]
    else{
      this.recent.push(...world.events)
      while(this.recent.length>256||this.recent[0]?.tick<world.tick-recentTicks)this.recent.shift()
    }
    this.lastFrame=now()
    this.latest=packet
    this.deadline=0
    if(!this.active){
      this.active=true
      this.events.receive({type:'ready',id:seat[1],code:this.config.room,resumed:this.played||this.config.returning})
      this.played=true
    }
    const journal=h.books.find(([key])=>key===this.id)?.[1]
    if(this.events.settle&&h.reports.length>(this.reported??0)){
      for(const report of h.reports.slice(this.reported??0)){
        if(report.payees?.some(p=>p.route===this.id))
          this.events.settle({game:this.mesh.game,mapId:world.mapId,difficulty:world.difficulty,
            roundCount:world.roundCount,bonusRule:world.bonusRule,report})
      }
      this.reported=h.reports.length
    }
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
      this.election=null
      this.terminal=null
      if(this.played)this.interrupt()
      clearInterval(this.running)
      this.room?.dispose()
      this.room=null
      this.term=term
      this.leader=id
      const stale=this.mesh.links.get(previous)
      if(stale&&previous!==id&&this.vacant?.id!==previous)this.mesh.remove(previous,stale.key)
    }
    this.vacant=null
    if(!this.active)this.requestSeat()
  }
  // The successor is deterministic, but its copy can be older than the
  // state already shown on a faster peer. Compare only the failed term's
  // complete broadcasts, never mix fields from different simulation ticks.
  recover(id,m){
    if(this.room||!this.latest||m.term!==this.term||m.leader!==this.leader||
       !this.mesh.has(id)||this.departed.has(id)||rank(this.latest.handover,id)<0)return
    if(m.type==='recover'){
      if(!Number.isSafeInteger(m.frame)||this.active&&now()-this.lastFrame<200)return
      const newer=this.latest.frame>m.frame
      this.mesh.send(id,{type:'backup',term:this.term,leader:this.leader,after:this.latest.handover.eventSeq,
        state:newer?this.latest:undefined,recent:newer?this.recent:undefined})
      return
    }
    const vote=this.election
    if(!vote?.pending.has(id)||this.active||!Number.isSafeInteger(m.after)||m.after<0)return
    const f=m.state
    if(f&&f.frame>vote.best.frame){
      if(!PeerRoom.compatible(f,vote.best,id,this.id)||!Array.isArray(m.recent)||m.recent.length>256||
        m.recent.some(e=>!Number.isSafeInteger(e?.seq)||e.seq>f.handover.eventSeq))return
      vote.best=f
      vote.recent=m.recent
    }
    vote.after.set(id,m.after)
    vote.pending.delete(id)
    if(!vote.pending.size)this.check()
  }
  elect(){
    const h=this.latest.handover
    const online=h.members.filter(([key,,held])=>!held&&!this.departed.has(key)&&
      (key===this.id||this.mesh.has(key)))
    if(online.find(([key])=>key!==this.vacant?.id)?.[0]!==this.id){this.election=null;return}
    const time=now()
    const vote=this.election??={best:this.latest,recent:this.recent,started:time,
      after:new Map([[this.id,h.eventSeq]]),pending:new Set(online.map(([id])=>id).filter(id=>
        id!==this.id&&(id!==this.vacant?.id||this.vacant.cached)))}
    for(const id of vote.pending)if(!this.mesh.has(id)||this.departed.has(id))vote.pending.delete(id)
    if(vote.pending.size&&time-vote.started<backupWait){
      if(!vote.sent||time-vote.sent>=600){
        vote.sent=time
        for(const id of vote.pending)this.mesh.send(id,{type:'recover',term:this.term,leader:this.leader,frame:vote.best.frame})
      }
      return
    }
    this.election=null
    const elapsed=time-this.lastFrame-(vote.best.tick-this.latest.tick)*STEP*1000
    const room=PeerRoom.resume(vote.best,this,time,Math.max(0,elapsed))
    room.feed.round=room.sim.round
    room.feed.history=vote.recent.slice()
    for(const [key,m] of room.members){
      if(this.departed.has(key))room.leave(key,true,time)
      else if(!m.until&&(key===this.id||this.mesh.has(key))){
        room.sim.handoff(room.sim.players[m.id])
        room.attach(key,time)
        // Only catch up sounds and hits this particular seat missed.
        if(vote.after.has(key))room.cursors.get(key).after=vote.after.get(key)
      }else room.leave(key,false,time)
    }
    this.room=room
    this.vacant=null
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
    if(this.terminal&&(!this.mesh.has(this.leader)||this.departed.has(this.leader)||this.vacant))
      return this.frame(this.terminal)
    if(this.leader===this.id){
      if(time-this.wokeAt>1800&&this.mesh.ws?.readyState===1&&
         !this.latest.handover.members.some(([id,,held])=>!held&&id!==this.id&&this.mesh.has(id)))this.elect()
      return
    }
    if(this.vacant?.id===this.leader){this.elect();return}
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
    this.election=null
    this.terminal=null
    this.recent=[]
    this.departed.clear()
    this.events.socket(null)
  }
}
