import {HALF_X,HALF_Z} from './level.js'
import {getMap} from './maps.js'
import {chooseRespawn,respawnAreas,respawnHazards} from './respawn.js'
import {advanceLifts,freshLifts,movingLevel,syncLifts,useLift,validLifts} from './lifts.js'
import {planFall} from './fall.js'
import {travel,ray,cover,clearView} from './terrain.js'
export {cover,clearView} from './terrain.js'
import {equipment, gearList, current, validateGear, nameOf, modsOf, modeOf, focusScale, recoilScale, cores, coreOf, damageOf, hasSlot, firstSlot, EMPTY_SLOT} from './gear.js'
import {Supplies,nearby,RECOVERY_MAX_DELAY} from './supplies.js'
import {launch,launchPulse,advanceEffects,advancePulses,fadeExplosions,flashAim,throwModes,PULSE_RADIUS} from './utility.js'
import {rememberPose,forgetPose,recentAim,recentMotion,maxPoseSpan,readThrowFrame,throwOrigin} from './throw-pose.js'
import {reflectionPath} from './ricochet.js'
import {botInput,forgetBot} from './bots.js'
import {STEP,TEAM_POINTS,MAX_HP,armorFor,RESPAWN,SPAWN_PROTECTION,resolveDamage,bonusSettings,streakBonus,STREAK_CAP,STREAK_START} from './rules.js'
import {roundCount,ROUND_SECONDS,INTERMISSION,KILL_SHOT_SECONDS,AWAITING_READY,validBreak} from './rounds.js'
import {RoundBook,SHOP_SECONDS,teamIncome} from './economy.js'
import {roundResult,scorecard} from './settlement.js'

export {STEP}
export const DURATION=ROUND_SECONDS
export const validRecoveryTimer=value=>value===undefined||
  Number.isFinite(value)&&value>0&&value<=RECOVERY_MAX_DELAY
export const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))

// Count complete simulation ticks, independent of the rendering cadence.
// A nanosecond of tolerance keeps an exact boundary from slipping a frame
// due to floating point subtraction. Retain the remainder, including error.
export class MatchClock{
  remainder=0
  advance(seconds){
    this.remainder+=clamp(seconds,0,1)
    const ticks=Math.floor((this.remainder+1e-9)/STEP)
    this.remainder-=ticks*STEP
    return ticks
  }
}
const names=['极昼','Night Owl','雨燕','Vega','飞鱼','Kite','隼','Black Ice','赤潮','Ash']
const presets=['m4','mp9','sg','p90','scout','ak','aug','galil','ump','famas']
const botArmor=[3,2,4,1,5]
// Keep the chosen respawn loadout outside the replicated live inventory.
const loadouts=new WeakMap()
const spawnYaw=p=>p.team?Math.PI:0
const idle=p=>({x:0,z:0,yaw:p.yaw,pitch:p.pitch,slot:p.slot})
export function inputFor(p,data={}) {
  const number=(v,lo,hi,fallback=0)=>Number.isFinite(v)?clamp(v,lo,hi):fallback
  const toss=data.toss
  return {x:number(data.x,-1,1),z:number(data.z,-1,1),yaw:number(data.yaw,-1e6,1e6,p.yaw),
    pitch:number(data.pitch,-1.48,1.48,p.pitch),slot:Math.floor(number(data.slot,0,EMPTY_SLOT-1,p.slot)),
    press:Number.isSafeInteger(data.press)&&data.press>=0?data.press:undefined,
    toss:toss?{slot:toss.slot===4||toss.slot===5?toss.slot:-1,frame:readThrowFrame(toss.frame),
      mode:typeof toss.mode==='string'&&Object.hasOwn(throwModes,toss.mode)?toss.mode:'far',
      yaw:number(toss.yaw,-1e6,1e6,p.yaw),pitch:number(toss.pitch,-1.48,1.48,p.pitch)}:undefined,
    single:data.single===true,fire:!!data.fire,jump:!!data.jump,aim:!!data.aim,reload:!!data.reload,walk:!!data.walk}
}
function spawn(p,place,spawnTick=0) {
  const gear=p.next?validateGear(p.next):loadouts.get(p)??validateGear(p)
  loadouts.set(p,gear)
  Object.assign(p,gear,{mods:gear.mods?{...gear.mods}:undefined,inventoryVersion:0,refillDelay:0})
  const {x,z,y=0,yaw=spawnYaw(p)}=place
  Object.assign(p,{x,y,z,spawnOrigin:{x,y,z},next:null,hp:MAX_HP,armor:armorFor(p.armorTier).capacity,vy:0,yaw,pitch:0,slot:0,reload:0,cooldown:0,heat:0,
    recoilX:0,recoilY:0,press:0,held:false,single:false,climbing:0,detach:0,
    blind:0,queuedThrow:false,shield:SPAWN_PROTECTION,spawnIn:0,spawnTick,fall:null,shopping:false,shopTime:0,aim:false,moving:0,streak:0,swap:0, grounded:true, life:(p.life||0)+1})
  p.ammo=gearList(p).map(k=>equipment[k].limited?0:equipment[k].clip)
  p.reserve=gearList(p).map(k=>equipment[k].reserve)
}
function actor(id,opts,level,seat=0) {
  const team=+(id>=5)
  const p={id,seat,team,bot:!opts,name:opts?nameOf(opts.name):names[id],kills:0,deaths:0,critical:0,damage:0,bestStreak:0,bonusPoints:0,earned:0,
    roundBest:0,...validateGear(opts||{primary:presets[id],secondary:'glock',armorTier:botArmor[id%5]})}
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
    return new Match([0,1,2].includes(difficulty)?difficulty:1,mapId,bonusRule,undefined,roundCount)
  }
  // Memory-only handover. No sockets, input queue or private account data.
  checkpoint(){
    const {mapId,difficulty,bonusRule,roundCount,round,rounds,time,score,intermission,tickNumber,eventSeq,
      nextEffect,players,projectiles,pulses,clouds,explosions}=this
    const {stations,loot,waiting,nextId,recoveryIn}=this.supplies
    return {mapId,difficulty,bonusRule,roundCount,round,rounds,time,score,intermission,tickNumber,eventSeq,
      breakIntro:this.breakIntro,readyIds:this.readyIds.slice(),
      nextEffect,players,projectiles,pulses,clouds,explosions,lifts:this.lifts,supplies:{stations,loot,waiting,nextId,recoveryIn},
      loadouts:players.map(p=>loadouts.get(p)),opening:this.opening,reports:this.reports}
  }
  static restore(saved){
    const match=Match.fromSettings(saved)
    if(match.mapId!==saved.mapId||!validLifts(match.level,saved.lifts)||saved.players.length!==10||saved.loadouts.length!==10||
       saved.players.some((p,i)=>p.id!==i||p.team!==Number(i>=5)||!Array.isArray(p.ammo))||
       !validBreak(saved)||!validRecoveryTimer(saved.supplies.recoveryIn)||
       saved.round<1||saved.round>match.roundCount||saved.rounds.length>=match.roundCount)
      throw Error('战局存档无效')
    for(const key of ['round','rounds','time','score','intermission','tickNumber','eventSeq','nextEffect',
      'players','projectiles','pulses','clouds','explosions','opening','reports'])match[key]=saved[key]
    for(const key of ['stations','loot','waiting','nextId'])match.supplies[key]=saved.supplies[key]
    if(saved.supplies.recoveryIn!==undefined)match.supplies.recoveryIn=saved.supplies.recoveryIn
    match.breakIntro=saved.breakIntro??0
    match.readyIds=saved.readyIds?.slice()??[]
    match.lifts=saved.lifts
    syncLifts(match.level,match.lifts)
    for(const p of match.players)loadouts.set(p,validateGear(saved.loadouts[p.id]))
    return match
  }
  constructor(difficulty=1,mapId='harbor',bonusRule,random,count=1) {
    this.level=movingLevel(getMap(mapId))
    // Prepare static walking surfaces on map load, never on the frame
    // that brings the first casualty back into a firefight.
    respawnAreas(this.level)
    this.mapId=this.level.id
    this.bonusRule=bonusSettings(bonusRule)
    this.difficulty=difficulty
    this.roundCount=roundCount(count)
    this.rounds=[]
    this.reports=[]
    this.finished=false
    this.nextEffect=1
    this.tickNumber=0
    this.eventSeq=0
    this.books=new Map()
    this.startRound(random)
  }
  startRound(random){
    if(this.players){
      // Only an unattended simulation has no seats to confirm. An empty
      // room with held seats must not charge offline players or run ahead.
      if(!this.intermission||this.breakIntro||this.finished)return false
      if(this.players.some(p=>!p.bot&&!this.readyIds.includes(p.id)))return false
      if(!this.readyIds.length&&(this.books.size||this.breakSeconds))return false
    }
    this.round=this.rounds.length+1
    this.intermission=0
    this.breakIntro=0
    this.readyIds=[]
    this.time=DURATION
    this.score=[TEAM_POINTS,TEAM_POINTS]
    this.lifts=freshLifts(this.level)
    this.liftHistory=this.lifts?[]:undefined
    syncLifts(this.level,this.lifts)
    this.supplies=new Supplies(this.level,random,this.supplies?.recoveryRandom)
    this.projectiles=[]
    this.pulses=[]
    this.clouds=[]
    this.explosions=[]
    this.events=[]
    this.inputs={}
    if(!this.players){
      this.players=Array.from({length:10},(_,id)=>actor(id,null,this.level))
    }else{
      // Peer seats and match-wide stats belong to the same actors.
      // A new life rejects delayed inputs and clears each bot's old plan.
      for(const p of this.players){
        const book=this.books.get(p.id)
        if(book)p.next=book.begin(this.round,loadouts.get(p),p.next)
        spawn(p,this.level.spawns[p.team][p.id%5],this.tickNumber)
      }
    }
    for(const p of this.players)p.roundBest=0
    this.opening=scorecard(this.players)
    return true
  }
  clearBattlefield(){
    // Between rounds retain the roster and paid kits, not the combatants'
    // last positions, pickup ownership, AI targets or in-flight effects.
    this.inputs={}
    this.opening=[]
    this.lifts=freshLifts(this.level)
    syncLifts(this.level,this.lifts)
    this.projectiles=[]
    this.pulses=[]
    this.clouds=[]
    this.explosions=[]
    this.supplies.loot=[]
    this.supplies.stations=[]
    this.supplies.waiting=[]
    for(const p of this.players){
      forgetPose(p)
      forgetBot(p)
      const {life,next}=p
      p.next=null
      spawn(p,this.level.spawns[p.team][p.id%5],this.tickNumber)
      p.life=life
      p.next=next
    }
  }
  join(opts,book=new RoundBook(),reservedSlot) {
    // A stand-in is still the original player's seat, including between rounds.
    const occupied=t=>this.players.filter(p=>p.team===t&&(!p.bot||p.takeover)).length
    const team=+(occupied(0)>occupied(1))
    const vacancy=this.players.find(p=>p.bot&&!p.takeover&&
      (reservedSlot===undefined?p.team===team:p.id===reservedSlot))
    if(!vacancy) return null
    // A spectator arriving during a break starts paying and earning next round.
    const gear=this.intermission?(book.selected??validateGear(opts)):book.begin(this.round,opts)
    const p=actor(vacancy.id,{...gear,name:opts?.name},this.level,vacancy.seat+1)
    this.books.set(p.id,book)
    this.unready(p.id)
    delete this.inputs[p.id]
    this.players[p.id]=p
    return p
  }
  handoff(p,seconds=0) {
    // Keep identity, current life, inventory and pending purchases. Stop
    // old controls, including a queued throw and the death-shop hold.
    if(this.players[p.id]!==p)return
    delete this.inputs[p.id]
    p.held=p.aim=p.queuedThrow=p.shopping=false
    p.press=0
    p.bot=seconds>0
    if(p.bot){
      this.unready(p.id)
      p.takeover=seconds
    }else delete p.takeover
  }
  leave(id) {
    this.unready(id)
    const book=this.books.get(id)
    if(book)book.pending=null
    this.books.delete(id)
    this.supplies.releaseLimited(this.players[id])
    this.players[id]=actor(id,null,this.level,this.players[id].seat+1)
    delete this.inputs[id]
  }
  get breakSeconds(){return Math.max(0,this.intermission)}
  unready(id){
    if(this.readyIds.includes(id))this.readyIds=this.readyIds.filter(key=>key!==id)
  }
  setReady(id,request){
    const p=this.players[id]
    if(!this.intermission||this.finished||!Number.isInteger(id)||!p||p.bot||
      request?.round!==this.round||typeof request.ready!=='boolean'||
      (request.seat!==undefined&&request.seat!==p.seat)||
      (request.life!==undefined&&request.life!==p.life)||
      (request.revision!==undefined&&request.revision!==this.books.get(id)?.revision))return false
    // Retries of the same command cannot toggle the state.
    if(!request.ready)this.unready(id)
    else if(!this.readyIds.includes(id))this.readyIds=[...this.readyIds,id].sort((a,b)=>a-b)
    return true
  }
  shop(id,{life,round,open}){
    const p=this.players[id]
    if(!p||p.bot||this.finished||this.intermission||p.life!==life||this.round!==round||p.hp>0)return
    // The room keeps running while a fallen player is in the shop. Limit
    // the extension once per life, even if the shop is repeatedly reopened.
    if(open&&!p.shopTime)p.shopTime=SHOP_SECONDS
    p.shopping=!!open&&p.shopTime>0
  }
  planGear(id,request){
    const p=this.players[id],book=this.books.get(id)
    if(!book||!p||this.finished||
      (request.round!==undefined&&request.round!==this.round)||
      (request.life!==undefined&&request.life!==p.life))return {error:'战局或复活状态已变化，请重新确认'}
    const between=!!this.intermission
    const result=book.plan(request,!between&&p.hp<=0&&p.spawnIn>0,request.cost,between)
    if(result.error)return result
    if(between)this.unready(id)
    p.next=result.gear
    p.shopping=false
    return result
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
      if(event.kill){event.fromName??=from?.name;event.toName=to?.name}
    }
    this.events.push(event)
  }
  interact(id,{action,target,life,version,slot,floor}){
    const p=this.players[id]
    if(this.finished||this.intermission||!p||p.bot||p.hp<=0||life!==p.life)return ''
    if(version!==p.inventoryVersion)return '装备已变化，请重试'
    if(action==='lift')return useLift(this.level,this.lifts,p,target,floor)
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
    const aimSamples=players.map(p=>recentAim(p,this.tickNumber))
    const nearPulse=pulses.length||explosions.some(e=>e.kind==='orb'&&this.tickNumber-e.tick<maxPoseSpan)
    // A 30 Hz broadcast can straddle a stair landing, a direction change
    // or a lift stop. Sample both the passenger and the car at 60 Hz.
    const motionSamples=nearPulse||this.lifts?players.map(p=>recentMotion(p,this.tickNumber)):undefined
    const liftSamples=this.liftHistory?.some(cars=>cars.some(c=>c.phase!=='idle'||c.queue.length))?
      this.liftHistory.slice(1):undefined
    return {mapId:this.mapId,difficulty:this.difficulty,bonusRule:this.bonusRule,players,aimSamples,motionSamples,liftSamples,time,score,finished,round,roundCount,rounds:rounds.slice(),
      readyIds:this.readyIds.slice(),breakIntro:this.breakIntro,breakSeconds:this.breakSeconds,
      tick:this.tickNumber,intermission,lifts:this.lifts,stations,loot,restocks,projectiles,pulses,clouds,bursts,explosions,events:this.events.splice(0)}
  }
  tick(dt=STEP) {
    if(this.finished)return
    if(!this.intermission)for(const p of this.players)rememberPose(p,this.tickNumber)
    this.tickNumber++
    if(this.intermission){
      fadeExplosions(this.explosions,dt)
      if(this.breakIntro>dt+1e-9){
        this.breakIntro-=dt
        return
      }
      dt=Math.max(0,dt-this.breakIntro)
      this.breakIntro=0
      this.intermission=this.breakSeconds<=dt+1e-9?AWAITING_READY:this.breakSeconds-dt
      // Re-evaluate the live roster at the tick boundary. AI stand-ins
      // cannot confirm for a returning player or block other humans.
      this.startRound(this.supplies.random)
      return
    }
    this.time=this.time<=dt+1e-9?0:this.time-dt
    this.supplies.advance(dt,this.players)
    if(this.lifts)advanceLifts(this,dt)
    advanceEffects(this,dt)
    let returning
    for(const p of this.players) {
      if(p.hp<=0) {
        // A player killed earlier in this very step must get the same
        // countdown as a player whose turn had already passed.
        if(p.fall?.tick===this.tickNumber)continue
        this.supplies.releaseLimited(p)
        if(p.shopTime>0){
          p.shopTime=p.shopTime<=dt+1e-8?0:p.shopTime-dt
          if(!p.shopTime)p.shopping=false
        }
        if(p.shopping&&p.spawnIn<=dt+1e-9)continue
        p.spawnIn=p.spawnIn<=dt+1e-9?0:p.spawnIn-dt
        if(!p.spawnIn)(returning??=[]).push(p)
        continue
      }
      const i=p.bot?botInput(p,this.players,dt,this.difficulty,this.level,this.clouds):this.inputs[p.id]||idle(p)
      this.step(p,i,dt)
      if(this.score[1-p.team]===0)break
    }
    // Check visibility against the same completed movement step for every
    // seat. A player returning earlier in this batch occupies their spot.
    if(returning){
      const hazards=respawnHazards(this)
      for(const p of returning){
        const place=chooseRespawn(this,p,hazards)
        const book=this.books.get(p.id)
        if(book?.pending)p.next=book.respawn()
        spawn(p,place,this.tickNumber)
        delete this.inputs[p.id]
      }
    }
    // Resolve the wave against one completed movement step for both teams.
    advancePulses(this,dt)
    if(this.lifts){
      this.liftHistory.unshift(this.lifts.map(c=>({...c,queue:c.queue.slice()})))
      if(this.liftHistory.length>maxPoseSpan)this.liftHistory.pop()
    }
    if(this.time===0||this.score.includes(0)){
      this.pulses.length=0
      const income=teamIncome(this.score)
      this.finished=this.round===this.roundCount
      for(const p of this.players){
        p.earned+=income[p.team]
        this.books.get(p.id)?.settle(this.round,income[p.team],this.finished)
      }
      this.rounds.push({score:this.score.slice(),income,duration:Math.round((DURATION-this.time)*1000)/1000})
      this.reports.push(roundResult(this))
      if(!this.finished){
        this.intermission=INTERMISSION
        this.breakIntro=this.players.some(p=>!p.bot&&p.hp<=0&&p.fall?.killer&&
          (this.tickNumber-p.fall.tick)*STEP<KILL_SHOT_SECONDS)?KILL_SHOT_SECONDS:0
        this.readyIds=[]
        this.clearBattlefield()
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
    // Preserve the fraction of a tick between successive automatic shots.
    // A fresh press, weapon change or reload starts with a full interval.
    const continuous=p.held&&i.fire&&!pressed&&!p.single&&!p.swap&&!p.reload&&p.slot===i.slot
    const overrun=continuous&&p.cooldown>0?Math.max(0,dt-p.cooldown):0
    p.held=!!i.fire
    p.cooldown=p.cooldown<=dt+1e-9?0:p.cooldown-dt
    p.swap=Math.max(0,p.swap-dt)
    p.shield=p.shield<=dt+1e-9?0:p.shield-dt
    p.heat=Math.max(0,p.heat-2.35*dt)
    if(i.slot!==p.slot&&hasSlot(p,i.slot)) {
      p.queuedThrow=false
      p.slot=i.slot;p.reload=0;p.heat=0;p.swap=.22;p.recoilX=p.recoilY=0
    }
    const s=p.slot,w=current(p)
    spring(p,w,dt)
    p.single=modeOf(w,i.single)==='single'
    const trigger=!i.toss&&(pressed||(!p.single&&i.fire))
    p.aim=!!i.aim && !p.reload && s<2
    if(w.limited&&pressed&&!p.queuedThrow&&(!i.toss||i.toss.slot===s)){
      const request=i.toss??{mode:'far',yaw:p.yaw,pitch:p.pitch}
      // Freeze a copy before movement; neither the next step nor a pending
      // equip delay should carry the projectile along with the player.
      const origin=throwOrigin(p,request.frame,this.tickNumber-1,this.explosions)
      p.queuedThrow={mode:request.mode,yaw:request.yaw,pitch:request.pitch,origin}
    }
    move(p,i,dt,this.level)
    if(s===EMPTY_SLOT)return
    if(w.limited){
      if(p.queuedThrow&&p.ammo[s]&&p.swap<=0&&p.cooldown<1e-6){
        p.ammo[s]=0
        p.shield=0
        launch(this,{...p,...p.queuedThrow.origin},w.id,p.queuedThrow)
        p.queuedThrow=false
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
      p.shield=0;p.cooldown=Math.max(0,w.delay-(p.single?0:overrun))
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
    // Move the aim point, leaving mouse orientation and recoil independent.
    const {yaw,pitch}=flashAim(p,p.yaw+p.recoilX,aimedPitch(p))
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
      if(!orb&&victim){
        const hits=damage.get(victim)||{}
        hits[part]=(hits[part]||0)+unitDamage
        damage.set(victim,hits)
      }
    }
    const kick=impulse(p,w,mods)
    // Both perspectives and every pellet share the position at emission,
    // even if the actor moves again before the next snapshot.
    const origin=[x,y,z]
    const projectile=orb?launchPulse(this,p,origin,endpoint,unitDamage):undefined
    this.emit({type:'shot',id:p.id,team:p.team,weapon:w.id,unitDamage,origin,end:endpoint,paths,projectile,kick,quiet:mods.includes('quiet')})
    if(!orb)this.applyHits(p,w.id,damage)
  }
  pulseHit(pulse){
    const {x,y,z,origin,team,owner,seat,life}=pulse
    const dx=origin[0]-x,dy=origin[1]-y,dz=origin[2]-z
    // Start the cover check on the incoming side of the impacted surface.
    const offset=Math.min(1,.05/(Math.hypot(dx,dy,dz)||1))
    const damage=new Map()
    for(const q of this.players){
      if(q.team===team||q.hp<=0||q.shield>0)continue
      const distance=Math.hypot(q.x-x,q.y+1-y,q.z-z)
      if(distance<PULSE_RADIUS&&clearView(x+dx*offset,y+dy*offset,z+dz*offset,q.x,q.y+1,q.z,this.level))
        damage.set(q,{orb:Math.round(pulse.damage-10*distance)})
    }
    const source=this.players.find(p=>p.id===owner&&p.seat===seat&&p.life===life)
    this.applyHits(source,'orb',damage,pulse)
  }
  applyHits(p,weapon,damage,pulse){
    // The original seat may now be occupied by another player.
    const source=pulse?{id:pulse.owner,seat:pulse.seat,life:pulse.life,fromName:pulse.ownerName,projectile:pulse.id}:{id:p.id}
    // Freeze the direction at impact. Late packets must not use a shooter
    // who has since moved away or a new occupant of either seat.
    const attacker=p??{x:pulse.origin[0],y:pulse.origin[1]-1.58,z:pulse.origin[2]}
    for(const [q,hits] of damage) {
      if(q.hp<=0)continue
      const incoming=[attacker.x-q.x,attacker.y-q.y,attacker.z-q.z]
      const result=resolveDamage(q,hits)
      // HP loss is counted first. Only the remaining team points can be
      // debited as a streak bonus, never as additional personal damage.
      const loss=Math.min(this.score[q.team],result.amount)
      let bonus=0
      if(p)p.damage+=result.amount
      if(result.kill) {
        this.supplies.releaseLimited(q)
        q.spawnIn=RESPAWN;q.deaths++;q.streak=0
        // Resolve the resting pose once, before other actors move or leave.
        q.fall=planFall(q,true,this.players,this.level)
        q.fall.tick=this.tickNumber
        q.fall.startY=q.y
        // Part of the fall snapshot, so a reconnect or referee handover
        // can restore the shot even without replaying the kill event.
        q.fall.killer={id:source.id,seat:source.seat??p?.seat,life:source.life??p?.life,
          name:source.fromName??p?.name,weapon,x:attacker.x,y:attacker.y,z:attacker.z}
        if(p){
          p.kills++
          if(result.critical)p.critical++
          if(p.hp>0){
            p.streak=Math.min(STREAK_CAP,p.streak+1)
            p.bestStreak=Math.max(p.bestStreak,p.streak)
            p.roundBest=Math.max(p.roundBest,p.streak)
            bonus=Math.min(this.score[q.team]-loss,streakBonus(p.streak,this.bonusRule))
            p.bonusPoints+=bonus
          }
        }
      }
      const points=loss+bonus
      this.score[q.team]-=points
      this.emit({type:'hit',...source,to:q.id,incoming,...result,points,bonus,streak:p?.streak??0,weapon})
      if(result.kill&&p?.streak>=STREAK_START){
        // Freeze identity and level at the instant of each elimination. One
        // frame can contain several awards or even the attacker's own death.
        this.emit({type:'streak',id:p.id,name:p.name,team:p.team,streak:p.streak,bonus,
          ...(pulse?{projectile:pulse.id,weapon:'orb'}:{})})
      }
      if(this.score[q.team]===0)break
    }
  }
}
