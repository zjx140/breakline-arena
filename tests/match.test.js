import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,inputFor,STEP} from '../src/match.js'
import {TEAM_POINTS,DEFAULT_ARMOR} from '../src/rules.js'
import {weapons,current,validateGear} from '../src/gear.js'

function setup() {
  const match=new Match()
  for(let n=0;n<10;n++)match.join({name:'P'+n})
  const [p,,,,,q]=match.players
  Object.assign(p,{x:8.4,z:4,shield:0})
  Object.assign(q,{x:8.4,z:-4,shield:0})
  function tick(n,fields={}) {
    match.inputs[p.id]=inputFor(p,fields)
    for(let i=0;i<n;i++)match.tick()
  }
  return {match,p,q,tick}
}
test('human slots are balanced, capped at ten, and immediately backfilled',()=>{
  const {match,p}=setup()
  assert.deepEqual(match.players.map(a=>a.name),['P0','P2','P4','P6','P8','P1','P3','P5','P7','P9'])
  assert.equal(match.join({}),null)
  match.leave(p.id)
  assert.ok(match.players[0].bot)
  assert.equal(match.join({}).id,0)
})
test('opaque cover and respawn immunity block damage',()=>{
  const {p,q,tick}=setup()
  q.shield=.9
  tick(20,{fire:true})
  assert.equal(q.hp,100)
  q.shield=0
  p.x=q.x=0
  tick(20,{fire:true})
  assert.equal(q.hp,100)
})
test('one defeat removes only lost HP from team points and re-equipping waits for respawn',()=>{
  const {match,q,tick}=setup()
  q.next={primary:'awp',secondary:'deagle'}
  tick(20,{fire:true})
  assert.equal(q.hp,0)
  assert.equal(q.primary,'ak')
  assert.deepEqual(match.score,[TEAM_POINTS,TEAM_POINTS-100])
  assert.equal(match.snapshot().events.filter(e=>e.kill).length,1)
  assert.equal(match.snapshot().events.length,0)
  tick(190)
  assert.equal(q.hp,100)
  assert.equal(q.armor,DEFAULT_ARMOR)
  assert.ok(q.shield>0)
  assert.equal(current(q).id,'awp')
  assert.equal(q.ammo[1],weapons.deagle.clip)
})
test('reload is interrupted by slot change, and completed reload conserves ammo',()=>{
  const {p,tick}=setup()
  tick(1,{fire:true})
  tick(2,{reload:true})
  assert.ok(p.reload>0)
  tick(20,{slot:1})
  assert.equal(p.reload,0)
  assert.equal(p.ammo[0],29)
  tick(20,{slot:0})
  tick(1,{reload:true})
  tick(175)
  assert.equal(p.ammo[0],30)
  assert.equal(p.reserve[0],89)
})
test('pulse consumes one charge, goes back to slot one and deals damage only on arrival',()=>{
  const {p,q,tick,match}=setup()
  tick(14,{slot:3})
  tick(1,{slot:3,fire:true})
  assert.equal(p.ammo[3],0)
  assert.equal(p.slot,0)
  assert.equal(q.hp,100)
  assert.equal(q.armor,DEFAULT_ARMOR)
  assert.equal(match.pulses.length,1)
  tick(Math.ceil(match.pulses[0].travel/STEP))
  assert.equal(match.explosions[0].kind,'orb')
  assert.ok(q.hp<100)
})
test('target and timeout both stop simulation',()=>{
  const {match,tick}=setup()
  match.score[1]=1
  tick(10,{fire:true})
  assert.equal(match.finished,true)
  assert.equal(match.score[1],0)
  const old=match.time
  tick(100)
  assert.equal(match.time,old)
  const other=new Match()
  other.time=STEP
  other.tick()
  assert.equal(other.finished,true)
})
test('loadouts and remote controls are constrained before simulation',()=>{
  const {p}=setup()
  assert.deepEqual(validateGear({primary:'usp',secondary:'blade'}),{primary:'ak',secondary:'usp',armorTier:3})
  assert.deepEqual(validateGear({primary:'__proto__',secondary:'constructor'}),{primary:'ak',secondary:'usp',armorTier:3})
  assert.equal(Object.keys(weapons).length,36)
  const i=inputFor(p,{x:1e30,pitch:3,slot:-300,yaw:Infinity})
  assert.equal(i.x,1)
  assert.equal(i.slot,0)
  assert.equal(i.yaw,p.yaw)
})
