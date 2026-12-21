import {STEP} from './rules.js'
import {FLASH_SECONDS} from './utility.js'

// Keep the recent simulation poses outside the public player state. Throws
// reference the displayed position; peers only need a few aiming samples.
export const maxPoseSpan=4
const ageLimit=Math.ceil(.35/STEP),capacity=ageLimit+maxPoseSpan+1
const history=new WeakMap()
export const forgetPose=p=>history.delete(p)
export function rememberPose(p,tick){
  // Preserve the intermediate contact pose if a moving cabin carries
  // the player for another step before the death is broadcast.
  if(p.hp<=0&&p.fall?.tick!==tick)return
  let frames=history.get(p)
  if(!frames)history.set(p,frames=new Array(capacity))
  const index=tick%capacity
  const entry=frames[index]??={}
  entry.tick=tick
  entry.life=p.life
  entry.version=p.inventoryVersion
  entry.slot=p.slot
  entry.x=p.x;entry.y=p.y;entry.z=p.z
  entry.vy=p.vy;entry.grounded=p.grounded;entry.moving=p.moving
  entry.blind=p.blind
  entry.yaw=p.yaw;entry.pitch=p.pitch;entry.aim=p.aim
  entry.recoilX=p.recoilX;entry.recoilY=p.recoilY
}

// Pulse hits use positions after movement. Preserve the intermediate step
// even if the player reverses, lands, or changes weapons before broadcast.
export function recentMotion(p,tick){
  const frames=history.get(p)
  if(!frames)return
  const samples=[]
  for(let n=1;n<maxPoseSpan&&n<=tick;n++){
    const f=frames[(tick-n)%capacity]
    if(!f||f.tick!==tick-n||f.life!==p.life)break
    const {x,y,z,vy,grounded,moving}=f
    const same=x===p.x&&y===p.y&&z===p.z&&vy===p.vy&&grounded===p.grounded&&moving===p.moving
    samples.push(same?null:{x,y,z,vy,grounded,moving})
  }
  return samples
}

// Newest first. A null sample has the same direction as the current pose.
// Neither a new occupant nor a new weapon can inherit old aim samples.
export function recentAim(p,tick){
  const frames=history.get(p)
  if(!frames||p.bot||p.hp<=0)return
  const samples=[]
  for(let n=1;n<maxPoseSpan&&n<=tick;n++){
    const f=frames[(tick-n)%capacity]
    if(!f||f.tick!==tick-n||f.life!==p.life||f.version!==p.inventoryVersion||f.slot!==p.slot)break
    const {yaw,pitch,aim,recoilX,recoilY}=f
    const same=yaw===p.yaw&&pitch===p.pitch&&aim===p.aim&&recoilX===p.recoilX&&recoilY===p.recoilY
    samples.push(same?null:{yaw,pitch,aim,recoilX,recoilY})
  }
  return samples
}

export function throwFrame(shown){
  const at=shown.tickNumber??shown.tick
  return {at,from:shown.poseFrom??at,to:shown.poseTo??at}
}

export function readThrowFrame(frame){
  const {at,from,to}=frame??{}
  if(!Number.isFinite(at)||!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||
     from<0||from>at||at>to||to-from>maxPoseSpan)return
  return {at,from,to}
}

// Use the same interpolation on the displaying client and the validating
// host, including the aim sway if the release occurs during a flash.
export function positionAt(a,b,t){
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t}
}
export function blindAt(a,b,elapsed,lag,pending){
  const remaining=b.blind&&!pending?b.blind+lag:a.blind-elapsed
  return remaining>1e-9?Math.min(FLASH_SECONDS,remaining):0
}

const origin=p=>({x:p.x,y:p.y,z:p.z,blind:p.blind})
export function throwOrigin(p,frame,now,explosions){
  const checked=readThrowFrame(frame)
  const frames=history.get(p)
  if(!checked||!frames||checked.to>now||now-checked.at>ageLimit)return origin(p)
  const {at,from,to}=checked
  const a=frames[from%capacity],b=frames[to%capacity]
  if(!b||b.tick!==to||b.life!==p.life||b.version!==p.inventoryVersion||b.slot!==p.slot)return origin(p)
  if(!a||a.tick!==from||a.life!==p.life||to===from||Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)>2)return origin(b)
  const t=(at-from)/(to-from)
  const pending=explosions.some(e=>e.kind==='flash'&&e.tick>at&&e.tick<=to)
  const blind=blindAt(a,b,(at-from)*STEP,(to-at)*STEP,pending)
  return {...positionAt(a,b,t),blind}
}
