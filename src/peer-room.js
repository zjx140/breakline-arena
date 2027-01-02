import {Match,STEP,inputFor,validRecoveryTimer} from './match.js'
import {getMap} from './maps.js'
import {validLifts} from './lifts.js'
import {RoomFeed} from './room-feed.js'
import {validPlan} from './referee.js'
import {RoundBook,quote,teamIncome} from './economy.js'
import {validBreak} from './rounds.js'
import {REJOIN_SECONDS,ROOM_WAIT_MS,TEAM_POINTS} from './rules.js'

// The elected browser owns the only advancing Match. Other browsers
// retain the latest handover in RAM without running a second simulation.
export class PeerRoom{
  feed=new RoomFeed()
  members=new Map()
  books=new Map()
  cursors=new Map()
  revision=''
  constructor(sim,transport){
    this.sim=sim
    this.transport=transport
  }
  static create(settings,transport,waitUntil){
    const room=new PeerRoom(Match.fromSettings(settings),transport)
    room.waitUntil=waitUntil
    return room
  }
  get waiting(){return this.waitUntil!==undefined}
  start(){
    if(!this.waiting||!this.cursors.size)return false
    // No receipt for someone who disconnected before the first spawn.
    for(const [key,m] of this.members)if(m.until||!this.cursors.has(key))this.leave(key,true,0)
    this.waitUntil=undefined
    this.revision=''
    return true
  }
  static compatible(frame,prior,source,receiver,finished=false){
    const h=frame?.handover
    if(!h||frame.finished!==finished||frame.mapId!==prior.mapId||frame.roundCount!==prior.roundCount||
        !validLifts(getMap(prior.mapId),frame.lifts)||
        !Number.isSafeInteger(frame.frame)||frame.frame<=prior.frame||
        !Number.isSafeInteger(frame.tick)||
        !Number.isSafeInteger(frame.round)||frame.round<prior.round||frame.round>frame.roundCount||
        ![frame.players,frame.rounds,frame.score,frame.events,frame.loot,frame.stations,frame.projectiles,
          frame.pulses,frame.clouds,frame.explosions,h.books,h.members,h.reports].every(Array.isArray)||
        frame.players.length!==10||h.members.length>10||!validBreak(frame)||!validRecoveryTimer(h.recoveryIn)||
        frame.players.some((p,i)=>p?.id!==i||p.team!==Number(i>=5)||!Array.isArray(p.ammo))||
        h.books.some(b=>!Array.isArray(b)||!Array.isArray(b[1]?.receipts))||
        h.members.some(m=>!Array.isArray(m)||!frame.players[m[1]]||!h.books.some(b=>b[0]===m[0]))||
        frame.readyIds?.some(id=>!h.members.some(([,slot,held])=>slot===id&&!held)))return false
    if(prior.intermission&&frame.round===prior.round&&(!frame.intermission||
      frame.intermission>prior.intermission||(frame.breakIntro??0)>(prior.breakIntro??0)))return false
    // A final kill can also produce the odd tick between two broadcasts.
    const extra=2*(frame.frame-prior.frame)-(frame.tick-prior.tick)
    if(prior.handover.waitMs!==undefined){
      // Roster changes during assembly produce frames at tick zero.
      if(frame.tick<0||extra<0||!finished&&frame.tick%2!==0)return false
      if(h.waitMs!==undefined&&(finished||frame.tick!==0||frame.round!==1||
        !Number.isSafeInteger(h.waitMs)||h.waitMs<0||h.waitMs>prior.handover.waitMs))return false
    }else if(h.waitMs!==undefined||extra!==0&&!(finished&&extra===1))return false
    if(h.plan&&!validPlan(h.plan,frame.frame,h.members))return false
    if(finished){
      const last=h.reports.at(-1)
      if(frame.round!==frame.roundCount||frame.rounds.length!==frame.round||h.reports.length!==frame.round||
        last?.round!==frame.round||last?.players?.length!==10||frame.score.length!==2||
        frame.score.some((n,i)=>!Number.isInteger(n)||n<0||n>TEAM_POINTS||n!==last.score?.[i]||
          n!==frame.rounds.at(-1)?.score?.[i])||teamIncome(frame.score).some((n,i)=>n!==last.income?.[i]))return false
    }else if(!Number.isSafeInteger(h.eventSeq)||h.eventSeq<prior.handover.eventSeq||
      ![h.loadouts,h.opening,h.waiting].every(Array.isArray)||h.loadouts.length!==10)return false
    return [source,receiver].every(id=>h.members.some(([key,,hold])=>key===id&&!hold))
  }
  static resume(frame,transport,now,sinceFrame=0){
    const h=frame.handover
    const sim=Match.restore({...frame,tickNumber:frame.tick,eventSeq:h.eventSeq,nextEffect:h.nextEffect,
      opening:h.opening,loadouts:h.loadouts,reports:h.reports,
      supplies:{loot:frame.loot,stations:frame.stations,waiting:h.waiting,nextId:h.nextId,recoveryIn:h.recoveryIn}})
    const room=new PeerRoom(sim,transport)
    if(h.waitMs!==undefined)room.waitUntil=now+Math.max(0,Math.min(ROOM_WAIT_MS,h.waitMs)-sinceFrame)
    room.feed.frame=frame.frame
    for(const [key,journal] of h.books)room.books.set(key,RoundBook.fromJournal(journal))
    for(const [key,id,remaining] of h.members){
      const p=sim.players[id]
      sim.books.set(id,room.books.get(key))
      if(remaining>0&&remaining<=sinceFrame){
        sim.leave(id)
        continue
      }
      const left=Math.max(0,remaining-sinceFrame)
      if(left)sim.handoff(p,Math.ceil(left/1000))
      room.members.set(key,{id,until:left?now+left:0})
    }
    return room
  }
  join(key,config,now,reservedSlot){
    this.expire(now)
    const sim=this.sim
    const member=this.members.get(key)
    if(!member&&config.returning)return {error:'原席位已释放，未另开对局'}
    if(sim.finished)return {error:'本场已结束'}
    if(member){
      if(member.until){
        sim.handoff(sim.players[member.id])
        member.until=0
      }
      this.attach(key,now)
      return {id:member.id,resumed:true}
    }
    if(!sim.players.some(p=>p.bot&&!p.takeover))return {error:'房间已满，掉线玩家的席位保留 60 秒'}
    const book=this.books.get(key)??new RoundBook(null)
    const cost=quote(config).total
    if(!book.selected&&config.affordable===false)return {funds:cost}
    const p=sim.join(config,book,reservedSlot)
    if(!p)return {error:'房间已满'}
    this.members.set(key,{id:p.id,until:0})
    this.books.set(key,book)
    this.attach(key,now)
    return {id:p.id,resumed:false}
  }
  attach(key,now){
    const peer=this.feed.subscribe(this.sim)
    peer.lastInput=now
    this.cursors.set(key,peer)
    this.revision=''
  }
  leave(key,explicit,now){
    const member=this.members.get(key)
    if(!member)return
    this.cursors.delete(key)
    if(explicit){
      this.sim.leave(member.id)
      this.members.delete(key)
      if(this.waiting)this.books.delete(key)
    }else if(!member.until){
      member.until=now+REJOIN_SECONDS*1000
      this.sim.handoff(this.sim.players[member.id],REJOIN_SECONDS)
    }
    this.revision=''
  }
  expire(now){
    for(const [key,{id,until}] of this.members){
      if(!until)continue
      if(until<=now)this.leave(key,true,now)
      else this.sim.players[id].takeover=Math.ceil((until-now)/1000)
    }
  }
  command(key,msg,now){
    const sim=this.sim,cursor=this.cursors.get(key)
    if(this.waiting||!cursor||sim.finished||!msg||typeof msg!=='object')return
    const {id}=this.members.get(key),p=sim.players[id]
    if(msg.type==='gear'){
      const result=sim.planGear(id,msg)
      if(msg.order===undefined)return
      return {type:'gearResult',order:msg.order,error:result.error,cost:result.cost}
    }
    if(msg.round!==undefined&&msg.round!==sim.round)return
    if(msg.type==='roundReady'){
      sim.setReady(id,msg)
      return
    }
    if(msg.type==='shop')sim.shop(id,msg)
    if(msg.type==='interact'){
      const message=sim.interact(id,msg)
      if(message)return {type:'inventory',message,life:p.life}
    }
    if(msg.type!=='input'||sim.intermission||p.hp<=0||msg.life!==p.life||
        (msg.version??0)!==p.inventoryVersion)return
    const input=inputFor(p,msg),prior=sim.inputs[id]
    if(prior&&cursor.inputTick===sim.tickNumber){
      input.jump||=prior.jump
      input.reload||=prior.reload
    }
    sim.inputs[id]=input
    cursor.inputTick=sim.tickNumber
    cursor.lastInput=now
  }
  tick(now){
    this.expire(now)
    if(this.waiting||!this.cursors.size||this.sim.finished)return
    for(const [key,cursor] of this.cursors){
      if(now-cursor.lastInput>400)delete this.sim.inputs[this.members.get(key).id]
    }
    this.sim.tick(STEP)
  }
  // The frame already contains the players, supplies, effect trajectories
  // and timers. Send only the missing simulation fields for a handover.
  broadcast(now){
    const {sim,transport,feed}=this
    const revision=[sim.round,...Array.from(this.books.values(),b=>b.revision)].join('/')
    const refresh=this.revision!==revision||[...this.cursors.values()].some(c=>!c.frame||c.frame!==feed.state?.frame)
    if(!refresh&&feed.skipUnchangedBreak(sim))return
    // Freeze who earned this round before any late join or seat reuse.
    // Only ephemeral game routes and already-applied purchases travel.
    const report=sim.reports.at(-1)
    if(report&&!report.payees){
      report.payees=[]
      for(const [route,{id}] of this.members){
        const rows=this.books.get(route).receipts
        const row=rows.at(-1)
        if(!row||row.round!==report.round||row.absent)continue
        // Rejoining a later round brings forward only outstanding purchases.
        let start=rows.length-1
        while(start>0&&rows[start-1].absent)start--
        report.payees.push({route,id,orders:rows.slice(start).flatMap(r=>r.orders??[])})
      }
    }
    feed.capture(sim)
    const frame=feed.state
    const boundary=sim.finished||!!sim.intermission
    const h=frame.handover={
      members:Array.from(this.members,([key,m])=>[key,m.id,Math.max(0,m.until-now)])
    }
    if(this.waiting){
      h.waitMs=Math.max(0,Math.ceil(this.waitUntil-now))
      if(this.gate)h.gate=this.gate
    }
    if(transport.standbys)h.plan=transport.standbys(h.members,frame.frame,now)
    // Stable loadouts and settled scorecards can dwarf the live packet in
    // a long series. Refresh them on changes, new links and skipped frames.
    const keyframe=sim.intermission?frame.frame>=(this.nextBreakFull??0):frame.frame%60===0
    if(refresh||sim.finished||keyframe){
      this.revision=revision
      if(sim.intermission)this.nextBreakFull=frame.frame+300
      h.books=Array.from(this.books,([key,b])=>[key,{...b.snapshot(),pending:b.pending}])
      h.reports=sim.reports
    }
    if(!sim.finished){
      const saved=sim.checkpoint()
      Object.assign(h,{eventSeq:sim.eventSeq,nextEffect:sim.nextEffect,nextId:sim.supplies.nextId,recoveryIn:sim.supplies.recoveryIn,
        waiting:sim.supplies.waiting,loadouts:saved.loadouts})
      if(h.books)h.opening=sim.opening
    }
    if(boundary)feed.history.length=0
    for(const [key,cursor] of this.cursors){
      const value=feed.packet(cursor,transport.buffered(key))
      if(value)transport.deliver(key,value)
    }
  }
  resync(key){
    const cursor=this.cursors.get(key)
    if(cursor)cursor.frame=0
  }
  dispose(){
    this.cursors.clear()
    this.members.clear()
    this.books.clear()
    this.sim=this.feed=this.transport=null
  }
}
