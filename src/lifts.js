// Indoor geometry is immutable. Every match (and each rendered view) owns
// its own moving boxes. Only the small plain state below crosses the mesh.
export const FLOOR=4.6
export const CABIN=2.2,DOOR=1.34,THRESHOLD=2.08,CLEAR=3.04
const travelTime=(a,b)=>.56+Math.abs(a-b)*1.22
const doorTime=.56
export const storey=(level,y)=>Math.min(level.floors.length-1,Math.max(0,Math.floor((y+.45)/FLOOR)))
export const liftPoint=(s,u,v)=>({x:s.x+s.dz*u+s.dx*v,z:s.z-s.dx*u+s.dz*v})
export const liftLocal=(s,p)=>({u:(p.x-s.x)*s.dz-(p.z-s.z)*s.dx,v:(p.x-s.x)*s.dx+(p.z-s.z)*s.dz})
export const liftName=i=>String.fromCharCode(65+i)
export const liftStatus=c=>({idle:'待梯',opening:'开门中',open:'已开门',closing:'关门中',moving:c.to>c.at?'上行':'下行'})[c.phase]
export const panelY=(floor,count)=>1.47+(floor-(count-1)/2)*.36
export function freshLifts(level){
  return level.shafts?.map(()=>({at:0,to:0,y:0,phase:'idle',door:0,time:0,queue:[]}))
}
export function validLifts(level,cars){
  if(!level.shafts)return cars==null
  const ok=n=>Number.isInteger(n)&&n>=0&&n<level.floors.length
  return Array.isArray(cars)&&cars.length===level.shafts.length&&cars.every(c=>
    c&&ok(c.at)&&ok(c.to)&&Number.isFinite(c.y)&&c.y>=0&&c.y<=(level.floors.length-1)*FLOOR&&
    Number.isFinite(c.time)&&c.time>=0&&Number.isFinite(c.door)&&c.door>=0&&c.door<=1&&
    ['idle','moving','closing','opening','open'].includes(c.phase)&&
    (c.phase==='moving'?c.at!==c.to&&c.door===0:c.at===c.to&&Math.abs(c.y-c.at*FLOOR)<1e-5)&&
    Array.isArray(c.queue)&&c.queue.length<=level.floors.length&&c.queue.every(ok)&&new Set(c.queue).size===c.queue.length)
}

export function liftBox(s,kind,u,v,w,d,bottom,h){
  return {...liftPoint(s,u,v),kind,w:s.dx?d:w,d:s.dx?w:d,bottom,h,material:'metal'}
}
export function shaftWalls(s,count){
  const top=count*FLOOR
  const parts=[liftBox(s,'shaft',0,-THRESHOLD,4.4,.24,0,top)]
  for(const side of [-1,1]){
    parts.push(liftBox(s,'shaft',side*THRESHOLD,0,.24,3.92,0,top))
    parts.push(liftBox(s,'jamb',side*(CABIN+DOOR)/2,THRESHOLD,CABIN-DOOR,.24,0,top))
  }
  for(let n=0;n<count;n++)parts.push(liftBox(s,'lintel',0,THRESHOLD,DOOR*2,.24,n*FLOOR+CLEAR,(n+1)*FLOOR))
  return parts
}

// Use sliding solid panels. At full opening they are stowed in the jambs.
// The shaft is always sealed on floors at which there is no car.
export function movingLevel(base,cars=freshLifts(base)){
  if(!base.shafts)return base
  const moving=[]
  const rigs=base.shafts.map(s=>{
    const floor=liftBox(s,'liftFloor',0,0,4.08,4.08,-.22,0)
    const roof=liftBox(s,'liftRoof',0,0,4.08,4.08,CLEAR,CLEAR+.19)
    moving.push(floor,roof)
    const doors=base.floors.map((_,i)=>[-1,1].map(side=>{
      const panel=liftBox(s,'door',side*DOOR/2,THRESHOLD,DOOR,.22,i*FLOOR,i*FLOOR+CLEAR)
      moving.push(panel)
      return panel
    }))
    return {floor,roof,doors}
  })
  const level={...base,base,rigs,moving,boxes:base.boxes.concat(moving),targets:base.targets.concat(moving),solids:base.solids.concat(moving)}
  syncLifts(level,cars)
  return level
}
export function syncLifts(level,cars){
  if(!level.rigs||!cars)return
  level.cars=cars
  for(const [i,rig] of level.rigs.entries()){
    const c=cars[i],s=level.shafts[i]
    if(rig.floor.h===c.y&&rig.at===c.at&&rig.door===c.door)continue
    rig.at=c.at;rig.door=c.door
    level.liftRevision=(level.liftRevision??0)+1
    rig.floor.h=c.y;rig.floor.bottom=c.y-.22
    rig.roof.bottom=c.y+CLEAR;rig.roof.h=rig.roof.bottom+.19
    for(const [n,doors] of rig.doors.entries()){
      const fraction=c.at===n?c.door:0
      for(let j=0;j<2;j++){
        const b=doors[j],side=j===0?-1:1
        const span=Math.max(.012,DOOR*(1-fraction))
        const u=side*(DOOR*(1+fraction)/2+(fraction===1?.01:0))
        b[s.dx?'d':'w']=span
        const pos=liftPoint(s,u,THRESHOLD)
        b.x=pos.x;b.z=pos.z
      }
    }
  }
}

export function liftAccess(level,cars,p){
  if(!level.shafts||!cars||!p||p.hp<=0)return
  for(const [i,s] of level.shafts.entries()){
    const {u,v}=liftLocal(s,p)
    if(Math.abs(u)>2.35||v< -2||v>4.5)continue
    const car=cars[i]
    if(v<THRESHOLD&&Math.abs(u)<1.97&&p.y>=car.y-.12&&p.y<car.y+1.6)
      return {id:i,inside:true,floor:car.at,car}
    const floor=storey(level,p.y)
    if(v>=THRESHOLD&&Math.abs(p.y-floor*FLOOR)<.45)return {id:i,inside:false,floor,car}
  }
}

// Riders see the nearest stop on the indicator, the route hint and the
// minimap. On foot, keep the current floor until reaching the landing.
export function displayFloor(level,p,access=liftAccess(level,level.cars,p)){
  return access?.inside?Math.round(access.car.y/FLOOR):storey(level,p.y)
}

// Button centres match the physical panel and work with either approach
// direction. Keyboard and touch also have accessible contextual controls.
export function aimedButton(level,access,p,yaw,pitch){
  const s=level.shafts[access.id],{u,v}=liftLocal(s,p)
  const du=-Math.sin(yaw)*s.dz+Math.cos(yaw)*s.dx
  const dv=-Math.sin(yaw)*s.dx-Math.cos(yaw)*s.dz
  if(Math.abs(dv)<.01)return
  const {inside,car,floor}=access
  const d=((inside?-1.87:2.31)-v)/dv
  if(d<0||d>4.8)return
  const X=u+d*du,Y=p.y+1.58+Math.tan(pitch)*d-(inside?car.y:FLOOR*floor)
  if(!inside)return Math.abs(X-1.72)<.28&&Math.abs(Y-1.26)<.33?floor:undefined
  if(Math.abs(X)>.47)return
  return level.floors.findIndex((_,i)=>Math.abs(Y-panelY(i,level.floors.length))<=.18)
}

export function requestFloor(car,floor){
  if(car.phase!=='moving'&&floor===car.at){
    if(car.phase!=='open')car.phase='opening'
    car.time=0
    return
  }
  if(car.phase==='moving'&&car.to===floor||car.queue.includes(floor))return
  car.queue.push(floor)
}
export function useLift(level,cars,p,id,floor){
  const a=liftAccess(level,cars,p)
  if(!a||a.id!==id||!Number.isInteger(floor)||floor<0||floor>=level.floors.length||
     !a.inside&&a.floor!==floor)return ''
  requestFloor(a.car,floor)
  return a.inside?liftName(id)+' 梯 · '+(floor+1)+'F':liftName(id)+' 梯 · 已呼叫'
}

export function doorBlocked(s,c,players){
  return players.some(p=>{
    if(p.hp<=0||p.y<c.y-.08||p.y>=c.y+CLEAR)return false
    const {u,v}=liftLocal(s,p)
    return Math.abs(u)<DOOR+.35&&Math.abs(v-THRESHOLD)<.56
  })
}

function beginTravel(car){
  car.to=car.queue.shift()
  car.phase='moving'
  car.time=0
}
export function inCabin(s,c,o){
  const {u,v}=liftLocal(s,o)
  return Math.abs(u)<=1.98&&Math.abs(v)<=1.98&&o.y>=c.y-.001&&o.y<c.y+CLEAR
}
function ride(s,c,match,dy){
  if(!dy)return
  const inside=o=>inCabin(s,c,o)
  for(const p of match.players)if(inside(p)){
    p.y+=dy
    if(p.fall)p.fall.floor+=dy
  }
  for(const item of match.loot)if(item.source==='drop'&&inside(item))item.y+=dy
  for(const b of match.projectiles)if(inside(b))b.y+=dy
  // Smoke stays in the cabin, including the vertical clipping interval.
  for(const fog of match.clouds)if(inside(fog)){
    fog.y+=dy;fog.hi[1]+=dy;fog.lo[1]+=dy
  }
}
export function advanceLifts(match,dt){
  const {lifts,level}=match
  for(const [i,c] of lifts.entries()){
    const s=level.shafts[i]
    if(c.phase==='moving'){
      c.time+=dt
      const t=Math.min(1,c.time/travelTime(c.at,c.to))
      const y=t===1?c.to*FLOOR:(c.at+(c.to-c.at)*t*t*(3-2*t))*FLOOR
      ride(s,c,match,y-c.y)
      c.y=y
      if(t===1){
        c.at=c.to;c.phase='opening';c.time=0
      }
      continue
    }
    if(c.phase==='idle'){
      if(c.queue.length)beginTravel(c)
      continue
    }
    const blocked=doorBlocked(s,c,match.players)
    if(c.phase==='closing'&&blocked){c.phase='opening';c.time=0}
    if(c.phase==='opening'){
      c.door=Math.min(1,c.door+dt/doorTime)
      if(c.door===1){c.phase='open';c.time=0}
    }else if(c.phase==='open'){
      c.time=blocked?0:c.time+dt
      if(c.time>=(c.queue.length?1.35:3.2)){c.phase='closing';c.time=0}
    }else if(c.phase==='closing'){
      c.door=Math.max(0,c.door-dt/doorTime)
      if(!c.door){
        if(c.queue.length)beginTravel(c)
        else c.phase='idle'
      }
    }
  }
  syncLifts(level,lifts)
}
export function interpolateLifts(previous,current,t){
  if(!previous||!current||t>=1)return current
  if(t<=0)return previous
  return current.map((c,i)=>{
    const a=previous[i]
    if(!a)return c
    // The destination and phase change on a simulation boundary. Taking
    // them early can show a moving car with its doors still open.
    return {...a,y:a.y+(c.y-a.y)*t,door:a.door+(c.door-a.door)*t}
  })
}
