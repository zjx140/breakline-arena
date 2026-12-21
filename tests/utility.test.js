import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {maps} from '../src/maps.js'
import {botInput} from '../src/bots.js'
import {current,equipment,hasSlot,limitedIds,validateGear,EMPTY_SLOT} from '../src/gear.js'
import {utilityZones} from '../src/supply-layout.js'
import {launch,SMOKE_SECONDS,FLASH_SECONDS,FLIGHT_SECONDS,FULL_WHITE_SECONDS,DAZE_SECONDS,cloudRadius,smokeBetween,inSmoke,flashVision} from '../src/utility.js'
import {DROP_LIFE,LOOT_DELAY,MAX_DROPS,nearby} from '../src/supplies.js'

function round(mapId='harbor',roll=()=>.1){
  const m=new Match(1,mapId,undefined,roll)
  for(let i=0;i<10;i++)m.join({name:'P'+i,smoke:8,flash:8,ammo:[99,99,99,99,99,99]})
  return m
}
const pos=({x,y,z})=>({x,y,z})
const actions=(m,p,action,item)=>m.interact(p.id,{action,target:item?.id,life:p.life,slot:p.slot,version:p.inventoryVersion})
const onGround=(m,kind)=>m.loot.filter(d=>d.weapon===kind)
const allCharges=(m,kind)=>onGround(m,kind).length+m.players.reduce((n,p)=>n+p.ammo[equipment[kind].slot],0)
const ticks=(m,n)=>{for(let i=0;i<n;i++)m.tick()}
function collect(m,p,item){
  Object.assign(p,pos(item))
  assert.match(actions(m,p,'take',item),/已拾取/)
  assert.equal(current(p).id,item.weapon)
  assert.equal(p.ammo[p.slot],1)
}
function use(m,p){
  const version=p.inventoryVersion
  const slot=p.slot
  m.inputs[p.id]=inputFor(p,{fire:true,slot,press:p.press+1})
  for(let k=0;k<100&&p.inventoryVersion===version;k++)m.tick()
  assert.equal(p.inventoryVersion,version+1)
  assert.ok(!hasSlot(p,slot))
  assert.notEqual(slot,p.slot)
}

test('each new round shuffles the limited pickups across all maps, with no saved extras',()=>{
  for(const map of maps){
    const a=round(map.id,()=>0),b=round(map.id,()=>.999)
    const select=m=>m.loot.filter(d=>d.source==='limited')
    const left=select(a),right=select(b),zones=utilityZones(map)
    const count=map.floors?map.floors.length*2:3
    assert.equal(left.length,2*count)
    assert.deepEqual(left.map(i=>i.weapon).sort(),[...Array(count).fill('flash'),...Array(count).fill('smoke')])
    for(const [zone,item] of left.entries()){
      assert.equal(item.zone,zone)
      assert.deepEqual(pos(item),zones[zone][0])
      assert.notDeepEqual(pos(item),pos(right[zone]))
      assert.notEqual(item.weapon,right[zone].weapon)
      assert.ok(a.loot.every(d=>d===item||Math.hypot(item.x-d.x,item.z-d.z)>2.2))
    }
    for(const p of a.players)assert.deepEqual(p.ammo.slice(4),[0,0])
    assert.deepEqual(JSON.parse(JSON.stringify(a.snapshot())).loot,a.loot)
    for(const kind of limitedIds)assert.equal(allCharges(a,kind),count)
  }
  assert.deepEqual(validateGear({primary:'smoke',secondary:'flash',mods:{flash:['quiet']}}),validateGear({}))
})

test('one player can carry both types, never a duplicate. No duplication on drop, death, disconnect or refill',()=>{
  const m=round(),[p,q]=m.players
  const [item,other]=onGround(m,'smoke')
  collect(m,p,item)
  Object.assign(q,pos(item))
  assert.match(actions(m,q,'take',item),/被取走/)
  Object.assign(p,pos(other))
  assert.match(actions(m,p,'take',other),/已携带/)
  assert.ok(m.loot.includes(other))
  collect(m,p,onGround(m,'flash')[0])
  assert.deepEqual(p.ammo.slice(4),[1,1])
  actions(m,p,'drop')
  assert.deepEqual(p.ammo.slice(4),[1,0])
  Object.assign(p,pos(m.stations[0]))
  p.ammo[0]=3
  actions(m,p,'refill',m.stations[0])
  assert.equal(p.ammo[0],30)
  assert.deepEqual(p.ammo.slice(4),[1,0])
  p.hp=0;p.spawnIn=STEP;p.next=validateGear({primary:'smoke',secondary:'flash'})
  m.tick()
  assert.deepEqual(p.ammo.slice(4),[0,0])
  for(const kind of limitedIds){
    assert.equal(allCharges(m,kind),3)
    collect(m,q,onGround(m,kind).find(d=>d.source==='drop'))
  }
  m.leave(q.id)
  const later=m.join({primary:'flash'})
  assert.deepEqual(later.ammo.slice(4),[0,0])
  for(let i=0;i<MAX_DROPS+3;i++){
    actions(m,p,'drop')
    p.hp=0;p.spawnIn=STEP;m.tick()
  }
  m.supplies.advance(DROP_LIFE+1)
  for(const kind of limitedIds)assert.equal(onGround(m,kind).length,3)
})

test('spending all six never restocks them, even after normal refresh and a new life. Starting a new match restores six',()=>{
  const m=round(),p=m.players[0]
  for(const kind of limitedIds){
    const items=onGround(m,kind)
    for(const [i,item] of items.entries()){
      collect(m,p,item)
      use(m,p)
      assert.equal(allCharges(m,kind),2-i)
      ticks(m,Math.ceil(FLIGHT_SECONDS[kind]/STEP))
    }
  }
  assert.equal(m.events.filter(e=>e.type==='throw').length,6)
  assert.equal(m.events.filter(e=>e.type==='effect').length,6)
  assert.ok(!m.events.some(e=>e.type==='hit'||e.type==='shot'))
  assert.ok(m.players.every(p=>p.hp===100&&p.armor===50))
  assert.equal(m.supplies.waiting.length,0)
  p.hp=0;p.spawnIn=STEP
  ticks(m,(LOOT_DELAY*2)/STEP)
  assert.equal(m.projectiles.length+m.clouds.length+m.bursts.length,0)
  for(const kind of limitedIds){
    assert.equal(allCharges(m,kind),0)
    assert.equal(allCharges(round(),kind),3)
  }
})

test('throw with only one item left returns to empty hands and duplicate press cannot spend a new pickup',()=>{
  const m=round(),p=m.players[0]
  for(let i=0;i<4;i++)actions(m,p,'drop')
  const [first,next]=onGround(m,'smoke')
  collect(m,p,first)
  use(m,p)
  assert.equal(p.slot,EMPTY_SLOT)
  collect(m,p,next)
  m.inputs[p.id]=inputFor(p,{slot:4,press:p.press,fire:true})
  ticks(m,65)
  assert.equal(p.ammo[4],1)
  assert.equal(m.events.filter(e=>e.type==='throw').length,1)
  const nearbyItem={...next,id:999,source:'limited',weapon:'flash'}
  assert.equal(nearby(p,[next,nearbyItem],m.level).id,999)
})

test('smoke expands, obscures sight across both sides and from inside, then clears after eight seconds',()=>{
  const m=round(),p=m.players[0]
  collect(m,p,onGround(m,'smoke')[0])
  use(m,p)
  assert.equal(m.projectiles[0].kind,'smoke')
  const start=pos(m.projectiles[0])
  ticks(m,15)
  assert.notDeepEqual(pos(m.projectiles[0]),start)
  assert.equal(m.clouds.length,0)
  while(m.projectiles.length)m.tick()
  const cloud=m.clouds[0],r=cloudRadius(cloud)
  ticks(m,45)
  assert.ok(cloudRadius(cloud)>r)
  const {x,y,z}=cloud
  assert.ok(inSmoke(m.clouds,x,y,z))
  for(const side of [-1,1])assert.ok(smokeBetween(m.clouds,x-5*side,y,z,x+5*side,y,z))
  assert.ok(smokeBetween(m.clouds,x,y,z,x,y,z+6))
  assert.ok(!smokeBetween(m.clouds,x,y+3,z-5,x,y+3,z+5))
  assert.ok(!smokeBetween(m.clouds,x,y,z+4,x,y,z+7))
  assert.deepEqual(m.snapshot().clouds,[cloud])
  ticks(m,SMOKE_SECONDS/STEP-46)
  assert.equal(m.clouds.length,1)
  m.tick()
  assert.equal(m.clouds.length,0)
})

test('walls, underground ceilings and map edges constrain the effect; smoke below a deck cannot hide its surface',()=>{
  for(const [map,x,y,z,yaw,pitch] of [['harbor',0,0,5,0,0],['canyon',0,-3.3,5,0,1.4],['garden',0,0,22,Math.PI,0]]){
    const m=round(map),p=Object.assign(m.players[0],{x,y,z,yaw,pitch})
    launch(m,p,'smoke')
    ticks(m,Math.ceil(FLIGHT_SECONDS.smoke/STEP))
    const [cloud]=m.clouds
    if(map==='harbor'){
      assert.ok(cloud.z>=2.5)
      assert.ok(!inSmoke(m.clouds,x,1.45,2))
    }else if(map==='canyon'){
      assert.ok(cloud.y<-.42)
      assert.ok(!smokeBetween(m.clouds,x,1.5,z,x,1.5,-z))
    }else assert.ok(cloud.z<24)
  }
})

test('flash affects exposed players including owner and teammates, respects cover, fog and distance, and fades',()=>{
  const m=round(),p=m.players[0]
  collect(m,p,onGround(m,'flash')[0])
  // Keep this ground-level scene on the quay beside the new central ramp.
  Object.assign(p,{x:2.65,z:9,y:0,yaw:0})
  const [front,back,covered,far,enemy]=m.players.slice(1,6)
  for(const q of [front,back,enemy])Object.assign(q,{x:2.65,z:6,y:0,yaw:0})
  back.yaw=Math.PI
  Object.assign(covered,{x:0,z:-4,y:0})
  Object.assign(far,{x:0,z:21,y:0})
  use(m,p)
  while(m.projectiles.length)m.tick()
  assert.equal(m.bursts.length,1)
  assert.ok(p.blind>0&&front.blind>back.blind&&front.blind<=FLASH_SECONDS)
  assert.equal(enemy.blind,front.blind)
  assert.equal(covered.blind,0)
  assert.equal(far.blind,0)
  ticks(m,Math.ceil(FLASH_SECONDS/STEP)+1)
  assert.ok(m.players.every(p=>p.blind===0&&p.hp===100))
  assert.equal(m.bursts.length,0)
  launch(m,p,'smoke')
  ticks(m,Math.ceil((FLIGHT_SECONDS.smoke+.7)/STEP))
  launch(m,p,'flash')
  ticks(m,Math.ceil(FLIGHT_SECONDS.flash/STEP))
  assert.equal(m.bursts.length,1)
  assert.equal(p.blind,0)
})

test('a close frontal burst holds full white for two seconds, then interferes for four more',()=>{
  const m=round(),p=m.players[0]
  Object.assign(p,{x:8.4,z:5,y:0,yaw:0,pitch:0})
  launch(m,p,'flash')
  Object.assign(m.projectiles[0],{z:2,y:1.58,dx:0,dy:0,dz:0,age:FLIGHT_SECONDS.flash-STEP})
  m.tick()
  assert.equal(p.blind,6)
  for(let frame=0;frame<=360;frame++){
    const vision=flashVision(p)
    if(frame<=120){
      assert.equal(vision.opacity,1)
      assert.equal(vision.daze,0)
    }else if(frame<360){
      assert.ok(vision.opacity<1&&vision.daze>0)
    }else assert.deepEqual(vision,{time:0,opacity:0,daze:0})
    if(frame===120)assert.ok(Math.abs(p.blind-4)<1e-8)
    m.tick()
  }
})

test('flash transitions to daze on the same clock, recovers smoothly and respects reduced motion',()=>{
  const p={hp:100,blind:FLASH_SECONDS}
  const initial=flashVision(p)
  assert.equal(initial.opacity,1)
  assert.equal(initial.daze,0)
  assert.equal(FLASH_SECONDS,6)
  assert.equal(FULL_WHITE_SECONDS,2)
  assert.equal(DAZE_SECONDS,4)
  assert.equal(flashVision({hp:100,blind:4}).opacity,1)
  assert.ok(flashVision({hp:100,blind:3.99}).opacity<1)
  assert.ok(flashVision({hp:100,blind:3.5}).opacity<.7)
  let previous=initial
  for(let i=1;i<=FLASH_SECONDS*100;i++){
    p.blind=(FLASH_SECONDS*100-i)/100
    const frame=flashVision(p)
    assert.equal(frame.time,p.blind)
    assert.ok(frame.opacity<=previous.opacity&&frame.opacity>=0)
    assert.ok(frame.daze>=0&&frame.daze<=1&&Math.abs(previous.daze-frame.daze)<.04)
    if(p.blind<=3)assert.ok(frame.daze<=previous.daze)
    if(p.blind===3)assert.ok(frame.daze===1&&frame.opacity<.3)
    if(p.blind===2)assert.ok(frame.daze>.8&&frame.opacity<.2)
    assert.equal(flashVision(p,true).daze,0)
    previous=frame
  }
  const clear={time:0,opacity:0,daze:0}
  assert.deepEqual(previous,clear)
  assert.deepEqual(flashVision({hp:0,blind:.8}),clear)
  assert.deepEqual(flashVision({hp:100}),clear)
})

test('bots immediately lose their target in smoke or flash and can re-acquire after the effect',()=>{
  const m=new Match(),[a,,,,,b]=m.players
  Object.assign(a,{x:8.4,y:0,z:4,yaw:0,shield:0})
  Object.assign(b,{x:8.4,y:0,z:-4,shield:0})
  const see=()=>botInput(a,[a,b],STEP,2,m.level,m.clouds).fire
  const firing=()=>Array.from({length:120},see).some(Boolean)
  assert.ok(firing())
  m.clouds.push({x:8.4,y:1.3,z:0,age:1,lo:[-26,0,-24],hi:[26,20,24]})
  assert.ok(!firing())
  m.clouds.length=0
  assert.ok(firing())
  a.blind=1
  assert.ok(!firing())
  a.blind=0
  assert.ok(firing())
})
