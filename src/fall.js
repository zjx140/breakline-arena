import {groundHeight,floorAt,overlaps} from './terrain.js'
import {ascentHeight} from './ascents.js'
import {HALF_X,HALF_Z} from './level.js'
import {maps} from './maps.js'

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))

// Check the entire travel corridor, including the outer quay walls. This is
// evaluated only once per fall, never for the main first-person camera.
function room(x,z,y,angle,length,r,level,body=false) {
  const dx=Math.sin(angle), dz=Math.cos(angle)
  for(let d=.1;d<=length+.001;d+=.1){
    const X=x+d*dx, Z=z+d*dz
    if(Math.abs(X)>HALF_X-r||Math.abs(Z)>HALF_Z-r-.12||
      level.solids.some(b=>b.h>y&&(b.bottom??0)<=y&&overlaps(b,X,Z,r))||
      (y>=0&&level.ramps?.some(a=>overlaps(a,X,Z,r)&&ascentHeight(a,X,Z)>y))||
      (body&&Math.abs(floorAt(level,X,Z,y,0)-y)>.48)||
      (!body&&y<0&&groundHeight(level,X,Z,y)>y-.14))return d-.1
  }
  return length
}

// Select a clear resting direction. A character jumping in the open drops
// onto the quay, while one standing on a narrow barrier falls along its top.
export function planFall(p, self=false, players=[],level=maps[0]) {
  const wall=level.boxes.find(b=>b.kind==='wall'&&b.h<=1&&b.h<=p.y+.001&&overlaps(b,p.x,p.z,.35))
  const floor=floorAt(level,p.x,p.z,p.y)
  const yaw=p.yaw+p.recoilX, side=(p.id+p.life)%2?1:-1
  let x=p.x,z=p.z,turn=0
  if(wall){
    const angle=(Math.sin(yaw)+wall.x-x)<0?-Math.PI/2:Math.PI/2
    turn=Math.atan2(Math.sin(angle-yaw),Math.cos(angle-yaw))
    x=clamp(x,wall.x-wall.w/2+(angle>0?.65:1.91),wall.x+wall.w/2-(angle>0?1.91:.65))
    z=wall.z
  }else{
    let best=-Infinity
    const nearby=players.filter(q=>q.id!==p.id&&q.hp<=0&&q.spawnIn>.55&&Math.hypot(q.x-x,q.z-z)<4)
    for(let i=0;i<=16;i++){
      const offset=side*(i%2?1:-1)*Math.ceil(i/2)*Math.PI/8
      const angle=yaw+offset
      let score=room(x,z,floor+.01,angle,1.7,.32,level,true)-.09*Math.abs(offset)
      // Give nearby fallen players room even if two are eliminated together.
      for(const q of nearby){
        const dx=q.x+Math.sin(q.yaw)-x, dz=q.z+Math.cos(q.yaw)-z
        const separation=Math.hypot(dx-Math.sin(angle),dz-Math.cos(angle))
        score-=Math.max(0,1.15-separation)
      }
      if(score>best){best=score;turn=offset}
      if(best>=1.7)break
    }
  }
  const plan={x,z,yaw,turn,side,floor,life:p.life}
  if(self){
    let best=-Infinity
    for(const offset of [.79,-.79,1.26,-1.26,0,1.88,-1.88,2.52,-2.52,Math.PI]){
      const angle=yaw+side*offset
      let distance=room(p.x,p.z,floor+1.45,angle,2.9,.26,level)
      if(floor<0)distance=Math.min(distance,room(p.x,p.z,floor+2.28,angle,2.9,.26,level))
      const score=distance-.24*Math.abs(Math.abs(offset)-.79)
      if(score>best){
        plan.dx=distance*Math.sin(angle)
        plan.dz=distance*Math.cos(angle)
        best=score
      }
    }
  }
  return plan
}
