import {test} from 'node:test'
import assert from 'node:assert/strict'
import {HALF_X,HALF_Z} from '../src/level.js'
import {footprint,maps} from '../src/maps.js'
import {along,clearView,floorAt,overlaps,travel,tunnelAt} from '../src/terrain.js'
import {supplyLayout,utilityZones} from '../src/supply-layout.js'
import {reachable} from '../src/supplies.js'
import {FLOOR,liftPoint} from '../src/lifts.js'
import {navigation} from '../src/navigation.js'

const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)
const radius=.75

// A conservative walking-only flood fill excludes even vaultable boxes.
// Ramps and climbs are tested separately with the real movement controller.
function streetAccess(level,obstacles){
  const key=(x,z)=>x*256+z
  const origin=level.spawns[0][0]
  const queue=[[Math.round(origin.x*2),Math.round(origin.z*2)]],seen=new Set()
  for(let i=0;i<queue.length;i++){
    const [x,z]=queue[i]
    if(seen.has(key(x,z))||Math.abs(x)>HALF_X*2-1||Math.abs(z)>HALF_Z*2-1)continue
    if(obstacles.some(b=>overlaps(b,x/2,z/2,.35)))continue
    seen.add(key(x,z))
    queue.push([x-1,z],[x+1,z],[x,z-1],[x,z+1])
  }
  return ({x,z})=>{
    assert.ok(seen.has(key(Math.round(x*2),Math.round(z*2))),level.id+' unreachable '+x+','+z)
    return {x,y:0,z,vy:0,grounded:true}
  }
}

function walk(level,p,end){
  for(let i=0;i<600&&distance(p,end)>.1;i++){
    const d=distance(p,end)
    travel(p,{x:(end.x-p.x)/d,z:(end.z-p.z)/d},1/60,5.8/60,level)
  }
  assert.ok(distance(p,end)<.11&&p.grounded&&Math.abs(p.y-end.y)<.001,
    level.id+' could not reach '+JSON.stringify(end))
}

for(const level of maps){
  test(level.id+' utility rolls have two independent alternatives per zone and a clear approach from each base',()=>{
    const utilities=utilityZones(level)
    const {stations,zones}=supplyLayout(level)
    assert.equal(utilities.length,level.floors?4*level.floors.length:6)
    assert.deepEqual(utilities,utilityZones(level))
    for(const [index,zone] of utilities.entries()){
      assert.ok(new Set(zone.map(p=>JSON.stringify(p))).size>=2)
      for(const p of zone){
        assert.ok([...stations,...zones.flat()].every(q=>distance(p,q)>=2.4))
        assert.ok(utilities.slice(index+1).flat().every(q=>distance(p,q)>=3.6))
        if(index>=2)continue
        const start=level.spawns[index][0],d=distance(p,start)
        assert.ok(d<13&&p.z*start.z>0)
        assert.ok(clearView(start.x,1.58,start.z,p.x,.6,p.z,level))
        const actor={...start,y:0,vy:0,grounded:true}
        const input={x:(p.x-start.x)/d,z:(p.z-start.z)/d}
        for(let i=0;i<Math.round(d*60/5.8);i++)travel(actor,input,1/60,5.8/60,level)
        assert.ok(distance(actor,p)<.1&&actor.grounded&&actor.y===0)
      }
    }
    if(level.id==='harbor'){
      assert.deepEqual(utilities[0][0],{x:0,y:0,z:14.75})
      assert.ok(utilities[0].slice(1).every(p=>Math.abs(p.x)>=3))
    }
  })
  test(level.id+' fixed stations, equipment and utility candidates are accessible',()=>{
    const {stations,zones}=supplyLayout(level)
    assert.deepEqual(stations.map(s=>s.id),Array.from({length:level.floors?level.floors.length*2:4},(_,i)=>i))
    assert.deepEqual(supplyLayout(level),{stations,zones})
    assert.equal(zones.length,6)
    for(const zone of zones)assert.ok(new Set(zone.map(p=>JSON.stringify(p))).size>=3)
    const groups=[...stations.map(s=>[s]),...zones]
    for(const [index,group] of groups.entries())for(const p of group)
      assert.ok(groups.slice(index+1).flat().every(q=>distance(p,q)>=4.5))
    const surface=level.boxes.filter(b=>!(b.bottom>=1.86))
    surface.push(...level.ascents.filter(a=>a.bottom===0))
    for(const t of level.tunnels)for(const s of [-1,1])
      surface.push(footprint(t,t.ramp,s*(t.length-t.ramp)/2))
    const street=streetAccess(level,surface)
    const spawns=level.spawns.flat()
    spawns.forEach(street)
    for(const team of [0,1]){
      const start=level.spawns[team][0]
      const d=distance(stations[team],start)
      assert.ok(d>=3&&d<=4)
      for(const p of [stations[team],...zones[team]]){
        assert.ok(distance(p,start)<=10)
        assert.ok(clearView(start.x,1.58,start.z,p.x,.65,p.z,level))
      }
    }
    for(const p of [...groups,...utilityZones(level)].flat()){
      assert.ok(Math.abs(p.x)<HALF_X-radius&&Math.abs(p.z)<HALF_Z-radius)
      assert.ok(spawns.every(s=>distance(p,s)>2.35))
      assert.ok(level.ladders.every(l=>distance(p,l)>2.45))
      assert.equal(floorAt(level,p.x,p.z,p.y),p.y)
      for(const [dx,dz] of [[.8,0],[-.8,0],[0,.8],[0,-.8]])
        assert.ok(reachable({x:p.x+dx,y:p.y,z:p.z+dz,hp:100},p,level))
      if(p.y===0){
        assert.ok(!surface.some(b=>overlaps(b,p.x,p.z,1.2)))
        street(p)
      }else if(level.floors){
        const layer=navigation(level).floors[Math.round(p.y/FLOOR)]
        assert.ok(layer.clear(p,1.2))
        for(const s of level.shafts)assert.ok(layer.route(liftPoint(s,0,3.75),p).length)
      }else if(p.y<0){
        const t=tunnelAt(level,p.x,p.z)
        assert.equal(p.y,-t.depth)
        assert.ok(Math.abs(along(t,p.x,p.z))+radius<t.length/2-t.ramp)
        assert.ok(t.width>radius*2&&t.depth-.42>1.86)
        for(const s of [-1,1])walk(level,street(footprint(t,0,s*(t.length/2+1))),p)
      }else{
        // The whole pad must fit on a deck or a bridge, never on a low wall.
        const support=level.boxes.find(b=>b.h===p.y&&overlaps(b,p.x,p.z,-radius))
        assert.ok(['deck','walk'].includes(support?.kind))
        const ladder=level.ladders.filter(l=>l.h===p.y)
          .sort((a,b)=>distance(a,p)-distance(b,p))[0]
        const deck=level.boxes.find(b=>b.kind==='deck'&&overlaps(b,ladder.x,ladder.z,.01))
        const start=street({x:ladder.x+1.5*ladder.dx,z:ladder.z+1.5*ladder.dz})
        walk(level,start,{x:deck.x,y:deck.h,z:deck.z})
        walk(level,start,p)
      }
    }
  })
}
