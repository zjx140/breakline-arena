import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {maps} from '../src/maps.js'
import {throwFrame} from '../src/throw-pose.js'
import {previewThrow} from '../src/utility.js'
import {motionTrials} from './throw-motion.mjs'
import {prepare,point,record,emptyTrace,compare,testRates,key} from './throw-rate-fixture.mjs'

function setup(t,map='harbor'){
  const m=new Match(1,map),p=m.join({})
  m.players=[p]
  prepare(m,p,t)
  return {m,p}
}
function step(m,p,t,fields={}){
  const {motion:{code,jump,lead=0},yaw}=t
  const moving=code==='KeyW'?{x:-Math.sin(yaw),z:-Math.cos(yaw)}:code==='KeyD'?{x:Math.cos(yaw),z:-Math.sin(yaw)}:{}
  m.inputs[0]=inputFor(p,{...moving,jump:jump&&m.tickNumber===lead,...fields})
  m.tick()
}
function plan(m,p,t){
  const {points,contacts,end}=previewThrow(m.level,p,t.kind,t)
  return {path:points,hits:contacts,end,elapsed:Math.ceil(end.age/STEP-1e-8)*STEP}
}
function commit(m,p,t,frame){
  const {slot,mode,yaw,pitch}=t
  const trace=emptyTrace()
  step(m,p,t,{press:1,toss:{slot,mode,yaw,pitch,frame},yaw:yaw+.4,pitch:-.45})
  record(m,trace)
  while(!trace.end&&m.tickNumber<260){
    step(m,p,t,{press:1})
    record(m,trace)
  }
  return trace
}

test('moving and jumping releases match the last displayed frame across rendering rates and input phases',()=>{
  for(const t of motionTrials)for(const hz of testRates){
    const {m,p}=setup(t)
    const count=(t.motion.lead??0)+t.motion.steps
    for(let i=0;i<count;i++)step(m,p,t)
    if(t.motion.jump)assert.ok(!p.grounded&&p.y>0)
    const frame=throwFrame(m),predicted=plan(m,p,t)
    // Release at the far end of a render interval, after other input has
    // advanced the simulation. Keep moving during the entire flight.
    for(let i=1;i*STEP<1/hz;i++)step(m,p,t)
    compare(t,predicted,commit(m,p,t,frame))
  }
})

test('landing or continuing a run on any of the five maps does not move a confirmed air throw',()=>{
  for(const map of maps)for(const t of motionTrials.filter(t=>t.scene==='run-down')){
    const {m,p}=setup(t,map.id)
    const {x,z}=map.spawns[0][0]
    Object.assign(p,{x,z,y:0})
    for(let i=0;i<t.motion.lead+t.motion.steps;i++)step(m,p,t)
    assert.ok(!p.grounded&&p.vy<0,map.id)
    const frame=throwFrame(m),predicted=plan(m,p,t)
    for(let i=0;i<12;i++)step(m,p,t)
    assert.ok(p.grounded,map.id)
    compare(t,predicted,commit(m,p,t,frame))
  }
})

test('a fractional LAN pose stays locked through packet delay, skipped broadcasts and equip delay',()=>{
  for(const t of motionTrials)for(const span of [2,4]){
    const {m,p}=setup(t)
    if(span===4)p.blind=3.4
    const count=(t.motion.lead??0)+t.motion.steps
    const timeline=new RoomTimeline()
    for(let n=1;n<=count;n++){
      step(m,p,t)
      if(n===count-span||n===count)timeline.accept({...structuredClone(m.snapshot()),frame:n},n*1000*STEP)
    }
    const display=timeline.sample((count+.65)*1000*STEP)
    assert.ok(display.tick<count&&display.tick>count-2)
    const predicted=plan(m,display.players[0],t)
    for(let i=0;i<7;i++)step(m,p,t)
    p.swap=.18
    const actual=commit(m,p,t,throwFrame(display))
    assert.ok(actual.start>count+8,key(t))
    compare(t,predicted,actual)
  }
})

test('client coordinates, old and future frames, wrong inventory and previous lives cannot set the release point',()=>{
  const t=motionTrials[0]
  for(const invalid of ['invalid','too old','future','wrong inventory','other life','other slot','oversized span']){
    const {m,p}=setup(t)
    step(m,p,t)
    const frame=throwFrame(m)
    for(let n=0;n<(invalid==='too old'?25:8);n++)step(m,p,t)
    if(invalid==='invalid')frame.at=NaN
    if(invalid==='future')frame.at=frame.from=frame.to=m.tickNumber+4
    if(invalid==='wrong inventory')p.inventoryVersion++
    if(invalid==='other life')p.life++
    if(invalid==='other slot'){p.ammo[4]=1;p.slot=4}
    if(invalid==='oversized span')frame.to=m.tickNumber
    const pos={...point(p),y:p.y+1.48}
    const toss={slot:p.slot,mode:'near',frame,origin:{x:300,y:900,z:800},x:-500,y:-500,z:-500}
    step(m,p,t,{press:1,toss})
    assert.deepEqual(point(m.projectiles[0]),pos,invalid)
  }
})

test('no-guide click starts immediately at the current pre-movement position',()=>{
  const t=motionTrials.find(t=>t.scene==='run-down')
  const {m,p}=setup(t)
  for(let i=0;i<42;i++)step(m,p,t)
  const pos={...point(p),y:p.y+1.48}
  const predicted=plan(m,p,t),trace=commit(m,p,t,undefined)
  assert.deepEqual(point(trace.path[0]),pos)
  compare(t,predicted,trace)
})
