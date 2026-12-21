import {HALF_X,HALF_Z} from './level.js'
import {surfaceOf} from './terrain.js'
import {rampDistance} from './ascents.js'

export const BALL_RADIUS=.14, GRAVITY=15
const EPS=1e-6
const limit=(v,a,b)=>Math.min(b,Math.max(a,v))
const responses={
  stone:{bounce:.54,slide:.65},
  metal:{bounce:.62,slide:.73},
  wood:{bounce:.46,slide:.59},
  snow:{bounce:.30,slide:.45}
}
const geometry=new WeakMap()

// Use the same solids and openings as the map. Tunnel floors consist of a
// flat strip and two sloping rectangles, with a separate roof above them.
function colliders(level){
  const cached=geometry.get(level)
  if(cached){
    // A moving door or cabin shares the exact per-match collision boxes
    // with movement and hitscan. Static geometry stays cached.
    if(cached.revision!==level.liftRevision){
      for(const [q,b] of cached.mobile){
        q.left=b.x-b.w/2;q.right=b.x+b.w/2;q.front=b.z-b.d/2;q.back=b.z+b.d/2
        q.top=b.h;q.bottom=b.bottom
      }
      cached.revision=level.liftRevision
    }
    return cached.list
  }
  const list=level.solids.map(b=>({
    left:b.x-b.w/2,right:b.x+b.w/2,front:b.z-b.d/2,back:b.z+b.d/2,
    bottom:b.bottom??0,top:b.h,surface:surfaceOf(level,b),step:b.kind==='step'
  }))
  for(const a of level.ramps??[])list.push({
    left:a.x-a.w/2,right:a.x+a.w/2,front:a.z-a.d/2,back:a.z+a.d/2,
    bottom:0,top:a.h,surface:a.material,ramp:a
  })
  for(const t of level.tunnels){
    const flat=t.length/2-t.ramp
    for(const side of [-1,0,1]){
      const horizontal=side?t.ramp:flat*2,vertical=side*t.depth
      const length=Math.hypot(horizontal,vertical),alongX=t.axis==='x'
      const x=t.x+(alongX?side*(flat+t.ramp/2):0)
      const z=t.z+(alongX?0:side*(flat+t.ramp/2))
      const w=alongX?horizontal:t.width,d=alongX?t.width:horizontal
      list.push({left:x-w/2,right:x+w/2,front:z-d/2,back:z+d/2,
        bottom:-t.depth,top:side?0:-t.depth,surface:'metal',
        panel:{x,y:side?-t.depth/2:-t.depth,z,alongX,half:length/2,c:horizontal/length,s:vertical/length}})
    }
  }
  const mobile=(level.moving??[]).map(b=>[list[level.solids.indexOf(b)],b])
  geometry.set(level,{list,mobile,revision:level.liftRevision})
  return list
}

// Sweep a sphere along a short arc segment. Approach the closest point
// using its normal, including at corners where a flat face test is wrong.
function contact(level,b,vx,vy,vz,dt){
  let hit=null,end=dt
  const r=BALL_RADIUS
  function accept(time,nx,ny,nz,surface,depth=0,riser=false){
    if(time>=-EPS&&time<=end){
      end=Math.max(0,time)
      hit={time:end,nx,ny,nz,surface,depth:Math.max(0,depth),riser}
    }
  }
  if(vx)accept((Math.sign(vx)*(HALF_X-r)-b.x)/vx,-Math.sign(vx),0,0,'stone')
  if(vz)accept((Math.sign(vz)*(HALF_Z-r)-b.z)/vz,0,0,-Math.sign(vz),'stone')
  const X=b.x+vx*end,Y=b.y+vy*end,Z=b.z+vz*end
  const minX=Math.min(b.x,X)-r,maxX=Math.max(b.x,X)+r
  const minY=Math.min(b.y,Y)-r,maxY=Math.max(b.y,Y)+r
  const minZ=Math.min(b.z,Z)-r,maxZ=Math.max(b.z,Z)+r
  for(const box of colliders(level)){
    if(minX>box.right||maxX<box.left||minY>box.top||maxY<box.bottom||minZ>box.back||maxZ<box.front)continue
    let time=0
    for(let i=0;i<10&&time<=end;i++){
      const x=b.x+vx*time,y=b.y+vy*time,z=b.z+vz*time
      let dx=x-limit(x,box.left,box.right),dy=y-limit(y,box.bottom,box.top),dz=z-limit(z,box.front,box.back)
      const p=box.panel
      if(box.ramp){
        const [along,height]=rampDistance(box.ramp,x,y,z)
        if(box.ramp.dx)dx=along
        else dz=along
        dy=height
      }
      if(p){
        const u=p.alongX?x-p.x:z-p.z
        const h=limit(u*p.c+(y-p.y)*p.s,-p.half,p.half)
        if(p.alongX)dx=u-h*p.c
        else dz=u-h*p.c
        dy=y-p.y-h*p.s
      }
      const separation=Math.hypot(dx,dy,dz)
      if(separation<EPS)break
      const closing=-(dx*vx+dy*vy+dz*vz)/separation
      if(closing<=EPS)break
      if(separation<=r+EPS){
        accept(time,dx/separation,dy/separation,dz/separation,box.surface,r-separation,
          box.step&&Math.abs(dy)<.5*separation)
        break
      }
      time+=(separation-r)/closing
    }
  }
  return hit
}

function rebound(match,b,hit,dt){
  const {nx,ny,nz,surface}=hit
  const speed=-(nx*b.dx+ny*b.dy+nz*b.dz)
  const {bounce,slide}=responses[surface]
  // A shallow impact with the next vertical riser is still a rebound.
  // A small normal velocity into the floor instead begins rolling contact.
  const resting=speed<(hit.riser?.08:1)
  const tangent=resting?Math.exp(-(ny>.55&&ny<.9999?.7:4)*dt):slide
  const normal=resting?0:speed*bounce
  b.dx=(b.dx+speed*nx)*tangent+normal*nx
  b.dy=(b.dy+speed*ny)*tangent+normal*ny
  b.dz=(b.dz+speed*nz)*tangent+normal*nz
  const gap=hit.depth+EPS*2
  b.x+=nx*gap;b.y+=ny*gap;b.z+=nz*gap
  if(resting&&ny>.55)return {nx,ny,nz}
  // Resting contacts and near-simultaneous faces at a corner are quiet.
  if(resting||b.age-(b.lastBounce?.age??-1)<.045)return
  b.bounces++
  b.lastBounce={age:b.age,x:b.x,y:b.y,z:b.z,nx,ny,nz,surface,strength:Math.min(1,speed/10)}
  match.emit({type:'bounce',id:b.owner,seat:b.seat,life:b.life,weapon:b.kind,projectile:b.id,
    count:b.bounces,...b.lastBounce})
}

export function advanceBall(match,b,dt){
  // Reacquire the supporting face each substep so the sphere can leave a
  // lip. Project gravity onto the tangent with the inertia of a rolling
  // sphere (5/7). This slows uphill throws through zero and back downhill.
  const until=b.age+dt
  while(until-b.age>EPS){
    const slice=Math.min(1/120,until-b.age)
    let left=slice,support
    for(let i=0;i<5&&left>EPS;i++){
      let ax=0,ay=-GRAVITY,az=0
      if(support){
        const {nx,ny,nz}=support,g=GRAVITY*5/7
        ax=g*nx*ny;ay=g*(ny*ny-1);az=g*nz*ny
      }
      const vx=b.dx+ax*left*.5,vy=b.dy+ay*left*.5,vz=b.dz+az*left*.5
      const hit=contact(match.level,b,vx,vy,vz,left)
      const t=hit?hit.time:left
      b.x+=vx*t;b.y+=vy*t;b.z+=vz*t
      b.dx+=ax*t;b.dy+=ay*t;b.dz+=az*t
      b.age+=t
      left-=t
      if(!hit)break
      support=rebound(match,b,hit,slice)
    }
    b.rolling=support
    b.age+=left
  }
  b.age=until
}
