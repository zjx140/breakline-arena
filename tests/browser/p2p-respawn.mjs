import {runPeers} from './p2p-harness.mjs'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {STEP,RESPAWN} from '../../src/rules.js'
import {getMap} from '../../src/maps.js'
import {respawnAreas} from '../../src/respawn.js'

function probe(){
  const proto=RoomLink.prototype,accept=proto.frame
  window.revived={wire:{},screen:{},bad:[]}
  proto.frame=function(packet){
    const p=packet.players[5],log=window.revived
    if(p.hp>0&&p.spawnTick&&packet.tick-p.spawnTick<3){
      log.wire[p.life]??={tick:p.spawnTick,life:p.life,term:this.term,place:[p.x,p.y,p.z],team:p.team,
        yaw:p.yaw,hp:p.hp,armor:p.armor,shield:p.shield,ammo:p.ammo[0]}
    }
    accept.call(this,packet)
  }
  window.watchLife=()=>{
    const draw=view.draw
    view.draw=function(world,...args){
      const vision=draw.call(this,world,...args)
      const log=window.revived,p=world.players[5]
      if(p.hp>0&&log.wire[p.life]&&!log.screen[p.life]){
        const model=view.actors[p.id].a
        const xyz=myId===p.id?this.camera.position:model.position
        const place=[xyz.x,xyz.y-(myId===p.id?1.58:0),xyz.z]
        if(place.some((v,i)=>Math.abs(v-log.wire[p.life].place[i])>.001))log.bad.push([p.life,place])
        log.screen[p.life]={place,tick:world.tick}
      }
      return vision
    }
  }
  window.fireLine=()=>{
    const m=roomLink.room.sim
    for(const p of m.players){
      if(p.bot){p.hp=0;p.spawnIn=15;continue}
      Object.assign(p,{y:0,vy:0,shield:20,grounded:true,hp:100,climbing:0,held:false,press:0,
        heat:0,reload:0,slot:0,swap:0,cooldown:0,blind:0,fall:null,recoilX:0,recoilY:0})
      p.ammo[0]=30
    }
    const shooter=m.players[1],victim=m.players[5]
    Object.assign(shooter,{x:0,z:22.1,yaw:0,pitch:-.09,life:shooter.life+1})
    Object.assign(victim,{x:0,z:18.85,hp:1,armor:0,shield:0})
    m.inputs={}
    return {tick:m.tickNumber,life:victim.life,origin:victim.spawnOrigin}
  }
  window.deathStep=()=>state?.players[5].fall?.tick
}

for(const id of ['harbor','mall']){
  const beforeJoin=async(p,i)=>{
    if(i)return
    await p.click('#chooseMap')
    await p.click('[data-action=map-'+id+']')
    await p.click('[data-action=choose]')
  }
  await runPeers(4,async({pages,all,wait,summary,errors})=>{
    const [owner,victim,shooter]=pages
    let host=owner
    const initial=await summary('start'),game=initial[0].game
    const areas=respawnAreas(getMap(id)).flat()
    const results=[]
    await all(p=>p.evaluate(()=>window.watchLife()))
    for(let j=0;j<4;j++){
      const prepared=await host.evaluate(()=>window.fireLine())
      await all(p=>wait(p,n=>window.peerStatus().tick>=n+7,prepared.tick))
      await shooter.mouse.down()
      await shooter.mouse.up()
      await all(p=>wait(p,()=>!!window.deathStep()))
      const killed=await victim.evaluate(()=>window.deathStep())
      if(j===1){
        const successor=await owner.evaluate(()=>window.peerStatus().standbys[0])
        await owner.evaluate(()=>window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),{capture:true}))
        await owner.close()
        await all(p=>wait(p,()=>window.peerStatus().term===2&&window.peerStatus().playing))
        host=pages[initial.findIndex(peer=>peer.id===successor)]
        assert.ok(host,'the elected player must belong to this room')
        assert.ok(await host.evaluate(()=>window.peerStatus().owns))
      }
      const life=prepared.life+1
      await all(p=>wait(p,n=>!!window.revived.screen[n],life))
      const logs=await all(p=>p.evaluate(n=>({wire:window.revived.wire[n],bad:window.revived.bad}),life))
      const first=logs[0].wire
      for(const log of logs){
        assert.deepEqual(log.wire,first)
        assert.deepEqual(log.bad,[])
      }
      const [x,y,z]=first.place
      assert.ok(areas.some(q=>q.x===x&&q.y===y&&q.z===z))
      assert.equal(first.tick-killed,RESPAWN/STEP)
      assert.equal(first.team,1)
      assert.equal(first.hp,100)
      assert.equal(first.armor,50)
      assert.equal(first.ammo,30)
      assert.ok(first.shield>=2-2*STEP)
      const prev=prepared.origin
      assert.ok(Math.hypot(x-prev.x,y-prev.y,z-prev.z)>=4)
      const states=await summary('life '+life)
      assert.ok(states.every(s=>s.game===game&&s.wallet===13000&&s.records===null))
      results.push({...first,views:logs.length,elapsed:first.tick-killed})
      if(id==='mall')await victim.screenshot({path:'.qa/revive-floor-'+j+'.jpg',quality:88})
    }
    assert.deepEqual(errors,[])
    await writeFile('.qa/revive-'+id+'.json',JSON.stringify(results,null,2))
    console.log('map-test',id,'observer, teammate and first-person checks passed',JSON.stringify(results.map(s=>s.place)))
  },{probe,beforeJoin,viewport:{width:800,height:480}})
}
