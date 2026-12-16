import test from 'node:test'
import assert from 'node:assert/strict'
import {armorTypes,armorFor,resolveDamage,TEAM_POINTS} from '../src/rules.js'
import {validateGear,cores} from '../src/gear.js'
import {Match,move,STEP,inputFor} from '../src/match.js'

function descending(values){
  for(let i=1;i<values.length;i++)assert.ok(values[i]<values[i-1],values.join(', '))
}
function near(a,b){
  assert.ok(Math.abs(a-b)<1e-8,a+' expected '+b)
}

test('exactly five tiers with increasing capacity and mitigation, descending speed',()=>{
  assert.deepEqual(armorTypes.map(a=>a.tier),[1,2,3,4,5])
  assert.equal(new Set(armorTypes.map(a=>a.name)).size,5)
  descending(armorTypes.map(a=>a.capacity).reverse())
  descending(armorTypes.map(a=>a.absorb).reverse())
  descending(armorTypes.map(a=>a.speed))
  assert.deepEqual(armorFor(3),{tier:3,name:'标准甲',capacity:50,absorb:50,speed:100})
})

test('each armor tier reduces real match damage, team deduction and subsequently depletes',t=>{
  t.mock.method(Math,'random',()=>0)
  const losses=[]
  for(const suit of armorTypes){
    const m=new Match()
    const p=m.join({}),q=m.join({armorTier:suit.tier})
    m.players=[p,q]
    Object.assign(p,{x:0,z:9,shield:0})
    Object.assign(q,{x:0,z:5,shield:0})
    assert.equal(q.armor,suit.capacity)
    m.step(p,inputFor(p,{fire:true,pitch:Math.atan2(.96-1.58,4)}),STEP)
    const event=m.events.at(-1)
    assert.equal(event.type,'hit')
    assert.equal(event.absorbed,Math.floor(36*suit.absorb/100))
    assert.equal(q.armor,suit.capacity-event.absorbed)
    assert.equal(event.amount,36-event.absorbed)
    assert.equal(m.score[1],TEAM_POINTS-event.amount)
    assert.equal(q.hp,100-event.amount)
    losses.push(event.amount)
    q.armor=2
    assert.equal(resolveDamage(q,{core:20}).amount,18)
    assert.equal(q.armor,0)
    assert.equal(resolveDamage(q,{core:20}).amount,20)
  }
  descending(losses)
})

test('all movement states preserve the five speeds, with cores and after depletion',()=>{
  for(const [id,core] of Object.entries(cores)){
    for(const [slot,speed] of [5.8,6.5,7.3,5.8].entries()){
      for(const [extra,scale] of [[{},1],[{walk:true},.47],[{aim:true},.72]]){
        const distances=[]
        for(const suit of armorTypes){
          const m=new Match()
          const p=m.join({armorTier:suit.tier,mods:{ak:[id],usp:[id]}})
          const expected=speed*scale*(slot<2?core.speed:1)*suit.speed/100
          p.slot=slot
          const z=p.z
          const input=inputFor(p,{z:-1,...extra})
          for(let i=0;i<15;i++)move(p,input,STEP,m.level)
          near(z-p.z,expected*.25)
          p.armor=0
          for(let i=0;i<15;i++)move(p,input,STEP,m.level)
          near(z-p.z,expected*.5)
          distances.push(z-p.z)
        }
        descending(distances)
      }
    }
  }
})

test('climbing rate decreases across all five tiers and all can reach a platform',()=>{
  const heights=[]
  for(const suit of armorTypes){
    const m=new Match(1,'glacier')
    const p=m.join({armorTier:suit.tier})
    const l=m.level.ladders[0]
    Object.assign(p,{x:l.x+.84*l.dx,z:l.z+.84*l.dz})
    const i=inputFor(p,{x:-l.dx,z:-l.dz})
    for(let n=0;n<20;n++)move(p,i,STEP,m.level)
    heights.push(p.y)
    near(p.y,20*3.9*STEP*suit.speed/100)
    for(let n=0;n<120&&p.climbing;n++)move(p,i,STEP,m.level)
    assert.equal(p.y,l.h)
    assert.equal(p.grounded,true)
  }
  descending(heights)
})

test('armor changes are deferred and refilled on respawn; no client stat overrides',()=>{
  const m=new Match()
  for(const team of [0,1])
    assert.deepEqual(m.players.filter(p=>p.team===team).map(p=>p.armorTier).sort(),[1,2,3,4,5])
  for(const armorTier of [undefined,null,0,6,4.5,'5',{},true,NaN]){
    const gear=validateGear({armorTier,armor:999,speed:3,absorb:100})
    assert.equal(gear.armorTier,3)
    assert.ok(!('armor' in gear||'speed' in gear||'absorb' in gear))
  }
  const p=m.join({armorTier:1,armor:1500})
  assert.equal(p.armor,20)
  p.armor=4
  p.next=validateGear({armorTier:5})
  m.inputs[p.id]=inputFor(p,{armorTier:5,armor:100})
  m.tick()
  assert.equal(p.armorTier,1)
  assert.equal(p.armor,4)
  p.hp=0;p.spawnIn=STEP
  m.tick()
  assert.equal(p.armorTier,5)
  assert.equal(p.armor,80)
  assert.equal(m.snapshot().players[p.id].armorTier,5)
  p.hp=0;p.spawnIn=STEP;p.armor=0
  m.tick()
  assert.equal(p.armor,80)
})
