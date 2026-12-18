import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {resolve} from 'node:path'
import {WebSocket} from 'ws'
import {REJOIN_SECONDS} from '../src/rules.js'

const key=()=>randomBytes(32).toString('hex')
const ms=()=>performance.now()
test('ten real sockets, interrupted connections, private recovery, explicit exit and wall-clock expiry',{timeout:95000},async t=>{
  await mkdir('.qa',{recursive:true})
  const wallets=await mkdtemp(resolve('.qa/rejoin-room-'))
  const server=spawn(process.execPath,['server.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...process.env,PORT:'0',BREAKLINE_WALLET_DIR:wallets}})
  const stopped=once(server,'exit'),all=[]
  t.after(async()=>{
    for(const p of all)p.ws.terminate()
    server.kill()
    await stopped
  })
  const [line]=await once(server.stdout,'data',{signal:t.signal})
  const host=line.toString().match(/127\.0\.0\.1:\d+/)[0]
  async function until(predicate,label,limit=4000){
    const started=ms()
    while(ms()-started<limit){
      const found=predicate()
      if(found)return found
      await delay(10)
    }
    throw Error('Timed out waiting for '+label)
  }
  async function join(id,opts={},autoPong=true){
    const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host,autoPong})
    const row={ws,key:id,send:msg=>ws.send(JSON.stringify(msg))}
    all.push(row)
    ws.on('message',raw=>{
      const data=JSON.parse(raw)
      if(data.type==='ready')row.ready=data
      if(data.type==='wallet')row.book=data.book
      if(data.players){
        row.first??=data
        row.frame=data
      }
    })
    ws.on('close',(code,reason)=>row.closed={code,reason:reason.toString()})
    await once(ws,'open')
    row.send({type:'join',room:'FIRST',name:'Member'+all.length,playerKey:id,roundCount:3,...opts})
    await until(()=>row.closed||row.frame,'initial state or rejection')
    return row
  }
  const users=[]
  for(let i=0;i<10;i++)users.push(await join(key(),{},i!==9))
  const [owner,away,observer]=users
  const id=away.ready.id,ownerId=owner.ready.id,old=observer.frame.players[id]
  assert.deepEqual(users.map(u=>u.ready.id),[0,5,1,6,2,7,3,8,4,9])
  const at=ms(),tick=observer.frame.tick
  away.ws.terminate()
  owner.ws.terminate()
  const seat=i=>observer.frame.players[i]
  await until(()=>seat(id).takeover&&seat(ownerId).takeover,'two simultaneous reservations')
  assert.equal(seat(id).seat,old.seat)
  assert.equal(seat(id).life,old.life)
  assert.equal(seat(id).name,old.name)
  assert.equal(seat(id).team,old.team)
  assert.equal(seat(id).bot,true)
  assert.equal(seat(id).takeover,60)
  const saved=await fetch('http://'+host+'/wallet',{headers:{'X-Breakline-Player':away.key}}).then(r=>r.json())
  assert.equal(saved.reservation.code,'FIRST')
  assert.ok(saved.reservation.remaining>0&&saved.reservation.remaining<=60000)
  assert.ok(!JSON.stringify(saved).includes(away.ready.ticket))
  for(const u of users){
    assert.ok(!JSON.stringify(observer.frame).includes(u.key))
    assert.ok(!JSON.stringify(observer.frame).includes(u.ready.ticket))
  }
  const intruder=await join(key(),{name:old.name})
  assert.equal(intruder.closed.code,4001)
  assert.match(intruder.closed.reason,/保留/)
  assert.equal((await join(key(),{resume:away.ready.ticket})).closed.code,4003)
  assert.equal((await join(away.key,{room:'WRONG',resume:away.ready.ticket})).closed.code,4003)
  const stand=seat(ownerId)
  await until(()=>seat(ownerId).moving&&Math.hypot(seat(ownerId).x-stand.x,seat(ownerId).z-stand.z)>.05,'active AI')
  const restored=await join(owner.key,{name:'Ignored',primary:'awp',resume:owner.ready.ticket})
  assert.equal(restored.ready.resumed,true)
  assert.equal(restored.ready.id,ownerId)
  assert.equal(restored.first.players[ownerId].name,stand.name)
  assert.equal(restored.first.players[ownerId].seat,stand.seat)
  assert.equal(restored.first.players[ownerId].bot,false)
  assert.equal(restored.first.players[ownerId].takeover,undefined)
  assert.equal(restored.book.balance,13000)
  assert.equal(restored.book.entries.filter(e=>e.kind==='entry').length,1)
  assert.ok(restored.first.events.every(e=>e.tick>stand.spawnTick))
  assert.equal((await join(owner.key)).closed.code,4001)
  // A retry can reach the host before the old connection times out.
  const replacement=await join(owner.key,{resume:restored.ready.ticket})
  assert.equal(replacement.ready.id,ownerId)
  await until(()=>restored.closed,'retired previous connection')
  await until(()=>!seat(ownerId).bot&&observer.frame.tick>replacement.frame.tick-3,'no old-close eviction')
  assert.equal(restored.closed.code,4003)
  replacement.send({type:'leave'})
  await until(()=>seat(ownerId).bot&&!seat(ownerId).takeover,'immediate intentional release')
  assert.ok(seat(ownerId).seat>stand.seat)
  const newOwner=await join(key())
  assert.equal(newOwner.ready.id,ownerId)
  assert.equal((await join(owner.key,{resume:restored.ready.ticket})).closed.code,4003)
  assert.ok(seat(id).takeover)
  // All connections gone: the room pauses, including its round and round
  // timer, while the private reservation still uses real elapsed time.
  const lone=await join(key(),{room:'SOLO',mapId:'canyon'})
  const pausedAt=lone.frame.tick
  lone.ws.terminate()
  await until(()=>lone.closed,'last connection lost')
  await delay(820)
  const back=await join(lone.key,{room:'SOLO',resume:lone.ready.ticket})
  assert.equal(back.ready.mapId,'canyon')
  assert.equal(back.ready.resumed,true)
  assert.ok(back.frame.tick-pausedAt<12,'active time elapsed in empty room')
  assert.equal(back.book.balance,13000)
  back.send({type:'leave'})
  await until(()=>back.closed,'last player quit')
  assert.equal((await join(lone.key,{room:'SOLO',resume:back.ready.ticket})).closed.code,4003)
  console.log('Two drops, AI movement, original seat, stale socket, empty room and manual exit passed')
  // This peer never answers ping and never sends gameplay input.
  const silent=users.at(-1)
  await until(()=>seat(silent.ready.id).takeover,'silent connection detection',8500)
  console.log('Heartbeat detected a silent seat by',Math.round(ms()-at),'ms')
  const reloaded=await join(silent.key)
  assert.equal(reloaded.ready.id,silent.ready.id)
  assert.equal(reloaded.ready.resumed,true)
  assert.notEqual(reloaded.ready.ticket,silent.ready.ticket)
  assert.equal((await join(silent.key,{resume:silent.ready.ticket})).closed.code,4003)
  assert.ok(observer.frame.tick>tick+100)
  assert.ok(seat(id).takeover>0)
  assert.equal(REJOIN_SECONDS,60)
  await until(()=>seat(id).takeover<=2,'last two seconds of grace',60000)
  assert.equal((await join(key())).closed.code,4001,'still reserved at 58 seconds')
  assert.equal(seat(id).seat,old.seat)
  await until(()=>!seat(id).takeover,'natural expiry',4500)
  const elapsed=ms()-at
  assert.ok(elapsed>=59990&&elapsed<62500,'expiry elapsed '+elapsed)
  assert.ok(seat(id).bot&&seat(id).seat>old.seat)
  assert.equal((await join(away.key,{resume:away.ready.ticket})).closed.code,4003)
  assert.equal((await join(away.key,{returning:true})).closed.code,4003)
  const fresh=await join(key())
  assert.equal(fresh.ready.id,id)
  assert.equal(fresh.ready.resumed,false)
  const account=await fetch('http://'+host+'/wallet',{headers:{'X-Breakline-Player':away.key}})
  assert.equal((await account.json()).entries.filter(e=>e.kind==='entry').length,1)
  console.log('Observed reservation expiry at',Math.round(elapsed),'ms. New human used the released seat.')
})
