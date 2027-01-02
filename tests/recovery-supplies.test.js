import {test} from 'node:test'
import assert from 'node:assert/strict'
import {getMap,maps} from '../src/maps.js'
import {Match,STEP} from '../src/match.js'
import {PeerRoom} from '../src/peer-room.js'
import {MAX_HP,armorTypes} from '../src/rules.js'
import {respawnAreas} from '../src/respawn.js'
import {recoveryAreas,supplyLayout,utilityZones} from '../src/supply-layout.js'
import {Supplies,ARMOR_GAIN,HEALTH_GAIN,RECOVERY_MIN_DELAY,RECOVERY_MAX_DELAY,
  RECOVERY_CAP,nearby,recoveryAmount,reachable} from '../src/supplies.js'

const sources=['health','armor']
const packs=s=>s.loot.filter(d=>sources.includes(d.source))
const draw=s=>s.advance(s.recoveryIn)
const point=({x,y,z})=>({x,y,z})
const distance=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z)
function rng(seed){
  return ()=>((seed=Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
}
const take=(m,p,item,extra)=>m.interact(p.id,{action:'take',target:item.id,life:p.life,version:p.inventoryVersion,...extra})

test('first and later waves reroll both time and position; a long step retains fractional time',()=>{
  const level=getMap('harbor')
  const a=new Supplies(level,()=>0),b=new Supplies(level,()=>.999)
  assert.equal(a.recoveryIn,RECOVERY_MIN_DELAY)
  assert.ok(b.recoveryIn>RECOVERY_MAX_DELAY-.01)
  a.advance(RECOVERY_MIN_DELAY-STEP)
  assert.equal(packs(a).length,0)
  a.recoveryRandom=()=>.75
  a.advance(STEP)
  assert.deepEqual(packs(a).map(x=>x.source),sources)
  assert.equal(a.recoveryIn,RECOVERY_MIN_DELAY+.75*(RECOVERY_MAX_DELAY-RECOVERY_MIN_DELAY))
  b.recoveryRandom=()=>0
  draw(b)
  assert.notDeepEqual(packs(a).map(point),packs(b).map(point))
  const whole=new Supplies(level,rng(123)),split=new Supplies(level,rng(123))
  whole.advance(270.35)
  for(let i=0;i<270;i++)split.advance(1)
  split.advance(.35)
  assert.deepEqual(packs(whole),packs(split))
  assert.ok(Math.abs(whole.recoveryIn-split.recoveryIn)<1e-7)
  assert.ok(whole.recoveryIn>0&&whole.recoveryIn<=RECOVERY_MAX_DELAY)
})

test('all maps rotate a bounded supply through safe, reachable points without blocking equipment',()=>{
  for(const level of maps){
    const s=new Supplies(level,rng(412))
    const original=structuredClone(s.loot)
    const areas=recoveryAreas(level),surfaces=new Set(respawnAreas(level).flat())
    const {stations,zones}=supplyLayout(level)
    const reserved=[...stations,...zones.flat(),...utilityZones(level).flat(),...level.spawns.flat()]
    for(const group of areas){
      assert.ok(group.length)
      for(const p of group){
        assert.ok(surfaces.has(p))
        assert.ok(reserved.every(q=>distance(p,q)>=2.4))
        assert.ok(reachable({...p,hp:1},p,level))
      }
    }
    const times=new Set(),floors=new Set(),seen=new Set()
    for(let i=1;i<=24;i++){
      assert.ok(s.recoveryIn>=RECOVERY_MIN_DELAY&&s.recoveryIn<=RECOVERY_MAX_DELAY)
      times.add(s.recoveryIn)
      const prev=packs(s)
      draw(s)
      const live=packs(s)
      assert.equal(new Set(s.loot.map(d=>d.id)).size,s.loot.length)
      for(const type of sources){
        const items=live.filter(d=>d.source===type)
        assert.equal(items.length,Math.min(i,RECOVERY_CAP))
        const latest=items.at(-1)
        assert.ok(!prev.includes(latest))
        if(i>RECOVERY_CAP)assert.ok(!live.includes(prev.find(p=>p.source===type)))
        assert.ok([...prev,...s.loot].every(q=>latest===q||distance(latest,q)>=3.6))
        seen.add([latest.x,latest.z].join('/'))
        floors.add(latest.area)
      }
    }
    assert.ok(times.size>15&&seen.size>15)
    assert.equal(floors.size,areas.length)
    assert.deepEqual(s.loot.filter(d=>!sources.includes(d.source)),original)
  }
})

test('waves avoid players and loose equipment, retaining an old pack while it is in reach',()=>{
  const m=new Match(1,'harbor',undefined,()=>0),a=m.join({}),b=m.join({})
  const first=recoveryAreas(m.level)[0][0]
  Object.assign(a,point(first))
  m.supplies.drop(b)
  const dropped=m.loot.find(item=>item.source==='drop')
  const wave=()=>m.supplies.advance(m.supplies.recoveryIn,m.players)
  wave()
  for(const item of packs(m)){
    assert.ok(distance(item,dropped)>=3.6)
    assert.ok(m.players.every(p=>distance(p,item)>=3.6))
  }
  const oldest=packs(m)[0]
  Object.assign(a,point(oldest))
  for(let i=0;i<RECOVERY_CAP+1;i++)wave()
  assert.ok(m.loot.includes(oldest))
  a.hp=0
  wave()
  assert.ok(!m.loot.includes(oldest))
})

test('health and repairs cap at the current loadout, cannot be taken twice and never swap weapons',()=>{
  for(const tier of armorTypes){
    const m=new Match(1,'mall'),a=m.join({armorTier:tier.tier}),b=m.join({})
    const gear={slot:a.slot,version:a.inventoryVersion,ammo:[...a.ammo],armorTier:a.armorTier}
    for(const amount of [1,MAX_HP]){
      draw(m.supplies)
      for(const item of packs(m)){
        const health=item.source==='health',field=health?'hp':'armor'
        const cap=health?MAX_HP:tier.capacity,gain=health?HEALTH_GAIN:ARMOR_GAIN
        Object.assign(a,point(item),{hp:MAX_HP,armor:tier.capacity})
        assert.equal(recoveryAmount(a,item),0)
        assert.match(take(m,a,item),/已满/)
        assert.ok(m.loot.includes(item))
        a[field]=Math.max(health?1:0,cap-amount)
        const prior=a[field],actual=Math.min(cap-prior,gain)
        assert.equal(recoveryAmount(a,item),actual)
        assert.match(take(m,a,item,{amount:9999,hp:200,armor:200}),new RegExp('\\+'+actual+'$'))
        assert.equal(a[field],prior+actual)
        assert.deepEqual({slot:a.slot,version:a.inventoryVersion,ammo:a.ammo,armorTier:a.armorTier},gear)
        assert.ok(!m.loot.includes(item))
        Object.assign(b,point(item),{hp:5,armor:0})
        assert.match(take(m,b,item),/已被取走/)
        assert.deepEqual([b.hp,b.armor],[5,0])
      }
    }
  }
})

test('a full pack yields the prompt to an available gun; stale, dead or unreachable claims do nothing',()=>{
  const m=new Match(1,'mall'),p=m.join({})
  draw(m.supplies)
  const item=packs(m).find(q=>q.source==='health')
  Object.assign(p,point(item))
  const gun={...m.loot[0],...point(item),x:item.x+.3}
  assert.equal(nearby(p,[item,gun],m.level),gun)
  p.hp=40
  assert.equal(nearby(p,[item,gun],m.level),item)
  take(m,p,item,{life:p.life-1})
  take(m,p,item,{version:p.inventoryVersion+1})
  assert.equal(p.hp,40)
  p.y+=4.6
  take(m,p,item)
  assert.equal(p.hp,40)
  Object.assign(p,point(item),{hp:0})
  take(m,p,item)
  assert.equal(p.hp,0)
  assert.ok(m.loot.includes(item))
})

test('the exact wave timer and unique pack IDs survive checkpoints and P2P referee takeover',()=>{
  const transport={buffered:()=>0,deliver(id,payload){this.frame=JSON.parse(payload)}}
  const sim=new Match(1,'mall',undefined,rng(87)),room=new PeerRoom(sim,transport)
  room.join('owner',{},0);room.join('peer',{},0)
  draw(sim.supplies)
  sim.supplies.advance(sim.supplies.recoveryIn-STEP)
  room.broadcast(5)
  const checkpoint=structuredClone(sim.checkpoint())
  const backup=PeerRoom.resume(transport.frame,transport,10).sim
  const restored=Match.restore(structuredClone(checkpoint))
  for(const m of [backup,restored]){
    assert.equal(m.supplies.recoveryIn,sim.supplies.recoveryIn)
    assert.deepEqual(packs(m),packs(sim))
    assert.equal(m.supplies.nextId,sim.supplies.nextId)
    m.supplies.recoveryRandom=()=>.125
    m.tick()
    assert.equal(packs(m).length,4)
    assert.ok(m.supplies.recoveryIn>=RECOVERY_MIN_DELAY-1e-8)
    assert.ok(m.supplies.recoveryIn<=RECOVERY_MAX_DELAY)
  }
  assert.deepEqual(packs(backup),packs(restored))
  checkpoint.supplies.recoveryIn=-1
  assert.throws(()=>Match.restore(checkpoint))
  delete checkpoint.supplies.recoveryIn
  const legacy=Match.restore(checkpoint)
  assert.ok(legacy.supplies.recoveryIn>0&&legacy.supplies.recoveryIn<=RECOVERY_MAX_DELAY)
})

test('the referee awards one contested pack to one sender and publishes the same result to both players',()=>{
  const sent=new Map()
  const transport={buffered:()=>0,deliver:(id,raw)=>sent.set(id,JSON.parse(raw))}
  const room=PeerRoom.create({mapId:'canyon'},transport),m=room.sim
  const [a,b]=['host','peer'].map(key=>m.players[room.join(key,{},0).id])
  draw(m.supplies)
  const pack=packs(m).find(p=>p.source==='health')
  for(const p of [a,b])Object.assign(p,point(pack),{hp:10})
  const request=p=>({type:'interact',action:'take',target:pack.id,life:p.life,
    version:p.inventoryVersion,round:m.round,playerId:a.id,hp:MAX_HP,amount:999})
  assert.equal(room.command('peer',{...request(b),round:m.round+1},5),undefined)
  assert.equal(room.command('peer',request(b),5).message,'生命值 +'+HEALTH_GAIN)
  assert.match(room.command('host',request(a),5).message,/已被取走/)
  room.broadcast(10)
  for(const key of ['host','peer']){
    const frame=sent.get(key)
    assert.equal(frame.players[a.id].hp,10)
    assert.equal(frame.players[b.id].hp,10+HEALTH_GAIN)
    assert.ok(!frame.loot.some(i=>i.id===pack.id))
  }
  const copy=PeerRoom.resume(sent.get('peer'),transport,15)
  assert.equal(copy.sim.players[b.id].hp,b.hp)
  assert.ok(!copy.sim.loot.some(i=>i.id===pack.id))
})

test('staging and a pending loadout confirmation never advance the field supply timer',()=>{
  const room=PeerRoom.create({roundCount:2},{buffered:()=>0,deliver(){}},0)
  const m=room.sim,id=room.join('host',{},0).id
  const first=m.supplies.recoveryIn
  for(let i=0;i<1000;i++)room.tick(i*STEP*1000)
  assert.equal(m.supplies.recoveryIn,first)
  assert.ok(room.start())
  m.supplies.recoveryIn=STEP
  room.tick(17000)
  assert.equal(packs(m).length,2)
  m.time=STEP
  room.tick(17010)
  const frozen=m.supplies.recoveryIn
  assert.ok(m.intermission)
  m.tick(200)
  assert.equal(m.round,1)
  assert.equal(m.supplies.recoveryIn,frozen)
  assert.equal(packs(m).length,0)
  assert.ok(m.setReady(id,{ready:true,round:1}))
  m.tick()
  assert.equal(m.round,2)
  assert.equal(packs(m).length,0)
  assert.ok(m.supplies.recoveryIn>=RECOVERY_MIN_DELAY&&m.supplies.recoveryIn<=RECOVERY_MAX_DELAY)
})
