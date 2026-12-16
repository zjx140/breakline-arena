import {HALF_X,HALF_Z} from './level.js'
import {surfaceOf} from './terrain.js'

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
  if(geometry.has(level))return geometry.get(level)
  const list=level.solids.map(b=>({
    left:b.x-b.w/2,right:b.x+b.w/2,front:b.z-b.d/2,back:b.z+b.d/2,
    bottom:b.bottom??0,top:b.h,surface:surfaceOf(level,b)
  }))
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
  geometry.set(level,list)
  return list
}

// Sweep a sphere along a short arc segment. Approach the closest point
// using its normal, including at corners where a flat face test is wrong.
function contact(level,b,vx,vy,vz,dt){
  let hit=null,end=dt
  const r=BALL_RADIUS
  function accept(time,nx,ny,nz,surface,depth=0){
    if(time>=-EPS&&time<=end){
      end=Math.max(0,time)
      hit={time:end,nx,ny,nz,surface,depth:Math.max(0,depth)}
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
        accept(time,dx/separation,dy/separation,dz/separation,box.surface,r-separation)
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
  const resting=speed<1
  const tangent=resting?Math.exp(-4*dt):slide
  const normal=resting?0:speed*bounce
  b.dx=(b.dx+speed*nx)*tangent+normal*nx
  b.dy=(b.dy+speed*ny)*tangent+normal*ny
  b.dz=(b.dz+speed*nz)*tangent+normal*nz
  const gap=hit.depth+EPS*2
  b.x+=nx*gap;b.y+=ny*gap;b.z+=nz*gap
  // Resting contacts and near-simultaneous faces at a corner are quiet.
  if(resting||b.age-(b.lastBounce?.age??-1)<.045)return
  b.bounces++
  b.lastBounce={age:b.age,x:b.x,y:b.y,z:b.z,nx,ny,nz,surface,strength:Math.min(1,speed/10)}
  match.emit({type:'bounce',id:b.owner,seat:b.seat,life:b.life,weapon:b.kind,projectile:b.id,
    count:b.bounces,...b.lastBounce})
}

export function advanceBall(match,b,dt){
  // Resolve the unused part of a time step after each contact. On a flat
  // floor a slow ball rolls with drag instead of repeatedly hitting it.
  const until=b.age+dt
  while(until-b.age>EPS){
    const slice=Math.min(1/120,until-b.age)
    let left=slice
    for(let i=0;i<5&&left>EPS;i++){
      const vy=b.dy-GRAVITY*left*.5
      const hit=contact(match.level,b,b.dx,vy,b.dz,left)
      const t=hit?hit.time:left
      b.x+=b.dx*t;b.y+=vy*t;b.z+=b.dz*t
      b.dy-=GRAVITY*t
      b.age+=t
      left-=t
      if(!hit)break
      rebound(match,b,hit,slice)
      if(hit.ny>.9999&&Math.abs(b.dy)<EPS){
        // Keep the tangential sweep (a rolling ball can still hit a wall).
        b.dy=GRAVITY*left*.5
      }
    }
    b.age+=left
  }
  b.age=until
}
