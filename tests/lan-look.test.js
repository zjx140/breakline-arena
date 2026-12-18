import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {Match,STEP,inputFor,aimedPitch} from '../src/match.js'
import {createActor} from '../src/models.js'
import {weapons,current} from '../src/gear.js'
import {flashAim} from '../src/utility.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {RoomFeed} from '../src/room-feed.js'

const guns=Object.values(weapons).filter(w=>w.mode)
const direction=(yaw,pitch)=>new Vector3(-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch))
const near=(v,target)=>assert.ok(Math.abs(v-target)<1e-8,v+' expected '+target)
function barrel(actor,p,flash=0){
  const w=current(p)
  const aim=flashAim(p,0,aimedPitch(p))
  actor.rotation.y=p.yaw+p.recoilX
  actor.userData.update({time:p.time,moving:p.moving,airborne:!p.grounded,kind:w.kind,itemId:w.id,
    armorTier:p.armorTier,aim:p.aim,aimYaw:aim.yaw,pitch:aim.pitch,flash,mods:p.mods?.[w.id]})
  actor.updateMatrixWorld(true)
  const mesh=actor.getObjectByName('held-'+w.kind)
  const head=actor.getObjectByName('helmet0')??actor.getObjectByName('helmet1')
  const face=new Vector3(0,0,-1).transformDirection(head.matrixWorld)
  near(face.distanceTo(direction(p.yaw+p.recoilX,Math.max(-.72,Math.min(.72,aim.pitch)))),0)
  const muzzle=actor.userData.muzzle
  assert.equal(muzzle.parent,mesh)
  const axis=new Vector3(0,0,-1).transformDirection(mesh.matrixWorld)
  const line=muzzle.getWorldPosition(new Vector3()).sub(mesh.getWorldPosition(new Vector3())).normalize()
  near(line.distanceTo(axis),0)
  const spark=muzzle.children[0]
  assert.equal(spark.visible,flash>.01)
  if(spark.visible)near(new Vector3(0,0,-1).transformDirection(spark.matrixWorld).distanceTo(axis),0)
  return axis
}

test('all 34 actual gun meshes and muzzle flashes follow the sight including movement, zoom, daze and steep pitch',()=>{
  assert.equal(guns.length,34)
  for(const team of [0,1]){
    const a=createActor(team)
    for(const w of guns)for(const aim of [false,true])for(const pitch of [-1.48,-1.02,-.6,0,.4,.8,1.2,1.48]){
      for(const [moving,grounded,flash,blind] of [[0,true,0,0],[1,true,1,0],[1,false,.5,0],[.47,true,.3,2.8]]){
        const p={hp:100,primary:w.id,secondary:w.id,slot:+(w.kind==='pistol'),aim,pitch,blind,moving,grounded,
          time:1.87,yaw:5*Math.PI+.43,recoilX:flash*.027,recoilY:flash*.098,mods:{[w.id]:['steady','quiet','focus']}}
        const expected=flashAim(p,p.yaw+p.recoilX,aimedPitch(p))
        near(barrel(a,p,flash).distanceTo(direction(expected.yaw,expected.pitch)),0)
      }
    }
  }
})
test('the barrel before the recoil impulse agrees with the centre of each live firing ray',()=>{
  const a=createActor(0)
  for(const w of guns){
    const m=new Match(),p=m.join({primary:w.id,secondary:w.id})
    m.players=[p]
    Object.assign(p,{x:8.4,z:7,y:0,slot:+(w.kind==='pistol'),yaw:-2.3,pitch:.5,recoilX:.018,recoilY:.043,aim:true})
    const before=barrel(a,p)
    m.shoot(p,{...w,spread:0})
    const shot=m.events.find(e=>e.type==='shot')
    const ray=new Vector3().fromArray(shot.end).sub(new Vector3().fromArray(shot.origin)).normalize()
    near(ray.distanceTo(before),0)
    near(barrel(a,p,1).distanceTo(direction(p.yaw+p.recoilX,aimedPitch(p))),0)
  }
})

test('a mid-broadcast turn, aim toggle and rapid turns beyond 180 degrees retain their actual direction',()=>{
  for(const degrees of [[90,0],[40,160],[100,200],[-100,-200],[181,270],[180,361]]){
    const m=new Match(),p=m.join({}),timeline=new RoomTimeline()
    m.players=[p]
    const snapshot=frame=>({...structuredClone(m.snapshot()),frame})
    timeline.accept(snapshot(1),0)
    let intermediate
    for(const [i,v] of degrees.entries()){
      m.inputs[0]=inputFor(p,{yaw:v*Math.PI/180,pitch:i?-.1:.18,fire:true,aim:!i})
      m.tick()
      if(!i)intermediate=structuredClone(p)
    }
    timeline.accept(snapshot(2),100/3)
    const mid=timeline.sample(50).players[0]
    for(const k of ['yaw','pitch','recoilX','recoilY'])near(mid[k],intermediate[k])
    assert.equal(mid.aim,true)
    const end=timeline.sample(68).players[0]
    near(end.yaw,degrees.at(-1)*Math.PI/180)
    assert.equal(end.aim,false)
  }
})

test('all display rates reconstruct the same host heading, aim and recoil with a skipped broadcast',()=>{
  const m=new Match(),p=m.join({primary:'scar'}),feed=new RoomFeed(),cursor=feed.subscribe(m)
  m.players=[p]
  const frames=[],truth=[]
  for(let tick=0;tick<=186;tick++){
    if(tick){
      m.inputs[0]=inputFor(p,{yaw:Math.sin(tick*.37)*4+tick*.024,pitch:1.36*Math.sin(tick*.17),
        aim:tick%15<7,fire:tick<145})
      m.tick()
    }
    truth.push(structuredClone(p))
    if(!(tick%2)){
      feed.capture(m)
      if(tick%30!==12)frames.push(JSON.parse(feed.packet(cursor,0)))
    }
  }
  for(const rate of [15,24,30,50,59.94,60,75,90,100,120,144,165,240,360]){
    const timeline=new RoomTimeline()
    let next=0
    for(let i=0;i<=3*rate;i++){
      const ms=i*1000/rate
      while(next<frames.length&&frames[next].tick*STEP*1000<=ms+1e-8){
        const packet=frames[next++]
        timeline.accept(packet,packet.tick*STEP*1000)
      }
      const {tick,players:[shown]}=timeline.sample(ms)
      const n=Math.floor(tick+1e-9),f=tick-n
      for(const k of ['yaw','pitch','recoilX','recoilY'])near(shown[k],truth[n][k]+(truth[n+1][k]-truth[n][k])*f)
      assert.equal(shown.aim,truth[n].aim)
    }
  }
})
