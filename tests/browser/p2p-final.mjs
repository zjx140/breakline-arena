import {runPeers} from './p2p-harness.mjs'
import assert from 'node:assert/strict'
function probe(){
  window.place=()=>{
    const m=roomLink.room.sim
    for(const p of m.players){
      if(p.bot){p.hp=0;p.spawnIn=3;continue}
      Object.assign(p,{y:0,vy:0,hp:100,armor:50,slot:0,cooldown:0,grounded:true,life:p.life+1,shield:0,
        press:0,held:false,heat:0,swap:0,reload:0,aim:false,blind:0,recoilX:0,recoilY:0})
      p.ammo[0]=30
    }
    m.inputs={}
    Object.assign(m.players[0],{x:8.4,z:7,yaw:0,pitch:-.1})
    Object.assign(m.players[5],{x:8.4,z:3.64,yaw:Math.PI,pitch:0})
    m.score=[1600,15]
    m.time=21
    return m.tickNumber
  }
  window.lastShot=()=>{
    window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),{capture:true})
    const link=roomLink,forward=link.deliver.bind(link)
    link.deliver=(id,data)=>{
      // A process crash in the middle of broadcasting the decisive hit.
      if(JSON.parse(data).finished&&link.room.members.get(id).id!==1)return
      forward(id,data)
    }
    pressButton(1)
    sendInput()
  }
}
await runPeers(4,async({pages,all,summary,wait,state})=>{
 const [a,b,c,d]=pages
 await a.evaluate(()=>window.endRound([2550,2750]))
 await all(p=>wait(p,()=>window.peerStatus().round===2))
 const start=await a.evaluate(()=>window.place())
 await all(p=>wait(p,t=>window.peerStatus().tick>t+12,start))
 await summary('prior')
 await a.evaluate(()=>window.lastShot())
 await wait(c,()=>!!window.peerStatus().records?.results?.[0]?.total)
 await a.close()
 await all(p=>p.waitForSelector('#overlay[data-outcome]'))
 const logs=await all(state)
 const compact=logs.map(s=>({term:s.term,ref:s.referee,playing:s.playing,waiting:s.waiting,live:s.score,
   final:s.records.results[0].total?.score,rounds:s.records.results[0].rounds.length,balance:s.records.balance,history:s.history.length}))
 console.log('End state',JSON.stringify(compact))
 for(const s of logs){
   assert.ok(s.released)
   const r=s.records.results[0]
   assert.deepEqual(r.total.score,[1600,0])
   assert.deepEqual(r.total.players,logs[1].records.results[0].total.players)
   assert.deepEqual(r.rounds[1].players,logs[1].records.results[0].rounds[1].players)
   assert.ok(!r.total.players[0].standIn&&r.total.players[0].damage>0)
   assert.deepEqual(r.total.wins,[1,1])
   assert.equal(s.records.balance,r.total.team===0?17450:16050)
   assert.deepEqual(s.records.entries.map(e=>e.kind),['income','income','entry','welcome'])
   assert.equal(s.history.length,1)
 }
},{probe,viewport:{width:480,height:300}})
