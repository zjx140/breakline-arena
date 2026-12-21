import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {once,on} from 'node:events'
import {WebSocket} from 'ws'
import {maps} from '../src/maps.js'

async function start(t){
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(resolve=>probe.close(resolve))
  const child=spawn(process.execPath,['tests/fixture-host.mjs'],{cwd:new URL('../',import.meta.url),windowsHide:true,
    stdio:['ignore','pipe','inherit'],env:{...process.env,PORT:String(port)}})
  const stopped=once(child,'exit')
  t.after(async()=>{child.kill();await stopped})
  await Promise.race([once(child.stdout,'data'),stopped.then(()=>assert.fail('Room did not start'))])
  return '127.0.0.1:'+port
}

async function connect(host,room,mapId,n,signal){
  const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
  const messages=on(ws,'message',{signal,close:['close']})
  await once(ws,'open')
  const send=msg=>ws.send(JSON.stringify(msg))
  const receive=async()=>{
    const {done,value}=await messages.next()
    assert.ok(!done,'Unexpected disconnect')
    return value[0].toString()
  }
  send({type:'join',room,mapId,name:'Peer-'+n,primary:n===2?'nova':'ak',roundCount:n===0?3:1})
  const ready=JSON.parse(await receive())
  assert.equal(ready.type,'ready')
  assert.equal(ready.mapId,mapId)
  assert.equal(ready.roundCount,3)
  return {ws,send,receive,id:ready.id,close(){messages.return();ws.terminate()}}
}

test('all maps, ten simultaneous WebSocket seats, delayed receiver, synchronized volleys, drops and bot handoff',
  {timeout:75000},async t=>{
    const host=await start(t)
    for(const [index,map] of maps.entries()){
      const code='TEN'+index
      const peers=[]
      try{
        peers.push(await connect(host,code,map.id,0,t.signal))
        for(let i=1;i<10;i++)peers.push(await connect(host,code,map.id,i,t.signal))
        peers.sort((a,b)=>a.id-b.id)
        assert.deepEqual(peers.map(p=>p.id),Array.from({length:10},(_,i)=>i))
        // Align at the first complete frame after the latest subscription.
        // Then compare the entire wire payload at every broadcast.
        let s,checked=0,bytes=0,largest=0,priorTick=0
        const first=await Promise.all(peers.map(async p=>JSON.parse(await p.receive())))
        const from=Math.max(...first.map(f=>f.frame))+1
        const next=async()=>{
          const frames=await Promise.all(peers.map(async p=>{
            let raw=await p.receive(),f=JSON.parse(raw)
            while(!f.frame||f.frame<from){raw=await p.receive();f=JSON.parse(raw)}
            return {raw,f}
          }))
          const [{raw,f}]=frames
          for(const r of frames.slice(1))assert.ok(r.raw===raw,map.id+' mismatch at frame '+f.frame+' / '+r.f.frame)
          if(priorTick)assert.equal(f.tick,priorTick+2)
          priorTick=f.tick
          checked++
          bytes+=Buffer.byteLength(raw)
          largest=Math.max(largest,Buffer.byteLength(raw))
          s=f
        }
        const until=async pred=>{
          const start=s.tick
          do{
            await next()
            assert.ok(s.tick-start<140,map.id+' took too long at '+s.tick)
          }while(!pred(s))
        }
        const input=(peer,values)=>{
          const p=s.players[peer.id]
          peer.send({type:'input',life:p.life,version:p.inventoryVersion,round:s.round,yaw:p.yaw,
            pitch:-.42,slot:p.slot,press:p.press,...values})
        }
        await next()
        const original=s
        assert.equal(s.players.filter(p=>!p.bot).length,10)
        const initialLoot=map.floors?12+4*map.floors.length:18
        assert.equal(s.loot.length,initialLoot)
        assert.ok(s.stations.length)
        assert.equal(s.roundCount,3)
        const slow=peers.at(-1)
        slow.ws.pause()
        for(const p of peers)input(p,{slot:0,x:.35,z:p.id<5?-.6:.6,press:1,single:true,fire:true})
        // Buffer some real TCP traffic while the other nine clients move.
        await new Promise(resolve=>setTimeout(resolve,165))
        slow.ws.resume()
        const shots=[]
        await until(f=>{
          shots.push(...f.events.filter(e=>e.type==='shot'))
          return shots.length>=10
        })
        assert.equal(shots.length,10)
        assert.equal(new Set(shots.map(e=>e.seq)).size,10)
        for(const p of s.players){
          const shot=shots.find(e=>e.id===p.id)
          assert.ok(shot&&shot.origin.every(Number.isFinite))
          assert.equal(shot.paths.length,p.primary==='nova'?9:1)
          assert.ok(shot.tick<=s.tick)
          assert.notDeepEqual([p.x,p.z],[original.players[p.id].x,original.players[p.id].z])
        }
        for(const p of peers)input(p,{slot:3})
        await until(f=>f.players.every(p=>p.slot===3&&!p.swap&&!p.cooldown))
        for(const p of peers)input(p,{slot:3,press:2,fire:true})
        const pulses=new Map(),blasts=new Set()
        await until(f=>{
          for(const p of f.pulses){
            assert.equal(p.kind,'orb')
            if(pulses.has(p.id))assert.ok(p.age>pulses.get(p.id).age)
            pulses.set(p.id,p)
          }
          for(const b of f.explosions){
            assert.equal(b.kind,'orb')
            assert.deepEqual([b.x,b.y,b.z],pulses.get(b.id)?.end)
            blasts.add(b.id)
          }
          return blasts.size===10
        })
        assert.equal(pulses.size,10)
        assert.ok(s.players.every(p=>p.inventoryVersion===1&&p.ammo[3]===0))
        const actor=peers[0]
        const itemAction=(action,target,round=s.round)=>{
          const p=s.players[actor.id]
          actor.send({type:'interact',action,target,round,life:p.life,slot:p.slot,version:p.inventoryVersion})
        }
        itemAction('drop',undefined,s.round+1)
        await next()
        assert.equal(s.loot.length,initialLoot)
        itemAction('drop')
        await until(f=>f.loot.length===initialLoot+1)
        const drop=s.loot.find(i=>i.source==='drop')
        assert.equal(drop.droppedBy,0)
        itemAction('take',drop.id)
        await until(f=>f.loot.length===initialLoot)
        assert.equal(s.players[0].primary,drop.weapon)
        const old=s.players[9].seat
        peers.pop().close()
        await until(f=>f.players[9].bot)
        const fresh=await connect(host,code,map.id,10,t.signal)
        try{
          const frame=JSON.parse(await fresh.receive())
          assert.equal(fresh.id,9)
          assert.equal(frame.players[9].bot,false)
          assert.ok(frame.players[9].seat>old)
          assert.ok(frame.events.every(e=>e.id!==9),'No actions credited to a recycled slot')
          assert.deepEqual(frame.loot,s.loot)
        }finally{fresh.close()}
        t.diagnostic(map.id+' • '+checked+' complete frames × 10 clients, '+Math.round(bytes/checked)+' B average, '+largest+' B max')
      }finally{for(const p of peers)p.close()}
    }
  })
