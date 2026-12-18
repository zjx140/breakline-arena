import test from 'node:test'
import assert from 'node:assert/strict'
import {PeerRoom} from '../src/peer-room.js'
import {quote,prices,budgetGear,account} from '../src/economy.js'
import {applyReceipt} from '../src/settlement.js'
import {STEP} from '../src/match.js'

test('peer admission, exact prices, discounted orders and reconnect never depend on another device’s account',()=>{
  const frames=new Map()
  const room=PeerRoom.create({roundCount:2},{buffered:()=>0,deliver:(key,raw)=>frames.set(key,JSON.parse(raw))})
  assert.deepEqual(room.join('blue',{affordable:false},0),{funds:3000})
  assert.equal(room.books.size,0)
  const a=room.join('blue',{name:'Same',...budgetGear,affordable:true},0)
  const b=room.join('red',{name:'Same'},0)
  assert.deepEqual([a.id,b.id],[0,5])
  assert.equal(room.books.get('blue').current.spent,quote(budgetGear).total)
  assert.equal(room.books.get('red').current.spent,3000)
  const player=room.sim.players[b.id]
  const request={type:'gear',order:1,round:1,life:player.life,primary:'m4',cost:0,
    owned:['m4'],balance:9999999,discount:true}
  assert.match(room.command('red',request,0).error,/价格/)
  assert.equal(room.command('red',{...request,cost:prices.m4},0).cost,prices.m4)
  assert.equal(room.books.get('red').current.spent,3000)
  Object.assign(player,{hp:0,spawnIn:STEP})
  const price=prices.m4*.8
  assert.equal(room.command('red',{...request,cost:price},0).cost,price)
  room.leave('red',false,1)
  room.tick(2)
  room.broadcast(2)
  const state=frames.get('blue')
  assert.ok(state.players[b.id].takeover>0)
  for(const k of ['balance','entries','playerKey','ticket','wallet','history'])
    assert.ok(!JSON.stringify(state).includes('"'+k+'":'))
  const other=PeerRoom.resume(state,room.transport,3)
  assert.equal(other.join('blue',{returning:true},4).id,a.id)
  assert.equal(other.join('red',{returning:true,primary:'awp'},4).id,b.id)
  const book=other.books.get('red')
  assert.equal(book.current.spent,3000+price)
  assert.deepEqual(book.current.purchases,[{kind:'entry',cost:3000},{kind:'discount',cost:price}])
  assert.equal(other.sim.players[b.id].primary,'m4')
  const preview=applyReceipt(account(),book.current)
  assert.equal(preview.wallet.balance,13000-price)
  other.sim.time=STEP
  other.sim.score=[3000,1600]
  other.tick(5)
  const received=applyReceipt(account(),book.receipts[0],other.sim.score,1)
  assert.equal(received.wallet.balance,13600-price)
  assert.deepEqual(received.wallet.entries.map(e=>e.kind),['income','discount','entry','welcome'])
  other.dispose()
  assert.ok(!other.sim&&!other.feed&&other.members.size===0&&other.books.size===0)
})

test('an expired seat cannot automatically restart play or claim another player’s team credit',()=>{
  const r=PeerRoom.create({},{buffered:()=>0,deliver(){}})
  const a=r.join('one',{},0)
  r.join('two',{},0)
  r.leave('one',false,100)
  assert.ok(r.sim.players[a.id].takeover)
  r.expire(60099)
  assert.equal(r.sim.players[a.id].takeover,1)
  r.expire(60100)
  assert.equal(r.sim.players[a.id].takeover,undefined)
  assert.match(r.join('one',{returning:true},60101).error,/原席位/)
  assert.equal(r.join('three',{},60102).id,a.id)
  r.sim.time=STEP
  r.tick(60103)
  assert.equal(r.books.get('one').receipts.length,0)
  assert.equal(r.books.get('three').receipts.length,1)
})
