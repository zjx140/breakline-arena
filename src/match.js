import {HALF_X,HALF_Z} from './level.js'
import {getMap} from './maps.js'
import {planFall} from './fall.js'
import {travel,ray,cover,clearView} from './terrain.js'
export {cover,clearView} from './terrain.js'
import {equipment, gearList, current, validateGear, nameOf, modsOf, modeOf, focusScale, recoilScale, cores, coreOf, damageOf, hasSlot, firstSlot, EMPTY_SLOT} from './gear.js'
import {Supplies,nearby} from './supplies.js'
import {launch,launchPulse,advanceEffects,finishPulses,fadeExplosions} from './utility.js'
import {reflectionPath} from './ricochet.js'
import {botInput} from './bots.js'
import {TEAM_POINTS,MAX_HP,armorFor,RESPAWN,resolveDamage,bonusSettings,streakBonus,STREAK_CAP,STREAK_START} from './rules.js'
import {roundCount,ROUND_SECONDS,INTERMISSION} from './rounds.js'

export const STEP=1/60, DURATION=ROUND_SECONDS
export const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))
const names=['极昼','Night Owl','雨燕','Vega','飞鱼','Kite','隼','Black Ice','赤潮','Ash']
const presets=['m4','mp9','sg','p90','scout','ak','aug','galil','ump','famas']
const botArmor=[3,2,4,1,5]
// Keep the chosen respawn loadout outside the replicated live inventory.
const loadouts=new WeakMap()
const spawnYaw=p=>p.team?Math.PI:0
const idle=p=>({x:0,z:0,yaw:p.yaw,pitch:p.pitch,slot:p.slot})
export function inputFor(p,data={}) {
  const number=(v,lo,hi,fallback=0)=>Number.isFinite(v)?clamp(v,lo,hi):fallback
  return {x:number(data.x,-1,1),z:number(data.z,-1,1),yaw:number(data.yaw,-1e6,1e6,p.yaw),
    pitch:number(data.pitch,-1.48,1.48,p.pitch),slot:Math.floor(number(data.slot,0,EMPTY_SLOT-1,p.slot)),
    press:Number.isSafeInteger(data.press)&&data.press>=0?data.press:undefined,
    single:data.single===true,fire:!!data.fire,jump:!!data.jump,aim:!!data.aim,reload:!!data.reload,walk:!!data.walk}
}
function spawn(p,place) {
  const gear=p.next?validateGear(p.next):loadouts.get(p)??validateGear(p)
  loadouts.set(p,gear)
  Object.assign(p,gear,{mods:gear.mods?{...gear.mods}:undefined,inventoryVersion:0,refillDelay:0})
  Object.assign(p,place,{next:null,hp:MAX_HP,armor:armorFor(p.armorTier).capacity,y:0,vy:0,yaw:spawnYaw(p),pitch:0,slot:0,reload:0,cooldown:0,heat:0,
    recoilX:0,recoilY:0,press:0,held:false,single:false,climbing:0,detach:0,
    blind:0,queuedThrow:false,shield:2,spawnIn:0,fall:null,aim:false,moving:0,streak:0,swap:0, grounded:true, life:(p.life||0)+1})
  p.ammo=gearList(p).map(k=>equipment[k].limited?0:equipment[k].clip)
  p.reserve=gearList(p).map(k=>equipment[k].reserve)
}
function actor(id,opts,level,seat=0) {
  const team=+(id>=5)
  const p={id,seat,team,bot:!opts,name:opts?nameOf(opts.name):names[id],kills:0,deaths:0,critical:0,damage:0,bestStreak:0,bonusPoints:0,
    ...validateGear(opts||{primary:presets[id],secondary:'glock',armorTier:botArmor[id%5]})}
  spawn(p,level.spawns[team][id%5])
  return p
}
export function move(p,i,dt,level) {
  const w=current(p)
  const speed=({blade:7.3,smg:6.35,heavy:4.7,sniper:5.15,pistol:6.5})[w.kind]||5.8
  const mobility=cores[coreOf(modsOf(p,w))].speed
  const mag=Math.hypot(i.x,i.z)
  const pace=armorFor(p.armorTier).speed/100
  const scale=pace*mobility*speed*(i.walk?.47:i.aim?.72:1)*dt/Math.max(1,mag)
  p.moving=Math.min(1,mag)*(i.walk?.47:1)
  travel(p,i,dt,scale,level,pace)
}
// Simplified regions in the avatar's local frame. Rotating the avatar rotates
// its side panels as well, so a glancing hit isn't classified by height alone.
const regions3D=[
  ['head',0,0,.21,.21,1.49,1.86],
  ['chest',0,0,.235,.195,1.10,1.49],
  ['core',0,0,.215,.185,.82,1.10],
  ['arms',-.305,-.045,.09,.17,.89,1.41],
  ['arms', .305,-.045,.09,.17,.89,1.41],
  ['legs',0,0,.235,.20,0,.82]
]
function intersectAvatar(q,x,y,z,dx,dy,dz,limit){
  const c=Math.cos(q.yaw),s=Math.sin(q.yaw),u=x-q.x,v=z-q.z
  const X=u*c-v*s, Z=u*s+v*c, DX=dx*c-dz*s||1e-10,DZ=dx*s+dz*c||1e-10
  let part
  for(const [id,cx,cz,w,d,lo,hi] of regions3D){
    const t=ray(X,y-q.y,Z,DX,dy,DZ,cx,cz,w,d,lo,hi)
    if(t<limit){part=id;limit=t}
  }
  return part&&{part,t:limit}
}
export function spreadFor(p,w=current(p)) {
  let spread=w.spread*(.45+p.heat+(!p.grounded?.85:p.moving*.53))
  if(p.aim)spread*=w.kind==='sniper'?.015:.54
  if(w.kind==='shotgun')spread=w.spread
  return spread*focusScale(modsOf(p,w),p.aim)
}
// Share the same aim offsets between the ray and the first-person camera.
export const aimedPitch=(p,pitch=p.pitch)=>clamp(pitch+p.recoilY,-1.54,1.54)
function spring(p,w,dt) {
  const decay=Math.exp(-w.returnRate*dt)
  p.recoilX*=decay;p.recoilY*=decay
  if(Math.abs(p.recoilX)<.00001)p.recoilX=0
  if(p.recoilY<.00001)p.recoilY=0
}
function impulse(p,w,mods) {
  if(!w.mode)return 1
  const gain=recoilScale(mods)*(p.aim?.8:1)
  const side=Math.sin((w.clip-p.ammo[p.slot])*2.17)
  p.recoilX=clamp(p.recoilX+side*w.drift*gain,-.03,.03)
  p.recoilY=Math.min(.11,p.recoilY+w.lift*gain)
  return Math.min(1.25,.30+w.lift*23)*gain
}
export class Match {
  static fromSettings({difficulty,mapId,bonusRule,roundCount}){
    return new Match([0,1,2].includes(difficulty)?difficulty:1,mapId,bonusRule,Math.random,roundCount)
  }
  constructor(difficulty=1,mapId='harbor',bonusRule,random=Math.random,count=1) {
    this.level=getMap(mapId)
    this.mapId=this.level.id
    this.bonusRule=bonusSettings(bonusRule)
    this.difficulty=difficulty
    this.roundCount=roundCount(count)
    this.rounds=[]
    this.finished=false
    this.nextEffect=1
    this.tickNumber=0
    this.eventSeq=0
    this.startRound(random)
  }
  startRound(random){
    this.round=this.rounds.length+1
    this.intermission=0
    this.time=DURATION
    this.score=[TEAM_POINTS,TEAM_POINTS]
    this.supplies=new Supplies(this.level,random)
    this.projectiles=[]
    this.pulses=[]
    this.clouds=[]
    this.explosions=[]
    this.events=[]
    this.inputs={}
    if(!this.players){
      this.players=Array.from({length:10},(_,id)=>actor(id,null,this.level))
    }else{
      // WebSocket seats and match-wide stats belong to the same actors.
      // A new life rejects delayed inputs and clears each bot's old plan.
      for(const p of this.players)spawn(p,this.level.spawns[p.team][p.id%5])
    }
  }
  join(opts) {
    const humans=t=>this.players.filter(p=>!p.bot&&p.team===t).length
    const team=+(humans(0)>humans(1))
    const vacancy=this.players.find(p=>p.bot&&p.team===team)
    if(!vacancy) return null
    const p=actor(vacancy.id,opts,this.level,vacancy.seat+1)
    delete this.inputs[p.id]
    this.players[p.id]=p
    return p
  }
  leave(id) {
    this.supplies.releaseLimited(this.players[id])
    this.players[id]=actor(id,null,this.level,this.players[id].seat+1)
    delete this.inputs[id]
  }
  get stations(){return this.supplies.stations}
  get loot(){return this.supplies.loot}
  // Older clients and match replays use bursts for flash blooms only.
  get bursts(){return this.explosions.filter(e=>e.kind==='flash')}
  emit(event){
    // A slot can pass between a bot and multiple humans within one round.
    // Capture the original occupant before the next network broadcast.
    const from=this.players[event.id]
    event.seq=++this.eventSeq
    event.tick=this.tickNumber
    event.seat??=from?.seat
    event.life??=from?.life
    if(event.type==='hit'){
      const to=this.players[event.to]
      event.toSeat=to?.seat
      event.toLife=to?.life
      if(event.kill){event.fromName=from?.name;event.toName=to?.name}
    }
    this.events.push(event)
  }
  interact(id,{action,target,life,version,slot}){
    const p=this.players[id]
    if(this.finished||this.intermission||!p||p.bot||p.hp<=0||life!==p.life)return ''
    if(version!==p.inventoryVersion)return '装备已变化，请重试'
    let message
    if(action==='drop'){
      if(slot!==p.slot)return '正在切换装备，请稍后再试'
      message=this.supplies.drop(p)
    }else if(action==='take'){
      message=this.supplies.take(p,target,slot)
    }else if(action==='refill'){
      message=this.supplies.refill(p,target)
    }else return ''
    if(version!==p.inventoryVersion)delete this.inputs[id]
    return message
  }
  snapshot() {
    const {players,time,score,finished,stations,loot,projectiles,pulses,clouds,bursts,explosions,round,roundCount,rounds,intermission}=this
    const restocks=this.supplies.waiting.map(({item,remaining})=>({id:item.id,zone:item.zone,source:item.source,remaining}))
    return {mapId:this.mapId,difficulty:this.difficulty,bonusRule:this.bonusRule,players,time,score,finished,round,roundCount,rounds:rounds.slice(),
      tick:this.tickNumber,intermission,stations,loot,restocks,projectiles,pulses,clouds,bursts,explosions,events:this.events.splice(0)}
  }
  tick(dt=STEP) {
    if(this.finished)return
    this.tickNumber++
    if(this.intermission){
      fadeExplosions(this.explosions,dt)
      if(this.intermission<=dt+1e-9)this.startRound(this.supplies.random)
      else this.intermission-=dt
      return
    }
    this.time=this.time<=dt+1e-9?0:this.time-dt
    this.supplies.advance(dt)
    advanceEffects(this,dt)
    for(const p of this.players) {
      if(p.hp<=0) {
        this.supplies.releaseLimited(p)
        if((p.spawnIn-=dt)<=0) {
          const places=this.level.spawns[p.team]
          const safety=pt=>Math.min(...this.players.filter(q=>q!==p&&q.hp>0).map(q=>Math.hypot(q.x-pt.x,q.z-pt.z)*(q.team===p.team?3:1)))+Math.random()*5
          const scores=places.map(safety)
          spawn(p,places[scores.indexOf(Math.max(...scores))])
          delete this.inputs[p.id]
        }
        continue
      }
      const i=p.bot?botInput(p,this.players,dt,this.difficulty,this.level,this.clouds):this.inputs[p.id]||idle(p)
      this.step(p,i,dt)
      if(this.score[1-p.team]===0)break
    }
    if(this.time===0||this.score.includes(0)){
      finishPulses(this)
      this.rounds.push({score:this.score.slice(),duration:Math.round((DURATION-this.time)*1000)/1000})
      this.finished=this.round===this.roundCount
      if(!this.finished){
        this.intermission=INTERMISSION
        this.inputs={}
      }
    }
  }
  step(p,i,dt) {
    p.refillDelay=p.refillDelay<=dt+1e-9?0:p.refillDelay-dt
    if(p.bot&&!p.refillDelay&&p.reserve[0]===0){
      const station=nearby(p,this.stations,this.level)
      if(station)this.supplies.refill(p,station.id)
    }
    p.yaw=i.yaw;p.pitch=i.pitch
    // Process each physical press once, even if several LAN updates arrive
    // during one simulation step. A held trigger never renews a single shot.
    const pressed=i.press===undefined ? i.fire&&!p.held : i.press>p.press
    if(i.press!==undefined&&pressed)p.press=i.press
    p.held=!!i.fire
    p.cooldown=Math.max(0,p.cooldown-dt)
    p.swap=Math.max(0,p.swap-dt)
    p.shield=Math.max(0,p.shield-dt)
    p.heat=Math.max(0,p.heat-2.35*dt)
    if(i.slot!==p.slot&&hasSlot(p,i.slot)) {
      p.queuedThrow=false
      p.slot=i.slot;p.reload=0;p.heat=0;p.swap=.22;p.recoilX=p.recoilY=0
    }
    const s=p.slot,w=current(p)
    spring(p,w,dt)
    p.single=modeOf(w,i.single)==='single'
    const trigger=pressed||(!p.single&&i.fire)
    p.aim=!!i.aim && !p.reload && s<2
    move(p,i,dt,this.level)
    if(s===EMPTY_SLOT)return
    if(w.limited){
      // Remember a short tap during the switch animation, even on touch.
      if(pressed)p.queuedThrow=true
      if(p.queuedThrow&&p.ammo[s]&&p.swap<=0&&p.cooldown<1e-6){
        p.queuedThrow=false
        p.ammo[s]=0
        p.shield=0
        launch(this,p,w.id)
        p.slot=firstSlot(p)
        p.swap=.32
        p.cooldown=w.delay
        p.inventoryVersion++
        delete this.inputs[p.id]
      }
      return
    }
    if(p.reload>0) {
      // Don't add a simulation tick for a floating-point remainder.
      p.reload=p.reload<=dt+1e-9?0:p.reload-dt
      if(!p.reload) {
        const n=Math.min(w.clip-p.ammo[s],p.reserve[s])
        p.ammo[s]+=n;p.reserve[s]-=n
      }
      return
    }
    if(p.swap>0) return
    if((i.reload||p.ammo[s]===0)&&p.reserve[s]>0&&p.ammo[s]<w.clip){
      p.reload=w.load;p.aim=false
      this.emit({type:'load',id:p.id})
    } else if(trigger&&p.cooldown<1e-6&&p.ammo[s]) {
      if(s!==2) p.ammo[s]--
      p.shield=0;p.cooldown=w.delay
      this.shoot(p,w)
      p.heat=Math.min(1,p.heat+.39)
      if(s===3){
        p.slot=firstSlot(p);p.swap=.35
        p.inventoryVersion++
        delete this.inputs[p.id]
      }
    }
  }
  shoot(p,w) {
    const x=p.x,y=p.y+1.58,z=p.z, blade=p.slot===2,orb=p.slot===3
    const mods=modsOf(p,w),spread=spreadFor(p,w)
    const unitDamage=damageOf(w,mods)
    const yaw=p.yaw+p.recoilX,pitch=aimedPitch(p)
    const damage=new Map()
    const paths=w.mode?[]:undefined
    let endpoint
    for(let k=0;k<w.pellets;k++) {
      const a=Math.random()*Math.PI*2, s=Math.sqrt(Math.random())*spread
      const h=yaw+Math.sin(a)*s,v=pitch+Math.cos(a)*s
      const dx=-Math.sin(h)*Math.cos(v)||1e-10,dy=Math.sin(v)||1e-10,dz=-Math.cos(h)*Math.cos(v)||1e-10
      const face=paths?{}:null
      const edge=Math.min(((dx>0?HALF_X:-HALF_X)-x)/dx,((dz>0?HALF_Z:-HALF_Z)-z)/dz)
      let dist=cover(x,y,z,dx,dy,dz,Math.min(blade?2.3:orb?18:75,edge),this.level,face)
      let victim=null,part
      for(const q of this.players) {
        if(q.team===p.team||q.hp<=0||q.shield>0)continue
        if(orb||blade){
          const r=blade?.56:.36
          const t=ray(x,y,z,dx,dy,dz,q.x,q.z,r,r,q.y,q.y+1.86)
          if(t<dist){dist=t;victim=q;part=w.kind}
        }else{
          const hit=intersectAvatar(q,x,y,z,dx,dy,dz,dist)
          if(hit){dist=hit.t;victim=q;part=hit.part}
        }
      }
      const point=[x+dx*dist,y+dy*dist,z+dz*dist]
      if(!k||victim)endpoint=point
      // Cosmetic paths are built only after the direct hit is resolved.
      // They do not test players and cannot add entries to the damage map.
      if(paths){
        const first={x:point[0],y:point[1],z:point[2]}
        paths.push(victim?[first]:reflectionPath(this.level,first,face,dx,dy,dz,dist,dist===edge))
      }
      if(orb){
        const [X,Y,Z]=point
        for(const q of this.players) {
          if(q.team===p.team||q.hp<=0||q.shield>0) continue
          const distance=Math.hypot(q.x-X,q.y+1-Y,q.z-Z)
          if(distance<5 && clearView(X-dx*.05,Y-dy*.05,Z-dz*.05,q.x,q.y+1,q.z,this.level))
            damage.set(q,{orb:Math.round(unitDamage-10*distance)})
        }
      }else if(victim){
        const hits=damage.get(victim)||{}
        hits[part]=(hits[part]||0)+unitDamage
        damage.set(victim,hits)
      }
    }
    const kick=impulse(p,w,mods)
    // Both perspectives and every pellet share the position at emission,
    // even if the actor moves again before the next snapshot.
    const origin=[x,y,z]
    const projectile=orb?launchPulse(this,p,origin,endpoint):undefined
    this.emit({type:'shot',id:p.id,team:p.team,weapon:w.id,unitDamage,origin,end:endpoint,paths,projectile,kick,quiet:mods.includes('quiet')})
    for(const [q,hits] of damage) {
      const result=resolveDamage(q,hits)
      // HP loss is counted first. Only the remaining team points can be
      // debited as a streak bonus, never as additional personal damage.
      const loss=Math.min(this.score[q.team],result.amount)
      let bonus=0
      p.damage+=result.amount
      if(result.kill) {
        this.supplies.releaseLimited(q)
        q.spawnIn=RESPAWN;q.deaths++;q.streak=0
        // Resolve the resting pose once, before other actors move or leave.
        q.fall=planFall(q,true,this.players,this.level)
        p.kills++
        p.streak=Math.min(STREAK_CAP,p.streak+1)
        p.bestStreak=Math.max(p.bestStreak,p.streak)
        bonus=Math.min(this.score[q.team]-loss,streakBonus(p.streak,this.bonusRule))
        p.bonusPoints+=bonus
        if(result.critical)p.critical++
      }
      const points=loss+bonus
      this.score[q.team]-=points
      this.emit({type:'hit',id:p.id,to:q.id,...result,points,bonus,streak:p.streak,weapon:w.id})
      if(result.kill&&p.streak>=STREAK_START){
        // Freeze identity and level at the instant of each elimination. One
        // frame can contain several awards or even the attacker's own death.
        this.emit({type:'streak',id:p.id,name:p.name,team:p.team,streak:p.streak,bonus})
      }
      if(this.score[q.team]===0)break
    }
  }
}
