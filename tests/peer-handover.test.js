import {test} from 'node:test'
import assert from 'node:assert/strict'
import {RoomLink} from '../src/room-link.js'
import {PeerRoom} from '../src/peer-room.js'
import {STEP} from '../src/rules.js'

function fight(){
  const ids=['former','successor','fast','middle']
  const out=new Map(),transport={buffered:()=>0,deliver:(id,payload)=>out.set(id,JSON.parse(payload))}
  const room=PeerRoom.create({roundCount:2},transport)
  for(const key of ids)room.join(key,{name:key},0)
  const m=room.sim
  for(const p of m.players)if(p.bot){p.hp=0;p.spawnIn=20}
  const shoot=m.players[0],target=m.players[5]
  Object.assign(shoot,{x:8.4,z:7,yaw:0,pitch:-.1,shield:0})
  Object.assign(target,{x:8.4,z:3.64,shield:0})
  const capture=()=>{
    room.tick(20);room.tick(36);room.broadcast(40)
    return out.get('successor')
  }
  const oldest=capture()
  m.inputs[0]={x:0,z:0,yaw:0,pitch:-.1,slot:0,press:1,fire:true}
  const middle=capture()
  assert.ok(m.players[5].hp<100)
  const last=capture()
  const ready=[]
  const endpoints={}
  const inbox=[]
  for(const [id,frame] of [['successor',oldest],['middle',middle],['fast',last]]){
    const link=endpoints[id]=new RoomLink({room:'TEST'},{
      receive:value=>{if(value.type==='ready')ready.push(id)},
      interrupted(){},countdown(){}
    })
    Object.assign(link,{id,leader:'former',startClock(){}})
    const keys=ids.filter(k=>k!==id&&k!=='former')
    link.mesh={game:'game',roster:new Set(keys),links:new Map(keys.map(k=>[k,{}])),
      has:k=>keys.includes(k),buffered:()=>0,declare:t=>assert.equal(t,2),
      send:(to,msg)=>{inbox.push({from:id,to,msg:structuredClone(msg)});return true}}
    for(const f of [oldest,middle,last]){
      link.frame(structuredClone(f))
      if(frame===f)break
    }
    link.lastFrame=performance.now()-650
    link.lost('former')
  }
  const deliver=(to,from)=>{
    const index=inbox.findIndex(m=>m.to===to&&m.from===from)
    assert.ok(index>=0,'Missing '+from+' -> '+to)
    const [p]=inbox.splice(index,1)
    endpoints[to].message(from,p.msg)
    return p
  }
  return {room,oldest,middle,last,successor:endpoints.successor,endpoints,inbox,deliver,ready,capture}
}

for(const ordered of [['middle','fast'],['fast','middle']]){
  test('successor resumes the newest known hit in reply order '+ordered.join(', '),()=>{
    const {successor,deliver,last,middle,inbox,room}=fight()
    successor.check()
    for(const id of ordered)deliver(id,'successor')
    deliver('successor',ordered[0])
    assert.ok(!successor.room)
    deliver('successor',ordered[1])
    assert.equal(successor.term,2)
    const promoted=successor.room
    assert.equal(promoted.sim.tickNumber,last.tick)
    assert.deepEqual(promoted.sim.score,last.score)
    assert.equal(promoted.sim.players[5].armor,last.players[5].armor)
    assert.equal(promoted.sim.players[0].ammo[0],29)
    assert.equal(promoted.sim.players[0].takeover,60)
    assert.equal(promoted.sim.players[0].held,false)
    assert.equal(JSON.stringify(promoted.books.get('successor').snapshot()),JSON.stringify(room.books.get('successor').snapshot()))
    assert.equal(inbox.filter(p=>p.msg.type==='leader').length,2)
    const sent={}
    promoted.transport={buffered:()=>0,deliver:(key,raw)=>{sent[key]=JSON.parse(raw)}}
    promoted.tick(10);promoted.tick(27);promoted.broadcast(27)
    for(const id of ordered)assert.equal(sent[id].events.filter(e=>e.tick<=last.tick).length,0)
    assert.deepEqual(sent.successor.events.filter(e=>e.tick<=last.tick),middle.events)
  })
}
test('a lone peer cannot advance the simulation with a stale roster or without quorum',()=>{
  for(const listed of [true,false]){
    const {successor,deliver,last}=fight()
    const mesh=successor.mesh
    const members=['successor','middle','fast']
    mesh.ws={readyState:listed?1:3}
    mesh.roster=new Set(members)
    successor.directory={leader:'middle',term:1}
    mesh.has=()=>false
    successor.check()
    if(listed)assert.ok(!successor.election,'do not compete with the directory nominee')
    successor.directory.leader='successor'
    successor.check()
    assert.ok(successor.election)
    successor.election.started-=12000
    successor.check()
    assert.equal(successor.term,1)
    assert.ok(!successor.room)
    mesh.has=id=>id==='fast'
    successor.election.sent=0
    successor.check()
    deliver('fast','successor')
    deliver('successor','fast')
    successor.check()
    assert.equal(successor.term,2)
    assert.equal(successor.room.sim.tickNumber,last.tick)
    assert.deepEqual(successor.room.sim.score,last.score)
  }
})
test('two reserves that cannot see each other cannot both count the same witness',()=>{
  const {endpoints,inbox,deliver}=fight()
  const first=endpoints.successor,second=endpoints.middle
  for(const p of Object.values(endpoints))p.latest.handover.plan={version:1,ids:['successor','middle']}
  for(const peer of [first,second]){
    peer.mesh.links.delete(peer===first?'middle':'successor')
    peer.mesh.has=id=>peer.mesh.links.has(id)
    peer.advertised=-Infinity
    peer.check()
  }
  // The common witness has both links. The second's request arrives
  // first, but only the higher-ranked reachable candidate can count it.
  for(const from of ['middle','successor']){
    assert.equal(deliver('fast',from).msg.type,'succession')
    assert.equal(deliver('fast',from).msg.type,'recover')
  }
  assert.deepEqual(inbox.filter(p=>p.msg.type==='backup').map(p=>p.to),['successor'])
  deliver('successor','fast')
  assert.equal(first.term,2)
  assert.equal(second.term,1)
  assert.ok(!second.room)
})
test('foreign or malformed backups cannot replace a live authority or satisfy a recovery request',()=>{
  const {successor,deliver,inbox,last,oldest}=fight()
  successor.check()
  deliver('fast','successor')
  const original=inbox.find(p=>p.from==='fast').msg
  for(const edit of [
    {leader:'elsewhere'},{term:0},{term:2},{recent:[{}]},
    {state:{...last,frame:last.frame+2}},{state:{...last,handover:{}}},
    {state:{...last,players:[]}},{state:{...last,roundCount:9}},
  ]){
    successor.message('fast',{...original,...edit})
    assert.equal(successor.election.pending.size,2)
    assert.equal(successor.election.best.frame,oldest.frame)
  }
  successor.message('outsider',original)
  successor.message('former',original)
  assert.equal(successor.election.pending.size,2)
  successor.frame(last)
  assert.equal(successor.election,null)
  deliver('successor','fast')
  assert.ok(!successor.room)
  assert.equal(successor.term,1)
  assert.ok(successor.active)
})
test('an already committed intermission keeps its actual score and cannot charge again',()=>{
  const {successor,room,capture,endpoints,deliver}=fight()
  room.sim.time=STEP
  const boundary=capture()
  endpoints.fast.frame(boundary)
  endpoints.fast.lost('former')
  successor.check()
  for(const id of ['middle','fast']){
    deliver(id,'successor')
    deliver('successor',id)
  }
  const restored=successor.room
  assert.ok(restored.sim.intermission>0)
  assert.deepEqual(restored.sim.reports,room.sim.reports)
  for(const route of restored.cursors.keys())restored.command(route,{type:'roundReady',round:1,ready:true},50)
  restored.sim.tick(restored.sim.intermission)
  assert.equal(restored.sim.round,2)
  for(const [key,b] of restored.books){
    const team=room.sim.players[room.members.get(key).id].team
    assert.equal(b.receipts.length,1)
    assert.equal(b.receipts[0].earned,3600-boundary.score[1-team])
    assert.equal(b.receipts[0].spent,3000)
    assert.equal(b.current.spent,0)
  }
})

test('a second silent peer does not stall the transfer or discard a valid newer reply',()=>{
  const {successor,deliver,last}=fight()
  successor.check()
  deliver('fast','successor')
  deliver('successor','fast')
  assert.equal(successor.election.pending.size,1)
  successor.election.started-=2500
  successor.check()
  assert.equal(successor.term,2)
  assert.equal(successor.room.sim.tickNumber,last.tick)
  assert.equal(successor.election,null)
  deliver('middle','successor')
  deliver('successor','middle')
  assert.equal(successor.term,2)
  assert.equal(successor.room.sim.tickNumber,last.tick)
})

test('loss of the referee and the first reserve promotes the second, even behind an earlier joiner',()=>{
  const {endpoints,inbox,last}=fight()
  const witness=endpoints.successor,chosen=endpoints.middle
  const plan={ids:['fast','middle'],version:1}
  // The earlier joiner has a newer snapshot, but the nominated second
  // reserve must own the recovered Match, including both AI seats.
  const newer=structuredClone(last)
  newer.handover.plan=plan
  witness.frame(newer)
  witness.lastFrame=performance.now()-650
  witness.lost('former')
  chosen.latest.handover.plan=plan
  for(const client of [chosen,witness]){
    client.mesh.links.delete('fast')
    client.mesh.has=id=>client.mesh.links.has(id)
    client.lost('fast')
    client.check()
  }
  assert.ok(!witness.election&&chosen.election)
  const request=inbox.find(e=>e.msg.type==='recover'&&e.to==='successor')
  witness.message('middle',request.msg)
  chosen.message('successor',inbox.find(e=>e.msg.type==='backup'&&e.to==='middle').msg)
  assert.equal(chosen.room.sim.tickNumber,last.tick)
  assert.equal(chosen.term,2)
  assert.deepEqual(chosen.room.sim.score,last.score)
  for(const id of [0,1])assert.equal(chosen.room.sim.players[id].takeover,60)
  chosen.claim('fast',1)
  assert.equal(chosen.leader,'middle')
})

test('relayed results wait for a lost referee and must match the last round and its income',()=>{
  const {successor,room,capture}=fight()
  room.sim.time=STEP
  const first=capture()
  successor.frame(first)
  for(const route of room.cursors.keys())room.command(route,{type:'roundReady',round:1,ready:true},50)
  room.sim.tick(room.sim.intermission)
  const prior=capture()
  successor.frame(prior)
  room.sim.time=STEP
  const final=capture()
  assert.ok(final.finished)
  const relay={type:'terminal',term:1,leader:'former',state:final}
  const corrupt=structuredClone(final)
  corrupt.handover.reports.at(-1).income[0]++
  successor.message('fast',{...relay,state:corrupt})
  successor.message('fast',{...relay,term:0})
  successor.message('stranger',relay)
  assert.ok(!successor.terminal)
  successor.message('fast',relay)
  assert.equal(successor.latest,prior)
  assert.ok(successor.active)
  assert.equal(successor.terminal,final)
  const receipts=[]
  successor.events.receive=r=>{if(r.finished)receipts.push(r)}
  successor.mesh.close=()=>{}
  successor.events.socket=()=>{}
  successor.lost('former')
  const before=globalThis.window
  try{
    globalThis.window={removeEventListener(){}}
    successor.check()
    successor.message('fast',relay)
  }finally{
    if(before===undefined)delete globalThis.window
    else globalThis.window=before
  }
  assert.equal(receipts.length,1)
  assert.deepEqual(receipts[0].score,final.score)
  assert.equal(receipts[0].journal.receipts.length,2)
  assert.equal(successor.terminal,null)
  assert.equal(successor.latest,null)
})
