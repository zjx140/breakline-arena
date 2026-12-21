import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {maps as expectedMaps} from '../../src/maps.js'

// Inspect actual Three.js transforms on two independently rendered views.
// One sees slot 1 as a teammate at 120 Hz, the other as an opponent at 30 Hz.
const source=await build({bundle:true,write:false,stdin:{resolveDir:process.cwd(),contents:`
import {View} from './src/view.js'
import {Match,STEP,inputFor} from './src/match.js'
import {RoomFeed} from './src/room-feed.js'
import {RoomTimeline} from './src/lan-sync.js'
import {current} from './src/gear.js'
import {launch} from './src/utility.js'
import {maps} from './src/maps.js'

function client(id){
  const canvas=document.createElement('canvas')
  canvas.id='world'
  document.body.append(canvas)
  const view=new View({quality:0})
  canvas.id='world-'+id
  return {id,view}
}
const fast=client(0),slow=client(5)
function draw(c,time,dt){
  const s=c.clock.sample(time),p=s.players[c.id]
  c.view.draw(s,p,dt,p.yaw,p.pitch)
  return s
}
const coords=p=>[p.x,p.y,p.z]
const eq=(a,b,what)=>{
  if(a.length!==b.length||!a.every((n,i)=>Math.abs(n-b[i])<1e-5)){
    throw Error(what+' '+JSON.stringify({a,b}))
  }
}
window.verify=()=>{
  const metrics=[]
  for(const level of maps){
    const m=new Match(1,level.id,undefined,()=>.3),feed=new RoomFeed()
    for(let n=0;n<10;n++)m.join({name:'Seat '+n})
    const [owner,actor,,,,opponent]=m.players
    const pair=[fast,slow]
    for(const c of pair){
      c.view.setMap(level.id)
      c.view.reset()
      c.clock=new RoomTimeline()
      c.cursor=feed.subscribe(m)
    }
    function publish(ms){
      feed.capture(m)
      for(const c of pair){
        const s=JSON.parse(feed.packet(c.cursor,0))
        if(!c.clock.accept(s,ms))throw Error('Rejected fresh frame')
        for(const e of s.events)if(e.type==='shot')c.view.shot(s.players[e.id],e,e.id===c.id,e.tick*STEP)
      }
    }
    const check=ms=>{
      const a=draw(fast,ms,1/120),b=draw(slow,ms,1/30)
      eq([a.tick],[b.tick],'render tick')
      for(const [c,s] of [[fast,a],[slow,b]]){
        const v=c.view
        for(const p of s.players){
          if(c.id===p.id)continue
          const obj=v.actors[p.id]
          if(!obj.a.visible)throw Error('missing avatar')
          eq(obj.a.position.toArray(),coords(p),'avatar '+p.id)
          eq([obj.a.rotation.y],[p.yaw+p.recoilX],'heading')
        }
        const items=[...s.stations,...s.loot]
        if(v.pickups.items.size!==items.length)throw Error('stale or missing item')
        for(const item of items){
          const key=(item.source??'station')+':'+item.id
          const entry=v.pickups.items.get(key)
          eq(entry.group.position.toArray(),coords(item),'world item '+key)
          if(entry.model)eq(entry.model.position.toArray(),fast.view.pickups.items.get(key).model.position.toArray(),'item height')
        }
        for(const ball of s.projectiles){
          const item=v.effects.items.get(ball.id)
          eq(item.position.toArray(),coords(ball),'utility position')
          eq(item.body.quaternion.toArray(),fast.view.effects.items.get(ball.id).body.quaternion.toArray(),'utility rotation')
        }
        if(v.renderer.getContext().getError())throw Error('WebGL error')
      }
      eq(fast.view.actors[actor.id].a.position.toArray(),slow.view.actors[actor.id].a.position.toArray(),'ally vs opponent')
      return a
    }
    publish(0)
    check(0)
    const start=coords(owner)
    start[1]+=1.58
    m.shoot(owner,current(owner))
    launch(m,actor,'flash')
    m.inputs[actor.id]=inputFor(actor,{x:.7,z:-.55,yaw:.51,jump:true,pitch:.15})
    m.inputs[owner.id]=inputFor(owner,{x:.7,z:-.65})
    m.inputs[opponent.id]=inputFor(opponent,{x:-.47,z:.7})
    let count=0
    for(let n=1;n<=4;n++){
      m.tick();m.tick()
      const now=n*100/3
      publish(now)
      draw(fast,now,1/120)
      draw(fast,now+1000/120,1/120)
      const s=check(now+1000/60)
      if(!s.players[1].moving)throw Error('test actor is stationary')
      for(const c of pair){
        const line=c.view.trails.beams.data.array
        eq(Array.from(line.slice(0,3)),start,'host launch vs observer')
        eq(Array.from(line.slice(0,8)),Array.from(fast.view.trails.beams.data.array.slice(0,8)),'shared beam')
      }
      draw(fast,now+25,1/120)
      count++
    }
    // Remove a map pickup, replace it with the displaced gear, then refresh.
    const item=m.loot.find(e=>e.source==='map')
    Object.assign(actor,{x:item.x,y:item.y,z:item.z})
    const result=m.interact(actor.id,{action:'take',target:item.id,life:actor.life,slot:actor.slot,version:actor.inventoryVersion})
    if(!result.includes('已拾取'))throw Error(result)
    publish(170);check(185)
    m.supplies.advance(20)
    publish(205);check(225)
    metrics.push({level:level.id,poses:count,stationCount:m.stations.length,loot:m.loot.length})
  }
  return metrics
}
`}})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage({viewport:{width:520,height:320}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.setContent('<canvas id="mini" width="330" height="310"></canvas><div id="names"></div><div id="zoom"></div>')
  await page.addScriptTag({content:source.outputFiles[0].text})
  const result=await page.evaluate(()=>window.verify())
  assert.deepEqual(result.map(row=>row.level),expectedMaps.map(level=>level.id))
  assert.deepEqual(errors,[])
  console.log('30/120 Hz: actual ally/opponent transforms, world pickups, launch point and flight rotation matched',result)
}finally{await browser.close()}
