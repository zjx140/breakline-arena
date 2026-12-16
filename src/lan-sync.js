import {STEP} from './match.js'
import {flightPosition,pulsePosition} from './utility.js'

const mix=(a,b,t)=>a+(b-a)*t
const position=(a,b,t)=>({x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),z:mix(a.z,b.z,t)})

function playerPose(a,b,t){
  // Never blend two people sharing a slot, two lives, a teleport or a fall.
  if(!a||a.seat!==b.seat||a.life!==b.life)return b
  if(a.hp<=0&&b.hp<=0)return {...b,spawnIn:mix(a.spawnIn,b.spawnIn,t)}
  if(a.hp<=0||b.hp<=0||Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>2)return b
  const turn=b.yaw-a.yaw
  return {...b,...position(a,b,t),yaw:a.yaw+Math.atan2(Math.sin(turn),Math.cos(turn))*t,
    pitch:mix(a.pitch,b.pitch,t),recoilX:mix(a.recoilX,b.recoilX,t),recoilY:mix(a.recoilY,b.recoilY,t)}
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
      if(turn&&turn.age<e.endAge)trail.push(turn)
      trail.push({x:e.x,y:e.y,z:e.z,age:e.endAge})
      const end={...p,age:e.endAge,trail,lastBounce:turn??p.lastBounce,bounces:p.bounces+Number(!!turn)}
      projectiles.push(flightPose(p,end,t,Math.max(0,e.endAge-p.age-elapsed)))
    }
  }
  return {projectiles,pulses,explosions,clouds:b.clouds.filter(started).map(aged)}
}

// Network state remains authoritative for input and inventories. Only the
// presentation copy is sampled, at most one broadcast interval behind.
export class RoomTimeline{
  reset(){
    this.previous=this.latest=null
    this.lastTick=this.lastSeq=0
  }
  constructor(){this.reset()}
  accept(state,now){
    if(!Number.isSafeInteger(state.frame))return true
    const p=this.latest
    if(p&&(state.frame<=p.frame||state.tick<p.tick||state.round<p.round))return false
    const span=p&&state.tick-p.tick
    this.previous=p&&span>0&&span<=4&&state.round===p.round&&!state.finished&&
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
    return true
  }
  sample(now){
    const a=this.previous,b=this.latest
    if(!a)return b
    const span=b.tick-a.tick
    const elapsed=Math.max(0,now-this.arrived)/(1000*STEP)
    const tick=this.lastTick=Math.max(a.tick,this.lastTick,Math.min(b.tick,b.tick-2+elapsed))
    if(tick===b.tick)return b
    const t=(tick-a.tick)/span,lag=(b.tick-tick)*STEP
    const effects=effectsAt(a,b,tick,t,lag)
    const pendingFlash=b.explosions.some(e=>e.kind==='flash'&&e.tick>tick)
    const players=b.players.map((p,i)=>{
      const old=a.players[i],pose=playerPose(old,p,t)
      if(pendingFlash&&old?.seat===p.seat&&old.life===p.life&&p.blind>old.blind)return {...pose,blind:old.blind}
      return pose
    })
    return {...b,...effects,tick,players,bursts:effects.explosions.filter(e=>e.kind==='flash')}
  }
}
