import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,inputFor,STEP} from '../src/match.js'
import {TEAM_POINTS,MAX_HP,DEFAULT_ARMOR,resolveDamage} from '../src/rules.js'
import {weapons} from '../src/gear.js'

function encounter(t,primary='ak'){
  const real=Math.random
  Math.random=()=>0
  t.after(()=>{Math.random=real})
  const match=new Match()
  const p=match.join({primary}), q=match.join({})
  match.players=[p,q]
  Object.assign(p,{x:0,z:9,shield:0})
  Object.assign(q,{x:0,z:5,shield:0})
  function shoot(y,x=0){
    p.x=x
    p.pitch=Math.atan2(y-1.58,4)
    p.heat=p.recoilX=p.recoilY=0
    match.shoot(p,weapons[primary])
    return match.snapshot().events.filter(e=>e.type==='hit')
  }
  return {match,p,q,shoot}
}

for(const [part,y,x,factor] of [
  ['head',1.68,0,2.1],['chest',1.3,0,1.15],['core',.96,0,1],
  ['arms',1.25,.31,.8],['arms',1.25,-.31,.8],['legs',.36,0,.65]
]){
  test('avatar ray through '+part+' panel at '+x+' uses location, armor and remaining score',t=>{
    const {p,q,match,shoot}=encounter(t)
    const [event]=shoot(y,x)
    const raw=Math.round(36*factor)
    assert.equal(event.part,part)
    assert.equal(event.critical,part==='head')
    assert.equal(event.absorbed,Math.floor(raw/2))
    assert.equal(q.armor,DEFAULT_ARMOR-event.absorbed)
    assert.equal(event.amount,raw-event.absorbed)
    assert.equal(q.hp,MAX_HP-event.amount)
    assert.equal(p.damage,event.amount)
    assert.deepEqual(match.score,[TEAM_POINTS,TEAM_POINTS-event.amount])
    assert.equal(p.kills,0)
  })
}
test('side panels follow yaw, an empty corner misses, and protection precedes armor',t=>{
  const {p,q,match,shoot}=encounter(t)
  assert.deepEqual(shoot(1.67,.32),[])
  q.shield=1
  assert.deepEqual(shoot(1.3),[])
  q.shield=0
  q.team=p.team
  assert.deepEqual(shoot(1.3),[])
  assert.equal(q.armor,DEFAULT_ARMOR)
  assert.equal(q.hp,MAX_HP)
  assert.deepEqual(match.score,[TEAM_POINTS,TEAM_POINTS])
  q.team=1
  q.yaw=Math.PI/2
  assert.equal(shoot(1.3)[0].part,'arms')
})
test('combine all regions before armor, spend only remaining armor, and ignore overkill',()=>{
  const target={armor:4,hp:100}
  const hit=resolveDamage(target,{legs:20,chest:20})
  assert.deepEqual(hit,{part:'chest',amount:32,absorbed:4,critical:false,kill:false})
  assert.equal(target.armor,0)
  assert.equal(target.hp,68)
  const next=resolveDamage(target,{head:100})
  assert.equal(next.amount,68)
  assert.equal(next.absorbed,0)
  assert.equal(next.kill,true)
  assert.equal(target.hp,0)
})
test('multiple pellets yield one elimination, no extra team penalty, and reset armor on spawn',t=>{
  const {p,q,match,shoot}=encounter(t,'nova')
  const events=shoot(1.65)
  assert.equal(events.length,1)
  assert.equal(events[0].kill,true)
  assert.equal(events[0].amount,MAX_HP)
  assert.equal(events[0].absorbed,DEFAULT_ARMOR)
  assert.equal(p.kills,1)
  assert.equal(p.critical,1)
  assert.equal(p.damage,MAX_HP)
  assert.equal(q.deaths,1)
  assert.deepEqual(shoot(1.65),[])
  for(let i=0;i<185;i++)match.tick()
  assert.equal(q.hp,MAX_HP)
  assert.equal(q.armor,DEFAULT_ARMOR)
  assert.equal(q.life,2)
  assert.deepEqual(match.score,[TEAM_POINTS,TEAM_POINTS-MAX_HP])
})
test('score can reach zero on a nonlethal hit, and never goes negative',t=>{
  const {match,p,q}=encounter(t)
  match.score[1]=7
  match.inputs[p.id]=inputFor(p,{fire:true,armor:999,damage:500})
  match.tick(STEP)
  const hit=match.events.find(e=>e.type==='hit')
  assert.equal(hit.points,7)
  assert.ok(q.hp>0)
  assert.ok(p.damage>7&&p.damage<MAX_HP)
  assert.equal(p.armor,DEFAULT_ARMOR)
  assert.equal(p.kills,0)
  assert.equal(match.finished,true)
  assert.deepEqual(match.score,[TEAM_POINTS,0])
})
