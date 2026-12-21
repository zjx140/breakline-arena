import {test} from 'node:test'
import assert from 'node:assert/strict'
import {maps,getMap,footprint} from '../src/maps.js'
import {HALF_X,HALF_Z} from '../src/level.js'
import {nearbyLadder,groundHeight,overlaps,cover,clearView} from '../src/terrain.js'
import {Match,move,STEP} from '../src/match.js'

const approx=(n,v)=>assert.ok(Math.abs(n-v)<.001,n+' expected '+v)
const step=(p,m,x,z,jump=false)=>move(p,{x,z,jump},STEP,m)
function player(m,x,z){
  return Object.assign(new Match(1,m.id).players[0],{x,z})
}
function intersections(a,b){
  return Math.abs(a.x-b.x)<(a.w+b.w)/2-1e-6&&Math.abs(a.z-b.z)<(a.d+b.d)/2-1e-6
}

test('fifteen distinct layouts including the multilevel harbor and safe fallback',()=>{
  assert.deepEqual(maps.map(m=>m.id),['harbor','canyon','glacier','garden','neon','foundry','lagoon','canopy','citadel','orbital',
    'mall','residence','library','hotel','station'])
  assert.equal(new Set(maps.map(m=>JSON.stringify(m.boxes))).size,15)
  assert.equal(getMap('toString'),maps[0])
  assert.equal(getMap({id:'neon'}),maps[0])
  assert.equal(new Match(2,'unknown').snapshot().mapId,'harbor')
  assert.equal(maps[0].tunnels.length,1)
  assert.equal(maps[0].ladders.length,4)
  assert.equal(maps.flatMap(m=>m.tunnels).length,19)
  assert.equal(maps.flatMap(m=>m.ladders).length,43)
})

for(const m of maps){
  test(m.id+' · geometry and all spawns, ladder approaches and portals are linked by walkable ground',()=>{
    const obstacles=m.boxes.filter(b=>b.bottom<1.86)
    obstacles.push(...m.ascents.filter(a=>a.bottom===0))
    const goals=m.spawns.flat().map(({x,z})=>[x,z])
    assert.equal(goals.length,10)
    let surfaceArea=0
    for(const [i,tile] of m.tiles.entries()){
      surfaceArea+=tile.w*tile.d
      for(const other of m.tiles.slice(i+1))assert.ok(!intersections(tile,other))
    }
    for(const t of m.tunnels){
      surfaceArea+=2*t.width*t.ramp
      for(const side of [1,-1]){
        const opening=footprint(t,t.ramp,side*(t.length-t.ramp)/2)
        for(const b of [...m.tiles,...obstacles])assert.ok(!intersections(b,opening))
        obstacles.push(opening)
        const near=footprint(t,0,side*(t.length/2+1))
        goals.push([near.x,near.z])
      }
    }
    approx(surfaceArea,4*HALF_X*HALF_Z)
    for(const l of m.ladders)goals.push([l.x+l.dx*1.25,l.z+l.dz*1.25])
    const todo=[[Math.round(goals[0][0]*2),Math.round(goals[0][1]*2)]]
    const seen=new Set(), key=(x,z)=>x*1024+z
    for(let i=0;i<todo.length;i++){
      const [x,z]=todo[i]
      if(seen.has(key(x,z))||Math.abs(x)>51||Math.abs(z)>47||obstacles.some(b=>overlaps(b,x/2,z/2,.35)))continue
      seen.add(key(x,z))
      todo.push([x+1,z],[x-1,z],[x,z+1],[x,z-1])
    }
    for(const [x,z] of goals)assert.ok(seen.has(key(Math.round(x*2),Math.round(z*2))),m.name+' unreachable '+x+','+z)
  })
  if(m.floors)continue // Stacked stairs, atria and moving floors are covered by lifts.test.js.
  test(m.id+' · every ladder supports hanging, ascent, dismount and return to ground',()=>{
    for(const [index,l] of m.ladders.entries()){
      const passing=player(m,l.x+l.dx*.37+l.dz*.7,l.z+l.dz*.37-l.dx*.7)
      step(passing,m,-l.dx+l.dz,-l.dz-l.dx)
      assert.equal(passing.climbing,0,'diagonal movement must not snap into a climb')
      approx(passing.y,0)
      const p=player(m,l.x+l.dx*1.6,l.z+l.dz*1.6)
      const approach=()=>step(p,m,-l.dx,-l.dz)
      for(let n=0;n<30;n++)approach()
      assert.equal(p.climbing,index+1)
      const y=p.y
      assert.ok(y>0&&y<l.h)
      for(let n=0;n<10;n++)step(p,m,0,0)
      approx(p.y,y)
      for(let n=0;n<130&&!p.grounded;n++)approach()
      approx(p.y,l.h)
      assert.equal(p.climbing,0)
      assert.equal(nearbyLadder(m,p),-1)
      assert.ok(p.grounded)
      for(let n=0;n<25;n++)step(p,m,l.dx,l.dz)
      for(let n=0;n<60;n++)step(p,m,0,0)
      approx(p.y,0)
      for(let n=0;n<32;n++)approach()
      assert.ok(p.climbing>0)
      step(p,m,0,0,true)
      assert.equal(p.climbing,0)
    }
  })
  test(m.id+' · bidirectional tunnel traversal, ceiling, slope and stacked visibility',()=>{
    for(const t of m.tunnels){
      for(const s of [1,-1]){
        const p=player(m,t.x,t.z)
        p[t.axis]-=s*(t.length/2+.4)
        for(let n=0;n<Math.ceil((t.length+1)/(STEP*5.8));n++){
          const y=p.y
          step(p,m,t.axis==='x'?s:0,t.axis==='z'?s:0)
          assert.ok(Math.abs(p.y-y)<.08,'ramp travel must be smooth')
          approx(p.y,groundHeight(m,p.x,p.z,p.y))
          if(Math.abs(p[t.axis]-t[t.axis])<1)approx(p.y,-t.depth)
        }
        assert.ok(s*(p[t.axis]-t[t.axis])>t.length/2)
        approx(p.y,0)
      }
      const eye=1.58-t.depth
      const dx=+(t.axis==='x'),dz=1-dx
      assert.equal(clearView(t.x-4*dx,eye,t.z-4*dz,t.x+4*dx,eye,t.z+4*dz,m),true)
      assert.equal(clearView(t.x,eye,t.z,t.x,1.58,t.z,m),false)
      approx(cover(t.x,eye,t.z,0,1,0,75,m),-.42-eye)
      approx(cover(t.x,eye,t.z,0,-1,0,75,m),1.58)
      approx(cover(t.x,eye,t.z,dz,0,dx,75,m),t.width/2)
      const r=footprint(t,0,(t.length-t.ramp)/2)
      approx(cover(r.x,1,r.z,0,-1,0,75,m),1+t.depth/2)
      const p=player(m,t.x,t.z)
      p.y=-t.depth
      for(let n=0;n<90;n++){
        step(p,m,dz,dx,n===0)
        assert.ok(p.y+1.86<=-.42+.00001)
        assert.ok(Math.abs(p.x-t.x)+Math.abs(p.z-t.z)<=t.width/2-.349)
      }
      approx(p.y,-t.depth)
    }
  })
  test(m.id+' · elevated deck support and overlapping bridge layers',()=>{
    const decks=m.boxes.filter(b=>b.kind==='deck')
    assert.ok(decks.length>=2)
    for(const b of decks){
      const p=player(m,b.x,b.z)
      p.y=b.h
      step(p,m,0,0,true)
      assert.ok(p.y>b.h)
      for(let n=0;n<60;n++)step(p,m,0,0)
      approx(p.y,b.h)
      assert.ok(p.grounded)
    }
    for(const b of m.boxes.filter(b=>b.kind==='walk')){
      const dx=+(b.w>b.d),dz=1-dx,half=Math.max(b.w,b.d)/2
      const p=player(m,b.x-dx*(half+1),b.z-dz*(half+1))
      p.y=b.h
      for(let n=0;n<(half+1)*2/(5.8*STEP);n++){
        step(p,m,dx,dz)
        approx(p.y,b.h)
      }
      assert.ok(p.grounded)
      assert.equal(clearView(b.x,1.5,b.z,b.x,b.h+1,b.z,m),false)
      approx(cover(b.x,b.h+1,b.z,0,-1,0,75,m),1)
    }
  })
}
