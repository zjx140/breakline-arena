import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {on, once} from 'node:events'
import {WebSocket} from 'ws'
import {weapons} from '../src/gear.js'
import {supplyLayout,utilityZones} from '../src/supply-layout.js'
import {getMap} from '../src/maps.js'

const utilities=['focus','steady','quiet']

async function startHost(t){
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(resolve=>probe.close(resolve))
  const host=spawn(process.execPath,['tests/fixture-host.mjs'],{
    cwd:new URL('../',import.meta.url),env:{...process.env,PORT:String(port)},
    stdio:['ignore','pipe','inherit'],windowsHide:true
  })
  const stopped=once(host,'exit')
  t.after(async()=>{host.kill();await stopped})
  await Promise.race([once(host.stdout,'data'),stopped.then(()=>assert.fail('Room server did not start'))])
  return '127.0.0.1:'+port
}

async function join(t,host,name){
  const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
  const messages=on(ws,'message',{signal:t.signal,close:['close']})
  t.after(()=>{messages.return();ws.terminate()})
  await once(ws,'open')
  const send=packet=>ws.send(JSON.stringify(packet))
  const read=async()=>{
    const {value,done}=await messages.next()
    assert.ok(!done,'Expected another server frame')
    return JSON.parse(value[0])
  }
  send({type:'join',name,room:'LOOT',mapId:'harbor',difficulty:0,
    primary:'ak',secondary:'usp',mods:{ak:utilities,usp:utilities}})
  const ready=await read()
  assert.equal(ready.type,'ready')
  return {send,read,id:ready.id}
}

async function openRoom(t){
  const host=await startHost(t)
  const a=await join(t,host,'Blue')
  const b=await join(t,host,'Red')
  const layout=supplyLayout(getMap('harbor'))
  let frame

  // Inventory replies are private. Align the following broadcasts by server
  // time, including when one socket still has older frames in its queue.
  async function next(){
    let [left,right]=await Promise.all([a.read(),b.read()])
    while(left.time!==right.time){
      if(left.time>right.time)left=await a.read()
      else right=await b.read()
    }
    assert.deepEqual(left.stations,layout.stations)
    assert.deepEqual(left.stations,right.stations)
    for(const key of ['loot','projectiles','clouds','bursts','events'])assert.deepEqual(left[key],right[key])
    for(const peer of [a,b])assert.deepEqual(left.players[peer.id],right.players[peer.id])
    frame=left
  }
  await next()
  const actor=peer=>frame.players[peer.id]
  function packet(peer,action,target){
    const p=actor(peer)
    return {type:'interact',action,target,life:p.life,version:p.inventoryVersion,slot:p.slot}
  }
  async function request(peer,packet){
    peer.send(packet)
    let reply
    do{reply=await peer.read()}while(!reply.type)
    assert.equal(reply.type,'inventory')
    assert.equal(reply.life,actor(peer).life)
    await next()
  }
  function input(x,z,slot=actor(a).slot,press=actor(a).press){
    const p=actor(a)
    a.send({type:'input',x,z,slot,version:p.inventoryVersion,life:p.life,single:true,press})
  }
  async function selectSlot(slot){
    input(0,0,slot)
    do{await next()}while(actor(a).slot!==slot||actor(a).swap>0)
  }
  async function approach(target){
    const distance=()=>Math.hypot(target.x-actor(a).x,target.z-actor(a).z)
    const start=frame.time
    while(distance()>1.7){
      assert.ok(start-frame.time<3,'Unreachable supply location')
      input((target.x-actor(a).x)/distance(),(target.z-actor(a).z)/distance())
      await next()
    }
    input(0,0)
  }
  return {host,a,b,layout,get frame(){return frame},actor,packet,request,input,selectSlot,approach,next}
}

test('LAN: identical supplies, authoritative drop, reclaim, refill and random equipment and module pickups', {timeout:15000},async t=>{
  const room=await openRoom(t)
  const {a,b,layout,actor,packet,request,input,selectSlot,approach,next}=room
  const items=()=>room.frame.loot.filter(d=>d.source==='map')
  const modules=()=>room.frame.loot.filter(d=>d.source==='mod')
  const dropped=()=>room.frame.loot.filter(d=>d.source==='drop')
  const original=items()
  const initialModules=modules()
  assert.equal(original.length,6)
  assert.deepEqual(initialModules.map(d=>d.zone).sort(),[0,1,2,3,4,5])
  assert.deepEqual(initialModules.map(d=>d.mod).sort(),[...utilities,...utilities].sort())
  assert.equal(new Set([...original,...initialModules].map(d=>d.id)).size,12)
  for(const {zone,x,y,z} of initialModules){
    assert.ok(layout.zones[zone].some(pt=>pt.x===x&&pt.y===y&&pt.z===z))
    assert.ok(!original.some(d=>d.x===x&&d.y===y&&d.z===z))
  }
  assert.equal(dropped().length,0)

  // Consume one round so a pickup that silently grants full ammunition fails.
  input(0,0,0,1)
  while(actor(a).ammo[0]===weapons.ak.clip)await next()
  const before=actor(a)
  assert.equal(before.ammo[0],weapons.ak.clip-1)
  await request(a,packet(a,'drop'))
  assert.equal(actor(a).primary,null)
  assert.equal(actor(a).slot,1)
  assert.equal(dropped().length,1)
  const [item]=dropped()
  assert.equal(item.weapon,before.primary)
  assert.equal(item.ammo,before.ammo[0])
  assert.equal(item.reserve,before.reserve[0])
  assert.deepEqual(item.mods,before.mods.ak)
  await request(b,packet(b,'drop'))
  assert.equal(dropped().length,2)
  assert.equal(actor(a).inventoryVersion,actor(b).inventoryVersion)

  // Both clients now have matching life and inventory counters. Neither
  // claimed identity nor claimed position may let Red take Blue's item.
  await request(b,{...packet(b,'take',item.id),id:a.id,playerId:a.id,x:item.x,y:item.y,z:item.z})
  assert.equal(actor(a).primary,null)
  assert.equal(actor(b).primary,null)
  assert.equal(dropped().length,2)
  const reclaim=packet(a,'take',item.id)
  // A stale life is silently discarded. The version rejection is the
  // ordered response barrier for both requests, without wall-clock sleeps.
  a.send({...reclaim,life:reclaim.life-1})
  await request(a,{...reclaim,version:reclaim.version-1})
  assert.equal(actor(a).primary,null)
  assert.equal(dropped().length,2)
  await request(a,{...reclaim,ammo:999,weapon:'awp',mods:['flare']})
  assert.equal(actor(a).primary,before.primary)
  assert.equal(actor(a).slot,0)
  assert.deepEqual(actor(a).ammo,before.ammo)
  assert.deepEqual(actor(a).reserve,before.reserve)
  assert.deepEqual(actor(a).mods,before.mods)
  assert.ok(!room.frame.loot.some(d=>d.id===item.id))
  assert.equal(dropped().length,1)
  await request(a,packet(a,'take',item.id))
  assert.equal(dropped().length,1)
  assert.deepEqual(items(),original)

  const station=room.frame.stations[0]
  await request(a,packet(a,'refill',station.id))
  assert.equal(actor(a).ammo[0],before.ammo[0])
  await approach(station)
  await request(a,packet(a,'refill',station.id))
  assert.equal(actor(a).ammo[0],weapons.ak.clip)
  assert.ok(actor(a).refillDelay>0)

  const loot=original.find(d=>d.zone===0)
  await approach(loot)
  await request(a,packet(a,'take',loot.id))
  const slot=weapons[loot.weapon].kind==='pistol'?1:0
  assert.equal(actor(a).slot,slot)
  assert.equal(actor(a)[slot?'secondary':'primary'],loot.weapon)
  assert.equal(actor(a).ammo[slot],loot.ammo)
  assert.equal(actor(a).reserve[slot],loot.reserve)
  assert.ok(!room.frame.loot.some(d=>d.id===loot.id))
  assert.equal(items().length,5)
  assert.equal(dropped().length,2)

  // Use the actual randomized position and type, not a client-selected mod.
  // The new map item has no attachments and is already the active slot.
  assert.deepEqual(modules(),initialModules)
  const mod=initialModules.find(d=>d.zone===0)
  const weapon=loot.weapon
  const previous=actor(a)
  assert.deepEqual(previous.mods?.[weapon]??[],[])
  await approach(mod)
  await request(a,{...packet(a,'take',mod.id),slot:1-slot})
  assert.deepEqual(modules(),initialModules,'An obsolete slot cannot receive this module')
  await selectSlot(1-slot)
  assert.deepEqual(actor(a).mods[slot?'ak':'usp'],utilities)
  await request(a,packet(a,'take',mod.id))
  assert.deepEqual(modules(),initialModules,'A duplicate module must remain on the ground')
  assert.equal(actor(a).inventoryVersion,previous.inventoryVersion)
  await selectSlot(slot)
  await request(a,{...packet(a,'take',mod.id),mod:'flare',weapon:'blade'})
  assert.equal(actor(a).slot,slot)
  assert.equal(actor(a)[slot?'secondary':'primary'],weapon)
  assert.deepEqual(actor(a).mods[weapon],[mod.mod])
  assert.deepEqual(actor(a).ammo,previous.ammo)
  assert.deepEqual(actor(a).reserve,previous.reserve)
  assert.deepEqual(modules(),initialModules.filter(d=>d.id!==mod.id))
  assert.equal(dropped().length,2)
  const version=actor(a).inventoryVersion
  await request(a,packet(a,'take',mod.id))
  assert.equal(actor(a).inventoryVersion,version)
  assert.deepEqual(actor(a).mods[weapon],[mod.mod])
  assert.equal(modules().length,5)

  const oldIds=new Set(dropped().map(d=>d.id))
  await request(a,packet(a,'drop'))
  const transfer=dropped().find(d=>!oldIds.has(d.id))
  assert.equal(transfer.weapon,weapon)
  assert.deepEqual(transfer.mods,[mod.mod])
  await request(a,packet(a,'take',transfer.id))
  assert.deepEqual(actor(a).mods[weapon],[mod.mod])
  assert.equal(dropped().length,2)
})

test('LAN: limited pickups survive a drop, bounce for both peers and resolve once without replay on late join', {timeout:15000},async t=>{
  const room=await openRoom(t)
  const {a,b,actor,packet,request,input,selectSlot,approach,next}=room
  const {loot}=room.frame
  const limited=loot.filter(d=>d.source==='limited')
  assert.deepEqual(limited.map(d=>d.zone).sort(),[0,1,2,3,4,5])
  assert.deepEqual(limited.map(d=>d.weapon).sort(),['flash','flash','flash','smoke','smoke','smoke'])
  assert.equal(new Set(loot.map(d=>d.id)).size,loot.length)
  const zones=utilityZones(getMap('harbor'))
  for(const {zone,x,y,z} of limited)assert.ok(zones[zone].some(pt=>pt.x===x&&pt.y===y&&pt.z===z))
  for(const peer of [a,b])assert.deepEqual(actor(peer).ammo.slice(4,6),[0,0])

  const item=limited.find(d=>d.zone===0)
  t.diagnostic('Blue pickup '+item.weapon+' at ('+item.x+', '+item.z+')')
  const slot=item.weapon==='smoke'?4:5
  const remaining=loot.filter(d=>d.id!==item.id)
  await approach(item)
  await request(a,packet(a,'take',item.id))
  assert.deepEqual(room.frame.loot,remaining)
  assert.equal(actor(a).slot,slot)
  assert.equal(actor(a).ammo[slot],1)
  await request(a,packet(a,'drop'))
  assert.equal(actor(a).ammo[slot],0)
  const drops=room.frame.loot.filter(d=>d.source==='drop')
  assert.equal(drops.length,1)
  assert.equal(drops[0].weapon,item.weapon)
  assert.equal(drops[0].ammo,1)
  await request(a,packet(a,'take',drops[0].id))
  assert.deepEqual(room.frame.loot,remaining)
  assert.equal(actor(a).slot,slot)
  assert.equal(actor(a).ammo[slot],1)
  // Return to the flat quay from either pickup. The centre lane now has
  // an open ramp and a throw from the pickup itself can enter the tunnel.
  await approach(getMap('harbor').spawns[0][0])
  await selectSlot(slot)

  // Repeat the same physical press throughout flight. Both peers must
  // observe just one projectile and a single effect of the selected kind.
  const start=room.frame.time,version=actor(a).inventoryVersion
  do{
    input(0,0,slot,1)
    await next()
    assert.ok(start-room.frame.time<3,'Expected the limited item to be consumed')
  }while(actor(a).ammo[slot])
  assert.notEqual(actor(a).slot,slot)
  const id=room.frame.projectiles[0]?.id
  assert.ok(Number.isInteger(id))
  const cues=frame=>frame.events.filter(e=>['throw','bounce','effect'].includes(e.type))
  const flight=[]
  do{
    assert.deepEqual(room.frame.projectiles.map(d=>[d.id,d.kind,d.owner]),[[id,item.weapon,a.id]])
    const [ball]=room.frame.projectiles,events=cues(room.frame)
    const previous=flight.at(-1)?.ball.bounces??0
    assert.equal(ball.bounces,previous+events.filter(e=>e.type==='bounce').length)
    assert.equal(actor(a).inventoryVersion,version+1)
    assert.deepEqual(actor(a).ammo.slice(4,6),[0,0])
    assert.equal(room.frame.clouds.length+room.frame.bursts.length,0)
    flight.push({ball,events})
    input(0,0,slot,1)
    await next()
    assert.ok(start-room.frame.time<5,'Expected the projectile to resolve')
  }while(room.frame.projectiles.length)
  // next() compares the complete events and projectile state on both sockets.
  // Tie a floor contact to real motion across three consecutive broadcasts.
  const contact=flight.findIndex(f=>f.events.some(e=>e.type==='bounce'&&e.ny>.9))
  assert.ok(contact>0&&contact<flight.length-1,'Expected a mid-flight floor bounce')
  const before=flight[contact-1].ball,hit=flight[contact].ball,after=flight[contact+1].ball
  assert.ok(hit.bounces>before.bounces&&before.dy<0&&hit.dy>0&&after.y>hit.y)
  const history=flight.flatMap(f=>f.events).concat(cues(room.frame))
  assert.deepEqual(history.filter(e=>e.type!=='bounce').map(e=>e.type),['throw','effect'])
  assert.equal(history[0].type,'throw')
  assert.equal(history.at(-1).type,'effect')
  for(const e of history){
    assert.equal(e.id,a.id)
    assert.equal(e.weapon,item.weapon)
    if(e.type!=='bounce')continue
    assert.equal(e.projectile,id)
    assert.ok([e.x,e.y,e.z,e.strength].every(Number.isFinite))
    assert.ok(Math.abs(Math.hypot(e.nx,e.ny,e.nz)-1)<.001)
    assert.ok(['metal','stone','wood','snow'].includes(e.surface))
    assert.ok(e.strength>=0&&e.strength<=1)
  }
  assert.deepEqual([room.frame.clouds.length,room.frame.bursts.length],slot===4?[1,0]:[0,1])
  assert.equal((room.frame.clouds[0]??room.frame.bursts[0]).id,id)
  assert.equal(actor(a).inventoryVersion,version+1)
  assert.deepEqual(actor(a).ammo.slice(4,6),[0,0])
  assert.deepEqual(room.frame.loot,remaining)

  const late=await join(t,room.host,'Later')
  const snapshot=await late.read()
  assert.deepEqual(snapshot.loot,remaining)
  assert.deepEqual(snapshot.projectiles,[])
  assert.deepEqual(cues(snapshot),[],'A late join must not replay old throw, bounce or effect sounds')
  for(const peer of [a,b,late])assert.deepEqual(snapshot.players[peer.id].ammo.slice(4,6),[0,0])
})
