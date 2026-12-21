import test from 'node:test'
import assert from 'node:assert/strict'
import {getMap,maps} from '../src/maps.js'
import {Match,STEP,inputFor} from '../src/match.js'
import {gearList,hasSlot,EMPTY_SLOT,modsOf,validateGear,weapons,current} from '../src/gear.js'
import {Supplies,REFILL_DELAY,LOOT_DELAY,DROP_LIFE,MAX_DROPS,slotOf,reachable,nearby} from '../src/supplies.js'

const position=({x,y,z})=>({x,y,z})
const interact=(m,p,action,target)=>m.interact(p.id,{action,target,life:p.life,slot:p.slot,version:p.inventoryVersion})
const found=m=>m.loot.filter(d=>d.source==='map')
const parts=m=>m.loot.filter(d=>d.source==='mod')
const drops=m=>m.loot.filter(d=>d.source==='drop')

test('every map keeps the same supply stations and rerolls positions and items on a new match',()=>{
  for(const level of maps){
    const a=new Match(1,level.id,undefined,()=>0)
    const b=new Match(1,level.id,undefined,()=>.999)
    assert.deepEqual(a.stations,b.stations)
    assert.equal(a.stations.length,level.floors?level.floors.length*2:4)
    assert.equal(a.loot.length,level.floors?12+level.floors.length*4:18)
    assert.equal(found(a).length+parts(a).length,12)
    assert.equal(new Set(found(a).map(d=>d.weapon)).size,6)
    assert.equal(found(a).filter(d=>slotOf(weapons[d.weapon])===1).length,2)
    assert.deepEqual(parts(a).map(d=>d.mod).sort(),['focus','focus','quiet','quiet','steady','steady'])
    assert.notDeepEqual(parts(a).map(position),parts(b).map(position))
    assert.notDeepEqual(parts(a).map(d=>d.mod),parts(b).map(d=>d.mod))
    for(let i=0;i<6;i++){
      assert.notDeepEqual(position(a.loot[i]),position(b.loot[i]))
      assert.notEqual(a.loot[i].weapon,b.loot[i].weapon)
    }
    const copy=JSON.parse(JSON.stringify(a.snapshot()))
    assert.deepEqual(copy.loot,a.loot)
    assert.deepEqual(copy.stations,a.stations)
  }
})

test('all 34 items can spawn, are consumed once and respawn elsewhere after the delay',()=>{
  const ids=new Set()
  for(let i=0;i<=48;i++){
    const supply=new Supplies(getMap('harbor'),()=>i/49)
    for(const item of found(supply))ids.add(item.weapon)
  }
  assert.deepEqual([...ids].sort(),Object.values(weapons).filter(w=>w.mode).map(w=>w.id).sort())
  const m=new Match(),a=m.join({}),b=m.join({})
  const item=found(m)[0]
  Object.assign(a,position(item))
  Object.assign(b,position(item))
  interact(m,a,'take',item.id)
  assert.equal(current(a).id,item.weapon)
  assert.equal(found(m).length,5)
  assert.equal(drops(m).length,1)
  interact(m,b,'take',item.id)
  assert.equal(b.inventoryVersion,0)
  m.supplies.advance(LOOT_DELAY-.1)
  assert.equal(found(m).length,5)
  m.supplies.advance(.1)
  const replacement=found(m).find(d=>d.zone===item.zone)
  assert.equal(found(m).length,6)
  assert.notDeepEqual(position(replacement),position(item))
  assert.notEqual(replacement.weapon,item.weapon)
  assert.notEqual(replacement.id,item.id)
  m.supplies.advance(DROP_LIFE)
  assert.equal(drops(m).length,0)
})

test('all utility modules attach to the held item only, transfer with a drop and reset at respawn',()=>{
  const m=new Match(),p=m.join({mods:{ak:['drift'],usp:['flare']}}),q=m.join({})
  p.ammo[0]=4;p.reserve[0]=12
  for(const key of ['quiet','steady','focus']){
    const [item,copy]=parts(m).filter(d=>d.mod===key)
    Object.assign(p,position(item))
    interact(m,p,'take',item.id)
    assert.ok(modsOf(p).includes(key))
    assert.ok(!m.loot.includes(item))
    Object.assign(q,position(item))
    assert.match(interact(m,q,'take',item.id),/已被取走/)
    Object.assign(p,position(copy))
    assert.match(interact(m,p,'take',copy.id),/已装配/)
    assert.ok(m.loot.includes(copy))
  }
  assert.equal(p.inventoryVersion,3)
  assert.deepEqual(modsOf(p),['focus','steady','quiet','drift'])
  assert.deepEqual(modsOf(p,weapons.usp),['flare'])
  assert.deepEqual(p.ammo.slice(0,2),[4,12])
  assert.deepEqual(p.reserve.slice(0,2),[12,24])
  interact(m,p,'drop')
  const [old]=drops(m)
  Object.assign(q,position(old))
  interact(m,q,'take',old.id)
  assert.deepEqual(modsOf(q),['focus','steady','quiet','drift'])
  assert.equal(q.ammo[0],4)
  assert.equal(q.reserve[0],12)
  p.hp=0;p.spawnIn=STEP;m.tick()
  assert.deepEqual(modsOf(p),['drift'])
  assert.deepEqual(modsOf(p,weapons.usp),['flare'])
})

test('module requests reject stale slots, empty hands, utilities and different floors without consuming',()=>{
  const m=new Match(1,'canyon'),p=m.join({})
  const item=parts(m).find(d=>d.y<0)
  Object.assign(p,position(item),{y:0})
  interact(m,p,'take',item.id)
  p.y=item.y
  for(const slot of [2,3,EMPTY_SLOT]){
    p.slot=slot
    assert.match(interact(m,p,'take',item.id),/切换/)
  }
  p.slot=1
  m.interact(p.id,{action:'take',target:item.id,life:p.life,slot:0,version:0})
  assert.ok(m.loot.includes(item))
  assert.equal(p.inventoryVersion,0)
  interact(m,p,'take',item.id)
  assert.deepEqual(modsOf(p),[item.mod])
  assert.deepEqual(modsOf(p,weapons.ak),[])
  assert.equal(p.slot,1)
  assert.ok(!m.loot.includes(item))
})

test('weapon and module refreshes use different, unoccupied positions in every zone',()=>{
  for(const level of maps){
    const m=new Match(1,level.id),p=m.join({})
    for(let pass=0;pass<8;pass++){
      const before=m.loot.filter(d=>d.source==='map'||d.source==='mod')
      assert.equal(before.length,12)
      assert.equal(new Set(before.map(d=>JSON.stringify(position(d)))).size,12)
      assert.equal(new Set(parts(m).map(d=>d.mod)).size,3)
      for(const item of pass%2?before:before.reverse()){
        Object.assign(p,position(item),{mods:{}})
        interact(m,p,'take',item.id)
      }
      assert.equal(found(m).length+parts(m).length,0)
      m.supplies.advance(LOOT_DELAY-.1)
      assert.equal(found(m).length+parts(m).length,0)
      m.supplies.advance(.1)
      for(const item of before){
        const fresh=m.loot.find(d=>d.source===item.source&&d.zone===item.zone)
        assert.notEqual(fresh.id,item.id)
        assert.notDeepEqual(position(fresh),position(item))
      }
    }
  }
})

test('station fills both carried guns, interrupts reload and enforces per-player cooldown',()=>{
  const m=new Match(), a=m.join({}),b=m.join({})
  const s=m.stations[0]
  for(const p of [a,b]){
    Object.assign(p,position(s))
    p.ammo=[1,0,1,0];p.reserve=[0,1,0,0];p.reload=1
    interact(m,p,'refill',s.id)
    assert.deepEqual(p.ammo,[30,12,1,0])
    assert.deepEqual(p.reserve,[90,24,0,0])
    assert.equal(p.reload,0)
    assert.equal(p.refillDelay,REFILL_DELAY)
  }
  a.reserve[1]--
  interact(m,a,'refill',s.id)
  assert.equal(a.reserve[1],23)
  for(let n=0;n<REFILL_DELAY/STEP;n++)m.step(a,inputFor(a),STEP)
  interact(m,a,'refill',s.id)
  assert.equal(a.reserve[1],24)
  interact(m,a,'drop')
  a.refillDelay=0
  a.reserve[1]=0
  interact(m,a,'refill',s.id)
  assert.equal(a.primary,null)
  assert.equal(a.reserve[0],0)
  assert.equal(a.reserve[1],24)
})

test('dropped and exchanged equipment keeps exact ammo, modifiers and independent ownership',()=>{
  const m=new Match(),p=m.join({primary:'m4',mods:{m4:['steady','drift']}}),q=m.join({mods:{ak:['flare']}})
  p.ammo[0]=9;p.reserve[0]=18;p.reload=1
  interact(m,p,'drop')
  const [old]=drops(m)
  assert.equal(p.slot,1)
  assert.equal(p.reload,0)
  assert.equal(p.primary,null)
  assert.equal(p.ammo[0],0)
  assert.deepEqual(old.mods,['steady','drift'])
  Object.assign(q,position(old))
  interact(m,q,'take',old.id)
  assert.equal(q.primary,'m4')
  assert.equal(q.ammo[0],9)
  assert.equal(q.reserve[0],18)
  assert.deepEqual(modsOf(q),['steady','drift'])
  assert.deepEqual(drops(m)[0].mods,['flare'])
  assert.equal(drops(m)[0].weapon,'ak')
  // Inventory changes during play never replace the chosen respawn loadout.
  for(const player of [p,q]){player.hp=0;player.spawnIn=STEP}
  m.tick()
  assert.equal(p.primary,'m4')
  assert.deepEqual(modsOf(p),['steady','drift'])
  assert.equal(q.primary,'ak')
  assert.deepEqual(modsOf(q),['flare'])
  assert.equal(p.ammo[0],30)
  assert.equal(p.reserve[0],90)
  interact(m,p,'drop')
  p.next=validateGear({primary:'aug',secondary:'r8',armorTier:4})
  p.hp=0;p.spawnIn=STEP;m.tick()
  assert.equal(p.primary,'aug')
  assert.equal(p.armorTier,4)
  assert.deepEqual(modsOf(p),[])
})

test('all empty slots are safe, reclaim works, empty utility slots are skipped',()=>{
  const m=new Match(),p=m.join({})
  for(const slot of [0,1,2,3]){
    assert.equal(p.slot,slot)
    interact(m,p,'drop')
    assert.ok(!hasSlot(p,slot))
  }
  assert.equal(p.slot,EMPTY_SLOT)
  assert.equal(current(p).kind,'empty')
  const start=p.z
  for(let n=0;n<15;n++)m.step(p,inputFor(p,{z:-1,slot:0,fire:true,reload:true}),STEP)
  assert.ok(p.z<start)
  assert.equal(p.slot,EMPTY_SLOT)
  assert.equal(m.events.length,0)
  for(const d of drops(m)){
    Object.assign(p,position(d))
    interact(m,p,'take',d.id)
    assert.equal(current(p).id,d.weapon)
  }
  assert.deepEqual(gearList(p),['ak','usp','blade','orb','smoke','flash'])
  assert.ok(!hasSlot(p,4)&&!hasSlot(p,5))
  assert.equal(drops(m).length,0)
  p.slot=0;interact(m,p,'drop')
  for(let n=0;n<16;n++)m.step(p,inputFor(p,{slot:3}),STEP)
  m.step(p,inputFor(p,{slot:3,fire:true}),STEP)
  assert.equal(p.ammo[3],0)
  assert.equal(p.slot,1)
})

test('cannot take across structures, when dead, after the round or from a stale life',()=>{
  const m=new Match(1,'canyon'),p=m.join({})
  const item=m.loot.find(d=>d.y<0)
  Object.assign(p,{x:item.x,z:item.z})
  interact(m,p,'take',item.id)
  assert.equal(p.inventoryVersion,0)
  assert.ok(!reachable({x:4.5,y:0,z:-5.33,hp:100},{x:4.5,y:0,z:-3.27},m.level))
  Object.assign(p,position(item))
  p.hp=0
  interact(m,p,'take',item.id)
  p.hp=100
  m.interact(p.id,{action:'take',target:item.id,life:p.life-1,version:0})
  m.finished=true
  interact(m,p,'take',item.id)
  assert.equal(p.inventoryVersion,0)
  assert.ok(m.loot.includes(item))
})

test('a nearby map item remains selectable after dropping; stale drops are bounded',()=>{
  const m=new Match(),p=m.join({})
  const item=m.loot[0]
  Object.assign(p,position(item))
  interact(m,p,'drop')
  assert.equal(nearby(p,m.loot,m.level).id,item.id)
  for(let k=0;k<MAX_DROPS+2;k++){
    p.hp=0;p.spawnIn=STEP;m.tick()
    interact(m,p,'drop')
  }
  assert.equal(drops(m).length,MAX_DROPS)
  assert.equal(found(m).length,6)
})
