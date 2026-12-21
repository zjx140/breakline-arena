import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Match} from '../src/match.js'
import {weapons} from '../src/gear.js'
import {maps} from '../src/maps.js'
import {GLINT_LENGTH} from '../src/ricochet.js'
import {HALF_X,HALF_Z} from '../src/level.js'

const length=v=>Math.hypot(...v)
const dot=(a,b)=>a.reduce((total,x,i)=>total+x*b[i],0)
const normal=p=>[p.nx,p.ny,p.nz]
const position=p=>[p.x,p.y,p.z]
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b)
function direction(a,b){
  const d=b.map((x,i)=>x-a[i])
  return d.map(x=>x/length(d))
}
function fire(map,from,to,weapon='ak',rival){
  const m=new Match(1,map)
  const p=m.join({}),q=m.join({})
  m.players=[p,q]
  const w=weapons[weapon],slot=w.kind==='pistol'?1:0
  const d=direction(from,to)
  Object.assign(p,{x:from[0],y:from[1]-1.58,z:from[2],yaw:Math.atan2(-d[0],-d[2]),pitch:Math.asin(d[1]),slot,shield:0})
  p[slot?'secondary':'primary']=weapon
  if(rival)Object.assign(q,{x:rival[0],y:rival[1],z:rival[2],shield:0,hp:30,armor:20})
  const before=structuredClone([m.score,p,q])
  m.shoot(p,{...w,spread:0})
  const {events}=m.snapshot()
  const [shot]=events
  assert.equal(shot.type,'shot')
  assert.deepEqual(shot.end,position(shot.paths[0][0]))
  assert.equal(shot.paths.length,w.pellets)
  return {m,shot,p,q,before,events}
}

function checkPath(path,origin){
  assert.ok(path.length<=2&&path.length>0)
  if(path.length===2){
    const [start,tip]=path
    assert.equal(tip.surface,undefined)
    assert.ok(Math.hypot(tip.x-start.x,tip.y-start.y,tip.z-start.z)<=.32+1e-8)
  }
  for(const [i,point] of path.entries()){
    const coords=position(point)
    assert.ok(coords.every(Number.isFinite))
    assert.ok(Math.abs(point.x)<=HALF_X+.001&&Math.abs(point.z)<=HALF_Z+.001)
    if(!point.surface){assert.equal(i,path.length-1);continue}
    assert.ok(['stone','metal','wood','snow'].includes(point.surface))
    const n=normal(point)
    near(length(n),1)
    const incoming=direction(i===0?origin:position(path[i-1]),coords)
    assert.ok(dot(incoming,n)<0)
    if(i===path.length-1)continue
    const outgoing=direction(coords,position(path[i+1]))
    for(let j=0;j<3;j++)near(outgoing[j],incoming[j]-2*dot(incoming,n)*n[j])
  }
}

test('wall, ground, bridge ceiling, tunnel roof and both ramp axes produce surface-aligned effects',()=>{
  for(const [map,origin,target,n] of [
    ['harbor',[0,1.58,8],[1,1.1,2.5],[0,0,1]],
    ['harbor',[0,1.58,21],[0,0,13],[0,1,0]],
    ['canyon',[-2,1.58,0],[.6,4.05,0],[0,-1,0]],
    ['canyon',[0,-1.72,0],[.7,-.42,.3],[0,-1,0]],
    ['canyon',[0,-1.72,0],[.7,-3.3,.3],[0,1,0]],
    ['canyon',[.8,1.58,13],[0,-1.65,12],[0,1,-.55]],
    ['garden',[15,1.58,.8],[15.5,-1.65,0],[-.55,1,0]],
    ['garden',[-15,1.58,.8],[-15.5,-1.65,0],[.55,1,0]]
  ]){
    const {shot}=fire(map,origin,target)
    const [path]=shot.paths
    assert.ok(path.length>1,map)
    position(path[0]).forEach((x,i)=>near(x,target[i]))
    normal(path[0]).forEach((x,i)=>near(x,n[i]/length(n)))
    checkPath(path,origin)
  }
})

test('all 34 items, including every pellet, leave an unprotected avatar on the reflected path untouched',()=>{
  const origin=[8.4,1.58,5],target=[8.4,0,2]
  const guns=Object.values(weapons).filter(w=>w.mode)
  assert.equal(guns.length,34)
  for(const w of guns){
    const {m,shot,p,q,before,events}=fire('harbor',origin,target,w.id,[8.4,0,1.74])
    assert.equal(events.length,1)
    for(const path of shot.paths){
      checkPath(path,origin)
      const [a,b]=path
      assert.ok(a.z>q.z&&b.z<q.z)
      const t=(q.z-a.z)/(b.z-a.z)
      near(a.x+(b.x-a.x)*t,q.x)
      const y=a.y+(b.y-a.y)*t
      assert.ok(y>0&&y<.82)
    }
    assert.deepEqual(m.score,before[0])
    assert.deepEqual(q,before[2])
    assert.equal(p.damage,0)
    assert.equal(p.streak,0)
    assert.equal(p.kills,0)
    assert.equal(m.snapshot().events.length,0)
  }
})

test('a single short glint stops at nearby geometry without a second impact, and direct hits stay unchanged',()=>{
  const from=[0,1.58,8]
  const [path]=fire('harbor',from,[0,0,2.6]).shot.paths
  checkPath(path,from)
  assert.equal(path.length,2)
  assert.equal(GLINT_LENGTH,.32)
  near(path[1].z,2.5)
  assert.ok(path[1].y>0&&path[1].y<.04)
  assert.deepEqual(Object.keys(path[1]),['x','y','z'])
  const direct=fire('harbor',from,[0,1.3,5],'ak',[0,0,5])
  assert.equal(direct.events.length,2)
  assert.equal(direct.events[1].type,'hit')
  assert.equal(direct.shot.paths[0].length,1)
  assert.equal(direct.shot.paths[0][0].surface,undefined)
  assert.ok(direct.p.damage>0&&direct.q.hp<30)
})

test('open sky, map limits and material tags stay distinct across all maps',()=>{
  for(const map of maps){
    const base=map.spawns[0][0],origin=[base.x,1.58,base.z]
    const up=fire(map.id,origin,[base.x,20,base.z+.3]).shot.paths[0]
    if(map.floors){
      assert.equal(up[0].ny,-1)
      assert.equal(up[0].surface,'stone')
    }else{
      assert.equal(up.length,1)
      assert.equal(up[0].surface,undefined)
    }
    for(let i=0;i<32;i++){
      const angle=i*Math.PI/16
      for(const rise of [-2,-.3,0,1]){
        const goal=[base.x+Math.cos(angle)*4,1.58+rise,base.z+Math.sin(angle)*4]
        checkPath(fire(map.id,origin,goal).shot.paths[0],origin)
      }
    }
  }
  assert.equal(fire('harbor',[10,1.58,19],[10,1,15.5]).shot.paths[0][0].surface,'metal')
  assert.equal(fire('harbor',[-4.8,1.58,10],[-4.8,1,7.2]).shot.paths[0][0].surface,'wood')
  assert.equal(fire('glacier',[14,1.58,19],[14,0,17]).shot.paths[0][0].surface,'snow')
})
