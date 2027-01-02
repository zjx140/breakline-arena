import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,DURATION} from '../src/match.js'
import {PeerRoom} from '../src/peer-room.js'
import {AWAITING_READY,INTERMISSION,KILL_SHOT_SECONDS} from '../src/rounds.js'
import {prices} from '../src/economy.js'
import {TEAM_POINTS} from '../src/rules.js'

const finish=m=>{m.time=STEP;m.tick()}
const vote=(m,p,ready=true)=>({type:'roundReady',round:m.round,seat:p.seat,life:p.life,ready})
function setup(count){
  const transport={buffered:()=>0,deliver(key,payload){if(key==='user0')this.packet=JSON.parse(payload)}}
  const room=PeerRoom.create({roundCount:3},transport)
  const m=room.sim
  const people=Array.from({length:count},(_,i)=>m.players[room.join('user'+i,{name:'player'+i},0).id])
  return {room,m,people,transport}
}

test('solo preparation lasts three full minutes and waits at zero until the player confirms',()=>{
  const m=Match.fromSettings({roundCount:2}),p=m.join({}),book=m.books.get(p.id)
  assert.equal(m.setReady(p.id,vote(m,p)),false)
  finish(m)
  assert.equal(INTERMISSION,180)
  assert.equal(m.breakSeconds,180)
  assert.equal(m.breakIntro,0)
  assert.equal(m.startRound(),false)
  const reports=structuredClone(m.reports),balance=book.wallet.balance
  for(let i=0;i<180/STEP;i++)m.tick()
  assert.equal(m.intermission,AWAITING_READY)
  assert.equal(m.breakSeconds,0)
  assert.ok(m.intermission)
  m.tick(60)
  assert.equal(m.snapshot().breakSeconds,0)
  assert.equal(m.round,1)
  assert.equal(m.time,0)
  assert.deepEqual(m.reports,reports)
  assert.equal(book.receipts.length,1)
  assert.equal(m.planGear(p.id,{primary:'m4'}).cost,prices.m4)
  assert.equal(book.wallet.balance,balance)
  assert.equal(m.setReady(p.id,vote(m,p)),true)
  m.tick()
  assert.equal(m.round,2)
  assert.equal(m.time,DURATION)
  assert.deepEqual(m.score,[TEAM_POINTS,TEAM_POINTS])
  assert.equal(book.wallet.balance,balance-prices.m4)
  assert.equal(p.primary,'m4')
  assert.deepEqual(m.readyIds,[])
  finish(m)
  assert.ok(m.finished)
  assert.equal(m.intermission,0)
  assert.equal(m.setReady(p.id,vote(m,p)),false)
  assert.equal(m.startRound(),false)
})

test('ten-player rooms require ten individual votes even after expiration, never a referee override',()=>{
  const {m,room,people}=setup(10)
  finish(m)
  for(const [i,p] of people.slice(0,9).entries()){
    const data={...vote(m,p),id:people[9].id}
    room.command('user'+i,data,100)
    room.command('user'+i,data,100)
  }
  const last=people[9],current=vote(m,last)
  room.command('outsider',current,100)
  for(const invalid of [{round:0},{round:2},{round:undefined},{life:last.life+1},
    {seat:last.seat+1},{ready:1},{ready:'true'},{ready:undefined}]){
    room.command('user9',{...current,...invalid},100)
  }
  const confirmed=people.slice(0,9).map(p=>p.id).sort((a,b)=>a-b)
  assert.deepEqual(m.readyIds,confirmed)
  const state=m.snapshot()
  m.tick(181)
  assert.equal(m.round,1)
  assert.equal(m.breakSeconds,0)
  room.command('user0',vote(m,people[0],false),200)
  room.command('user9',current,200)
  room.tick(200)
  assert.equal(m.round,1)
  assert.deepEqual(state.readyIds,confirmed)
  room.command('user0',vote(m,people[0]),210)
  room.tick(210)
  assert.equal(m.round,2)
  assert.equal(m.time,DURATION)
  finish(m)
  room.command('user9',current,230)
  assert.deepEqual(m.readyIds,[])
})

test('a successful equipment change cancels the vote; a stale price or revision cannot commit it',()=>{
  const {m,room,people:[p,q]}=setup(2)
  finish(m)
  const old={...vote(m,p),revision:m.books.get(p.id).revision}
  room.command('user0',old,1)
  const order={type:'gear',order:1,round:1,life:p.life,primary:'m4'}
  assert.ok(room.command('user0',{...order,cost:0},2).error)
  assert.deepEqual(m.readyIds,[p.id])
  assert.equal(room.command('user0',order,3).cost,prices.m4)
  assert.deepEqual(m.readyIds,[])
  room.command('user0',old,4)
  room.command('user1',vote(m,q),4)
  room.tick(5)
  assert.equal(m.round,1)
  room.command('user0',vote(m,p),6)
  room.tick(7)
  assert.equal(m.round,2)
  assert.equal(p.primary,'m4')
  assert.equal(m.books.get(p.id).current.spent,prices.m4)
})

test('a returning human must confirm again; a disconnected stand-in cannot vote or block play',()=>{
  const {m,room,people:[p,q]}=setup(2)
  finish(m)
  room.command('user1',vote(m,q),2)
  room.leave('user1',false,3)
  assert.deepEqual(m.readyIds,[])
  assert.equal(m.setReady(q.id,vote(m,q)),false)
  assert.ok(room.join('user1',{returning:true},4).resumed)
  room.command('user0',vote(m,p),5)
  room.tick(6)
  assert.equal(m.round,1)
  room.leave('user1',false,7)
  room.tick(8)
  assert.equal(m.round,2)
  assert.ok(q.bot&&q.takeover)
  assert.deepEqual(m.readyIds,[])
})

test('a vacated slot cannot donate its confirmation to the replacement',()=>{
  const {m,room,people:[p,q]}=setup(2)
  finish(m)
  const old=vote(m,q)
  room.command('user1',old,1)
  room.leave('user1',true,2)
  const {id}=room.join('new',{name:'replacement'},3,q.id)
  assert.equal(id,q.id)
  room.command('user0',vote(m,p),4)
  room.command('new',old,4)
  room.tick(5)
  assert.equal(m.round,1)
  assert.deepEqual(m.readyIds,[p.id])
  room.command('new',vote(m,m.players[id]),6)
  room.tick(7)
  assert.equal(m.round,2)
})

test('a closing kill reserves its replay before the full loadout clock and blocks an early start',()=>{
  const {m,people:[p,q]}=setup(2)
  m.score[q.team]=1
  m.applyHits(p,'ak',new Map([[q,{head:1000}]]))
  m.tick()
  assert.equal(m.breakIntro,KILL_SHOT_SECONDS)
  m.tick(KILL_SHOT_SECONDS-STEP)
  assert.ok(m.breakIntro>0)
  assert.equal(m.breakSeconds,180)
  const restored=Match.restore(structuredClone(m.checkpoint()))
  assert.equal(restored.breakIntro,m.breakIntro)
  restored.tick()
  assert.equal(restored.breakIntro,0)
  assert.equal(restored.breakSeconds,180)
  restored.tick()
  assert.ok(Math.abs(restored.breakSeconds-(180-STEP))<1e-8)
  for(const p of m.players)if(!p.bot)assert.ok(m.setReady(p.id,vote(m,p)))
  assert.equal(m.startRound(),false)
  assert.equal(m.round,1)
  m.tick()
  assert.equal(m.round,2)
  assert.equal(m.time,DURATION)
})

test('handover restores the expired break, individual confirmations and pending gear without buying twice',()=>{
  const {m,room,people:[p,q],transport}=setup(2)
  finish(m)
  m.tick(INTERMISSION)
  assert.ok(m.planGear(p.id,{primary:'m4'}).gear)
  room.command('user0',vote(m,p),100)
  room.broadcast(100)
  const previous=transport.packet
  assert.equal(previous.breakSeconds,0)
  assert.deepEqual(previous.readyIds,[p.id])
  const copy=PeerRoom.resume(structuredClone(previous),transport,1500,1400)
  copy.sim.handoff(copy.sim.players[p.id])
  copy.attach('user0',1500)
  copy.attach('user1',1500)
  copy.tick(1501)
  copy.tick(1517)
  copy.broadcast(1517)
  const next=transport.packet
  assert.ok(PeerRoom.compatible(next,previous,'user1','user0'))
  assert.equal(next.round,1)
  assert.equal(next.breakSeconds,0)
  assert.deepEqual(next.readyIds,[p.id])
  for(const patch of [{readyIds:[p.id,p.id]},{readyIds:[9]},{readyIds:['0']},
    {readyIds:null},{intermission:-2},{breakSeconds:30},{breakIntro:4},
    {intermission:0,breakSeconds:0,readyIds:[]}]){
    const invalid={...next,...patch}
    assert.ok(!PeerRoom.compatible(invalid,previous,'user1','user0'))
    assert.throws(()=>PeerRoom.resume(invalid,transport,1),/战局存档无效/)
  }
  assert.ok(!PeerRoom.compatible({...next,intermission:30,breakSeconds:30},previous,'user1','user0'))
  copy.command('user1',vote(copy.sim,q),1550)
  copy.tick(1550)
  assert.equal(copy.sim.round,2)
  assert.equal(copy.sim.time,DURATION)
  assert.equal(copy.sim.players[p.id].primary,'m4')
  assert.equal(copy.books.get('user0').current.spent,prices.m4)
  assert.equal(copy.books.get('user0').receipts.length,1)
})
