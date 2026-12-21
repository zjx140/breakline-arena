import {FLOOR,liftAccess,liftPoint,requestFloor} from './lifts.js'
import {overlaps} from './terrain.js'
import {pointOn} from './ascents.js'

const cache=new WeakMap()
const step=.75
const distance=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z)
function aim(p,q){
  const d=Math.max(.09,distance(p,q))
  return {x:.76*(q.x-p.x)/d,z:.76*(q.z-p.z)/d,jump:false}
}
const still={x:0,z:0,jump:false}

// A separate walking graph per level keeps the opposite side of a floor
// opening from appearing adjacent. Lifts and stair flights are explicit
// transitions, so closed shafts are never used as ordinary shortcuts.
function graph(level,n){
  const y=n*FLOOR
  const obstacles=level.boxes.filter(b=>b.h>y+.01&&b.bottom<y+1.86)
  for(const a of level.ascents)if(a.floor===n||a.floor+1===n)obstacles.push(a)
  for(const s of level.shafts)obstacles.push({...s,w:4.4,d:4.4})
  const walks=level.boxes.filter(b=>b.kind==='walk'&&b.h===y)
  function clear(p,r=.42){
    if(Math.abs(p.x)>26-r||Math.abs(p.z)>24-r||obstacles.some(b=>overlaps(b,p.x,p.z,r)))return false
    return !level.openings[n].some(b=>overlaps(b,p.x,p.z,r))||walks.some(b=>overlaps(b,p.x,p.z,r))
  }
  const cells=new Map(),nodes=[]
  const key=(i,j)=>i*128+j
  for(let i=-34;i<=34;i++)for(let j=-31;j<=31;j++){
    const p={x:i*step,z:j*step,i,j}
    if(!clear(p))continue
    p.index=nodes.length
    p.links=[]
    nodes.push(p)
    cells.set(key(i,j),p)
  }
  for(const p of nodes)for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
    if(!i&&!j)continue
    const q=cells.get(key(p.i+i,p.j+j))
    if(!q)continue
    if(i&&j&&(!cells.has(key(p.i+i,p.j))||!cells.has(key(p.i,p.j+j))))continue
    p.links.push(q.index)
  }
  function nearest(p){
    const x=Math.round(p.x/step),z=Math.round(p.z/step)
    let best=Infinity,next
    for(let i=x-2;i<=x+2;i++)for(let j=z-2;j<=z+2;j++){
      const q=cells.get(key(i,j))
      if(!q)continue
      const d=distance(q,p)
      if(d<best){best=d;next=q}
    }
    return next
  }
  const tree=new Int32Array(nodes.length),todo=new Int32Array(nodes.length)
  function route(p,end){
    const from=nearest(p),to=nearest(end)
    if(!from||!to)return []
    tree.fill(-1)
    tree[from.index]=from.index
    todo[0]=from.index
    for(let i=0,count=1;i<count&&tree[to.index]<0;i++){
      const id=todo[i]
      for(const dest of nodes[id].links)if(tree[dest]<0){
        tree[dest]=id
        todo[count++]=dest
      }
    }
    if(tree[to.index]<0)return []
    const path=[end]
    let last
    for(let k=to.index;;k=tree[k]){
      const q=nodes[k],v=nodes[tree[k]]
      const direction=key(q.i-v.i,q.j-v.j)
      if(direction!==last&&distance(q,path.at(-1))>.06)path.push({x:q.x,z:q.z})
      last=direction
      if(k===from.index)break
    }
    return path.reverse()
  }
  const patrol=[-1,1].map(s=>nodes.filter(q=>s*q.z>9&&s*q.z<18&&clear(q,1)))
  return {clear,route,patrol}
}

export function indoorNavigation(level){
  const base=level.base??level
  if(!cache.has(base))cache.set(base,{floors:base.floors.map((_,n)=>graph(base,n))})
  return cache.get(base)
}

function plan(p,b){
  const {level,nav}=b
  const n=Math.round(p.y/FLOOR),last=level.floors.length-1
  const access=liftAccess(level,level.cars,p)
  if(access?.inside){
    b.ride={id:access.id,from:access.car.at,dest:access.car.to,step:'board'}
    b.path=[]
    return
  }
  const flight=level.ascents.find(a=>p.y>=a.bottom-.01&&p.y<=a.bottom+FLOOR+.02&&overlaps(a,p.x,p.z,.35))
  if(flight){
    const high=p.y-flight.bottom>FLOOR/2
    b.path=[pointOn(flight,high?flight.length+1.08:-1.08)]
    return
  }
  if(!b.job){
    const role=(p.id%5+p.life-1+b.turn++)%5
    const dest=role===0?0:role===1?1:role===2?last:role===3?Math.min(last,2):last
    b.job={floor:dest,ride:role===4,side:p.z>=0?0:1}
  }
  const {floor,side}=b.job
  const layer=nav.floors[n]
  if(n===floor){
    const options=layer.patrol[side]
    const target=options[Math.floor(Math.random()*options.length)]
    b.path=layer.route(p,{x:target.x,z:target.z})
    b.job=null
    return
  }
  if(b.job.ride&&level.cars){
    const options=level.shafts.map((s,id)=>({id,front:liftPoint(s,0,3.75)}))
      .sort((a,c)=>distance(p,a.front)-distance(p,c.front))
    for(const opt of options){
      const path=layer.route(p,opt.front)
      if(!path.length)continue
      b.ride={id:opt.id,from:n,dest:floor,step:'wait',time:0}
      b.path=path
      return
    }
  }
  const up=floor>n
  const steps=level.ascents.filter(a=>a.floor===(up?n:n-1))
    .map(a=>({from:pointOn(a,up?-1.08:a.length+1.08),to:pointOn(a,up?a.length+1.08:-1.08)}))
    .sort((a,c)=>distance(p,a.from)-distance(p,c.from))
  for(const flight of steps){
    const path=layer.route(p,flight.from)
    if(!path.length)continue
    b.path=[...path,flight.to]
    return
  }
  b.job=null
  b.path=[]
}

function ride(p,b,dt){
  const r=b.ride,c=b.level.cars[r.id],s=b.level.shafts[r.id]
  if(r.step==='wait'){
    r.time+=dt
    if(r.time>13){
      b.ride=null
      if(b.job)b.job.ride=false
      return still
    }
    if(!r.called){
      requestFloor(c,r.from)
      r.called=true
    }
    if(c.at!==r.from||c.door<.96)return still
    r.step='board'
  }
  if(r.step==='board'){
    const pt=liftPoint(s,(p.id%3-1)*.52,-.35)
    if(distance(p,pt)>.15){
      if(c.door<.55&&liftAccess(b.level,b.level.cars,p)?.inside!==true){
        r.step='wait';r.called=false
        return still
      }
      return aim(p,pt)
    }
    r.step='ride'
    requestFloor(c,r.dest)
  }
  if(r.step==='ride'){
    if(c.at!==r.dest||c.door<.96)return still
    r.step='exit'
  }
  const exit=liftPoint(s,0,3.75)
  if(distance(p,exit)>.15)return aim(p,exit)
  b.ride=null
  return still
}

export function indoorMove(p,b,dt){
  if(!p.grounded)return still
  if(!b.path?.length&&!b.ride)plan(p,b)
  while(b.path?.length&&distance(p,b.path[0])<.13)b.path.shift()
  if(b.path?.length){
    if(!b.last||distance(p,b.last)>.22){
      b.last={x:p.x,z:p.z};b.blocked=0
    }else if((b.blocked+=dt)>1.1){
      b.path=b.ride=b.last=null
      if(b.job)b.job.ride=false
      return still
    }
    return aim(p,b.path[0])
  }
  b.last=null
  return b.ride?ride(p,b,dt):still
}
