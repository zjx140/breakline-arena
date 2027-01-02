import test from 'node:test'
import assert from 'node:assert/strict'
import {StartSync,clockSample,scheduleAt} from '../src/start-sync.js'

test('early wakeups never release inputs early and abort cancels the current timer',t=>{
  let now=100,release=0,pending
  t.mock.method(performance,'now',()=>now)
  t.mock.method(globalThis,'setTimeout',(callback,delay)=>pending={callback,delay})
  t.mock.method(globalThis,'clearTimeout',timer=>{if(timer===pending)pending=null})
  const advance=time=>{
    const {callback}=pending
    pending=null
    now=time
    callback()
  }
  const cancel=scheduleAt(2600,()=>release++)
  assert.ok(pending.delay<2500)
  advance(2574)
  assert.ok(pending.delay>0&&pending.delay<26)
  advance(2599.8)
  assert.equal(release,0)
  assert.ok(pending.delay>=1)
  cancel()
  assert.equal(pending,null)
  scheduleAt(6000,()=>release++)
  advance(5971)
  advance(5996)
  assert.equal(release,0)
  advance(6000)
  assert.equal(release,1)
  assert.equal(pending,null)
})

const ids=['a','host','b']
function calibration(){
  const sync=new StartSync('host',ids,'round')
  const offsets={a:12345,b:67890},delays={a:12,b:120}
  for(let t=1000;t<3000;t+=400){
    sync.probe(t,()=>t)
    for(const [id,c] of sync.clocks){
      const {seq,sent}=c.pending
      const extra=t===1400?110:0
      const received=sent+delays[id]+offsets[id]+extra
      sync.echo(id,{seq,received,replied:received+3,round:'round'},sent+2*delays[id]+3+extra)
    }
  }
  return sync
}

test('clock samples subtract time processing the response and reject nonsense',()=>{
  assert.deepEqual(clockSample(300,1320,1400,420),{offset:1000,rtt:40,at:420})
  assert.equal(clockSample(100,130,110,150),undefined)
  assert.equal(clockSample(100,NaN,140,150),undefined)
  assert.equal(clockSample(100,110,120,101),undefined)
})
test('a common future deadline compensates for clock origins and outlying latency',()=>{
  const sync=calibration()
  const plan=sync.update(3100,'same')
  const origin=plan.targets[1]
  assert.ok(origin>=5600)
  assert.deepEqual(plan.targets,[origin+12345,origin,origin+67890])
  assert.equal(plan.committed,false)
  sync.confirm('a','round','same',plan.serial,false)
  sync.confirm('b','stale','same',plan.serial,false)
  assert.equal(sync.update(3200,'same').committed,false)
  sync.confirm('b','round','same',plan.serial,false)
  const accepted=sync.update(3400,'same')
  assert.equal(accepted.committed,true)
  assert.equal(accepted.confirmed,false)
  assert.equal(sync.ready(plan.serial),false)
  for(const id of ['a','b'])sync.confirm(id,'round','same',plan.serial,true)
  assert.ok(sync.update(3800,'same').confirmed)
  assert.equal(sync.ready(plan.serial),true)
  sync.update(3900,null)
  assert.equal(sync.ready(plan.serial),false)
})
test('replacing one browser clears its samples and invalidates a scheduled start',()=>{
  const sync=calibration()
  const initial=sync.update(3100,'same')
  sync.confirm('b','round','same',initial.serial,true)
  sync.confirm('a','round','same',initial.serial,false)
  assert.equal(sync.update(3200,'same').committed,false)
  sync.confirm('b','round','same',initial.serial,false)
  assert.equal(sync.update(3400,'same').committed,true)
  sync.lost('b')
  assert.equal(sync.update(3500,'new'),undefined)
  for(let t=3600;t<=4200;t+=300){
    sync.probe(t,()=>t)
    const {seq,sent}=sync.clocks.get('b').pending
    sync.echo('b',{seq,received:sent-2900,replied:sent-2900,round:'round'},sent+200)
  }
  const next=sync.update(4500,'new')
  assert.equal(next.targets[2]-next.targets[1],-3000)
  assert.notEqual(next.serial,initial.serial)
  for(const id of ['a','b'])sync.confirm(id,'round','same',initial.serial,true)
  assert.equal(sync.update(4700,'new').confirmed,false)
})
test('a single long stall is replaced before setting the start margin',()=>{
  const sync=new StartSync('host',['host','guest'],'round')
  function reply(t,delay){
    sync.probe(t,()=>t)
    const {seq}=sync.clocks.get('guest').pending
    sync.echo('guest',{seq,received:t+delay/2,replied:t+delay/2,round:'round'},t+delay)
  }
  reply(0,3000)
  reply(3100,40)
  reply(3300,50)
  assert.equal(sync.update(3390,'ticket'),undefined)
  reply(3500,42)
  assert.equal(sync.update(3600,'ticket').targets[0],6100)
})

test('late proposals and missed commit receipts roll forward rather than releasing the referee',()=>{
  const sync=calibration()
  const first=sync.update(3100,'same')
  const next=sync.update(first.targets[1]-500,'same')
  assert.notEqual(next.serial,first.serial)
  for(const id of ['a','b'])sync.confirm(id,'round','same',next.serial,false)
  assert.ok(sync.update(5300,'same').committed)
  sync.confirm('a','round','same',next.serial,true)
  const third=sync.update(next.targets[1]-200,'same')
  assert.ok(third.targets[1]>next.targets[1])
  assert.equal(sync.ready(next.serial),false)
  assert.equal(sync.update(18000,'other'),undefined)
})
