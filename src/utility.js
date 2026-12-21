import {HALF_X,HALF_Z} from './level.js'
import {clearView} from './terrain.js'
import {STEP} from './rules.js'
import {advanceBall,BALL_RADIUS,GRAVITY} from './bounce.js'
import {ascentHeight} from './ascents.js'

// Only game coordinates and the authoritative match clock enter the effects.
// Their lifetime is independent of the owner's connection and respawns.
export const SMOKE_SECONDS=8, BURST_SECONDS=.46
export const FULL_WHITE_SECONDS=2, DAZE_SECONDS=4
export const FLASH_SECONDS=FULL_WHITE_SECONDS+DAZE_SECONDS
export const EXPLOSION_SECONDS={flash:BURST_SECONDS,smoke:.64,orb:.45}
export const FLIGHT_SECONDS={smoke:1.43,flash:1.05}
// Only the mode is chosen by the player. The room supplies the speeds,
// release point, gravity, collisions and fuse for every throw.
export const throwModes={
  far:{label:'远投',speed:9,lift:3.2,bars:3},
  mid:{label:'中投',speed:6.3,lift:2,bars:2},
  near:{label:'近抛',speed:3.6,lift:.85,bars:1}
}
export const SMOKE_RADIUS=3.5, HEIGHT_RATIO=.62
const clamp01=v=>Math.max(0,Math.min(1,v))
function smooth(t){
  const u=clamp01(t)
  return u*u*(3-2*u)
}
// The same remaining time drives vision, aim and audio. Short exposures
// enter partway through the effect, without restarting a second timer.
const recovery=time=>smooth(time/2.55)
export function flashVision(p,reduced=false){
  const time=p.hp>0?p.blind||0:0
  const elapsed=DAZE_SECONDS-time
  return {
    time,
    opacity:reduced?clamp01(time/DAZE_SECONDS):.23*smooth(time/3.4)+.77*(1-smooth(elapsed/.95)),
    daze:reduced?0:recovery(time)*smooth(elapsed/.65)
  }
}

// Slopes in the camera's right/up plane. Both the host and the sight
// sample the same continuous path, independent of frame rate and zoom.
export function flashSway(time){
  const strength=recovery(time)
  return {
    right:strength*(.029*Math.sin(7.3*time)+.009*Math.sin(11.7*time+.5)),
    up:strength*(.018*Math.cos(8.6*time+.4)+.006*Math.sin(13.1*time))
  }
}
export function flashAim(p,yaw=p.yaw,pitch=p.pitch){
  if(!(p.hp>0&&p.blind>0))return {yaw,pitch}
  const {right,up}=flashSway(p.blind)
  const c=Math.cos(pitch),s=Math.sin(pitch),forward=c-up*s
  return {yaw:yaw-Math.atan2(right,forward),pitch:Math.atan2(s+up*c,Math.hypot(forward,right))}
}
export function cloudRadius(c){
  const t=clamp01(Math.min(.13+c.age/.62,(SMOKE_SECONDS-c.age)/1.3))
  return SMOKE_RADIUS*t*(2-t)
}

// Keep the fog against solid faces at its origin, e.g. a tunnel ceiling.
// The renderer and visibility queries clip to the same bounds.
function fogBounds(level,x,y,z){
  const lo=[-HALF_X,-6,-HALF_Z],hi=[HALF_X,24,HALF_Z]
  if(y>=0)for(const a of level.ramps??[]){
    if(Math.abs(x-a.x)<=a.w/2&&Math.abs(z-a.z)<=a.d/2)lo[1]=Math.max(lo[1],ascentHeight(a,x,z))
  }
  for(const b of level.solids){
    const left=b.x-b.w/2,right=b.x+b.w/2,front=b.z-b.d/2,back=b.z+b.d/2
    const inX=x>=left&&x<=right,inZ=z>=front&&z<=back
    if(inX&&inZ){
      if(y>b.h)lo[1]=Math.max(lo[1],b.h)
      if(y<b.bottom)hi[1]=Math.min(hi[1],b.bottom)
    }
    if(y<(b.bottom??0)||y>b.h||b.h<y+.28)continue
    if(inZ){
      if(x<left)hi[0]=Math.min(hi[0],left)
      if(x>right)lo[0]=Math.max(lo[0],right)
    }
    if(inX){
      if(z<front)hi[2]=Math.min(hi[2],front)
      if(z>back)lo[2]=Math.max(lo[2],back)
    }
  }
  return {lo,hi}
}

export function inSmoke(clouds,x,y,z){
  return clouds?.some(c=>x>=c.lo[0]&&x<=c.hi[0]&&y>=c.lo[1]&&y<=c.hi[1]&&z>=c.lo[2]&&z<=c.hi[2]&&
    Math.hypot(x-c.x,(y-c.y)/HEIGHT_RATIO,z-c.z)<cloudRadius(c)*.88)??false
}

// Clip the segment to the occupied box before finding the nearest point
// in scaled sphere space. This includes either endpoint being inside.
export function smokeBetween(clouds,x,y,z,X,Y,Z){
  if(!clouds?.length)return false
  const dx=X-x,dy=Y-y,dz=Z-z
  for(const c of clouds){
    let a=0,b=1
    function clip(p,d,min,max){
      if(Math.abs(d)<1e-8)return p>=min&&p<=max
      const u=(min-p)/d,v=(max-p)/d
      a=Math.max(a,Math.min(u,v))
      b=Math.min(b,Math.max(u,v))
      return b>=a
    }
    if(!clip(x,dx,c.lo[0],c.hi[0])||!clip(y,dy,c.lo[1],c.hi[1])||!clip(z,dz,c.lo[2],c.hi[2]))continue
    const h=dy/HEIGHT_RATIO
    const t=Math.max(a,Math.min(b,((c.x-x)*dx+(c.y-y)/HEIGHT_RATIO*h+(c.z-z)*dz)/(dx*dx+h*h+dz*dz||1)))
    if(Math.hypot(x+dx*t-c.x,(y+dy*t-c.y)/HEIGHT_RATIO,z+dz*t-c.z)<cloudRadius(c)*.88)return true
  }
  return false
}

function thrownBall(p,kind,request){
  const mode=request?.mode??'far'
  const {speed,lift}=throwModes[mode]
  const {yaw,pitch}=flashAim(p,request?.yaw,request?.pitch)
  const flat=speed*Math.cos(pitch)
  return {kind,mode,owner:p.id,seat:p.seat,life:p.life,age:0,bounces:0,x:p.x,y:p.y+1.48,z:p.z,
    dx:-Math.sin(yaw)*flat,dy:lift+speed*Math.sin(pitch),dz:-Math.cos(yaw)*flat}
}
export function launch(match,p,kind,request){
  const ball={...thrownBall(p,kind,request),id:match.nextEffect++,tick:match.tickNumber,trail:[],rotation:[0,0,0,1]}
  rememberFlight(ball,0)
  match.projectiles.push(ball)
  match.emit({type:'throw',id:p.id,weapon:kind,mode:ball.mode,projectile:ball.id,origin:[ball.x,ball.y,ball.z]})
}

// A private preview runs the same bounce solver on a copy. It cannot
// consume stock, allocate a live projectile ID or emit a room sound.
export function previewThrow(level,p,kind,request){
  const ball=thrownBall(p,kind,request)
  const point=()=>({x:ball.x,y:ball.y,z:ball.z,age:ball.age,rolling:ball.rolling?true:undefined})
  const points=[point()]
  const contacts=[]
  const preview={level,emit(hit){points.push(hit);contacts.push(hit)}}
  const until=FLIGHT_SECONDS[kind]
  while(ball.age<until-1e-8){
    advanceBall(preview,ball,Math.min(STEP,until-ball.age))
    points.push(point())
  }
  return {points,contacts,end:points.at(-1)}
}

// Retain the last fraction of the host's path, including the exact turn at
// a rebound. A late observer needs no previous animation frames to draw it.
function rememberFlight(ball,dt){
  const {age,x,y,z,dx,dz,trail,lastBounce:hit}=ball
  if(hit&&hit.age>trail.at(-1)?.age&&hit.age<age)trail.push({age:hit.age,x:hit.x,y:hit.y,z:hit.z})
  trail.push({age,x,y,z,rolling:ball.rolling?true:undefined})
  while(trail.length>2&&trail[1].age<age-.14)trail.shift()
  // Rolling spin uses the supporting face, including a change of direction
  // at the apex of a short uphill roll. Airborne throws keep their slow spin.
  const n=ball.rolling
  const ax=n?n.ny*dz-n.nz*ball.dy:dz,ay=n?n.nz*dx-n.nx*dz:0,az=n?n.nx*ball.dy-n.ny*dx:-dx
  const speed=Math.hypot(ax,ay,az)
  if(speed<.01||!dt)return
  // Accumulate the spin here so a missed frame at a turn cannot change it.
  const half=(n?speed/BALL_RADIUS:Math.min(10,speed/BALL_RADIUS))*dt/2
  const scale=Math.sin(half)/speed,a=scale*ax,b=scale*az,u=scale*ay,c=Math.cos(half)
  const [i,j,k,w]=ball.rotation
  ball.rotation=[c*i+a*w+u*k-b*j,c*j+b*i-a*k+u*w,c*k+b*w+a*j-u*i,c*w-a*i-b*k-u*j]
}

export function flightPosition(trail,age){
  if(!trail?.length||age<trail[0].age-1e-8)return null
  for(let i=trail.length-1;i>0;i--){
    const a=trail[i-1],b=trail[i]
    if(age<a.age)continue
    const t=clamp01((age-a.age)/(b.age-a.age||1))
    const lift=a.rolling&&b.rolling?0:GRAVITY*(b.age-a.age)**2*t*(1-t)/2
    return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t+lift,z:a.z+(b.z-a.z)*t}
  }
  return trail[0]
}

function explode(match,ball){
  const {id,kind,owner,seat,life,x,y,z,age,lastBounce}=ball
  // Keep the last few host samples through detonation. Rolling friction
  // cannot be reconstructed by an airborne arc from the last packet alone.
  const contact=lastBounce&&age-lastBounce.age<.08?lastBounce:undefined
  const endTrail=ball.trail?.slice(-7,-1)
  match.explosions.push({id,kind,mode:ball.mode,owner,seat,life,x,y,z,age:0,tick:match.tickNumber,endAge:age,
    contact,endTrail,endRotation:ball.rotation,endRolling:ball.rolling?true:undefined})
  match.emit({type:'effect',id:owner,seat,life,projectile:id,weapon:kind,mode:ball.mode,x,y,z})
}

// Only the endpoint is fixed at launch. Occupants are tested at detonation.
export const PULSE_RADIUS=5
export function launchPulse(match,p,origin,end,damage){
  const [x,y,z]=origin
  const distance=Math.hypot(end[0]-x,end[1]-y,end[2]-z)
  const id=match.nextEffect++
  const travel=Math.min(.24,.08+distance*.009)
  match.pulses.push({id,kind:'orb',owner:p.id,ownerName:p.name,damage,team:p.team,seat:p.seat,life:p.life,
    tick:match.tickNumber,origin,end,travel,age:0,x,y,z})
  return id
}

export function pulsePosition({origin,end,travel},age){
  const t=clamp01(age/travel)
  if(t===1)return {x:end[0],y:end[1],z:end[2]}
  return {x:origin[0]+(end[0]-origin[0])*t,y:origin[1]+(end[1]-origin[1])*t,z:origin[2]+(end[2]-origin[2])*t}
}

export function advancePulses(match,dt){
  for(let i=0;i<match.pulses.length;){
    const p=match.pulses[i]
    if(p.tick===match.tickNumber){i++;continue}
    p.age=Math.min(p.travel,p.age+dt)
    Object.assign(p,pulsePosition(p,p.age))
    if(p.age<p.travel){i++;continue}
    match.pulses.splice(i,1)
    explode(match,p)
    if(!match.score.includes(0))match.pulseHit(p)
  }
}

function releaseEffect(match,ball){
  const {id,x,z,kind}=ball
  explode(match,ball)
  let y=ball.y
  if(kind==='smoke'){
    const bounds=fogBounds(match.level,x,y,z)
    y=Math.min(bounds.hi[1]-.1,Math.max(bounds.lo[1]+1.12,y))
    match.clouds.push({id,x,y,z,age:0,tick:match.tickNumber,...bounds})
  }else{
    for(const p of match.players){
      const eye=p.y+1.58,dx=x-p.x,dy=y-eye,dz=z-p.z
      const dist=Math.hypot(dx,dy,dz)
      if(p.hp<=0||dist>=14||!clearView(x,y,z,p.x,eye,p.z,match.level)||
        smokeBetween(match.clouds,x,y,z,p.x,eye,p.z))continue
      const facing=(dy*Math.sin(p.pitch)-(dx*Math.sin(p.yaw)+dz*Math.cos(p.yaw))*Math.cos(p.pitch))/(dist||1)
      const strength=(.24+.76*clamp01(.45+.65*facing))*clamp01((14-dist)/10)
      p.blind=Math.max(p.blind,FLASH_SECONDS*strength)
    }
  }
}

export function fadeExplosions(items,dt){
  for(let i=items.length-1;i>=0;i--){
    const e=items[i]
    e.age+=dt
    // A room never interpolates across more than four simulation steps.
    if(e.endTrail&&e.age>=4*STEP)e.endTrail=e.endRotation=undefined
    if(e.age>=EXPLOSION_SECONDS[e.kind]-1e-8)items.splice(i,1)
  }
}

export function advanceEffects(match,dt){
  for(const p of match.players)if(p.blind>0)p.blind=p.blind<=dt+1e-9?0:p.blind-dt
  fadeExplosions(match.explosions,dt)
  for(let i=match.clouds.length-1;i>=0;i--){
    if((match.clouds[i].age+=dt)>=SMOKE_SECONDS-1e-8)match.clouds.splice(i,1)
  }
  for(let i=match.projectiles.length-1;i>=0;i--){
    const ball=match.projectiles[i]
    const duration=FLIGHT_SECONDS[ball.kind]
    const step=Math.min(dt,duration-ball.age)
    advanceBall(match,ball,step)
    rememberFlight(ball,step)
    if(ball.age>=duration-1e-8){
      match.projectiles.splice(i,1)
      releaseEffect(match,ball)
    }
  }
}
