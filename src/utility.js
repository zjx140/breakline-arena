import {HALF_X,HALF_Z} from './level.js'
import {clearView} from './terrain.js'
import {advanceBall,BALL_RADIUS,GRAVITY} from './bounce.js'

// Only game coordinates and the authoritative match clock enter the effects.
// Their lifetime is independent of the owner's connection and respawns.
export const SMOKE_SECONDS=8, FLASH_SECONDS=2.4, BURST_SECONDS=.46
export const EXPLOSION_SECONDS={flash:BURST_SECONDS,smoke:.64,orb:.45}
export const FLIGHT_SECONDS={smoke:1.43,flash:1.05}
export const FULL_WHITE_SECONDS=.70
const fadeStart=FLASH_SECONDS-FULL_WHITE_SECONDS
export const SMOKE_RADIUS=3.5, HEIGHT_RATIO=.62
const clamp01=v=>Math.max(0,Math.min(1,v))
function smooth(t){
  const u=clamp01(t)
  return u*u*(3-2*u)
}
// Both phases follow the same remaining match time, including repeated
// flashes and late room snapshots. No independent animation outlives a hit.
export function flashVision(p,reduced=false){
  const time=p.hp>0?p.blind||0:0
  const recovery=smooth(time/.83)
  return {
    time,
    opacity:reduced?clamp01(time/.83):.29*recovery+.71*smooth((time-.80)/(fadeStart-.80)),
    daze:reduced?0:recovery*(1-smooth((time-.96)/(fadeStart-.96)))
  }
}
export function cloudRadius(c){
  const t=clamp01(Math.min(.13+c.age/.62,(SMOKE_SECONDS-c.age)/1.3))
  return SMOKE_RADIUS*t*(2-t)
}

// Keep the fog against solid faces at its origin, e.g. a tunnel ceiling.
// The renderer and visibility queries clip to the same bounds.
function fogBounds(level,x,y,z){
  const lo=[-HALF_X,-6,-HALF_Z],hi=[HALF_X,24,HALF_Z]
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

export function launch(match,p,kind){
  const flat=9*Math.cos(p.pitch)
  const ball={id:match.nextEffect++,kind,owner:p.id,seat:p.seat,life:p.life,tick:match.tickNumber,age:0,bounces:0,x:p.x,y:p.y+1.48,z:p.z,
    dx:-Math.sin(p.yaw)*flat,dy:3.2+9*Math.sin(p.pitch),dz:-Math.cos(p.yaw)*flat,trail:[],rotation:[0,0,0,1]}
  rememberFlight(ball,0)
  match.projectiles.push(ball)
  match.emit({type:'throw',id:p.id,weapon:kind,projectile:ball.id,origin:[ball.x,ball.y,ball.z]})
}

// Retain the last fraction of the host's path, including the exact turn at
// a rebound. A late observer needs no previous animation frames to draw it.
function rememberFlight(ball,dt){
  const {age,x,y,z,dx,dz,trail,lastBounce:hit}=ball
  if(hit&&hit.age>trail.at(-1)?.age&&hit.age<age)trail.push({age:hit.age,x:hit.x,y:hit.y,z:hit.z})
  trail.push({age,x,y,z})
  while(trail.length>2&&trail[1].age<age-.14)trail.shift()
  const speed=Math.hypot(dx,dz)
  if(speed<.01||!dt)return
  // Accumulate the spin here so a missed frame at a turn cannot change it.
  const half=Math.min(10,speed/BALL_RADIUS)*dt/2
  const a=Math.sin(half)*dz/speed,b=-Math.sin(half)*dx/speed,c=Math.cos(half)
  const [i,j,k,w]=ball.rotation
  ball.rotation=[c*i+a*w-b*j,c*j+b*i-a*k,c*k+b*w+a*j,c*w-a*i-b*k]
}

export function flightPosition(trail,age){
  if(!trail?.length||age<trail[0].age-1e-8)return null
  for(let i=trail.length-1;i>0;i--){
    const a=trail[i-1],b=trail[i]
    if(age<a.age)continue
    const t=clamp01((age-a.age)/(b.age-a.age||1))
    const lift=GRAVITY*(b.age-a.age)**2*t*(1-t)/2
    return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t+lift,z:a.z+(b.z-a.z)*t}
  }
  return trail[0]
}

function explode(match,ball){
  const {id,kind,owner,seat,life,x,y,z,age,lastBounce}=ball
  // A network interval may straddle a bounce and detonation. Supply the
  // last turn and exact endpoint, without retaining the entire flight.
  const contact=lastBounce&&age-lastBounce.age<.08?lastBounce:undefined
  match.explosions.push({id,kind,owner,seat,life,x,y,z,age:0,tick:match.tickNumber,endAge:age,contact})
  match.emit({type:'effect',id:owner,seat,life,projectile:id,weapon:kind,x,y,z})
}

// The pulse keeps its existing immediate game result. Its travelling light
// and terminal wave are replicated presentation, with no second hit.
export function launchPulse(match,p,origin,end){
  const [x,y,z]=origin
  const distance=Math.hypot(end[0]-x,end[1]-y,end[2]-z)
  const id=match.nextEffect++
  const travel=Math.min(.24,.08+distance*.009)
  match.pulses.push({id,kind:'orb',owner:p.id,team:p.team,seat:p.seat,life:p.life,
    tick:match.tickNumber,origin,end,travel,age:0,x,y,z})
  return id
}

export function pulsePosition({origin,end,travel},age){
  const t=clamp01(age/travel)
  if(t===1)return {x:end[0],y:end[1],z:end[2]}
  return {x:origin[0]+(end[0]-origin[0])*t,y:origin[1]+(end[1]-origin[1])*t,z:origin[2]+(end[2]-origin[2])*t}
}

export function finishPulses(match,dt=Infinity){
  for(let i=match.pulses.length-1;i>=0;i--){
    const p=match.pulses[i]
    p.age=Math.min(p.travel,p.age+dt)
    Object.assign(p,pulsePosition(p,p.age))
    if(p.age<p.travel)continue
    match.pulses.splice(i,1)
    explode(match,p)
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
    if((e.age+=dt)>=EXPLOSION_SECONDS[e.kind]-1e-8)items.splice(i,1)
  }
}

export function advanceEffects(match,dt){
  for(const p of match.players)if(p.blind>0)p.blind=Math.max(0,p.blind-dt)
  fadeExplosions(match.explosions,dt)
  for(let i=match.clouds.length-1;i>=0;i--){
    if((match.clouds[i].age+=dt)>=SMOKE_SECONDS-1e-8)match.clouds.splice(i,1)
  }
  finishPulses(match,dt)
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
