import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {once, on} from 'node:events'
import {WebSocket} from 'ws'
import {boxes,HALF_X,HALF_Z} from '../src/level.js'

async function startHost(t) {
  // Allocate an ephemeral loopback port for this test. Never use --lan here.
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
  t.after(async()=>{
    host.kill()
    await stopped
  })
  await Promise.race([once(host.stdout,'data'),stopped.then(()=>assert.fail('Server exited before listening'))])
  return '127.0.0.1:'+port
}

async function join(t,host,name,mods,armorTier) {
  const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
  const messages=on(ws,'message',{signal:t.signal,close:['close']})
  t.after(()=>{messages.return();ws.terminate()})
  await once(ws,'open')
  const send=msg=>ws.send(JSON.stringify(msg))
  const read=async()=>{
    const frame=await messages.next()
    assert.ok(!frame.done,'Room closed before the expected snapshot')
    return JSON.parse(frame.value[0])
  }
  send({type:'join',room:'MODS',name,primary:'ak',secondary:'usp',mods,armorTier,armor:999,speed:999})
  const ready=await read()
  assert.equal(ready.type,'ready')
  return {id:ready.id,send,read}
}

// The fixed harbor view puts the first contact on the open ground in
// front of the tower, independent of small random offsets.
function checkHarborPath(shot,player){
  assert.ok(Array.isArray(shot.paths))
  assert.equal(shot.paths.length,1)
  const [path]=shot.paths
  assert.ok(Array.isArray(path))
  assert.equal(path.length,2,'Expected one ground contact and one short trail')
  const [floor,tip]=path
  for(const {x,y,z} of path){
    assert.ok([x,y,z].every(Number.isFinite))
    assert.ok(Math.abs(x)<=HALF_X+1e-6&&Math.abs(z)<=HALF_Z+1e-6&&y>=-1e-6)
  }
  assert.deepEqual(shot.end,[floor.x,floor.y,floor.z])
  const hub=boxes.find(b=>b.kind==='hub')
  const front=hub.z+hub.d/2
  assert.ok(Math.abs(floor.y)<1e-6&&floor.z>front&&floor.z<player.z)
  assert.deepEqual([floor.nx,floor.ny,floor.nz,floor.surface],[0,1,0,'stone'])
  const length=Math.hypot(tip.x-floor.x,tip.y-floor.y,tip.z-floor.z)
  assert.ok(length>0&&length<=.32+1e-6,'Expected a short trail, got '+length)
  assert.ok(tip.y>floor.y&&tip.z<floor.z)
  assert.deepEqual([tip.nx,tip.ny,tip.nz,tip.surface],[undefined,undefined,undefined,undefined])
}

test('LAN peers agree on validated modules, held vs single inputs, recoil, per-slot sound and short reflected trails', {timeout:15000}, async t=>{
  const host=await startHost(t)
  const a=await join(t,host,'A',{
    ak:['focus','steady','quiet','invalid','quiet','flare','flare'],usp:['focus',null,'drift'],
    awp:['quiet'],blade:['quiet']
  },5)
  const b=await join(t,host,'B',{ak:'quiet',usp:[1,'unknown','drift','flare']},99)
  const shots=[]
  const forged={end:[999,999,999],paths:[[{x:999,y:999,z:999,nx:0,ny:-1,nz:0,surface:'snow'}]]}
  // Compare identical server ticks, including every event between checkpoints.
  // The first connection can have snapshots buffered from before B joined.
  async function next(){
    const remote=await b.read()
    let local=await a.read()
    while(local.time>remote.time)local=await a.read()
    assert.equal(local.time,remote.time)
    assert.deepEqual(local.players[a.id],remote.players[a.id])
    assert.deepEqual(local.events,remote.events)
    for(const event of local.events)if(event.type==='shot'){
      assert.notEqual(event.id,b.id,'The observing client never fired')
      assert.notDeepEqual(event.end,forged.end)
      assert.notDeepEqual(event.paths,forged.paths)
      if(event.id===a.id){
        checkHarborPath(event,local.players[a.id])
        shots.push(event)
      }
    }
    return local
  }
  const first=await next()
  const p=first.players[a.id]
  assert.equal(p.armorTier,5)
  assert.equal(p.armor,80)
  assert.equal(first.players[b.id].armorTier,3)
  assert.equal(first.players[b.id].armor,50)
  assert.deepEqual(p.mods,{ak:['focus','steady','quiet','flare'],usp:['focus','drift']})
  assert.deepEqual(first.players[b.id].mods??{},{})

  // The next input on B's socket marks when the server has processed the
  // unsolicited event. A is still idle, so no shot should be attributed to A.
  b.send({type:'shot',id:a.id,weapon:'ak',...forged})
  b.send({type:'input',life:first.players[b.id].life,pitch:.25})
  let observed=await next()
  while(observed.players[b.id].pitch!==.25)observed=await next()
  assert.equal(shots.length,0)

  // Resend the same input each snapshot, as a real client does. Judge hold
  // duration using game time, not wall-clock sleeps or one-shot packets.
  async function input(slot,single,fire,press,done) {
    for(;;){
      // Keep this contact on the level apron in front of the B1 ramp.
      a.send({type:'input',life:p.life,slot,single,fire,press,pitch:-.28,...forged})
      const frame=await next()
      const current=frame.players[a.id]
      assert.equal(current.life,p.life)
      assert.ok(first.time-frame.time<5,'Expected state not reached within five simulated seconds')
      if(current.slot===slot&&done(current,frame.time))return current
    }
  }
  const auto=await input(0,false,true,1,()=>shots.length>=3)
  assert.equal(auto.single,false)
  assert.ok(auto.recoilY>0)
  await input(0,true,false,1,q=>q.single&&!q.cooldown)
  assert.ok(shots.every(e=>e.weapon==='ak'&&e.quiet===true&&e.unitDamage===40))

  async function checkSingle(slot,requestSingle,press,weapon,quiet) {
    const before=shots.length
    let firstShot
    const held=await input(slot,requestSingle,true,press,(q,time)=>{
      if(shots.length>before)firstShot??=time
      return firstShot-time>.42
    })
    assert.equal(held.single,true)
    assert.equal(shots.length,before+1,'One continuous press should emit exactly one shot')
    assert.equal(shots[before].weapon,weapon)
    assert.equal(shots[before].quiet,quiet)
    await input(slot,requestSingle,false,press,q=>!q.held)
    const again=await input(slot,requestSingle,true,press+1,()=>shots.length>before+1)
    assert.equal(again.ammo[slot],held.ammo[slot]-1)
    assert.equal(shots.at(-1).quiet,quiet)
  }
  await checkSingle(0,true,2,'ak',true)
  await input(1,false,false,3,q=>!q.swap&&!q.cooldown)
  await checkSingle(1,false,4,'usp',false)
  assert.equal(shots.at(-1).unitDamage,31)
  a.send({type:'gear',armorTier:1,armor:1000,speed:3})
  const pending=await input(1,false,false,5,q=>q.next?.armorTier===1)
  assert.equal(pending.armorTier,5)
  assert.equal(pending.next.armor,undefined)
  assert.equal(pending.next.speed,undefined)
})
