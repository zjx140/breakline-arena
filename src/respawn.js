import {HALF_X,HALF_Z} from './level.js'
import {FLOOR,liftLocal} from './lifts.js'
import {floorAt,overlaps,clearView,cover} from './terrain.js'
import {navigation} from './navigation.js'
import {PULSE_RADIUS,SMOKE_RADIUS,FLIGHT_SECONDS} from './utility.js'
import {advanceBall} from './bounce.js'
import {STEP} from './rules.js'

const cache=new WeakMap()
const margin=1.08
const distance2=(a,b)=>(a.x-b.x)**2+(a.z-b.z)**2+(a.y-b.y)**2

// Cover the walkable surface of the whole arena. Only fixed geometry is
// cached. The inside of a car, its doorway and the entire shaft are excluded
// even if the car happens to be parked on this level right now.
export function respawnAreas(level){
  const base=level.base??level
  if(cache.has(base))return cache.get(base)
  const nav=navigation(base)
  const areas=Array.from({length:base.floors?.length??1},()=>[])
  const add=(x,y,z,n=0)=>{
    if(base.shafts?.some(s=>{
      const {u,v}=liftLocal(s,{x,z})
      return Math.abs(u)<3.35&&v>-3.35&&v<5.4
    }))return
    if(base.ladders.some(l=>Math.hypot(x-l.x,z-l.z)<1.7))return
    if(base.boxes.some(b=>b.h>y+.001&&b.bottom<y+2.08&&overlaps(b,x,z,margin)))return
    for(const dx of [-margin,0,margin])for(const dz of [-margin,0,margin])
      if(Math.abs(floorAt(base,x+dx,z+dz,y,0)-y)>.001)return
    areas[n].push({x,y,z})
  }
  for(const [n] of areas.entries()){
    const layer=nav.floors?.[n]
    for(let x=-HALF_X+2;x<=HALF_X-2;x+=2)for(let z=-HALF_Z+2;z<=HALF_Z-2;z+=2){
      const p={x,z}
      if(layer?layer.clear(p,margin):nav.clear(p,p,margin))add(x,n*FLOOR,z,n)
    }
  }
  if(!base.floors){
    for(const t of base.tunnels){
      const flat=t.length/2-t.ramp
      for(let u=-Math.floor((flat-1.5)/3)*3;u<=flat-1.5;u+=3)
        add(t.x+(t.axis==='x'?u:0),-t.depth,t.z+(t.axis==='z'?u:0))
    }
    for(const b of base.boxes){
      if(b.kind!=='deck'&&b.kind!=='walk')continue
      const along=b.w>b.d,extent=Math.floor((Math.max(b.w,b.d)/2-1.4)/3)
      for(let i=-extent;i<=extent;i++)
        add(b.x+(along?i*3:0),b.h,b.z+(along?0:i*3))
    }
  }
  cache.set(base,areas)
  return areas
}

// Project a live throw on a copy with the same bounce solver. This does not
// consume a charge or emit another event. Floor separation and walls matter.
export function respawnHazards(m){
  const list=m.clouds.map(c=>({x:c.x,y:c.y,z:c.z,r:SMOKE_RADIUS+.6}))
  for(const p of m.pulses){
    const [x,y,z]=p.end
    list.push({x,y,z,r:PULSE_RADIUS+1})
  }
  const env={level:m.level,emit(){}}
  for(const ball of m.projectiles){
    const b={...ball},until=FLIGHT_SECONDS[b.kind]
    while(until-b.age>1e-6)advanceBall(env,b,Math.min(STEP,until-b.age))
    list.push({x:b.x,y:b.y,z:b.z,r:b.kind==='flash'?14:SMOKE_RADIUS+1})
  }
  return list
}

function risk(m,p,q,hazards){
  // A nearby survivor or the previous life must never occupy this spot.
  if(distance2(p,q)<16||p.spawnOrigin&&distance2(p.spawnOrigin,q)<16)return Infinity
  let score=m.stations.some(s=>distance2(s,q)<2.25)||m.loot.some(s=>distance2(s,q)<1.44)?3:0
  for(const other of m.players){
    if(other===p||other.hp<=0)continue
    const d=distance2(other,q)
    if(d<2.25**2)return Infinity
    if(other.team===p.team)continue
    if(Math.abs(other.y-q.y)<3&&d<8**2)score+=4
    if(clearView(other.x,other.y+1.58,other.z,q.x,q.y+1.58,q.z,m.level)||
       clearView(other.x,other.y+1.58,other.z,q.x,q.y+1.1,q.z,m.level)){
      score+=d<12**2?6:d<20**2?2:1
    }
  }
  for(const h of hazards){
    if((q.x-h.x)**2+(q.y+1.45-h.y)**2+(q.z-h.z)**2<h.r*h.r&&
        clearView(q.x,q.y+1.45,q.z,h.x,h.y,h.z,m.level))score+=50
  }
  return score
}

// Orient a new life toward an open walking direction, not a nearby wall or
// the edge of a gallery. Keep the normal team headings at round start.
function facing(level,q){
  const centre=Math.atan2(q.x,q.z)
  let longest=-1,yaw=centre
  for(const turn of [0,1,-1,2,-2,3,-3,4]){
    const angle=centre+turn*Math.PI/4
    const dx=-Math.sin(angle),dz=-Math.cos(angle)
    let span=cover(q.x,q.y+.62,q.z,dx,0,dz,5,level)
    for(let d=.75;d<span;d+=.75){
      const x=q.x+dx*d,z=q.z+dz*d
      if(Math.abs(x)>HALF_X-.5||Math.abs(z)>HALF_Z-.5||Math.abs(floorAt(level,x,z,q.y,0)-q.y)>.32){
        span=d;break
      }
    }
    if(span>longest){longest=span;yaw=angle}
    if(longest>=4)break
  }
  return yaw
}

// A partial Fisher-Yates draw avoids a fixed preference for the first floor
// or the most distant corner. If every point is exposed, draw among those
// with the lowest risk without postponing the existing respawn timer.
export function chooseRespawn(match,p,hazards=respawnHazards(match)){
  const zones=respawnAreas(match.level).slice(),random=match.supplies.random
  let best,lowest=Infinity,ties=0
  function take(list){
    if(list.length===1)return list.pop()
    const i=Math.floor(random()*list.length)
    const point=list[i]
    list[i]=list[list.length-1]
    list.pop()
    return point
  }
  while(zones.length&&lowest>0){
    const spots=take(zones).slice()
    while(spots.length){
      const q=take(spots),score=risk(match,p,q,hazards)
      if(!Number.isFinite(score))continue
      if(score<lowest){lowest=score;ties=1;best=q}
      else if(score===lowest){
        ties++
        if(random()<1/ties)best=q
      }
      if(!lowest)break
    }
  }
  return {...best,yaw:facing(match.level,best)}
}
