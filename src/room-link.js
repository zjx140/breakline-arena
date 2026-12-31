import {REJOIN_SECONDS,ROOM_WAIT_MS,ROOM_SIZE,STEP} from './rules.js'
import {MatchClock} from './match.js'
import {PeerRoom} from './peer-room.js'
import {PeerMesh} from './peer-mesh.js'
import {BackupPlan,PeerHealth,priorities,validPlan} from './referee.js'

const now=()=>performance.now()
const rank=(handover,key)=>handover?.members.findIndex(m=>m[0]===key&&m[2]===0)??-1
const backupWait=1800
const recentTicks=Math.ceil(.4/STEP)

// Browsers form a mesh. Only the elected referee advances the simulation;
// a late join or loss of the discovery server does not fork a live match.
export class RoomLink{
  departed=new Set()
  returning=new Set()
  recent=[]
  term=1
  health=new PeerHealth()
  backups=new BackupPlan()
  constructor(config,events){
    this.config=config
    this.events=events
    this.mesh=new PeerMesh(config,{
      role:()=>{
        const time=now()
        const reserved=this.room&&[...this.room.members].filter(([,m])=>m.until>time)
          .map(([route,m])=>[route,Math.ceil(m.until-time)])
        return {leader:this.leader,term:this.term,reserved:reserved?.length?reserved:undefined,
          waitMs:this.waitUntil===undefined?undefined:Math.max(0,Math.ceil(this.waitUntil-time))}
      },
      live:()=>this.active,
      stable:()=>{
        if(!this.active||this.rejoining||this.election||!this.latest||!this.mesh.roster.has(this.leader))return false
        // A reserved seat has an AI stand-in and no peer to negotiate
        // with. Its owner will change the directory epoch on returning.
        const online=this.latest.handover.members.filter(([,,held])=>!held)
        return online.length===this.mesh.roster.size&&online.every(([id])=>this.mesh.roster.has(id))
      },
      welcome:m=>this.welcome(m),
      peers:m=>this.peers(m),
      open:id=>this.open(id),
      resync:id=>this.room?.resync(id),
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
      this.rejoining=true
      this.election=this.hint=this.vacant=null
      this.returning.clear()
      clearInterval(this.running)
      this.room?.dispose()
      this.room=null
      this.mesh.suspend()
      this.health=new PeerHealth()
      this.backups=new BackupPlan()
    }
    this.online=()=>{
      if(!this.mesh.suspended)return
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
    if(!this.played&&Number.isSafeInteger(m.waitMs)){
      this.waitUntil=Math.min(this.waitUntil??Infinity,now()+Math.max(0,Math.min(ROOM_WAIT_MS,m.waitMs)))
      if(this.room?.waiting)this.room.waitUntil=this.waitUntil
    }
    if(m.paid?.length)this.paid=m.paid
    if(m.nickname)this.config.name=m.nickname
    if(this.latest||this.room){
      // A referee that lost its connection may be last to learn about
      // a completed election. Its local copy marked the new leader as
      // disconnected, so explicitly retire it before accepting new frames.
      if(this.room&&m.term>this.term&&m.leader!==this.id){
        this.interrupt()
        clearInterval(this.running)
        this.room.dispose()
        this.room=null
        this.rejoining=true
        this.wokeAt=now()
        this.hint=null
        this.term=m.term
        this.leader=m.leader
      }
      if(this.room){
        this.mesh.declare(this.term)
        if(!this.room.waiting&&m.waitMs>0)this.mesh.launch(this.term)
        if(this.backups.plan)this.publish(this.backups.plan)
      }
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
      this.waitUntil??=now()+ROOM_WAIT_MS
      this.room=PeerRoom.create(this.config,this,this.waitUntil)
      this.admit(this.id,this.config)
    }
  }
  peers(m){
    this.directory={term:m.term,leader:m.leader}
    if(this.room&&m.term<this.term&&m.leader===this.id){
      // The directory may have seen our claim just before the old socket
      // disappeared. Confirm the promotion again on its roster update.
      this.mesh.declare(this.term)
      if(this.backups.plan)this.publish(this.backups.plan)
    }
    if(!this.room&&m.term===this.term&&m.plan?.owner===this.leader)this.learn(m.plan)
    if(!this.room&&this.latest&&m.term>this.term&&m.leader!==this.id&&
      this.mesh.has(m.leader))this.claim(m.leader,m.term)
    if(this.room||this.latest)return
    if(m.leader!==this.leader&&m.term>=this.term){
      this.term=m.term
      this.leader=m.leader
      if(this.mesh.has(this.leader))this.open(this.leader)
    }
  }
  publish(plan){
    this.mesh.signal({type:'standbys',term:this.term,version:plan.version,ids:plan.ids})
  }
  standbys(members,frame,time){
    const ids=members.filter(([id,,held])=>id!==this.id&&!held&&!this.returning.has(id)&&this.mesh.has(id)).map(m=>m[0])
    const prior=this.backups.plan
    const plan=this.backups.choose(time,frame,ids)
    if(plan!==prior)this.publish(plan)
    return plan
  }
  learn(plan){
    if(!validPlan(plan)||plan.ids.includes(this.leader))return
    if(plan.version>(this.hint?.version??0))this.hint={version:plan.version,ids:plan.ids}
  }
  priority(h){
    const plan=this.hint?.version>(h.plan?.version??0)?this.hint:h.plan
    return priorities(h.members,plan)
  }
  survey(time){
    const ids=this.latest.handover.members.filter(([id,,held])=>!held&&id!==this.id).map(m=>m[0])
    const report=this.health.measure(time,this.mesh,ids,navigator.hardwareConcurrency,!document.hidden)
    if(report&&!this.room){
      // Keep both reserves warm as well. A second failure right after a
      // transfer should not force the room back to arrival order.
      const sample={type:'health',term:this.term,...report}
      this.mesh.send(this.leader,sample)
      for(const id of this.latest.handover.plan?.ids??[])if(id!==this.id)this.mesh.send(id,sample)
    }
  }
  open(id){
    this.departed.delete(id)
    if(this.latest?.handover.members.some(([key,,held])=>key===id&&held))this.backups.interrupted(id,now())
    if(this.room)this.mesh.send(id,{type:'leader',term:this.term})
    else{
      // A reopened channel does not mean its owner is still simulating.
      this.mesh.send(id,{type:'follower',term:this.term,cached:!!this.latest,rejoining:!!this.rejoining})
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
    const time=now()
    if(id!==this.id&&this.room.waiting&&time>=this.room.waitUntil)this.launch(time)
    if(!this.room.waiting&&!this.room.members.has(id)){
      this.mesh.send(id,{type:'rejected',error:'战局已开始，仅限掉线玩家重连'})
      return
    }
    if(this.config.account&&this.mesh.names?.[id])config={...config,name:this.mesh.names[id]}
    const result=this.room.join(id,config,time)
    if(result.error||result.funds){
      const reply={type:'rejected',...result}
      if(id===this.id)this.rejected(reply)
      else this.mesh.send(id,reply)
    }else if(this.room.waiting)this.updateWaiting(time)
  }
  // Only the elected browser advances this gate. The individual clients
  // display the synchronized deadline and wait for its actual launch frame.
  updateWaiting(time){
    if(!this.room?.waiting||this.closed)return
    this.room.expire(time)
    if(time>=this.room.waitUntil||this.room.cursors.size===ROOM_SIZE)return this.launch(time)
    this.nextRoster=time+2000
    this.room.broadcast(time)
  }
  launch(time=now()){
    if(this.closed||this.id!==this.leader||!this.room?.start())return false
    this.waitUntil=undefined
    this.mesh.launch(this.term)
    this.room.broadcast(time)
    this.startClock()
    return true
  }
  showWaiting(time){
    const packet=this.latest
    if(!this.active||this.played||!packet||this.waitUntil===undefined)return
    const seconds=Math.max(0,Math.ceil((this.waitUntil-time)/1000))
    if(this.shownFrame===packet&&this.shownSeconds===seconds)return
    this.shownFrame=packet
    this.shownSeconds=seconds
    const seats=packet.handover.members.map(([key,id,held])=>({
      id,name:packet.players[id].name,held:!!held,host:key===this.leader,self:key===this.id
    }))
    this.events.waiting?.({seconds,seats,code:this.config.room,mapId:packet.mapId,
      roundCount:packet.roundCount,difficulty:packet.difficulty,host:this.leader===this.id&&!!this.room})
  }
  rejected(m){
    if(m.funds)this.events.receive({type:'funds',cost:m.funds})
    else this.fail(m.error||'未能进入房间')
  }
  message(id,m){
    if(this.closed)return
    if(m.type==='probe'){
      if(Number.isSafeInteger(m.seq))this.mesh.send(id,{type:'echo',seq:m.seq})
      return
    }
    if(m.type==='echo')return this.health.pong(id,m.seq,now())
    if(m.type==='health'){
      const h=this.latest?.handover
      const standby=h?.plan?.ids.includes(this.id)&&rank(h,id)>=0
      if(this.term===m.term&&(this.room?.cursors.has(id)||standby))this.backups.update(id,m,now())
      return
    }
    if(m.type==='succession'){
      if(!this.room&&this.deadline&&this.latest&&m.leader===this.leader&&m.term===this.term&&
          rank(this.latest.handover,id)>=0&&Number.isSafeInteger(m.frame)&&
          validPlan(m.plan,m.frame,this.latest.handover.members))this.learn(m.plan)
      return
    }
    if(m.type==='dropped'){
      // A peer explicitly stopping its simulation is stronger evidence
      // than a directory roster which may still contain its socket.
      if(id===this.leader)this.vacant={id,cached:true}
      const link=this.mesh.links.get(id)
      if(link)this.mesh.remove(id,link.key)
      return
    }
    if(m.type==='left'){
      this.departed.add(id)
      if(this.room){
        this.room.leave(id,true,now())
        this.updateWaiting(now())
      }
      else if(id===this.leader)this.interrupt()
      return
    }
    if(m.type==='leader')return this.claim(id,m.term)
    if(m.type==='resumed'){
      if(m.term>=this.term)this.returning.delete(id)
      return
    }
    if(m.type==='follower'){
      if(m.rejoining){
        this.returning.add(id)
        this.backups.interrupted(id,now())
      }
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
    if(h.waitMs!==undefined&&(this.played||packet.tick!==0||!Number.isSafeInteger(h.waitMs)||
       h.waitMs<0||h.waitMs>ROOM_WAIT_MS))return
    if(h.plan&&(!validPlan(h.plan,packet.frame,h.members)||h.plan.ids.includes(this.leader)))return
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
    if(this.rejoining){
      this.rejoining=false
      this.wokeAt=undefined
      for(const id of this.mesh.links.keys())this.mesh.send(id,{type:'resumed',term:this.term})
    }
    if(h.waitMs!==undefined){
      this.active=true
      this.waitUntil=Math.min(this.waitUntil??Infinity,this.lastFrame+h.waitMs)
      this.showWaiting(this.lastFrame)
      return
    }
    this.waitUntil=this.shownFrame=undefined
    if(!this.active||!this.played){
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
    const standbys=validPlan(h.plan)?h.plan.ids.map(key=>h.members.find(m=>m[0]===key&&!m[2])?.[1]).filter(Number.isInteger):[]
    this.events.receive({...world,gameId:this.mesh.game,reports:h.reports,journal,standbys,paid:this.paid,
      referee:h.members.find(m=>m[0]===this.leader)?.[1]})
    if(world.finished&&!this.closed)this.stop()
  }
  get readyState(){return this.active&&this.played&&!this.closed?1:0}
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
      const time=now()
      const steps=clock.advance((time-prior)/1000)
      prior=time
      for(let i=0;i<steps;i++){
        room.tick(time)
        if(room.sim.tickNumber%2===0||room.sim.finished)room.broadcast(time)
        if(room.sim.finished)break
      }
    },8)
  }
  lost(id){
    const time=now()
    this.health.lost(id,time)
    this.returning.delete(id)
    this.backups.interrupted(id,time)
    if(this.room){
      this.room.leave(id,this.departed.has(id),time)
      this.updateWaiting(time)
    }
    else if(id===this.leader&&this.latest)this.interrupt()
  }
  interrupt(){
    if(this.closed||this.deadline)return
    this.deadline=now()+REJOIN_SECONDS*1000
    this.advertised=0
    this.active=false
    if(this.latest)this.events.interrupted()
  }
  claim(id,term){
    if(!Number.isSafeInteger(term)||term<this.term)return
    if(this.mesh.ws?.readyState===1&&this.directory?.term===term&&
       this.directory.leader!==id&&this.mesh.roster.has(this.directory.leader))return
    const h=this.latest?.handover
    if(h&&rank(h,id)<0&&!(this.rejoining&&this.leader===id))return
    if(term===this.term&&id!==this.leader){
      const order=this.termOrder
      if(!order||!order.includes(id)||order.indexOf(id)>=order.indexOf(this.leader))return
    }
    if(id!==this.leader||term!==this.term){
      const previous=this.leader
      if(term>this.term&&h)this.termOrder=this.priority(h)
      this.hint=null
      this.election=null
      this.terminal=null
      if(this.latest)this.interrupt()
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
      // A backup reply also endorses the successor. Two peers with a
      // broken link between them must not both count the same witness.
      if(!Number.isSafeInteger(m.frame)||this.active||this.electorate().candidate!==id)return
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
      this.learn(f.handover.plan)
    }
    vote.after.set(id,m.after)
    vote.pending.delete(id)
    if(!vote.pending.size)this.check()
  }
  electorate(){
    const order=this.priority(this.latest.handover)
    // Loss of a single channel is not proof the other endpoint is gone.
    // While the directory is reachable, use the same roster on every
    // browser. Otherwise require replies from a majority of the remaining
    // seats of the last shared snapshot before advancing a new Match.
    const listed=this.mesh.ws?.readyState===1&&this.mesh.roster.has(this.id)&&!!this.directory
    const eligible=order.filter(key=>!this.departed.has(key)&&
      (key!==this.leader||this.rejoining&&key===this.id))
    // On a directory restart a live RTC peer may not have reopened its
    // socket yet. Do not shrink the electorate to the first arrival.
    const voters=listed?eligible.filter(key=>this.mesh.roster.has(key)||this.mesh.has(key)):eligible
    const online=voters.filter(key=>key===this.id||this.mesh.has(key))
    const preferred=listed&&this.directory.leader
    if(listed&&(this.directory.term>this.term||
        preferred===this.leader&&preferred!==this.id&&this.mesh.roster.has(preferred)))return {}
    const candidate=preferred&&voters.includes(preferred)?preferred:
      (listed?voters:online).find(key=>!this.returning.has(key))
    return {order,listed,voters,online,candidate}
  }
  elect(){
    const h=this.latest.handover
    const time=now()
    // The last broadcast carrying a new order may only have reached one
    // peer. Share that order before settling on a successor, even offline.
    if(h.plan&&time-this.advertised>=600){
      this.advertised=time
      for(const id of this.mesh.links.keys())if(id!==this.leader)
        this.mesh.send(id,{type:'succession',term:this.term,leader:this.leader,plan:h.plan,frame:this.latest.frame})
    }
    const {order,listed,voters,online,candidate}=this.electorate()
    if(candidate!==this.id){
      this.election=null
      return
    }
    const vote=this.election??={best:this.latest,recent:this.recent,started:time,
      after:new Map([[this.id,h.eventSeq]]),pending:new Set()}
    const ask=(listed?voters:online).slice()
    if(this.vacant?.cached&&this.mesh.has(this.vacant.id))ask.push(this.vacant.id)
    vote.pending=new Set(ask.filter(id=>!vote.after.has(id)))
    const required=Math.floor(voters.length/2)+1
    const acknowledged=online.filter(key=>vote.after.has(key)).length
    const repairing=listed&&online.length<voters.length&&time-vote.started<10000
    if(acknowledged<required||repairing||vote.pending.size&&time-vote.started<backupWait){
      if(!vote.sent||time-vote.sent>=600){
        vote.sent=time
        for(const id of vote.pending){
          if(!this.mesh.has(id)){this.mesh.dial?.(id);continue}
          this.mesh.send(id,{type:'recover',term:this.term,leader:this.leader,frame:vote.best.frame})
        }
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
    this.termOrder=order
    this.hint=null
    this.backups.plan=null
    this.vacant=null
    this.leader=this.id
    this.term++
    this.mesh.declare(this.term)
    for(const key of this.mesh.links.keys())this.mesh.send(key,{type:'leader',term:this.term})
    if(room.waiting){
      // A newer backup may contain more recent remaining time at the
      // same frozen tick. Keep the deadline already observed locally.
      room.waitUntil=this.waitUntil??room.waitUntil
      this.updateWaiting(time)
    }else this.startClock()
  }
  check(){
    if(this.closed)return
    const time=now()
    if(this.room?.waiting&&(time>=this.room.waitUntil||time>=this.nextRoster))this.updateWaiting(time)
    if(!this.played)this.showWaiting(time)
    if(this.timer&&this.active&&this.played&&this.latest&&time>=this.health.next)this.survey(time)
    if(!this.latest&&time-this.started>18000)return this.fail(this.id?
      '无法与判定玩家直连。请双方尝试支持 UDP 或 IPv6 的网络，本战局不使用中转。':'中心服务连接超时，请检查网络后重试')
    if(!this.room&&this.active&&time-this.lastFrame>5000){
      const old=this.mesh.links.get(this.leader)
      if(old)this.mesh.remove(this.leader,old.key)
      this.interrupt()
    }
    if(!this.deadline||this.room)return
    const left=Math.ceil((this.deadline-time)/1000)
    if(left<=0)return this.fail('连接未恢复，已返回大厅')
    if(this.latest)this.events.countdown(left)
    if(this.mesh.suspended)return
    if(this.terminal&&(!this.mesh.has(this.leader)||this.departed.has(this.leader)||this.vacant))
      return this.frame(this.terminal)
    // Immediately after "online" both the roster and the mesh can be
    // empty. A returning reserve must never elect itself from its stale
    // copy during that gap. Wait for the new referee's first frame.
    if(this.rejoining){
      const roster=this.mesh.roster
      if(time-this.wokeAt>backupWait&&this.mesh.ws?.readyState===1&&
         roster.size===1&&roster.has(this.id)&&!this.mesh.links.size)this.elect()
      return
    }
    if(this.leader===this.id)return
    if(this.vacant?.id===this.leader){
      if(this.mesh.has(this.leader)||time-this.lastFrame>350)this.elect()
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
    this.mesh.close(this.latest?.finished&&this.room?'done':quit||!this.latest?'exit':null,!!this.latest?.finished)
    this.room?.dispose()
    this.room=this.latest=this.shownFrame=null
    this.election=null
    this.terminal=null
    this.recent=[]
    this.departed.clear()
    this.events.socket(null)
  }
}
