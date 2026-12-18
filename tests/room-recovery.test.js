import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {randomBytes,randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {Match,STEP,inputFor} from '../src/match.js'
import {launch} from '../src/utility.js'
import {maps} from '../src/maps.js'
import {INTERMISSION} from '../src/rounds.js'
import {RoomFeed} from '../src/room-feed.js'
import {prices} from '../src/economy.js'

await mkdir('.qa',{recursive:true})
process.env.BREAKLINE_WALLET_DIR=await mkdtemp(resolve('.qa/recovery-'))
const {RoomStore}=await import('../src/room-store.js')
const {openBook,walletId,readRoomWallet}=await import('../src/room-wallet.js')
let count=10000
function setup(mapId='harbor'){
  const sim=new Match(1,mapId,undefined,()=>.3,3)
  const room={sim,users:new Set(),held:new Set(),books:new Map(),code:'REC'+(++count)}
  const store=new RoomStore(count)
  const seats=[0,1].map(i=>{
    const secret=randomBytes(32).toString('hex')
    const id=walletId(secret),book=openBook(id)
    const actor=sim.join({name:'Player'+i},book)
    const socket={},session={room,id,book,actor,socket,ticket:randomUUID()}
    socket.session=session
    room.users.add(socket)
    room.books.set(id,book)
    return {id,secret,session,actor,book}
  })
  return {room,store,sim,a:seats[0],b:seats[1]}
}
const tick=(m,n)=>{for(let i=0;i<n;i++)m.tick()}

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
test('all five maps retain exact match, loot, flying projectiles and the original paid respawn gear',async()=>{
  for(const map of maps){
    const {room,store,sim,a,b}=setup(map.id)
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
    const events=sim.events.length
    store.save(room,true)
    assert.equal(sim.events.length,events)
    const raw=await readFile(store.path(room.code),'utf8')
    assert.ok(!raw.includes(a.secret)&&!raw.includes(b.secret))
    const [saved]=store.load(),restored=saved.sim
    assert.equal(restored.mapId,map.id)
    for(const field of ['tickNumber','eventSeq','nextEffect','score','time','round','rounds','roundCount','intermission','stations','loot','projectiles','pulses','explosions','clouds'])
      assert.deepEqual(restored[field],JSON.parse(JSON.stringify(sim[field])),field)
    assert.equal(restored.supplies.nextId,sim.supplies.nextId)
    const next=restored.players[p.id]
    for(const k of ['hp','armor','ammo','damage','kills','x','y','z','seat','life','primary'])
      assert.deepEqual(next[k],p[k])
    assert.equal(saved.seats[0].ticket,a.session.ticket)
    const feed=new RoomFeed(),peer=feed.subscribe(restored)
    feed.capture(restored)
    const payload=feed.packet(peer,0)
    for(const privateField of [a.secret,a.id,a.session.ticket,'walletHash','receipts','balance'])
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
    assert.equal(readRoomWallet(a.id).balance,13000)
  }
})
test('an approved discounted change survives recovery and is charged exactly once when AI respawns',()=>{
  const {sim,room,a,store}=setup()
  Object.assign(a.actor,{hp:0,spawnIn:STEP,shopping:true,shopTime:14})
  const cost=prices.armor5*.8
  assert.equal(sim.planGear(0,{armorTier:5,cost}).cost,cost)
  store.save(room,true)
  const [{sim:restored}]=store.load()
  assert.equal(readRoomWallet(a.id).balance,13000)
  restored.tick()
  const player=restored.players[0]
  assert.equal(player.armorTier,5)
  restored.handoff(player)
  Object.assign(player,{hp:0,spawnIn:STEP})
  restored.tick()
  const balance=readRoomWallet(a.id)
  assert.equal(balance.balance,13000-cost)
  assert.deepEqual(balance.entries.map(e=>e.kind),['discount','entry','welcome'])
})
test('a restored intermission pays each member once and never treats the next round as a new match',()=>{
  const {sim,room,a,b,store}=setup()
  sim.score=[2700,1800];sim.time=STEP;sim.tick()
  store.save(room,true)
  const [{sim:m}]=store.load()
  assert.equal(m.intermission,INTERMISSION)
  assert.deepEqual(m.rounds,sim.rounds)
  m.handoff(m.players[0])
  m.tick(INTERMISSION)
  assert.equal(m.round,2)
  assert.equal(m.books.get(0).current.spent,0)
  m.score=[3100,3300];m.time=STEP;m.tick()
  assert.equal(readRoomWallet(a.id).balance,13000+1800+300)
  assert.equal(readRoomWallet(b.id).balance,13000+900+500)
  for(const {id} of [a,b])assert.deepEqual(readRoomWallet(id).entries.map(e=>e.kind),['income','income','entry','welcome'])
  // Simulate a crash after payout but before a new room save. Replaying
  // this stale room could pay the same round twice.
  assert.deepEqual(store.load(),[])
  assert.equal(readRoomWallet(a.id).balance,15100)
})
test('corrupt or expired checkpoints never create a substitute paid room',async()=>{
  const {room,store}=setup()
  store.save(room,true)
  await writeFile(store.path(room.code),'{"version":1')
  assert.deepEqual(store.load(),[])
  for(const ws of room.users){
    room.held.add(ws.session)
    ws.session.socket=null
    ws.session.until=performance.now()-1
  }
  room.users.clear()
  store.save(room,true)
  assert.deepEqual(store.load(),[])
})
