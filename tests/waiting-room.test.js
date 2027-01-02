import test from 'node:test'
import assert from 'node:assert/strict'
import {RoomLink} from '../src/room-link.js'
import {PeerRoom} from '../src/peer-room.js'
import {ROUND_SECONDS} from '../src/rounds.js'
import {ROOM_WAIT_MS,TEAM_POINTS} from '../src/rules.js'

const flush=()=>new Promise(resolve=>queueMicrotask(resolve))
const pathKey=(a,b)=>a===b?null:Buffer.from([a,b].sort().join('/')).toString('hex').padStart(32,'0')
function assembly(ids=['host']){
  const waiting=[],worlds=[],signals=[],loading=[],rejected=[]
  const link=new RoomLink({room:'HOLD',roundCount:2,name:'Host'},{
    waiting:m=>waiting.push(m),loading:m=>loading.push(m),receive:m=>worlds.push(m),
    settle:()=>assert.fail('Unexpected settlement')})
  const slots=Object.fromEntries(ids.map((id,i)=>[id,i%2?5+(i-1)/2:i/2]))
  link.mesh={game:'game',roster:new Set(ids),names:Object.fromEntries(ids.map(id=>[id,id])),slots,
    has:()=>false,path:id=>pathKey('host',id),links:new Map(),buffered:()=>0,signal(){},
    send(id,m){if(m.type==='rejected')rejected.push(id)},launch:(term,roster)=>signals.push({term,roster})}
  let clocks=0
  link.startClock=()=>clocks++
  const lobby={id:'host',leader:'host',term:1,waitMs:ROOM_WAIT_MS,ids,rules:link.config}
  link.welcome(lobby)
  link.peers(lobby)
  function seal(){
    link.peers({...lobby,started:true,waitMs:0})
    link.mesh.has=id=>id!==link.id&&link.mesh.roster.has(id)
  }
  return {link,waiting,worlds,signals,loading,rejected,clocks:()=>clocks,seal}
}

function report(link,omit=()=>false){
  const gate=link.gate
  for(const id of gate.ids)if(id!==link.id){
    const paths=gate.ids.map(other=>omit(id,other)?null:pathKey(id,other))
    link.message(id,{type:'paths',term:link.term,round:gate.round,paths,ticket:gate.ticket})
  }
  link.updateWaiting(performance.now())
}

test('the three-minute lobby has no peer room, direct links or running simulation',async()=>{
  assert.equal(ROOM_WAIT_MS,180000)
  const {link,waiting,signals,clocks,worlds,seal}=assembly()
  assert.equal(waiting[0].seconds,180)
  assert.equal(link.readyState,0)
  assert.ok(!link.room)
  assert.equal(link.mesh.links.size,0)
  link.showLobby(link.waitUntil-1)
  assert.equal(signals.length,0)
  link.showLobby(link.waitUntil)
  link.showLobby(link.waitUntil+1)
  assert.equal(signals.length,1)
  assert.equal(worlds.length,0)
  seal()
  await flush()
  const room=link.room
  assert.equal(clocks(),0)
  for(let i=0;i<500;i++)room.tick(i*350)
  room.command('host',{type:'input',life:1,fire:true},100)
  assert.deepEqual(room.sim.inputs,{})
  assert.equal(room.sim.tickNumber,0)
  assert.equal(room.sim.time,ROUND_SECONDS)
  assert.deepEqual(room.sim.score,[TEAM_POINTS,TEAM_POINTS])
  assert.equal(room.sim.reports.length,0)
  assert.equal(worlds.length,0)
  link.clearStart()
})

test('a returning lobby owner initializes a fresh seat and cannot release before the target',async()=>{
  const {link,clocks,seal,worlds}=assembly()
  link.config.returning=true
  seal()
  await flush()
  await flush()
  assert.equal(link.room.members.get('host').id,0)
  link.updateWaiting(performance.now())
  await flush()
  assert.ok(link.armed?.target>performance.now())
  const early=link.armed
  link.release(early)
  assert.equal(clocks(),0)
  assert.equal(worlds.length,0)
  assert.equal(link.room.waiting,true)
  link.clearStart()
  link.release(early)
  assert.equal(clocks(),0)
})

test('manual start only seals the roster, the referee cannot play at button time',async()=>{
  const {link,signals,clocks,seal,worlds}=assembly(['host','two'])
  link.message('two',{type:'launch'})
  assert.equal(signals.length,0)
  const guest=new RoomLink({room:'HOLD'},{})
  guest.leader='host'
  guest.id='two'
  assert.equal(guest.launch(),false)
  assert.equal(link.launch(),true)
  assert.equal(link.launch(),false)
  assert.deepEqual(signals,[{term:1,roster:['host','two']}])
  assert.ok(!link.room)
  seal()
  link.admit('two',{name:'客人'})
  await flush()
  report(link)
  assert.equal(link.room.gate.done,1)
  assert.equal(link.room.waiting,true)
  assert.equal(worlds.length,0)
  assert.equal(clocks(),0)
})

test('latency sampling waits for both the local map and the last peer readiness receipt',async()=>{
  const {link,seal}=assembly(['host','two'])
  let finish
  const probes=[]
  link.events.prepare=()=>new Promise(resolve=>{finish=resolve})
  link.mesh.send=(_,msg)=>{if(msg.type==='syncPing')probes.push(msg);return true}
  seal()
  link.admit('two',{name:'Two'})
  await flush()
  report(link)
  assert.equal(link.room.gate.done,1)
  assert.equal(probes.length,0)
  finish()
  await new Promise(setImmediate)
  link.updateWaiting(performance.now())
  assert.equal(link.prepared,link.gate.round)
  assert.equal(probes.length,0)
  report(link)
  assert.equal(probes.length,1)
  assert.equal(link.room.sim.tickNumber,0)
})

test('ten central seats start loading without direct channels, even perfect paths still require sync',async()=>{
  const ids=['host',...Array.from({length:9},(_,i)=>String(i+1))]
  const {link,signals,clocks,worlds,waiting,seal}=assembly(ids)
  assert.equal(waiting.at(-1).seats.length,10)
  assert.equal(signals.length,1)
  assert.ok(!link.room)
  seal()
  for(const id of ids.slice(1).reverse())link.admit(id,{name:'队员'+id})
  await flush()
  report(link,(id,other)=>id==='8'&&other==='9')
  assert.equal(link.room.gate.done,44)
  assert.equal(link.room.gate.total,45)
  assert.equal(clocks(),0)
  report(link)
  assert.ok(link.room.gate.ticket)
  report(link)
  assert.equal(link.room.gate.done,45)
  assert.equal(link.room.gate.start,undefined)
  assert.equal(clocks(),0)
  assert.equal(worlds.length,0)
  assert.equal(link.room.members.get('1').id,5)
  assert.equal(link.room.members.get('2').id,1)
  assert.equal(link.room.sim.players.filter(p=>p.bot).length,0)
})

test('handover preserves frozen state and absent seats are not billed on start',async()=>{
  const {link,seal}=assembly(['host','two','three'])
  seal()
  link.admit('two',{name:'队友'})
  await flush()
  const previous=link.latest
  link.admit('three',{name:'新队友'})
  await flush()
  assert.ok(PeerRoom.compatible(link.latest,previous,'two','host'))
  const frame=structuredClone(link.latest)
  const room=PeerRoom.resume(frame,link,100000,12345)
  assert.equal(room.waitUntil,100000)
  room.attach('two',100000)
  room.leave('host',true,100000)
  room.leave('three',false,100000)
  assert.ok(room.start())
  assert.deepEqual([...room.members.keys()],['two'])
  assert.deepEqual([...room.books.keys()],['two'])
  assert.deepEqual([...room.sim.books.keys()],[5])
  assert.equal(room.sim.tickNumber,0)
  room.tick(100030)
  assert.equal(room.sim.tickNumber,1)
})

test('00:00 waits for the entire sealed roster and rejects outdated path reports',async()=>{
  const {link,clocks,signals,worlds,seal}=assembly(['host','two','three'])
  link.showLobby(link.waitUntil)
  seal()
  link.admit('two',{name:'Two'})
  assert.equal(link.room.gate.ready,false)
  assert.equal(link.launch(),false)
  assert.equal(clocks(),0)
  assert.equal(signals.length,1)
  link.admit('three',{name:'Three'})
  report(link,(id,other)=>id==='two'&&other==='three')
  assert.equal(link.room.gate.done,2)
  assert.equal(link.room.gate.total,3)
  assert.equal(worlds.length,0)
  assert.equal(link.room.sim.tickNumber,0)
  assert.equal(link.room.sim.time,ROUND_SECONDS)
  report(link)
  const ticket=link.gate.ticket
  assert.ok(ticket)
  report(link,(id,other)=>id==='three'&&other==='two')
  assert.equal(link.gate.ticket,null)
  report(link)
  assert.notEqual(link.gate.ticket,ticket)
  await flush()
  assert.equal(clocks(),0)
  assert.equal(link.room.sim.tickNumber,0)
  assert.equal(link.room.sim.time,ROUND_SECONDS)
})

test('a returning player waits for every live peer before requesting the held seat',()=>{
  const messages=[],updates=[]
  const link=new RoomLink({room:'RETURN'},{connecting:m=>updates.push(m)})
  link.id='returning'
  link.leader='host'
  const roster=new Set(['host','other',link.id]),connected=new Set(['host'])
  link.mesh={inGame:true,roster,has:id=>connected.has(id),path:id=>pathKey(link.id,id),
    send:(_,message)=>messages.push(message)}
  link.requestSeat()
  assert.equal(messages.length,0)
  assert.equal(updates.at(-1).done,1)
  assert.equal(updates.at(-1).total,2)
  connected.add('other')
  link.connectionProgress(performance.now())
  assert.equal(messages.length,1)
  assert.equal(messages[0].type,'enter')
})

test('an authenticated connecting player stays registered past the former 18-second timeout',()=>{
  let notices=0
  const link=new RoomLink({room:'WAIT'},{retrying:()=>notices++})
  link.id='pending'
  link.leader='host'
  link.started=performance.now()-ROOM_WAIT_MS-30000
  link.mesh.roster=new Set(['host',link.id])
  link.fail=()=>assert.fail('A counter must not drop a connecting player')
  link.check()
  link.check()
  assert.equal(notices,1)
  assert.equal(link.readyState,0)
})
