import {HALF_X,HALF_Z} from './level.js'
import {maps} from './maps.js'
import {ascentHeight,rampEntry} from './ascents.js'

const R=.35, HEIGHT=1.86, EPS=1e-6
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
const harb=maps[0]
export const overlaps=(b,x,z,r=0)=>Math.abs(x-b.x)<b.w/2+r-EPS&&Math.abs(z-b.z)<b.d/2+r-EPS
export const along=(t,x,z)=>t.axis==='x'?x-t.x:z-t.z
const across=(t,x,z)=>t.axis==='x'?z-t.z:x-t.x
export const tunnelAt=(level,x,z)=>level.tunnels.find(t=>Math.abs(along(t,x,z))<t.length/2&&Math.abs(across(t,x,z))<t.width/2)

// The middle section has two independent support surfaces. A player already
// below the roof stays below it. Both end ramps are continuous planes.
export function groundHeight(level,x,z,y){
  const t=tunnelAt(level,x,z)
  if(!t)return 0
  const run=t.length/2-Math.abs(along(t,x,z))
  if(run>=t.ramp)return y<0?-t.depth:0
  if(y>=0&&(run>t.ramp-R||Math.abs(across(t,x,z))>t.width/2-R))return 0
  return -t.depth*run/t.ramp
}
export function floorAt(level,x,z,y,r=R){
  let floor=groundHeight(level,x,z,y)
  if(y>=0)for(const a of level.ascents??[])
    if(y>=a.bottom-EPS&&overlaps(a,x,z,r))floor=Math.max(floor,ascentHeight(a,x,z,r))
  for(const b of level.boxes)
    if(b.h<=y+EPS&&b.h>floor&&overlaps(b,x,z,r))floor=b.h
  return floor
}

export function nearbyLadder(level,p){
  return level.ladders.findIndex(l=>{
    const x=p.x-l.x,z=p.z-l.z
    const d=x*l.dx+z*l.dz
    return p.y>=-.05&&p.y<l.h-EPS&&d>=R-.01&&d<=.95&&Math.abs(x*l.dz-z*l.dx)<.72
  })
}
function climb(level,p,i,dt,pace){
  p.detach=Math.max(0,(p.detach||0)-dt)
  if(!level.ladders.length||p.detach>0)return false
  const id=p.climbing?p.climbing-1:nearbyLadder(level,p)
  if(id<0)return false
  const l=level.ladders[id]
  const input=-i.x*l.dx-i.z*l.dz
  const sideways=Math.abs(i.x*l.dz-i.z*l.dx)>.83
  // Do not snap onto a ladder for one frame when the same strafe
  // would immediately detach the player on the next tick.
  if(!p.climbing&&(input<.32||i.jump||sideways))return false
  if(p.climbing&&(i.jump||sideways)){
    p.climbing=0;p.detach=.32;p.vy=i.jump?4.4:0
    return false
  }
  p.climbing=id+1
  p.grounded=false;p.vy=0
  const position=l.dx?'x':'z', lateral=l.dx?'z':'x'
  p[lateral]+=(l[lateral]-p[lateral])*Math.min(1,dt*14)
  const normal=l.dx||l.dz
  if(p.y<l.h){
    // Leave room for the rails in first-person, even when approaching at an angle.
    p[position]+=(l[position]+normal*.84-p[position])*Math.min(1,dt*14)
    p.y=clamp(p.y+Math.sign(input)*Math.min(1,Math.abs(input)*1.8)*dt*3.9*pace,0,l.h)
    if(p.y===0&&input<0){p.grounded=true;p.climbing=0}
  }else{
    // Finish the mantle even when the key is released over the top rung.
    p[position]-=normal*dt*4.7*pace
    if((p[position]-l[position])*normal<-.4){p.climbing=0;p.grounded=true}
  }
  return true
}

function moveAxis(p,level,axis,amount){
  const limit=axis==='x'?HALF_X:HALF_Z
  const old=p[axis]
  const under=p.y<0&&tunnelAt(level,p.x,p.z)
  p[axis]=clamp(old+amount,-limit+R,limit-R)
  if(p.y<0){
    const t=tunnelAt(level,p.x,p.z)
    if(t){
      const q=Math.abs(along(t,p.x,p.z))
      if(axis!==t.axis){
        p[axis]=clamp(p[axis],t[axis]-t.width/2+R,t[axis]+t.width/2-R)
      }
      if(q<t.length/2-t.ramp+R&&p.y+HEIGHT>-.42+EPS)p[axis]=old
    }else if(p.y<-.15||axis!==under?.axis){
      p[axis]=old
    }
  }
  // Approach from the foot or an adjacent tread, never snap up a tall
  // side face. Resolve the lip before testing the adjoining deck wall.
  if(p.y>=0)for(const a of level.ascents??[]){
    if(p.y<a.bottom-EPS||!overlaps(a,p.x,p.z,R))continue
    const height=ascentHeight(a,p.x,p.z,R)
    if(height>p.y+.21){p[axis]=old;return}
    if(p.grounded&&p.vy<=0&&height>p.y)p.y=height
  }
  for(const b of level.boxes){
    if(p.y>=b.h-EPS||p.y+HEIGHT<=(b.bottom||0)+EPS||!overlaps(b,p.x,p.z,R))continue
    const side=axis==='x'?b.w:b.d
    p[axis]=b[axis]+(old<b[axis]?-1:1)*(side/2+R)
  }
}

export function travel(p,i,dt,scale,level=harb,pace=1){
  if(climb(level,p,i,dt,pace))return
  const follow=p.grounded&&!i.jump
  if(p.grounded&&i.jump)p.vy=7.4
  p.vy-=22*dt
  moveAxis(p,level,'x',i.x*scale)
  moveAxis(p,level,'z',i.z*scale)
  const floor=floorAt(level,p.x,p.z,p.y)
  let ceiling=Infinity
  for(const b of level.boxes){
    if(b.bottom>0&&p.y+HEIGHT<=b.bottom+EPS&&overlaps(b,p.x,p.z,R))
      ceiling=Math.min(ceiling,b.bottom-HEIGHT)
  }
  if(p.y<0&&level.roofs.some(b=>overlaps(b,p.x,p.z,R)))ceiling=Math.min(ceiling,-.42-HEIGHT)
  p.y+=p.vy*dt
  if(p.y>ceiling){p.y=ceiling;p.vy=0}
  p.grounded=p.y<=floor+EPS||(follow&&p.y-floor<.15)
  if(p.grounded){p.y=floor;p.vy=0}
}

// Distance along a ray to an axis-aligned game collision volume.
export function ray(x,y,z,dx,dy,dz,cx,cz,w,d,bottom,top) {
  const a=(cx-w-x)/dx,b=(cx+w-x)/dx,c=(cz-d-z)/dz,e=(cz+d-z)/dz,f=(bottom-y)/dy,g=(top-y)/dy
  const near=Math.max(0,Math.min(a,b),Math.min(c,e),Math.min(f,g))
  return near<=Math.min(Math.max(a,b),Math.max(c,e),Math.max(f,g))?near:Infinity
}
// Both the thrown spheres and the light trails use the arena's material tags.
export function surfaceOf(level,box){
  if(box.material)return box.material
  if(!box.kind)return box.bottom===-.42?'metal':level.id==='glacier'?'snow':'stone'
  if(box.kind==='case'||box.kind==='crate'||(level.id==='garden'&&box.kind==='deck'))return 'wood'
  if(['cargo','power','walk','deck'].includes(box.kind))return 'metal'
  return 'stone'
}

// Callers doing visibility checks only need distance. The optional contact
// also reports the entering face of the nearest solid for reflected paths.
export function cover(x,y,z,dx,dy,dz,limit=75,level=harb,contact){
  const above=y>0&&y+dy*limit>0
  let nearest=null
  const vx=dx||1e-10,vy=dy||1e-10,vz=dz||1e-10
  for(const b of above?(level.targets??level.boxes):level.solids){
    const hit=ray(x,y,z,vx,vy,vz,b.x,b.z,b.w/2,b.d/2,b.bottom||0,b.h)
    if(hit<limit){limit=hit;nearest=b}
  }
  for(const a of level.ramps??[]){
    const entry=ray(x,y,z,vx,vy,vz,a.x,a.z,a.w/2,a.d/2,0,a.h)
    if(entry>=limit)continue
    const hit=rampEntry(a,entry,x,y,z,dx,dy,dz)
    if(hit>=limit)continue
    limit=hit
    nearest=hit===entry?a:null
    if(contact&&!nearest){
      const length=Math.hypot(a.length,a.h)
      Object.assign(contact,{nx:-a.dx*a.h/length,ny:a.length/length,nz:-a.dz*a.h/length,surface:a.material})
    }
  }
  if(contact&&nearest){
    const b=nearest
    const tx=dx?(b.x-Math.sign(dx)*b.w/2-x)/dx:-Infinity
    const ty=dy?((dy>0?b.bottom||0:b.h)-y)/dy:-Infinity
    const tz=dz?(b.z-Math.sign(dz)*b.d/2-z)/dz:-Infinity
    const entry=Math.max(tx,ty,tz)
    const nx=tx===entry?-Math.sign(dx):0,ny=ty===entry?-Math.sign(dy):0,nz=tz===entry?-Math.sign(dz):0
    const length=Math.hypot(nx,ny,nz)
    Object.assign(contact,{nx:nx/length,ny:ny/length,nz:nz/length,surface:surfaceOf(level,b)})
  }
  if(above)return limit
  for(const t of level.tunnels){
    const length=t.length/2,flat=length-t.ramp
    const origin=along(t,x,z),direction=t.axis==='x'?dx:dz
    for(const side of [-1,0,1]){
      const slope=side*t.depth/t.ramp
      const hit=(-t.depth-y+slope*(origin-side*flat))/(dy-slope*direction)
      if(!(hit>=0&&hit<limit))continue
      const u=origin+hit*direction
      if(side?(side*u<flat||side*u>length):Math.abs(u)>flat)continue
      if(Math.abs(across(t,x+dx*hit,z+dz*hit))>t.width/2)continue
      limit=hit
      if(contact){
        const ny=1/Math.hypot(1,slope)
        Object.assign(contact,{nx:t.axis==='x'?-slope*ny:0,ny,nz:t.axis==='z'?-slope*ny:0,surface:'metal'})
      }
    }
  }
  return limit
}
export function clearView(x,y,z,X,Y,Z,level=harb){
  const dx=X-x,dy=Y-y,dz=Z-z,dist=Math.hypot(dx,dy,dz)||1
  return cover(x,y,z,dx/dist,dy/dist,dz/dist,dist,level)>=dist-.01
}
