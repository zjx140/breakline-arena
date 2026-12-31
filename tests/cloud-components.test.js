import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {queries,atomic} from '../server/accounts.mjs'
import {InstanceBus} from '../server/bus.mjs'
import {connection} from '../server/postgres.mjs'

test('shared account operations remain synchronous on SQLite, and await each cloud query before commit',async()=>{
  const order=[]
  const db={transaction:async work=>{
    const r=await work()
    order.push('commit')
    return r
  }}
  function* steps(){
    const n=yield Promise.resolve(2).then(n=>{order.push('read');return n})
    yield Promise.resolve().then(()=>order.push('write'))
    return n+3
  }
  assert.equal(queries((function*(){return (yield 2)+3})()),5)
  assert.equal(await atomic(db,steps),5)
  assert.deepEqual(order,['read','write','commit'])
  await assert.rejects(atomic(db,function*(){
    yield Promise.reject(Error('conflict'))
    order.push('bad')
  }),/conflict/)
  assert.deepEqual(order,['read','write','commit'])
})

test('remote database connections validate TLS and loopback tests need no real password',()=>{
  const remote=connection('postgres://example.invalid/game?sslmode=disable')
  assert.equal(new URL(remote.connectionString).searchParams.get('sslmode'),'verify-full')
  assert.equal(new URL(connection('postgres://127.0.0.1/test').connectionString).searchParams.has('sslmode'),false)
  assert.throws(()=>connection(''),/DATABASE_URL_UNPOOLED/)
})

test('cross-instance relay fragments large packets below the Postgres limit, reassembles and orders them',async()=>{
  let calls=0,active=0
  const result=[]
  const receiver=new InstanceBus(null,v=>result.push(v))
  const sender=new InstanceBus()
  sender.client={async query(sql,[nodes,parts]){
    assert.equal(active++,0,'Only one query may be active on the dedicated connection')
    calls++
    await new Promise(r=>setImmediate(r))
    assert.ok(nodes.every(n=>n==='arena_'+receiver.id))
    assert.ok(parts.every(v=>Buffer.byteLength(v)<8000))
    for(const part of parts)receiver.unpack(part)
    active--
  }}
  const large={from:'北风',data:randomBytes(110000).toString('base64')}
  const messages=[large,...Array.from({length:60},(_,seq)=>({seq,text:'同步'})),large]
  await Promise.all(messages.map(m=>sender.publish(receiver.id,m)))
  await sender.sending
  assert.deepEqual(result,messages)
  assert.equal(receiver.fragments.size,0)
  assert.equal(sender.buffered,0)
  assert.ok(calls<messages.length)
})
