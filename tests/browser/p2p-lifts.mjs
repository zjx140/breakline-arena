import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {maps} from '../../src/maps.js'
import {FLOOR} from '../../src/lifts.js'
import {runPeers} from './p2p-harness.mjs'

// Stage two unopposed passengers in separate lobbies. All boarding,
// calls, travel, door transitions and alighting go through the game.
function probe(){
  const receive=RoomLink.prototype.frame
  const own=()=>myId===5?1:0
  window.liftTrace={frames:[],samples:0,drift:0}
  RoomLink.prototype.frame=function(packet){
    if(packet.lifts){
      const actors=[1,5].map(i=>packet.players[i]).map(p=>[p.x,p.y,p.z,p.slot,p.ammo[0]])
      window.liftTrace.frames.push({term:this.term,tick:packet.tick,cars:structuredClone(packet.lifts),actors})
    }
    receive.call(this,packet)
  }
  window.placeAt=(id,index,y)=>{
    const m=roomLink.room.sim,s=m.level.shafts[index],p=m.players[id]
    Object.assign(p,{life:p.life+1,x:s.x+s.dx*4.97,y,z:s.z+s.dz*4.97,vy:0,grounded:true,
      yaw:Math.atan2(s.dx,s.dz),pitch:0,recoilX:0,recoilY:0,held:false,press:0,shield:48,
      hp:100,slot:0,heat:0,blind:0,spawnIn:0,swap:0,cooldown:0,reload:0})
    delete m.inputs[p.id]
    return p.life
  }
  window.preparePair=()=>{
    const m=roomLink.room.sim
    for(const p of m.players){
      if(p.bot){p.hp=0;p.spawnIn=48}
      else p.shield=48
    }
    return [window.placeAt(1,0,0),window.placeAt(5,1,0)]
  }
  window.inspect=()=>{
    const draw=view.draw
    view.draw=function(world,player,...args){
      const out=draw.call(this,world,player,...args)
      for(const [id,c] of world.lifts.entries()){
        if(c.phase!=='moving')continue
        const s=view.level.shafts[id],car=view.scene.getObjectByName('cabin-'+String.fromCharCode(65+id))
        let d=Math.abs(car.position.y-c.y)
        if(Math.abs(player.x-s.x)<1.7&&Math.abs(player.z-s.z)<1.7&&player.grounded)
          d=Math.max(d,Math.abs(player.y-c.y))
        const r=window.liftTrace
        r.samples++
        r.drift=Math.max(r.drift,d)
      }
      return out
    }
  }
  window.rider=(i=own())=>{
    if(!state||!me)return null
    const s=view.level.shafts[i],c=state.lifts[i]
    return {c,v:(me.x-s.x)*s.dx+(me.z-s.z)*s.dz,y:me.y,life:me.life,x:me.x,z:me.z,
      ammo:me.ammo[0],slot:me.slot,term:roomLink.term,playing,paused,yaw,keys:[...keys]}
  }
  window.aimAt=(index,n)=>{
    const s=view.level.shafts[index],v=n==='call'?2.31:-1.87,u=n==='call'?1.72:0
    const x=s.x+u*s.dz+v*s.dx,z=s.z-u*s.dx+v*s.dz
    const dy=n==='call'?1.26:1.47+(n-(view.level.floors.length-1)/2)*.36
    yaw=Math.atan2(me.x-x,me.z-z)
    pitch=Math.atan2(dy-1.58,Math.hypot(me.x-x,me.z-z))
  }
  window.forward=i=>{
    const s=view.level.shafts[i]
    yaw=Math.atan2(s.dx,s.dz);pitch=0
  }
}

const ids=process.argv.slice(2)
for(const level of maps.filter(l=>l.floors&&(!ids.length||ids.includes(l.id)))){
  const last=level.floors.length-1
  const beforeJoin=async(p,i)=>{
    if(i)return
    await p.click('#chooseMap')
    assert.equal(await p.locator('.map-card').count(),15)
    await p.click('[data-action=map-'+level.id+']')
    await p.click('[data-action=floor-'+last+']')
    await p.click('[data-action=choose]')
  }
  await runPeers(3,async({pages,all,wait,summary,pause,errors})=>{
    const [owner,b,a]=pages
    const move=async(p,i,key,v,forward)=>{
      await p.evaluate(i=>window.forward(i),i)
      await p.keyboard.down(key)
      try{await p.waitForFunction(({i,v,forward})=>{
        const r=window.rider(i)
        return r&&(forward?r.v<v:r.v>v)
      },{i,v,forward},{timeout:4700})}catch(e){
        console.log('Blocked',i,key,JSON.stringify(await p.evaluate(i=>window.rider(i),i)))
        throw e
      }finally{await p.keyboard.up(key)}
    }
    await summary(level.id)
    const ids=await owner.evaluate(()=>window.preparePair())
    await Promise.all([a,b].map(async(p,i)=>{
      await wait(p,life=>window.rider()?.life===life,ids[i])
      await p.evaluate(()=>window.inspect())
      assert.equal(await p.getAttribute('#game','data-map'),level.id)
      await move(p,i,'KeyW',3.77,true)
      await p.waitForSelector('#liftKeys button:visible')
    }))
    const useButton=async(p,i,n)=>{
      await p.evaluate(([i,n])=>window.aimAt(i,n),[i,n])
      await p.mouse.down()
      await p.mouse.up()
    }
    await a.screenshot({path:'.qa/lift-lobby-'+level.id+'.jpg',quality:92})
    await Promise.all([useButton(a,0,'call'),b.keyboard.press('e')])
    await Promise.all([a,b].map(async(p,i)=>{
      await wait(p,()=>window.rider()?.c.at===0&&window.rider()?.c.door===1)
      await move(p,i,'KeyW',.3,true)
      await wait(p,f=>document.querySelectorAll('#liftKeys button').length===f,level.floors.length)
      assert.equal((await p.evaluate(()=>window.rider())).ammo,30)
    }))
    await a.screenshot({path:'.qa/lift-inside-'+level.id+'.jpg',quality:92})
    await Promise.all([useButton(a,0,last),b.keyboard.press('2')])
    await a.evaluate(()=>window.forward(0))
    await all(p=>wait(p,()=>window.rider(0)?.c.phase==='moving'&&window.rider(1)?.c.phase==='moving'))
    const transfer=['mall','hotel'].includes(level.id)
    const successor=await owner.evaluate(()=>window.peerStatus().standbys[0])
    if(transfer){
      await owner.evaluate(()=>window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),{capture:true}))
      await owner.close()
      await all(p=>wait(p,()=>window.rider()?.term===2&&window.rider()?.playing))
      const resumed=await summary('in flight')
      assert.ok(resumed.every(v=>v.referee===successor))
    }
    await Promise.all([a,b].map(async(p,i)=>{
      const floor=i===0?last:1
      await wait(p,n=>window.rider()?.c.at===n&&window.rider()?.c.door===1,floor)
      const r=await p.evaluate(()=>window.rider())
      assert.equal(r.slot,0)
      assert.equal(r.ammo,30)
      assert.ok(Math.abs(r.y-floor*FLOOR)<.001)
      await move(p,i,'KeyS',3.55,false)
      await wait(p,n=>document.getElementById('routeHint').textContent.includes((n+1)+'F'),floor)
    }))
    const host=transfer?(successor===5?b:a):owner
    const life=await host.evaluate(()=>window.placeAt(5,0,0))
    await wait(b,life=>window.rider()?.life===life,life)
    await move(b,0,'KeyW',3.77,true)
    await b.keyboard.press('e')
    await all(p=>wait(p,()=>window.rider(0)?.c.to===0&&window.rider(0)?.c.phase==='moving'))
    await all(p=>wait(p,()=>window.rider(0)?.c.at===0&&window.rider(0)?.c.door===1))
    await pause(150)
    const passengers=await Promise.all([a,b].map(p=>p.evaluate(()=>window.liftTrace)))
    const frames=passengers.map(r=>new Map(r.frames.map(f=>[f.term+'/'+f.tick,f])))
    const common=[...frames[0].keys()].filter(key=>frames[1].has(key))
    for(const key of common)assert.deepEqual(frames[0].get(key),frames[1].get(key))
    assert.ok(common.length>120)
    for(const r of passengers){
      assert.ok(r.samples>40)
      assert.ok(r.drift<.001,'car and rider drift '+r.drift)
      for(const [i,f] of r.frames.entries())if(i)assert.ok(f.tick>r.frames[i-1].tick)
    }
    const result={id:level.id,transfer,floors:last+1,shafts:level.shafts.length,frames:common.length,
      samples:passengers.map(r=>r.samples),maxDrift:Math.max(...passengers.map(r=>r.drift))}
    assert.deepEqual(errors,[])
    await writeFile('.qa/indoor-p2p-'+level.id+'.json',JSON.stringify(result,null,2))
    console.log('map-test',JSON.stringify(result))
  },{probe,beforeJoin,viewport:{width:1000,height:620}})
}
