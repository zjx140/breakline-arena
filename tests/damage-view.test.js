import test from 'node:test'
import assert from 'node:assert/strict'
import {PerspectiveCamera,Vector3} from 'three'
import {hitBearing} from '../src/alert.js'
import {KillCamera} from '../src/kill-camera.js'
import {Match} from '../src/match.js'
import {RoomFeed} from '../src/room-feed.js'
import {RESPAWN} from '../src/rules.js'
import {getMap,maps} from '../src/maps.js'
import {movingLevel} from '../src/lifts.js'
import {respawnAreas} from '../src/respawn.js'
import {clearView,overlaps,groundHeight} from '../src/terrain.js'

const near=(a,b,epsilon=1e-6)=>assert.ok(Math.abs(a-b)<epsilon,a+' != '+b)
const empty={boxes:[],solids:[],tunnels:[]}
const attacker={id:6,seat:13,life:4,x:0,y:0,z:-14,hp:100}
const victim={id:0,seat:1,life:2,x:0,y:0,z:0,hp:0}
function shot(target=attacker,yaw=0,me=victim){
  const cam=new PerspectiveCamera(70,16/9,.12,210)
  cam.position.set(me.x,me.y+1.58,me.z)
  cam.rotation.set(.1,yaw,0,'YXZ')
  const controller=new KillCamera(me,{...target},cam)
  const draw=(age,p=target,level=empty,viewer=me)=>{
    cam.fov=70
    controller.draw(cam,viewer,p,level,age)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    return cam.position.clone()
  }
  return {cam,controller,draw}
}

test('damage bearings turn with the actual view and are not reversed at the angle wrap',()=>{
  for(const yaw of [0,Math.PI/2,-Math.PI/4,Math.PI,1234.5,-657.71]){
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8,vector=[Math.sin(a-yaw),2,-Math.cos(a-yaw)]
      const theta=hitBearing(vector,yaw)
      near(Math.sin(theta),Math.sin(a));near(Math.cos(theta),Math.cos(a))
    }
    near(hitBearing([0,4,0],yaw),0)
    near(hitBearing([0,-4,0],yaw),Math.PI)
  }
})

test('one tick, three enemies: preserve each hit vector and only the fatal attacker across transfer',()=>{
  const game=new Match()
  const p=Object.assign(game.players[0],{x:3,y:0,z:15,shield:0,armor:0})
  const a=Object.assign(game.players[5],{x:-3,y:0,z:15})
  const b=Object.assign(game.players[7],{x:3,y:4.6,z:5})
  const c=Object.assign(game.players[8],{x:8,y:0,z:15})
  const feed=new RoomFeed(),peer=feed.subscribe(game)
  for(const q of [a,b,c,a])game.applyHits(q,'ak',new Map([[p,{chest:q===c?190:10}]]))
  a.x=9;b.z=-4;c.x=4
  feed.capture(game)
  const wire=JSON.parse(feed.packet(peer,0)),hits=wire.events.filter(e=>e.type==='hit')
  assert.deepEqual(hits.map(e=>e.incoming),[[-6,0,0],[0,4.6,-10],[5,0,0]])
  assert.deepEqual(hits.map(e=>e.kill),[false,false,true])
  assert.equal(p.deaths,1)
  const k=wire.players[0].fall.killer
  assert.equal(k.id,8);assert.equal(k.x,8);assert.equal(k.life,c.life)
  assert.equal(k.name,c.name);assert.equal(k.weapon,'ak')
  const restored=Match.restore(JSON.parse(JSON.stringify(game.checkpoint())))
  assert.deepEqual(restored.players[0].fall.killer,k)
  assert.equal(restored.players[0].spawnIn,RESPAWN)
  assert.deepEqual(JSON.parse(feed.packet(feed.subscribe(game),0)).players[0].fall.killer,k)
})

test('an orphaned pulse uses the correct launch seat and cannot follow its replacement',()=>{
  const game=new Match()
  const p=Object.assign(game.players[0],{x:1,y:0,z:15,hp:1,armor:0})
  const original={id:77,owner:5,ownerName:'Original',seat:81,life:12,origin:[7,1.58,15]}
  game.applyHits(undefined,'orb',new Map([[p,{orb:75}]]),original)
  const k=p.fall.killer
  assert.equal(k.seat,81);assert.equal(k.life,12);assert.equal(k.name,'Original')
  assert.deepEqual(game.events[0].incoming,[6,0,0])
  const {controller,draw}=shot(k,0,p)
  draw(1.6,game.players[5])
  near(controller.focus.x,7)
})

test('the dolly starts at the eye, moves continuously and ends with the killer centered at different frame rates',()=>{
  const reference=[]
  for(const fps of [15,30,60,90,120,144,240]){
    const {cam,controller,draw}=shot(attacker,Math.PI-.02)
    const start=cam.position.clone()
    let previous=start,rotation=cam.rotation.y
    for(let i=0;i<=fps*2;i++){
      const t=i/fps
      const at=draw(t)
      if(i===0)near(at.distanceTo(start),0)
      assert.ok(at.z<=previous.z+1e-9)
      assert.ok(at.distanceTo(previous)*fps<14)
      assert.ok(Math.abs(cam.rotation.y-rotation)*fps<7.6)
      if(t>=.64){
        const center=controller.focus.clone().project(cam)
        near(center.x,0);near(center.y,0);assert.ok(center.z<1&&center.z>0)
      }
      previous=at;rotation=cam.rotation.y
    }
    near(cam.position.z,-10.65)
    reference.push(cam.position.toArray())
  }
  for(const end of reference)assert.deepEqual(end,reference[0])
})

test('moving targets remain centered without flipping at ±180 degrees or following another life',()=>{
  const k={...attacker,z:9,x:.13}
  const {controller,draw,cam}=shot(k,0)
  let yaw=0
  for(let i=0;i<130;i++){
    const current={...k,x:k.x-i/120,y:Math.sin(i/40)}
    const pos=draw(i/60,current)
    assert.ok(Math.abs(yaw-cam.rotation.y)<.14)
    yaw=cam.rotation.y
    if(i>=50){
      const center=new Vector3(current.x,current.y+1.1,current.z).project(cam)
      near(center.x,0);near(center.y,0)
      assert.ok(pos.distanceTo(controller.focus)>2)
    }
  }
  const last=controller.focus.clone(),before=cam.position.clone()
  for(const changed of [{seat:99},{life:k.life+1},{id:4}]){
    draw(2.5,{...k,...changed,x:33,z:-18})
    near(controller.focus.distanceTo(last),0)
    near(cam.position.distanceTo(before),0)
  }
  assert.ok(!controller.matches({...victim,life:3},k))
})

test('a wall or closed lift door interrupts the path without crossing the surface',()=>{
  for(const kind of ['wall','door']){
    const boxes=[{x:0,z:-6,w:8,d:.12,h:4,bottom:0,kind}]
    const {draw}=shot()
    for(let i=0;i<=160;i++)assert.ok(draw(i/60,attacker,{...empty,boxes,solids:boxes}).z>=-5.78)
  }
})

test('a delayed death frame preserves eye height throughout a moving lift ride',()=>{
  const p={...victim,y:2.707,fall:{startY:2.22}},k={...attacker,y:2.22,z:-2}
  const {draw}=shot(k,0,p)
  for(let i=0;i<=150;i++){
    const y=p.y+i*.03
    near(draw(i/60+.18,{...k,y},empty,{...p,y}).y,y+1.58)
  }
})

test('the library stair gap and station landing keep the finisher in sight',()=>{
  for(const [id,x,z,X,Y,Z] of [['library',6,14,-8,0,16],['station',-8,-6,-20,9.2,-2]]){
    const level=movingLevel(getMap(id))
    const me={...victim,x,y:4.6,z},killer={...attacker,x:X,y:Y,z:Z}
    const {cam,draw}=shot(killer,0,me)
    for(let i=0;i<=100;i++)draw(i/60,killer,level,me)
    const p=cam.position
    assert.ok(clearView(p.x,p.y,p.z,X,Y+1.45,Z,level))
    const head=new Vector3(X,Y+1.6,Z).project(cam)
    assert.ok(head.y>.10&&head.y<.90,'the killer should be clearly framed')
    if(id==='library')assert.ok(cam.fov<45,'a blocked dolly needs optical zoom')
  }
})

test('sample 90 unobstructed firing lines on every map without entering a wall or losing the subject',()=>{
  let seed=372842
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  for(const base of maps){
    const level=movingLevel(base),spawn=respawnAreas(level).flat()
    const point=()=>spawn[Math.floor(random()*spawn.length)]
    let tested=0
    for(let attempt=0;attempt<8000&&tested<90;attempt++){
      const me={...victim,...point()},k={...attacker,...point()}
      if(Math.hypot(k.x-me.x,k.y-me.y,k.z-me.z)<3.5||
        !clearView(k.x,k.y+1.58,k.z,me.x,me.y+1.27,me.z,level))continue
      const {cam,controller,draw}=shot(k,(random()-.5)*2*Math.PI,me)
      const dist=cam.position.distanceTo(controller.focus)
      let previous=cam.position.clone()
      for(let j=0;j<=25;j++){
        const pos=draw(j/15,k,level,me)
        const {x,y,z}=pos
        const inside=level.solids.some(b=>y<b.h-.001&&y>(b.bottom??0)+.001&&overlaps(b,x,z))
        assert.ok(!inside&&y>=groundHeight(level,x,z,y)-.001,base.id+' collision')
        if(j>=10){
          const center=controller.focus.clone().project(cam)
          near(center.x,0);near(center.y,0)
          assert.ok(center.z>0&&center.z<1)
        }
        assert.ok(pos.distanceTo(previous)<dist*.10+.35,base.id+' discontinuity')
        previous=pos
      }
      const {x,y,z}=cam.position
      assert.ok(clearView(x,y,z,k.x,k.y+1.45,k.z,level),base.id+' obstructed target')
      tested++
    }
    assert.equal(tested,90,base.id)
  }
})
