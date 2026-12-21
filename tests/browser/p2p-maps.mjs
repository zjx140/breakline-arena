import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {runPeers} from './p2p-harness.mjs'
import {maps} from '../../src/maps.js'
import {pointOn,runAt} from '../../src/ascents.js'
import {previewThrow,flightPosition} from '../../src/utility.js'

// Only the starting pose and the pickup location are arranged here. Use
// real keyboard/mouse input, RTC data channels, renderer and physics.
function probe(){
  const proto=RoomLink.prototype,receive=proto.frame
  window.observe=()=>{
    window.record={flights:[],events:[],screen:[],blasts:[],poses:[],hints:[]}
    if(view.watched)return
    view.watched=true
    const draw=view.draw
    view.draw=function(world,...args){
      const result=draw.call(this,world,...args)
      const b=world.projectiles[0],log=window.record
      if(b)log.screen.push([b.age,b.x,b.y,b.z])
      for(const e of world.explosions)if(!log.blasts.includes(e.id))log.blasts.push(e.id)
      if(myId===5)queueMicrotask(()=>{
        const hint=$('routeHint')
        if(!hint.hidden&&!log.hints.includes(hint.textContent))log.hints.push(hint.textContent)
      })
      return result
    }
  }
  proto.frame=function(packet){
    const log=window.record
    if(log){
      const p=packet.players[5]
      log.poses.push([packet.tick,p.life,p.x,p.y,p.z])
      if(packet.projectiles.length)log.flights.push([packet.tick,packet.projectiles])
      for(const e of packet.events)if(e.id===5&&['throw','bounce','effect'].includes(e.type)){
        log.events.push(e)
        if(e.type==='effect')log.end=e
      }
    }
    receive.call(this,packet)
  }
  window.stage=({x,z,yaw,pitch,kind})=>{
    const m=roomLink.room.sim,p=m.players[5]
    m.inputs={}
    m.clouds=[];m.explosions=[]
    for(const q of m.players){
      q.blind=0;q.shield=30
      if(q.bot){q.hp=0;q.spawnIn=3}
    }
    Object.assign(p,{x,z,y:0,vy:0,yaw,pitch,grounded:true,life:p.life+1,hp:100,
      slot:0,climbing:0,swap:0,held:false,press:0,cooldown:0,queuedThrow:false,reload:0,aim:false,
      recoilX:0,recoilY:0,heat:0,fall:null})
    if(kind){
      const item=m.loot.find(q=>q.weapon===kind)
      Object.assign(item,{x,z,y:0})
      m.interact(5,{action:'take',slot:0,target:item.id,life:p.life,version:p.inventoryVersion})
      if(p.slot!==(kind==='smoke'?4:5))throw Error('No utility charge')
    }
    return p.life
  }
  window.participant=()=>({map:state.mapId,y:state.players[5].y,life:state.players[5].life,
    ready:!state.players[5].swap,held:displayedThrow?.mode})
  window.guideData=()=>{
    const g=view.effects.guide
    return {vertices:Array.from(g.positions.array.slice(0,g.line.geometry.drawRange.count*3)),
      end:g.marker.position.toArray(),contacts:g.dots.filter(t=>t.visible).map(t=>t.position.toArray())}
  }
}

const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)
const coords=p=>[p.x,p.y,p.z]
function plan(level,a,kind){
  const yaw=Math.atan2(-a.dx,-a.dz)
  const origin={...pointOn(a,a.steps?-.45:-1.7),y:0,yaw}
  const mode=a.steps?'near':a.material==='stone'?'mid':'far'
  const pitches=a.steps?Array.from({length:60},(_,i)=>i-38):[mode==='mid'?-36:-46]
  for(const angle of pitches){
    const pitch=angle*Math.PI/180
    const path=previewThrow(level,origin,kind,{mode,yaw,pitch})
    if(a.steps&&!path.contacts.some(e=>a.dx*e.nx+a.dz*e.nz<-.999&&runAt(a,e.x,e.z)>.1))continue
    return {origin:{...origin,pitch,kind},mode,path}
  }
  throw Error('No throw into riser')
}

const requested=process.argv.slice(2)
for(const level of maps.filter(m=>m.ramps.length)){
  if(requested.length&&!requested.includes(level.id))continue
  const results=[]
  const beforeJoin=async(p,i)=>{
    if(i!==0)return
    await p.click('#chooseMap')
    await p.click('[data-action=map-'+level.id+']')
    await p.click('[data-action=choose]')
  }
  await runPeers(3,async({pages,all,wait,pause,summary,errors})=>{
    const [owner,thrower]=pages
    await summary(level.id)
    assert.ok((await all(p=>p.evaluate(()=>window.links()))).flat().every(l=>l.state==='open'&&l.protocol==='udp'))
    assert.deepEqual(await all(p=>p.getAttribute('#game','data-map')),Array(3).fill(level.id))
    const stage=async opts=>{
      const life=await owner.evaluate(o=>window.stage(o),opts)
      await all(p=>wait(p,n=>window.participant().life===n&&window.participant().ready,life))
      await all(p=>p.evaluate(()=>window.observe()))
    }
    for(const a of [level.ascents.find(a=>a.steps),level.ramps[0]]){
      const yaw=Math.atan2(-a.dx,-a.dz)
      await stage({...pointOn(a,-1),yaw,pitch:0})
      await thrower.keyboard.down('KeyW')
      await wait(thrower,h=>window.participant().y>=h-.001,a.h)
      await thrower.keyboard.up('KeyW')
      await pause(150)
      const seen=await all(p=>p.evaluate(()=>window.record))
      assert.ok(seen[1].hints.includes(a.steps?'阶梯':'斜坡'),JSON.stringify(seen[1].hints))
      const frames=seen.map(s=>new Map(s.poses.map(p=>[p[0],p])))
      let checked=0
      for(const [tick,p] of frames[0]){
        if(!(p[3]>0&&p[3]<a.h))continue
        for(const m of frames.slice(1))assert.deepEqual(m.get(tick),p)
        checked++
      }
      assert.ok(checked>=15)
      await thrower.screenshot({path:'.qa/map-climbed-'+level.id+'-'+a.kind+'.jpg',quality:88})
      for(const kind of ['smoke','flash']){
        const {origin,mode,path}=plan(level,a,kind)
        await stage(origin)
        if(mode!=='near')await thrower.mouse.down({button:'left'})
        if(mode!=='far')await thrower.mouse.down({button:'right'})
        await wait(thrower,m=>window.participant().held===m,mode)
        const guide=await thrower.evaluate(()=>window.guideData())
        const preview=path.points.flatMap(coords)
        assert.equal(guide.vertices.length,preview.length)
        assert.ok(guide.vertices.every((n,i)=>Math.abs(n-preview[i])<.00001))
        assert.ok(guide.end.every((n,i)=>Math.abs(n-coords(path.end)[i])<.000001))
        if(kind==='smoke')await thrower.screenshot({path:'.qa/map-aim-'+level.id+'-'+a.kind+'.jpg',quality:89})
        if(mode!=='near')await thrower.mouse.up({button:'left'})
        if(mode!=='far')await thrower.mouse.up({button:'right'})
        await all(p=>wait(p,()=>window.record.end&&window.record.blasts.includes(window.record.end.projectile)))
        const logs=await all(p=>p.evaluate(()=>window.record))
        for(const l of logs){
          assert.deepEqual(l.events,logs[0].events)
          assert.deepEqual(l.flights,logs[0].flights)
          assert.equal(l.events.filter(e=>e.type==='bounce').length,path.contacts.length)
          assert.equal(l.events.filter(e=>e.type==='effect').length,1)
          assert.ok(distance(l.end,path.end)<1e-6)
          assert.ok(l.screen.length>9)
        }
        const errors=logs.flatMap(l=>l.screen.map(([age,x,y,z])=>distance({x,y,z},flightPosition(path.points,age))))
        const maxError=Math.max(...errors)
        assert.ok(maxError<1e-5,'remote path error '+maxError)
        let up=0,down=0
        if(a.steps)assert.ok(logs[0].events.some(e=>e.type==='bounce'&&e.nx*a.dx+e.nz*a.dz<-.999))
        else{
          const samples=new Map()
          for(const [,balls] of logs[0].flights)for(const q of balls[0].trail)samples.set(q.age,q)
          const points=[...samples.values()].sort((a,b)=>a.age-b.age)
          for(let i=1;i<points.length;i++){
            if(!points[i].rolling||points[i].age<=points[i-1].age)continue
            const u=q=>runAt(a,q.x,q.z)
            if(u(points[i])<.2||u(points[i])>a.length)continue
            const delta=u(points[i])-u(points[i-1])
            if(delta>.0004)up++
            if(delta<-.0004)down++
          }
          assert.ok(up&&down,'no gravity reversal on slope')
        }
        const row={map:level.id,structure:a.kind,kind,mode,checked,frames:logs[0].flights.length,
          samples:logs.map(l=>l.screen.length),hits:path.contacts.length,maxError,up,down,end:coords(path.end)}
        console.log('map-test',JSON.stringify(row))
        results.push({...row,profile:{length:a.length,height:a.h,steps:a.steps},
          points:path.points.map(q=>[q.age,runAt(a,q.x,q.z),q.y,Number(!!q.rolling)]),
          contacts:logs[0].events.filter(e=>e.type==='bounce').map(e=>[e.age,runAt(a,e.x,e.z),e.y,e.nx*a.dx+e.nz*a.dz,e.ny])})
      }
    }
    assert.deepEqual(errors,[])
    await writeFile('.qa/p2p-map-'+level.id+'.json',JSON.stringify(results,null,2))
  },{probe,beforeJoin,viewport:{width:880,height:510}})
}
