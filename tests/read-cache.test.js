import test from 'node:test'
import assert from 'node:assert/strict'
import {ReadCache} from '../server/read-cache.mjs'
import {pollDelay} from '../src/social-ui.js'
import {EventEmitter} from 'node:events'
import {Directory,seatSchedule} from '../server/directory.mjs'
import {digest,token} from '../server/accounts.mjs'

test('friend polls stop while playing or hidden and resume quickly for the active list',()=>{
  assert.equal(pollDelay({playing:true,open:false}),0)
  assert.equal(pollDelay({playing:true,open:true,hidden:true}),0)
  assert.equal(pollDelay({playing:false,open:false}),20000)
  assert.equal(pollDelay({playing:true,open:true}),4000)
  assert.equal(pollDelay({open:true,unchanged:3}),8000)
  assert.equal(pollDelay({open:true,unchanged:6}),12000)
  assert.equal(pollDelay({open:true,errors:9}),20000)
})

test('concurrent queries share reads only within one owner, revision and page',async()=>{
  const cache=new ReadCache()
  let count=0
  const user={id:'account-a',revision:1}
  const get=(who=user,page=['summary',1])=>cache.read(who,page,async()=>++count)
  assert.deepEqual(await Promise.all([get(),get(),get()]),[1,1,1])
  assert.equal(await get({id:'account-b',revision:1}),2)
  assert.equal(await get(user,['summary',2]),3)
  assert.equal(await get(user,['ledger',1]),4)
  assert.equal(await get({...user,revision:2}),5)
  assert.equal(await get(),1)
})

test('cache drops failures, oversize rows, expired pages and least recently read entries',async()=>{
  const cache=new ReadCache({bytes:32,count:2})
  const user={id:'user',revision:3}
  let n=0
  const read=key=>cache.read(user,key,()=>++n)
  await assert.rejects(cache.read(user,'retry',()=>{throw Error('test')}),/test/)
  assert.equal(await read('retry'),1)
  await cache.read(user,'big',()=>({body:'a'.repeat(1000)}))
  assert.equal(await read('big'),2)
  assert.equal(await read('retry'),1)
  assert.equal(await read('three'),3)
  assert.equal(await read('big'),4)
  assert.ok(cache.size<=32)
  const timed=new ReadCache({ttl:0})
  assert.equal(await timed.read(user,'x',()=>++n),5)
  assert.equal(await timed.read(user,'x',()=>++n),6)
})

test('rooms from one to ten seats spread renewals within a four second discovery window',()=>{
  for(let size=1;size<=10;size++){
    const ids=Array.from({length:size},()=>token(16))
    const room={peers:new Map(ids.map(id=>[id,{}]))}
    for(const now of [0,1739034890152]){
      const slots=ids.map(id=>seatSchedule(room,id,now))
      const {interval}=slots[0]
      assert.equal(interval,Math.min(size*4000,15000))
      const times=slots.map(s=>s.delay).sort((a,b)=>a-b)
      assert.ok(times[0]>0&&times.at(-1)<=interval)
      assert.equal(new Set(times).size,size)
      times.push(times[0]+interval)
      assert.ok(times.slice(1).every((t,i)=>t-times[i]<=4000))
    }
  }
})

test('parking checks the exact roster and seat tokens are bound to an account and session',async t=>{
  const dir=new Directory({},null,{parkAfter:1})
  dir.bus.start=async()=>{}
  const ws=Object.assign(new EventEmitter(),{
    readyState:1,send(raw){this.msg=JSON.parse(raw)},close(){this.readyState=3;this.emit('close')}
  })
  const user={id:token(16)},secret=token()
  dir.connect(ws,user,digest(secret))
  t.after(()=>{if(ws.readyState===1)ws.close()})
  const epoch=token(16)
  dir.extend=async(id,pin,current)=>id===user.id&&pin===ws.pin&&current===epoch
  ws.route={id:'a',room:{epoch,peers:new Map([['a',{}],['b',{}]])}}
  await dir.park(ws)
  assert.equal(ws.readyState,1)
  await dir.park(ws,token(16))
  assert.equal(ws.readyState,1)
  await dir.park(ws,epoch)
  assert.equal(ws.readyState,3)
  assert.equal(ws.msg.type,'parked')
  assert.equal(ws.msg.interval,8000)
  assert.equal(ws.msg.epoch,epoch)
  const data={lease:ws.msg.lease,action:'keep',epoch}
  assert.notEqual(data.lease,ws.pin)
  assert.deepEqual(await dir.seat(user,secret,data),{live:true})
  assert.deepEqual(await dir.seat(user,token(),data),{live:false})
  assert.deepEqual(await dir.seat({id:token(16)},secret,data),{live:false})
  assert.deepEqual(await dir.seat(user,secret,{...data,epoch:token(16)}),{live:false})
  await assert.rejects(dir.seat(user,secret,{...data,epoch:'bad'}),{status:400})
  await assert.rejects(dir.seat(user,secret,{...data,action:'kick'}),{status:400})
  await assert.rejects(dir.seat(user,secret,{...data,lease:'bad'}),{status:400})
})
