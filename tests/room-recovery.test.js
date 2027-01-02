import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {launch} from '../src/utility.js'
import {maps} from '../src/maps.js'
import {INTERMISSION} from '../src/rounds.js'
import {RoomFeed} from '../src/room-feed.js'
import {PeerRoom} from '../src/peer-room.js'
import {prices} from '../src/economy.js'

function setup(mapId='harbor'){
  const transport={buffered:()=>0,deliver(id,raw){this.frame=JSON.parse(raw)}}
  const sim=new Match(1,mapId,undefined,()=>.3,3)
  const room=new PeerRoom(sim,transport)
  const seats=['routeBlue','routeRed'].map((id,i)=>{
    const actor=sim.players[room.join(id,{name:'Member'+i},0).id]
    return {id,actor,book:room.books.get(id)}
  })
  return {room,sim,transport,a:seats[0],b:seats[1]}
}
const tick=(m,n)=>{for(let i=0;i<n;i++)m.tick()}
function capture(room,transport){
  room.broadcast(50)
  return transport.frame
}

test('temporary AI cannot be replaced or carry held controls into the next human input',()=>{
  const m=new Match()
  const a=m.join({name:'A'}),b=m.join({name:'B'})
  Object.assign(a,{hp:49,armor:2,queuedThrow:{mode:'near'},press:9,held:true,aim:true,shopping:true})
  m.inputs[a.id]=inputFor(a,{fire:true,press:9})
  const book=m.books.get(a.id)
  m.handoff(a,60)
  assert.ok(a.bot&&a.takeover===60)
  assert.ok(!a.queuedThrow&&!a.held&&!a.aim&&!a.shopping&&!m.inputs[a.id])
  assert.equal(m.books.get(a.id),book)
  for(let i=0;i<8;i++)assert.ok(m.join({name:'Peer'+i}))
  assert.equal(m.join({}),null)
  m.handoff(a)
  assert.equal(m.players[a.id],a)
  assert.equal(a.bot,false)
  assert.deepEqual([a.hp,a.armor,a.press],[49,2,0])
  const ammo=a.ammo[0]
  m.inputs[a.id]=inputFor(a,{press:1})
  m.tick()
  assert.equal(a.ammo[0],ammo-1)
  m.handoff(b,60)
  m.leave(b.id)
  const fresh=m.join({})
  assert.equal(fresh.id,b.id)
  assert.notEqual(fresh.seat,b.seat)
})
test('a stand-in with no guns or blade does not consume limited items or freeze the room',()=>{
  const m=new Match(),p=m.join({})
  const flash=m.loot.findIndex(x=>x.weapon==='flash')
  m.loot.splice(flash,1)
  p.ammo[5]=1
  for(let i=0;i<3;i++)m.supplies.drop(p)
  assert.equal(p.slot,3)
  m.handoff(p,60)
  const rival=m.players[5]
  Object.assign(p,{x:8.4,z:6,yaw:0,shield:0})
  Object.assign(rival,{x:8.4,z:5,shield:99})
  tick(m,30)
  assert.equal(p.ammo[5],1)
  assert.equal(p.ammo[3],1)
  assert.equal(m.events.filter(e=>e.id===p.id&&e.type==='shot').length,0)
  m.leave(p.id)
  assert.equal(m.loot.filter(d=>d.weapon==='flash'&&d.source==='drop').length,1)
})
test('all maps retain exact match, loot, flying projectiles and the original paid respawn gear',async()=>{
  for(const map of maps){
    const {room,sim,a,b,transport}=setup(map.id)
    const p=a.actor
    p.hp=57;p.armor=19;p.damage=64;p.kills=1
    sim.supplies.drop(p)
    assert.equal(p.primary,null)
    launch(sim,p,'smoke',{mode:'mid',yaw:p.yaw,pitch:.2})
    launch(sim,p,'flash',{mode:'near',yaw:p.yaw,pitch:.35})
    sim.inputs[b.actor.id]=inputFor(b.actor,{slot:3})
    b.actor.slot=3
    sim.inputs[b.actor.id]=inputFor(b.actor,{slot:3,press:1})
    tick(sim,3)
    assert.ok(sim.pulses.length===1&&sim.projectiles.length===2)
    const frame=capture(room,transport)
    const payloadText=JSON.stringify(frame)
    for(const k of ['balance','entries','playerKey','walletHash','ticket'])
      assert.ok(!payloadText.includes('"'+k+'":'))
    const backup=PeerRoom.resume(frame,transport,100)
    const restored=backup.sim
    assert.equal(restored.mapId,map.id)
    for(const field of ['tickNumber','eventSeq','nextEffect','score','time','round','rounds','roundCount','intermission','stations','loot','projectiles','pulses','explosions','clouds'])
      assert.deepEqual(restored[field],JSON.parse(JSON.stringify(sim[field])),field)
    assert.equal(restored.supplies.nextId,sim.supplies.nextId)
    const next=restored.players[p.id]
    for(const k of ['hp','armor','ammo','damage','kills','x','y','z','seat','life','primary'])
      assert.deepEqual(next[k],p[k])
    assert.equal(backup.join(a.id,{returning:true},100).id,p.id)
    const feed=new RoomFeed(),peer=feed.subscribe(restored)
    feed.capture(restored)
    const payload=feed.packet(peer,0)
    for(const privateField of [a.id,'walletHash','receipts','balance'])
      assert.ok(!payload.includes(privateField))
    assert.equal(JSON.parse(payload).events.length,0)
    restored.handoff(next)
    tick(restored,93)
    assert.equal(restored.clouds.length,1)
    assert.equal(restored.events.filter(e=>e.type==='effect'&&e.weapon==='orb').length,1)
    assert.equal(restored.events.filter(e=>e.type==='effect'&&e.weapon==='flash').length,1)
    Object.assign(next,{hp:0,spawnIn:STEP})
    restored.tick()
    assert.equal(next.primary,'ak')
    assert.equal(restored.books.get(p.id).current.spent,3000)
  }
})
test('an approved discounted change survives a transfer and is charged once when AI respawns',()=>{
  const {sim,room,a,transport}=setup()
  Object.assign(a.actor,{hp:0,spawnIn:STEP,shopping:true,shopTime:14})
  const cost=prices.armor5*.8
  assert.equal(sim.planGear(0,{armorTier:5,cost}).cost,cost)
  room.leave(a.id,false,40)
  const copy=PeerRoom.resume(capture(room,transport),transport,50)
  const restored=copy.sim
  assert.equal(copy.books.get(a.id).current.spent,3000)
  restored.tick()
  const player=restored.players[0]
  assert.equal(player.armorTier,5)
  copy.join(a.id,{returning:true},80)
  Object.assign(player,{hp:0,spawnIn:STEP})
  restored.tick()
  assert.deepEqual(copy.books.get(a.id).current.purchases.map(e=>e.kind),['entry','discount'])
  assert.equal(copy.books.get(a.id).current.spent,3000+cost)
})
test('a transfer during intermission preserves paid items and each settled round once',()=>{
  const {sim,room,a,b,transport}=setup()
  sim.score=[2700,1800];sim.time=STEP;sim.tick()
  const backup=PeerRoom.resume(capture(room,transport),transport,50),m=backup.sim
  assert.equal(m.intermission,INTERMISSION)
  assert.deepEqual(m.rounds,sim.rounds)
  for(const p of [a.actor,b.actor])assert.ok(m.setReady(p.id,{round:m.round,ready:true}))
  m.tick(INTERMISSION)
  assert.equal(m.round,2)
  assert.equal(m.books.get(0).current.spent,0)
  m.score=[3100,3300];m.time=STEP;m.tick()
  assert.deepEqual(backup.books.get(a.id).receipts.map(r=>r.earned),[1800,300])
  assert.deepEqual(backup.books.get(b.id).receipts.map(r=>r.earned),[900,500])
  backup.dispose()
  assert.equal(backup.sim,null)
  assert.equal(backup.feed,null)
  assert.equal(backup.members.size+backup.books.size+backup.cursors.size,0)
})
test('a skipped packet always restores handover context even after a slow receiver',()=>{
  const {room,transport}=setup()
  const first=capture(room,transport)
  assert.ok(first.handover.books)
  const delta=capture(room,transport)
  assert.equal(delta.handover.books,undefined)
  transport.buffered=()=>1e6
  capture(room,transport)
  transport.buffered=()=>0
  assert.ok(capture(room,transport).handover.books)
})

test('handover time counts toward an existing hold and never extends it past 60 seconds',()=>{
  const {room,transport,b}=setup()
  room.leave(b.id,false,0)
  const original=capture(room,transport)
  const next=PeerRoom.resume(structuredClone(original),transport,4500,4450)
  assert.equal(next.members.get(b.id).until,60000)
  next.expire(60000)
  assert.ok(!next.members.has(b.id))
  const expired=PeerRoom.resume(original,transport,61000,60950)
  assert.ok(!expired.members.has(b.id))
  assert.equal(expired.sim.players[b.actor.id].takeover,undefined)
})
