import {test} from 'node:test'
import assert from 'node:assert/strict'
import {maps} from '../src/maps.js'
import {Match,STEP} from '../src/match.js'
import {floorAt,travel,cover,clearView} from '../src/terrain.js'
import {pointOn} from '../src/ascents.js'
import {FLOOR,advanceLifts,liftPoint,liftAccess,aimedButton,panelY,validLifts} from '../src/lifts.js'
import {advanceBall} from '../src/bounce.js'
import {PeerRoom} from '../src/peer-room.js'
const close=(a,b,threshold=1e-5)=>assert.ok(Math.abs(a-b)<threshold,a+' expected '+b)
const indoor=maps.filter(m=>m.floors)
const person=(p,point,y=0)=>Object.assign(p,point,{y,vy:0,grounded:true,hp:100,climbing:0})
function game(id){
  const m=new Match(1,id,undefined,()=>.7,2)
  for(const p of m.players)p.bot=false
  return m
}
function press(m,p,i,floor,extra={}){
  return m.interact(p.id,{action:'lift',target:i,floor,life:p.life,version:p.inventoryVersion,...extra})
}
function wait(m,done){
  for(let n=0;n<900;n++){
    if(done())return n
    m.tick()
  }
  assert.fail('Lift timeout '+JSON.stringify(m.lifts))
}
function walk(m,p,dx,dz,d){
  for(let n=0;n<Math.round(d/(5.8*STEP));n++){
    const old={x:p.x,y:p.y,z:p.z}
    travel(p,{x:dx,z:dz},STEP,5.8*STEP,m.level)
    assert.ok(Math.hypot(p.x-old.x,p.y-old.y,p.z-old.z)<.25,'sudden displacement')
  }
}
const shot=(level,s,k)=>cover(s.x+3.75*s.dx,k*FLOOR+1.5,s.z+3.75*s.dz,-s.dx,0,-s.dz,8,level)

test('five indoor maps have multiple elevators and at least three full levels',()=>{
  assert.equal(indoor.length,5)
  for(const l of indoor){
    assert.ok(l.floors.length>=3&&l.shafts.length>=2)
    assert.equal(l.galleries.length,l.floors.length)
    assert.equal(l.ascents.length,(l.floors.length-1)*2)
    for(const p of l.spawns[0])for(const q of l.spawns[1])
      assert.equal(clearView(p.x,1.58,p.z,q.x,1.58,q.z,l),false)
  }
})

for(const l of indoor){
  const last=l.floors.length-1
  test(l.id+' · stairs work in both directions at every storey without crossing slabs',()=>{
    const m=game(l.id)
    for(const a of l.ascents){
      const p=person(m.players[0],pointOn(a,-1),a.bottom)
      assert.equal(floorAt(m.level,p.x,p.z,p.y),p.y)
      walk(m,p,a.dx,a.dz,a.length+2)
      close(p.y,a.bottom+FLOOR)
      assert.ok(p.grounded)
      walk(m,p,-a.dx,-a.dz,a.length+2)
      close(p.y,a.bottom)
      assert.ok(p.grounded)
      close(Math.hypot(p.x-pointOn(a,-1).x,p.z-pointOn(a,-1).z),0,.12)
    }
  })
  test(l.id+' · ride all cars, select every floor, walk out and block empty shafts',()=>{
    for(const [i,s] of l.shafts.entries()){
      const m=game(l.id),p=m.players[0],c=m.lifts[i]
      for(const k of [0,...Array.from({length:last},(_,j)=>j+1),0]){
        const from=c.at
        person(p,liftPoint(s,0,3.75),from*FLOOR)
        if(!c.door){
          close(shot(m.level,s,from),1.56)
          walk(m,p,-s.dx,-s.dz,3.75)
          assert.ok(!liftAccess(m.level,m.lifts,p).inside)
        }
        person(p,liftPoint(s,0,3.75),from*FLOOR)
        assert.ok(press(m,p,i,from))
        wait(m,()=>c.door===1)
        assert.ok(shot(m.level,s,from)>5)
        walk(m,p,-s.dx,-s.dz,3.75)
        assert.ok(liftAccess(m.level,m.lifts,p).inside)
        assert.ok(press(m,p,i,k))
        if(from!==k){
          wait(m,()=>c.phase==='moving')
          const start=p.y
          const box={source:'drop',...liftPoint(s,.7,0),y:p.y,id:501}
          m.loot.push(box)
          let prev=c.y
          while(c.phase==='moving'){
            m.tick()
            assert.ok(Math.abs(c.y-prev)<.11)
            prev=c.y
            assert.equal(c.door,0)
            close(p.y,c.y);close(box.y,c.y)
            assert.ok(p.grounded)
            assert.ok(validLifts(l,m.lifts))
          }
          assert.notEqual(p.y,start)
          m.loot.pop()
          close(shot(m.level,s,from),1.56)
        }
        wait(m,()=>c.door===1)
        walk(m,p,s.dx,s.dz,3.75)
        close(p.y,k*FLOOR)
        assert.ok(!liftAccess(m.level,m.lifts,p).inside)
        close(Math.hypot(p.x-s.x,p.z-s.z),3.75,.1)
      }
    }
  })
  test(l.id+' · call from a different storey, independent queues, door sensor and no remote calls',()=>{
    const m=game(l.id),other=game(l.id),s=l.shafts[0],c=m.lifts[0]
    const [p,q,r]=m.players
    person(p,liftPoint(s,0,3.6),last*FLOOR)
    assert.equal(press(m,p,0,last,{life:p.life-1}),'')
    assert.equal(press(m,p,0,l.floors.length),'')
    assert.equal(press(m,p,0,0),'')
    assert.equal(press(m,p,1,last),'')
    assert.equal(press(m,p,0,NaN),'')
    assert.equal(press(m,{...p,id:5},0,last),'')
    assert.deepEqual(c.queue,[])
    for(let j=0;j<6;j++)assert.ok(press(m,p,0,last))
    assert.deepEqual(c.queue,[last])
    person(q,liftPoint(s,.3,3.6),FLOOR)
    assert.ok(press(m,q,0,1))
    person(r,liftPoint(l.shafts[1],0,3.6),FLOOR)
    assert.ok(press(m,r,1,1))
    wait(m,()=>m.lifts[1].door===1)
    assert.ok(c.phase==='moving')
    assert.deepEqual(c.queue,[1])
    assert.equal(other.lifts[0].phase,'idle')
    wait(m,()=>c.door===1)
    assert.equal(c.at,last)
    wait(m,()=>c.phase==='closing'&&c.door<.8)
    person(p,liftPoint(s,0,2.09),last*FLOOR)
    wait(m,()=>c.phase==='open')
    for(let n=0;n<180;n++)m.tick()
    assert.equal(c.door,1)
    person(p,liftPoint(s,0,3.75),last*FLOOR)
    wait(m,()=>c.at===1&&c.door===1)
    assert.deepEqual(c.queue,[])
    assert.equal(other.lifts[0].door,0)
    close(shot(other.level,s,1),1.56)
    m.time=STEP;m.tick()
    assert.ok(m.lifts.every(c=>!c.queue.length&&c.at===0&&!c.door))
    assert.ok(!('lifts' in m.reports[0]))
  })
  test(l.id+' · physical panels line up with the reticle, and grenades see the current door state',()=>{
    const m=game(l.id)
    for(const [i,s] of l.shafts.entries()){
      const p=person(m.players[0],liftPoint(s,1.72,3.74))
      const yaw=Math.atan2(s.dx,s.dz)
      const access=()=>liftAccess(m.level,m.lifts,p)
      assert.equal(aimedButton(m.level,access(),p,yaw,Math.atan2(1.26-1.58,3.74-2.31)),0)
      const bounce=()=>{
        const b={...liftPoint(s,0,3.47),y:1.36,dx:-s.dx*7,dz:-s.dz*7,dy:.5,age:0,owner:0,bounces:0,kind:'smoke'}
        advanceBall(m,b,.27)
        return b
      }
      assert.ok(bounce().bounces>0)
      press(m,p,i,0)
      wait(m,()=>m.lifts[i].door===1)
      assert.equal(bounce().bounces,0)
      person(p,s)
      for(const n of l.floors.keys()){
        const pitch=Math.atan2(panelY(n,l.floors.length)-1.58,1.87)
        assert.equal(aimedButton(m.level,access(),p,yaw,pitch),n)
      }
    }
  })
  test(l.id+' · multiple occupants and queued stops stay in sync after a mid-ride transfer',()=>{
    let packet
    const t={buffered:()=>0,deliver:(key,value)=>{packet=JSON.parse(value)}}
    const room=PeerRoom.create({mapId:l.id,roundCount:2},t)
    const m=room.sim,s=l.shafts[0]
    for(const key of ['referee','second','third'])room.join(key,{name:key},0)
    const a=m.players[0],b=m.players[5]
    person(a,liftPoint(s,0,3.6))
    press(m,a,0,0)
    const tick=()=>advanceLifts(m,STEP)
    for(let i=0;i<40;i++)tick()
    assert.equal(m.lifts[0].door,1)
    person(a,liftPoint(s,.65,0))
    person(b,liftPoint(s,-.65,0))
    assert.ok(press(m,a,0,last))
    assert.ok(press(m,b,0,1))
    for(let i=0;i<150;i++)tick()
    assert.equal(m.lifts[0].phase,'moving')
    assert.ok(m.lifts[0].y>0)
    room.broadcast(2500)
    const copy=PeerRoom.resume(packet,t,3600,1100)
    copy.leave('referee',false,3600)
    copy.join('second',{returning:true},3600)
    assert.deepEqual(copy.sim.lifts,m.lifts)
    const stops=[]
    for(let i=0;i<740;i++){
      const before=m.lifts[0].at
      tick();advanceLifts(copy.sim,STEP)
      if(m.lifts[0].at!==before)stops.push(m.lifts[0].at)
      assert.deepEqual(copy.sim.lifts,m.lifts)
      for(const p of [a,b])close(copy.sim.players[p.id].y,m.lifts[0].y)
    }
    assert.deepEqual(stops,[last,1])
  })
}
