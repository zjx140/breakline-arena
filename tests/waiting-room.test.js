import test from 'node:test'
import assert from 'node:assert/strict'
import {RoomLink} from '../src/room-link.js'
import {PeerRoom} from '../src/peer-room.js'
import {ROUND_SECONDS} from '../src/rounds.js'
import {ROOM_WAIT_MS,TEAM_POINTS} from '../src/rules.js'

const flush=()=>new Promise(resolve=>queueMicrotask(resolve))
const pathKey=(a,b)=>a===b?null:Buffer.from([a,b].sort().join('/')).toString('hex').padStart(32,'0')
function admit(link,id,config={}){
  link.mesh.roster.add(id)
  link.admit(id,config)
}
function report(link,omit=()=>false){
  const gate=link.gate
  for(const id of gate.ids)if(id!==link.id){
    const paths=gate.ids.map(other=>omit(id,other)?null:pathKey(id,other))
    link.message(id,{type:'paths',term:link.term,round:gate.round,paths,ticket:gate.ticket})
  }
  link.updateWaiting(performance.now())
}
async function assembly(){
  const waiting=[],worlds=[],signals=[],rejected=[]
  const link=new RoomLink({room:'HOLD',roundCount:2},{waiting:m=>waiting.push(m),
    receive:m=>worlds.push(m),settle:()=>assert.fail('Unexpected settlement')})
  link.mesh={game:'game',roster:new Set(['host']),has:()=>true,path:id=>pathKey('host',id),links:new Map(),buffered:()=>0,signal(){},
    send(id,m){if(m.type==='rejected')rejected.push(id)},launch:term=>signals.push(term)}
  let clocks=0
  link.startClock=()=>clocks++
  link.welcome({id:'host',leader:'host',term:1,waitMs:ROOM_WAIT_MS})
  await flush()
  return {link,waiting,worlds,signals,rejected,clocks:()=>clocks}
}

test('assembly holds the first round at zero ticks and launches only once at the deadline',async()=>{
  assert.equal(ROOM_WAIT_MS,180000)
  const {link,waiting,worlds,signals,clocks}=await assembly()
  const room=link.room,until=room.waitUntil
  assert.equal(waiting[0].seconds,180)
  assert.equal(link.readyState,0)
  for(let i=0;i<500;i++)room.tick(i*350)
  room.command('host',{type:'input',life:1,fire:true},100)
  assert.deepEqual(room.sim.inputs,{})
  assert.equal(room.sim.tickNumber,0)
  assert.equal(room.sim.time,ROUND_SECONDS)
  assert.deepEqual(room.sim.score,[TEAM_POINTS,TEAM_POINTS])
  assert.equal(room.sim.reports.length,0)
  link.updateWaiting(until-1)
  await flush()
  assert.equal(clocks(),0)
  assert.equal(worlds.length,0)
  link.updateWaiting(until)
  link.updateWaiting(until+1)
  assert.equal(link.launch(),false)
  assert.equal(clocks(),0)
  link.locked(1)
  await flush()
  assert.equal(clocks(),1)
  assert.deepEqual(signals,[1])
  assert.equal(worlds[0].type,'ready')
  assert.equal(worlds[1].time,ROUND_SECONDS)
  assert.equal(worlds[1].tick,0)
  assert.equal(worlds[1].players.filter(p=>p.bot).length,9)
  assert.equal(link.readyState,1)
})

test('manual launch is local to the referee, cannot be requested over RTC and rejects late seats',async()=>{
  const {link,worlds,signals,rejected,clocks}=await assembly()
  admit(link,'two',{name:'客人'})
  await flush()
  link.message('two',{type:'launch'})
  link.message('two',{type:'action',term:1,data:{type:'launch'}})
  assert.equal(clocks(),0)
  const guest=new RoomLink({room:'HOLD'},{})
  guest.leader='host'
  guest.id='two'
  assert.equal(guest.launch(),false)
  assert.equal(link.launch(),false)
  report(link)
  assert.equal(link.launch(),true)
  assert.equal(link.launch(),false)
  link.locked(1)
  assert.equal(clocks(),0)
  report(link)
  assert.equal(clocks(),0)
  report(link)
  await flush()
  assert.equal(worlds.filter(r=>r.type==='ready').length,1)
  assert.deepEqual(signals,[1])
  link.admit('late',{name:'迟到'})
  assert.deepEqual(rejected,['late'])
  link.lost('two')
  link.admit('two',{returning:true})
  assert.equal(link.room.members.get('two').id,5)
  assert.equal(link.room.cursors.size,2)
})

test('ten connected seats auto-start, a disconnected seat does not count',async()=>{
  const {link,clocks,worlds,waiting}=await assembly()
  for(let i=1;i<9;i++)admit(link,String(i),{name:'队员'+i})
  await flush()
  assert.equal(waiting.at(-1).seats.length,9)
  link.lost('1')
  link.mesh.roster.delete('1')
  admit(link,'9',{name:'队员9'})
  report(link)
  await flush()
  assert.equal(waiting.at(-1).seats.filter(p=>!p.held).length,9)
  assert.equal(clocks(),0)
  admit(link,'1',{name:'队员1',returning:true})
  report(link,(id,other)=>id==='8'&&other==='9')
  assert.equal(link.room.gate.done,44)
  assert.equal(link.room.gate.total,45)
  assert.equal(link.sealing,false)
  assert.equal(clocks(),0)
  report(link)
  assert.equal(link.sealing,true)
  link.locked(1)
  report(link,(id,other)=>id==='9'&&other==='8')
  assert.equal(clocks(),0)
  report(link)
  assert.equal(clocks(),0)
  assert.equal(link.room.gate.done,45)
  report(link)
  await flush()
  assert.equal(clocks(),1)
  assert.equal(worlds.at(-1).players.filter(p=>p.bot).length,0)
  assert.equal(worlds.at(-1).round,1)
})

test('handover preserves waiting time and absent seats are not billed on start',async()=>{
  const {link}=await assembly()
  admit(link,'two',{name:'队友'})
  await flush()
  const previous=link.latest
  admit(link,'three',{name:'新队友'})
  await flush()
  assert.ok(PeerRoom.compatible(link.latest,previous,'two','host'))
  const frame=structuredClone(link.latest)
  const room=PeerRoom.resume(frame,link,100000,12345)
  assert.equal(room.waitUntil,100000+frame.handover.waitMs-12345)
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

test('00:00 waits for an unseated route, then for guest-to-guest traffic and fresh acknowledgements',async()=>{
  const {link,clocks,signals,worlds}=await assembly()
  admit(link,'two')
  report(link)
  const old=link.gate
  link.mesh.roster.add('three')
  link.room.waitUntil=performance.now()-200000
  link.updateWaiting(performance.now())
  assert.notEqual(link.gate.round,old.round)
  assert.equal(link.room.gate.pending,true)
  assert.equal(link.room.gate.ready,false)
  assert.equal(link.launch(),false)
  assert.equal(clocks(),0)
  assert.deepEqual(signals,[])
  admit(link,'three')
  report(link,(id,other)=>id==='two'&&other==='three')
  assert.equal(link.room.gate.done,2)
  assert.equal(link.room.gate.total,3)
  assert.equal(clocks(),0)
  assert.equal(worlds.length,0)
  assert.equal(link.room.sim.tickNumber,0)
  assert.equal(link.room.sim.time,ROUND_SECONDS)
  report(link)
  assert.deepEqual(signals,[1])
  link.locked(1)
  report(link)
  const ticket=link.gate.ticket
  assert.ok(ticket)
  assert.equal(clocks(),0)
  report(link,(id,other)=>id==='three'&&other==='two')
  assert.equal(clocks(),0)
  report(link)
  assert.notEqual(link.gate.ticket,ticket)
  assert.equal(clocks(),0)
  report(link)
  await flush()
  assert.equal(clocks(),1)
  assert.equal(worlds.at(-1).tick,0)
  assert.equal(worlds.at(-1).time,ROUND_SECONDS)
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
