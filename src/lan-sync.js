import {STEP} from './match.js'
import {inCabin,interpolateLifts} from './lifts.js'
import {getMap} from './maps.js'
import {current} from './gear.js'
import {RESPAWN,SPAWN_PROTECTION} from './rules.js'
import {flightPosition,pulsePosition,SMOKE_SECONDS,EXPLOSION_SECONDS} from './utility.js'
import {maxPoseSpan,positionAt,blindAt} from './throw-pose.js'

const mix=(a,b,t)=>a+(b-a)*t
const blastTimeout=e=>EXPLOSION_SECONDS[e.weapon]+.35

function adjacent(a,b,t,span,samples){
  const offset=Math.min(span-1,Math.floor(span*t+1e-9))
  const age=span-offset
  return {left:offset===0?a:(samples[age-1]??b),right:age===1?b:(samples[age-2]??b),
    f:Math.max(0,span*t-offset)}
}
function movement(a,b,t,span,samples){
  if(!(samples?.length>=span-1))return positionAt(a,b,t)
  const {left,right,f}=adjacent(a,b,t,span,samples)
  return {...positionAt(left,right,f),vy:mix(left.vy,right.vy,f),grounded:left.grounded,moving:left.moving}
}

// A body is transported until the exact respawn tick. During the last
// interval the newer packet can already describe a different life, so
// use the cabin in the frame which supplied this particular fall.
function carriedFall(p,source,lifts){
  if(!p.fall||!lifts||!source.lifts)return p
  const shafts=getMap(source.mapId).shafts
  const i=shafts?.findIndex((s,i)=>inCabin(s,source.lifts[i],p))
  if(!(i>=0))return p
  const dy=lifts[i].y-source.lifts[i].y
  return dy?{...p,y:p.y+dy,fall:{...p.fall,floor:p.fall.floor+dy}}:p
}

// Rebuild the shooter's totals from confirmed hits within this interval.
// A packet may include hits on several targets or the shooter's own fall.
function hitStats(players,a,e,pending,seen){
  const p=players[e.id],source=a.players[e.id]
  if(!p||!source||p.seat!==e.seat||p.life!==e.life||source.seat!==e.seat||source.life!==e.life)return
  const prev=seen.has(e.id)?p:source
  seen.add(e.id)
  const kill=!pending&&e.kill
  const streak=p.hp<=0?0:pending?prev.streak:e.streak
  players[e.id]={...p,damage:prev.damage+(pending?0:e.amount),kills:prev.kills+Number(kill),
    critical:prev.critical+Number(kill&&e.critical),bonusPoints:prev.bonusPoints+(pending?0:e.bonus),
    streak,bestStreak:Math.max(prev.bestStreak,kill?e.streak:0),roundBest:Math.max(prev.roundBest,kill?e.streak:0)}
}

function playerPose(a,b,t,tick,lag,elapsed,span,samples,motion){
  // Never blend two people sharing a slot, two lives, a teleport or a fall.
  if(!a||a.seat!==b.seat)return b
  if(a.life!==b.life){
    if(a.hp>0||b.hp<=0||!b.spawnTick)return b
    if(tick<b.spawnTick)return {...a,spawnIn:(b.spawnTick-tick)*STEP}
    // Only interpolate movement within the new life, even when a bot
    // starts walking on the very next step after a random respawn.
    const since=tick-b.spawnTick
    span=Math.round(since+lag/STEP)
    if(!span||!b.spawnOrigin)return b
    t=since/span
    elapsed=since*STEP
    a={...b,...b.spawnOrigin,...samples?.[span-1],vy:0,grounded:true,moving:0,shield:SPAWN_PROTECTION}
  }
  if(a.hp<=0&&b.hp<=0)return {...b,spawnIn:mix(a.spawnIn,b.spawnIn,t)}
  if(a.hp>0&&b.hp<=0&&b.fall?.tick!==undefined){
    if(tick<b.fall.tick)return motion?{...a,...movement(a,b,t,span,motion)}:a
    return {...b,spawnIn:Math.min(RESPAWN,b.spawnIn+lag)}
  }
  if(a.hp<=0||b.hp<=0||Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>2)return b
  // Human yaw accumulates without wrapping. Interpolate adjacent simulation
  // samples, preserving both a reversal and a fast turn past half a circle.
  const recorded=samples?.length>=span-1&&a.slot===b.slot&&a.inventoryVersion===b.inventoryVersion
  const {left,right,f}=recorded?adjacent(a,b,t,span,samples):{left:a,right:b,f:t}
  const turn=right.yaw-left.yaw
  const pose={...b,...movement(a,b,t,span,motion),yaw:left.yaw+(recorded?turn:Math.atan2(Math.sin(turn),Math.cos(turn)))*f,
    pitch:mix(left.pitch,right.pitch,f),aim:recorded?left.aim:b.aim,
    recoilX:mix(left.recoilX,right.recoilX,f),recoilY:mix(left.recoilY,right.recoilY,f)}
  if(a.shield>0&&Math.abs(b.shield-Math.max(0,a.shield-span*STEP))<1e-8)
    pose.shield=a.shield>elapsed+1e-9?a.shield-elapsed:0
  // Align both views and the magazine counter with the actual reload
  // interval, even when a broadcast straddles its start or completion.
  if(b.reload>0){
    const duration=current(b).load
    pose.reload=b.reload+lag>duration+1e-9?0:Math.min(duration,b.reload+lag)
  }else if(a.reload>elapsed+1e-9&&a.slot===b.slot&&a.inventoryVersion===b.inventoryVersion){
    pose.reload=a.reload-elapsed
    pose.ammo=a.ammo
    pose.reserve=a.reserve
  }
  return pose
}

function flightPose(a,b,t,lag){
  if(!b.trail)return b
  const age=Math.max(a?.age??0,b.age-lag)
  const pos=flightPosition(b.trail,age)
  if(!pos)return b
  // The trail includes the turning point. Interpolating the two network
  // endpoints directly would cut across it and show a bounce too early.
  const before=b.lastBounce?.age>age?a:b
  const rotation=b.rotation.map((n,i)=>mix(a?.rotation[i]??n,n,t))
  const scale=Math.hypot(...rotation)||1
  return {...b,...pos,age,lastBounce:before?.lastBounce,bounces:before?.bounces??0,
    rotation:rotation.map(v=>v/scale)}
}

// Sample the last part of a flight until the exact host step of its burst.
// This also keeps a pulse and its shock wave from appearing simultaneously.
function effectsAt(a,b,tick,t,lag){
  const started=e=>e.tick===undefined||e.tick<=tick
  const aged=e=>({...e,age:Math.max(0,e.age-lag)})
  const projectiles=b.projectiles.filter(started).map(p=>flightPose(a.projectiles.find(q=>q.id===p.id),p,t,lag))
  const pulses=b.pulses.filter(started).map(p=>{
    const age=Math.max(0,p.age-lag)
    return {...p,...pulsePosition(p,age),age}
  })
  const explosions=[]
  for(const e of b.explosions){
    if(started(e)){explosions.push(aged(e));continue}
    const elapsed=(tick-a.tick)*STEP
    if(e.kind==='orb'){
      const p=a.pulses.find(p=>p.id===e.id)
      if(!p)continue
      const age=Math.min(p.travel,p.age+elapsed)
      pulses.push({...p,...pulsePosition(p,age),age})
    }else{
      const p=a.projectiles.find(p=>p.id===e.id)
      if(!p)continue
      const trail=p.trail.slice(),turn=e.contact?.age>p.age?e.contact:null
      if(e.endTrail){
        for(const sample of e.endTrail)if(sample.age>p.age)trail.push(sample)
      }else if(turn&&turn.age<e.endAge)trail.push(turn)
      trail.push({x:e.x,y:e.y,z:e.z,age:e.endAge,rolling:e.endRolling})
      const end={...p,age:e.endAge,trail,rotation:e.endRotation??p.rotation,
        lastBounce:turn??p.lastBounce,bounces:p.bounces+Number(!!turn)}
      const fraction=Math.min(1,elapsed/(e.endAge-p.age))
      projectiles.push(flightPose(p,end,fraction,Math.max(0,e.endAge-p.age-elapsed)))
    }
  }
  const clouds=b.clouds.filter(started).map(aged)
  // The latest packet can already be clear while the displayed time is
  // still just before expiry. Retain the tail until its actual last tick.
  for(const cloud of a.clouds){
    if(b.clouds.some(c=>c.id===cloud.id))continue
    const age=cloud.age+(tick-a.tick)*STEP
    if(age<SMOKE_SECONDS-1e-8)clouds.push({...cloud,age})
  }
  return {projectiles,pulses,explosions,clouds}
}

// Network state remains authoritative for input and inventories. Only the
// presentation copy is sampled, at most one broadcast interval behind.
export class RoomTimeline{
  reset(){
    this.previous=this.latest=null
    this.hits=[]
    this.unseen=new Map()
    this.lastTick=this.lastSeq=0
  }
  constructor(){this.reset()}
  accept(state,now){
    if(!Number.isSafeInteger(state.frame))return true
    const p=this.latest
    if(p&&(state.frame<=p.frame||state.tick<p.tick||state.round<p.round))return false
    if(state.round!==p?.round||state.intermission||state.finished)this.unseen.clear()
    // A paused client still receives packets. Bound the visual backlog even
    // if no frame is sampled until the player returns to the match.
    for(const [id,{e,start}] of this.unseen){
      if(start===undefined?(state.tick-e.tick)*STEP>blastTimeout(e):now-start>=180)this.unseen.delete(id)
    }
    const span=p&&state.tick-p.tick
    this.previous=p&&span>0&&span<=maxPoseSpan&&state.round===p.round&&!state.finished&&
      !p.intermission&&!state.intermission&&now-this.arrived<180?p:null
    this.arrived=now
    this.latest=state
    if(!this.previous)this.lastTick=state.tick
    state.events=state.events.filter(e=>{
      if(!Number.isSafeInteger(e.seq))return true
      if(e.seq<=this.lastSeq)return false
      this.lastSeq=e.seq
      return true
    })
    // Game event playback empties state.events before the next render.
    this.hits=this.previous?state.events.filter(e=>e.type==='hit'&&e.tick>p.tick):[]
    for(const e of state.events){
      if(e.type!=='effect'||!Object.hasOwn(EXPLOSION_SECONDS,e.weapon)||state.intermission||state.finished||
          !Number.isSafeInteger(e.projectile)||!Number.isSafeInteger(e.tick)||(state.tick-e.tick)*STEP>blastTimeout(e))continue
      this.unseen.set(e.projectile,{e,received:now})
    }
    return true
  }
  sample(now){
    const shown=this.interpolate(now)
    if(!shown||!this.unseen.size)return shown
    let explosions=shown.explosions
    for(const [id,entry] of this.unseen){
      const {e,received}=entry
      if(shown.tick<e.tick)continue
      const duration=EXPLOSION_SECONDS[e.weapon]
      const active=shown.explosions.find(b=>b.id===id)
      if(entry.start===undefined){
        // Usually the authoritative frame already contains the blast.
        // Remember its first presentation so it cannot be shown twice.
        if(active&&active.age<duration-.08){
          this.unseen.delete(id)
          continue
        }
        // Multiple room packets may arrive between renders, skipping the
        // entire effect. Allow a short visual tail for recent events only.
        if(now-received>blastTimeout(e)*1000){
          this.unseen.delete(id)
          continue
        }
        entry.start=now
      }
      const progress=(now-entry.start)/180
      if(progress>=1){this.unseen.delete(id);continue}
      const age=duration*(.12+.88*progress)
      const blast={id,kind:e.weapon,x:e.x,y:e.y,z:e.z,owner:e.id,seat:e.seat,life:e.life,tick:e.tick,age}
      explosions=explosions.filter(b=>b.id!==id)
      explosions.push(blast)
    }
    if(explosions===shown.explosions)return shown
    return {...shown,explosions,bursts:explosions.filter(b=>b.kind==='flash')}
  }
  interpolate(now){
    const a=this.previous,b=this.latest
    if(!a)return b
    const span=b.tick-a.tick
    const elapsed=Math.max(0,now-this.arrived)/(1000*STEP)
    // A clock value like 7.999999999999999 represents tick 8. Use one
    // boundary for movement, the visual burst, health and hit feedback.
    const raw=b.tick-2+elapsed,nearest=Math.round(raw)
    const tick=this.lastTick=Math.max(a.tick,this.lastTick,Math.min(b.tick,Math.abs(raw-nearest)<1e-9?nearest:raw))
    if(tick===b.tick)return b
    const t=(tick-a.tick)/span,lag=(b.tick-tick)*STEP
    const effects=effectsAt(a,b,tick,t,lag)
    let lifts=b.lifts
    if(a.lifts&&b.lifts){
      const {left,right,f}=b.liftSamples?.length>=span-1?
        adjacent(a.lifts,b.lifts,t,span,b.liftSamples):{left:a.lifts,right:b.lifts,f:t}
      lifts=interpolateLifts(left,right,f)
    }
    const pendingFlash=b.explosions.some(e=>e.kind==='flash'&&e.tick>tick)
    const players=b.players.map((p,i)=>{
      const old=a.players[i],pose=playerPose(old,p,t,tick,lag,(tick-a.tick)*STEP,span,b.aimSamples?.[i],b.motionSamples?.[i])
      if(pose.hp<=0)return carriedFall(pose,pose.life===p.life?b:a,lifts)
      if(!old||old.seat!==p.seat||old.life!==p.life||old.hp<=0||p.hp<=0||!(old.blind||p.blind))return pose
      // A burst or its expiry may occur halfway between two packets.
      // Count time from the active side instead of stretching it to fill
      // the packet interval, or applying a future flash too soon.
      return {...pose,blind:blindAt(old,p,(tick-a.tick)*STEP,lag,pendingFlash)}
    })
    let score=b.score
    // Sample combat results at the same instant as the impact. Living
    // poses start with the new snapshot. Just before a fall, playerPose
    // instead starts with the old snapshot, so apply earlier hits forward.
    const shooters=this.hits.length?new Set():null
    for(const e of this.hits){
      const pending=e.tick>tick
      hitStats(players,a,e,pending,shooters)
      const victim=players[e.to]
      if(!victim||victim.life!==e.toLife||victim.seat!==e.toSeat)continue
      if(pending){
        if(score===b.score)score=b.score.slice()
        score[victim.team]+=e.points
      }
      const beforeFall=b.players[e.to].hp<=0&&victim.hp>0
      if(pending!==beforeFall){
        const sign=pending?1:-1
        players[e.to]={...victim,hp:victim.hp+sign*e.amount,armor:victim.armor+sign*e.absorbed}
      }
    }
    // The throw validator must use the same two positions as the guide.
    const poseFrom=b.motionSamples?Math.floor(tick):a.tick,poseTo=b.motionSamples?Math.ceil(tick):b.tick
    return {...b,...effects,tick,poseFrom,poseTo,players,score,lifts,bursts:effects.explosions.filter(e=>e.kind==='flash')}
  }
}
