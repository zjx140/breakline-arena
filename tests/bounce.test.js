import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP} from '../src/match.js'
import {advanceBall,BALL_RADIUS as r} from '../src/bounce.js'
import {launch,advanceEffects,FLIGHT_SECONDS} from '../src/utility.js'
import {HALF_X,HALF_Z} from '../src/level.js'
import {maps} from '../src/maps.js'

function simulate(kind,level,x,y,z,pitch=0,yaw=0,dt=STEP){
  const m=new Match(1,level)
  const actor=Object.assign(m.join({}),{x,y,z,pitch,yaw})
  launch(m,actor,kind)
  const [ball]=m.projectiles,frames=[]
  for(let i=0;m.projectiles.length&&i<500;i++){
    frames.push({...ball})
    advanceEffects(m,dt)
  }
  assert.equal(m.projectiles.length,0)
  assert.ok(Math.abs(ball.age-FLIGHT_SECONDS[kind])<1e-7)
  assert.equal(m.events.filter(e=>e.type==='effect').length,1)
  assert.equal(m.clouds.length,kind==='smoke'?1:0)
  assert.equal(m.bursts.length,kind==='flash'?1:0)
  const end=m.events.at(-1)
  assert.equal(end.type,'effect')
  assert.equal(end.x,ball.x)
  assert.equal(end.z,ball.z)
  const hits=m.events.filter(e=>e.type==='bounce')
  assert.equal(hits.length,ball.bounces)
  assert.ok(hits.every((h,i)=>h.count===i+1&&h.weapon===kind&&h.projectile===ball.id&&
    h.strength>0&&h.strength<=1&&h.age<ball.age&&(!i||h.age-hits[i-1].age>=.045)))
  return {hits,ball,frames}
}
for(const kind of ['smoke','flash']){
  test(kind+' reflects off the wall, retains its identity and bounces on the ground before activation',()=>{
    // The centre now opens into the underpass. Use the flat strip beside it.
    const {hits,frames}=simulate(kind,'harbor',2.25,0,5)
    const [wall,floor]=hits
    assert.ok(Math.abs(wall.z-2.5-r)<.0001&&wall.nz>.999)
    assert.ok(Math.abs(floor.y-r)<.0001&&floor.ny>.999)
    assert.ok(frames.every(b=>b.z>=2.5+r-1e-6&&b.y>=r-1e-6))
    const incoming=frames.findLast(b=>!b.bounces),reflected=frames.find(b=>b.bounces===1)
    assert.ok(incoming.dz<0&&reflected.dz>0&&reflected.dz<-incoming.dz)
    assert.ok(frames.findLast(b=>b.bounces===1).dy<0)
    assert.ok(frames.find(b=>b.bounces===2).dy>0)
    assert.ok(frames.some(b=>b.bounces===2&&b.y>r+.3))
    assert.ok(hits.every((h,i)=>!i||h.strength<hits[i-1].strength))
  })
  test(kind+' glancing collisions retain tangential motion and substeps are stable',()=>{
    const a=simulate(kind,'harbor',0,0,5,0,.42)
    const b=simulate(kind,'harbor',0,0,5,0,.42,STEP*3)
    assert.ok(a.hits[0].nz>.99)
    const next=a.frames.find(p=>p.bounces===1)
    assert.ok(next.dx<0&&next.dz>0)
    assert.equal(a.hits.length,b.hits.length)
    assert.ok(Math.hypot(a.ball.x-b.ball.x,a.ball.y-b.ball.y,a.ball.z-b.ball.z)<.001)
  })
}

test('materials, overhead panels, outer bounds and ramps in both axes use the actual contact face',()=>{
  const first=(map,x,y,z,pitch=0,yaw=0)=>simulate('smoke',map,x,y,z,pitch,yaw).hits[0]
  assert.equal(first('harbor',10,0,19).surface,'metal')
  assert.equal(first('harbor',-4.8,0,10).surface,'wood')
  assert.equal(first('glacier',14,0,19,-1.25).surface,'snow')
  assert.ok(first('canyon',0,-3.3,5,1.4).ny<-.99)
  assert.ok(first('canyon',0,0,2,1.48).ny<-.99)
  assert.ok(first('garden',0,0,22,0,Math.PI).nz<-.99)
  const north=first('canyon',0,0,12,-1.48),east=first('garden',15,0,0,-1.48)
  assert.ok(north.ny>.8&&north.nz<-.4)
  assert.ok(east.ny>.8&&east.nx<-.4)
})

test('soft floor contacts settle without repeated clicks and can still roll into a wall',()=>{
  const m=new Match()
  const b={x:0,y:r,z:3.1,dx:0,dy:0,dz:-4,kind:'smoke',age:0,owner:0,id:42,bounces:0}
  advanceBall(m,b,2)
  assert.equal(b.bounces,1)
  assert.equal(m.events[0].nz,1)
  assert.ok(b.z>2.5+r&&Math.abs(b.dz)<.01)
  assert.ok(Math.abs(b.y-r)<.001&&Math.abs(b.dy)<.1)
})

test('all five maps keep the game spheres out of solid walls, ceilings and floors',()=>{
  for(const level of maps){
    const room=new Match(1,level.id)
    for(const spawn of level.spawns.flat())for(const pitch of [-1,-.2,.35])for(let i=0;i<8;i++){
      const ball={...spawn,y:1.48,age:0,id:7,kind:'flash',owner:0,bounces:0,
        dx:9*Math.cos(i*Math.PI/4),dy:3.2+9*Math.sin(pitch),dz:9*Math.sin(i*Math.PI/4)}
      for(let j=0;j<45;j++){
        advanceBall(room,ball,1/30)
        assert.ok(Math.abs(ball.x)<=HALF_X-r+1e-5&&Math.abs(ball.z)<=HALF_Z-r+1e-5)
        for(const box of level.solids){
          const dx=Math.max(0,Math.abs(ball.x-box.x)-box.w/2)
          const dy=Math.max(0,ball.y-box.h,(box.bottom??0)-ball.y)
          const dz=Math.max(0,Math.abs(ball.z-box.z)-box.d/2)
          if(dx*dx+dy*dy+dz*dz<r*r-.0001)assert.fail(JSON.stringify({level:level.id,ball,box}))
        }
      }
    }
  }
})
