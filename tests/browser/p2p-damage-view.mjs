import assert from 'node:assert/strict'
import {runPeers} from './p2p-harness.mjs'
import {RESPAWN,STEP} from '../../src/rules.js'

// Exercise the real HUD and Three.js camera. The probe only controls who
// fires and when, and records the per-frame output of the production client.
function inspect(){
  const log=window.impactLog={bursts:[],views:[],spectator:0,bad:[],first:null}
  window.stage=()=>{
    const m=roomLink.room.sim
    m.inputs={}
    for(const p of m.players){
      if(p.bot){p.hp=0;p.spawnIn=60;continue}
      Object.assign(p,{life:p.life+1,hp:100,armor:0,shield:45,fall:null,spawnIn:0,
        x:8.4,y:0,z:4.6,yaw:0,pitch:0,blind:0,held:false,climbing:0,grounded:true,
        aim:false,vy:0,press:0,moving:0,recoilX:0,recoilY:0,reload:0,slot:0})
    }
    m.players[5].shield=0
    Object.assign(m.players[0],{z:-7.6,yaw:Math.PI})
    Object.assign(m.players[1],{x:16,yaw:Math.PI/2})
    Object.assign(m.players[2],{z:10.6})
    Object.assign(m.players[6],{x:11,z:8.5})
    const tick=m.tick
    let pending
    window.fireAtVictim=kind=>{pending=kind}
    m.tick=function(...args){
      tick.apply(this,args)
      if(!pending)return
      const hit=(id,damage)=>this.applyHits(this.players[id],'ak',new Map([[this.players[5],{core:damage}]]))
      if(pending==='cross'){hit(0,8);hit(1,8);hit(2,8)}
      if(pending==='refresh')hit(1,6)
      if(pending==='fatal'){hit(0,6);hit(1,150)}
      pending=null
    }
    return m.players[5].life
  }
  window.watchImpact=(life,hz)=>{
    const draw=view.draw
    view.draw=function(world,p,...args){
      const result=draw.call(this,world,p,...args)
      const v=world.players[5],camera=this.camera,own=myId===5,term=roomLink.term
      if(v.life<life)return result
      if(v.hp<=0&&v.life===life){
        const k=v.fall?.killer
        log.killed??=v.fall?.tick
        if(k?.id!==1||k.seat!==world.players[1].seat||k.life!==world.players[1].life)log.bad.push('wrong finisher')
        if(own){
          const elapsed=RESPAWN-v.spawnIn
          const {x,y,z}=world.players[1]
          const center=camera.position.clone().set(x,y+1.1,z).project(camera)
          const visible=this.actors[1].a.visible
          if(!this.killCamera||!visible)log.bad.push('missing killer')
          if(elapsed>.67&&Math.hypot(center.x,center.y)>.00001)log.bad.push('off centre')
          log.views.push([term,elapsed,camera.position.x,center.x,center.y])
        }else{
          log.spectator++
          if(this.killCamera||Math.abs(camera.position.x-p.x)>.000001||Math.abs(camera.position.z-p.z)>.000001)
            log.bad.push('another player lost control')
        }
      }
      queueMicrotask(()=>{
        const arrows=Array.from(document.querySelectorAll('#damage .incoming:not([hidden])'),n=>
          Math.round(parseFloat(n.style.getPropertyValue('--a'))*180/Math.PI+360)%360).sort((a,b)=>a-b)
        if(arrows.length){
          if(!(Number($('damage').style.opacity)>0))log.bad.push('invisible arc')
          if(!own||!v.hp||v.life!==life)log.bad.push('unrelated damage indicator')
          log.bursts.push(arrows)
        }
        if(own&&!v.hp&&v.life===life&&(!$('respawn').innerText.includes(world.players[1].name)||$('respawn').hidden))
          log.bad.push('missing killer name')
        if(v.life>life&&!log.first){
          log.first=[v.spawnTick,v.life,v.x,v.y,v.z]
          if(this.killCamera||!$('respawn').hidden)log.bad.push('camera carried into new life')
          if(own&&(Math.abs(camera.position.x-p.x)>1e-6||Math.abs(camera.position.z-p.z)>1e-6))log.bad.push('wrong respawn')
        }
      })
      return result
    }
    window.paceGame(hz)
    window.turnToLeft=()=>{yaw=Math.PI/2}
  }
}

await runPeers(5,async({pages,all,wait,pause,errors,summary})=>{
  const [host,victim]=pages
  const life=await host.evaluate(()=>window.stage())
  await all(p=>wait(p,()=>window.peerStatus().players[5][6]===100&&window.peerStatus().playing))
  await all((p,i)=>p.evaluate(([life,hz])=>window.watchImpact(life,hz),[life,[30,60,120,24,90][i]]))
  await pause(350)
  await host.evaluate(()=>window.fireAtVictim('cross'))
  await wait(victim,()=>window.impactLog.bursts.some(a=>a.join()==='0,90,180'))
  await victim.evaluate(()=>window.turnToLeft())
  await wait(victim,()=>window.impactLog.bursts.some(a=>a.join()==='90,180,270'))
  await pause(250)
  await host.evaluate(()=>window.fireAtVictim('refresh'))
  await wait(victim,()=>window.impactLog.bursts.some(a=>a.join()==='180'))
  await wait(victim,()=>!document.querySelector('#damage.hurt'))
  await host.evaluate(()=>window.fireAtVictim('fatal'))
  await all(p=>wait(p,()=>window.peerStatus().players[5][6]===0))
  await wait(victim,()=>window.impactLog.views.some(row=>row[1]>.42))
  const fallen=await summary('fatal hit')
  await host.close()
  await all(p=>wait(p,()=>window.peerStatus().term===2&&window.peerStatus().playing))
  const resumed=await summary('restored camera')
  // Main uses join order, the account branch publishes the two reserves.
  const elected=fallen[0].standbys?.[0]??fallen[1].id
  assert.ok(resumed.every(p=>p.game===fallen[0].game&&p.players[5][6]===0&&p.referee===elected))
  await all(p=>wait(p,()=>!!window.impactLog.first))
  const records=await all(p=>p.evaluate(()=>window.impactLog))
  const {views,first}=records[0]
  assert.ok(views.some(r=>r[0]===1&&r[2]>8.4&&r[2]<10.2))
  assert.ok(views.some(r=>r[0]===2&&r[1]>1.32&&r[2]>12))
  for(const [i,r] of records.entries()){
    assert.deepEqual(r.bad,[])
    assert.deepEqual(r.first,first)
    assert.equal(r.first[0]-r.killed,RESPAWN/STEP)
    if(i){assert.ok(r.spectator>0);assert.deepEqual(r.bursts,[])}
  }
  assert.equal(first[1],life+1)
  assert.deepEqual(errors,[])
  console.log('PASS 5 peers, 3 incoming directions, new yaw, independent decay, fatal hit by a different player, mid-shot handover and respawn',views.length)
},{accounts:true,probe:inspect,viewport:{width:780,height:462}})
