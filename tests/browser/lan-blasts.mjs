import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {Match,STEP} from '../../src/match.js'
import {placeBlast,movers} from '../blast-fixture.mjs'
import {roomHarness} from './room-harness.mjs'
import {FLIGHT_SECONDS,FLASH_SECONDS,SMOKE_SECONDS} from '../../src/utility.js'
import {armorFor} from '../../src/rules.js'

const point=b=>[b.x,b.y,b.z]
if(process.argv.includes('--host')){
  const orders=[],tick=Match.prototype.tick
  let variant,rolling=false
  process.on('message',m=>orders.push(m))
  Match.prototype.tick=function(){
    const order=orders[0]
    if(!order){
      if(rolling){this.inputs={};tick.call(this,STEP)}
      return
    }
    if(order.fire&&!this.inputs[0]?.press)return
    orders.shift()
    rolling=!!order.live
    if(order.kind){
      variant=order.variant
      placeBlast(this,order.kind,variant)
      this.loot.length=this.stations.length=0
    }
    for(let i=0;i<order.steps;i++){
      this.inputs=order.fire&&!i?{0:this.inputs[0]}:{}
      if(variant==='move'&&this.pulses.length)movers(this)
      tick.call(this,STEP)
    }
    process.send({tick:this.tickNumber,life:this.players[0].life,players:this.players.map(p=>({
      id:p.id,hp:p.hp,armor:p.armor,team:p.team,tier:p.armorTier,blind:p.blind,shield:p.shield,position:point(p)
    })),score:this.score,blast:this.explosions[0],cloud:this.clouds[0],pulse:this.pulses[0]})
  }
  await import('../fixture-host.mjs')
}else await main()

// Toggle a single rendered layer in the same world state, without changing
// any player or server data. Compare WebGL pixels separately from HUD overlays.
function inspect(layer){
  const gl=view.renderer.getContext()
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
  const pixels=(world,viewer)=>{
    view.draw(world,viewer,0,yaw,pitch)
    const raw=new Uint8Array(w*h*4)
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,raw)
    if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL readback failed')
    return raw
  }
  const veil=$('flashVeil'),status=$('visionStatus'),blast=state.explosions[0]
  const result={id:myId,tick:state.tick,hp:Number($('hp').textContent),armor:Number($('armor').textContent),
    score:[Number($('blue').textContent),Number($('red').textContent)],blind:me.blind,
    status:status.hidden?'':status.textContent,white:veil.hidden?0:Number(getComputedStyle(veil).opacity),
    drift:$('target').style.translate,blast,cloud:state.clouds[0],pulse:state.pulses[0],events:window.observed,
    hpAll:state.players.map(p=>[p.hp,p.armor]),changed:0}
  if(!layer)return result
  const off=layer==='mist'?{...state,clouds:[]}:layer==='burst'?{...state,explosions:[],bursts:[]}:state
  const control=pixels(off,layer==='daze'?{...me,blind:0}:me)
  const visible=pixels(state,me)
  const mesh=view.effects.blasts.items.get(blast?.id)
  if(mesh){
    result.visible=mesh.visible
    result.center=mesh.position.toArray()
    result.radius=mesh.wave?.scale.x
  }
  for(let i=0;i<visible.length;i+=4){
    const diff=Math.max(Math.abs(visible[i]-control[i]),Math.abs(visible[i+1]-control[i+1]),Math.abs(visible[i+2]-control[i+2]))
    if(diff>12)result.changed++
  }
  return result
}
function record(){
  window.observed=[]
  if(!window.watching){
    window.watching=true
    socket.addEventListener('message',event=>{
      const s=JSON.parse(event.data)
      if(s.events)window.observed.push(...s.events.filter(e=>['hit','effect'].includes(e.type)))
      if(window.tracking&&s.events?.some(e=>e.type==='effect')){
        window.tracking.receivedAt=performance.timeOrigin+performance.now()
        window.tracking.receivedTick=s.tick
      }
    })
  }
}
// Keep the socket and game clocks running. Delay only ordered delivery to
// selected observers, and limit rendering on two of their actual pages.
function slowPeers(){
  const consumer=socket.onmessage
  let index=0,due=0
  const delay=[1,6].includes(myId)?55:myId===9?110:0
  if(delay)socket.onmessage=e=>{
    const now=performance.now()
    due=Math.max(due+1,now+delay+(index++%5)*7)
    setTimeout(()=>consumer.call(socket,e),due-now)
  }
  const cap=myId===9?12:myId===1?18:0
  if(!cap)return
  const native=window.requestAnimationFrame.bind(window)
  let last=0
  window.requestAnimationFrame=fn=>{
    if(fn!==run)return native(fn)
    function step(ms){
      if(ms-last<1000/cap-1){frame=native(step);return}
      last=ms
      fn(ms)
    }
    return native(step)
  }
}
function watchFrames(profile){
  const original=View.prototype.draw
  View.prototype.draw=function(world,p,...args){
    const log=window.tracking
    if(profile&&log&&!this.profiling){
      const gl=this.renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info')
      log.gpu=debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
      this.profiling=true
      const track=(o,name,label)=>{
        const fn=o[name]
        o[name]=function(...values){
          const t=performance.now(),result=fn.apply(this,values)
          const duration=performance.now()-t
          const row=window.tracking
          if(row&&duration>8)(row.slows??=[]).push([label,t+performance.timeOrigin,duration])
          return result
        }
      }
      track(this.renderer,'render','webgl')
      track(this,'radar','radar')
      track(this.effects,'render','world')
      track(this.effects.blasts,'update','blasts')
      track(this.pickups,'update','supplies')
      track(this.renderer,'clear','clear')
      track(this.renderer,'clearDepth','depth')
    }
    const before=performance.now()
    const vision=original.call(this,world,p,...args)
    if(!log)return vision
    if(profile)(log.trace??=[]).push([world.tick,before+performance.timeOrigin,performance.now()-before])
    const e=world.explosions[0],clock=world.tick
    const now=performance.timeOrigin+performance.now()
    if(this.actors[0].flash>0)log.gunFlash=true
    log.drawMs=Math.max(log.drawMs||0,performance.now()-before)
    log.frames=(log.frames??0)+1
    if(world.pulses.length)log.flight=clock
    log.last=clock
    if(e)log.mesh=e.id
    if(log.previous)log.gap=Math.max(log.gap||0,now-log.previous)
    log.previous=now
    if(e&&this.effects.blasts.items.get(e.id)?.visible&&log.first===undefined){
      log.id=e.id
      log.first=clock
      log.burst=e.tick
      log.seenAt=performance.timeOrigin+performance.now()
      log.firstDraw=performance.now()-before
    }
    if(world.clouds.length)log.cloud=true
    if(vision.daze>.8)log.daze=true
    // The game updates the DOM immediately after drawing the scene.
    queueMicrotask(()=>{
      if(!$('flashVeil').hidden&&Number($('flashVeil').style.opacity)===1)log.white=true
      if(!$('visionStatus').hidden&&$('visionStatus').textContent.includes('烟幕'))log.inside=true
      const hp=Number($('hp').textContent),armor=Number($('armor').textContent)
      if(hp!==log.hp||armor!==log.armor)log.hit??=clock
      if($('damage').classList.contains('hurt'))log.alert??=clock
      if(log.first!==undefined&&!e&&!world.clouds.length&&!vision.time)log.clear=true
    })
    return vision
  }
}
async function main(){
  const results=[]
  const live=process.argv.includes('--live')
  const profile=process.argv.includes('--profile')
  const lag=live&&process.argv.includes('--lag')
  const hooks='window.currentSeat=()=>myId;window.watchedTick=()=>[state?.tick,state?.players[0]?.life,view?.elapsed];window.inspect='+inspect.toString()+';window.record='+record.toString()+';window.slowPeers='+slowPeers.toString()+';('+watchFrames.toString()+')('+profile+')'
  try{
    await roomHarness(import.meta.url,hooks,true,async({pages,seats,all,command,errors})=>{
      async function photos(tag){
        if(!process.argv.includes('--frames'))return
        await all((p,i)=>p.screenshot({type:'jpeg',quality:85,path:'.qa/lan-frame-'+tag+'-'+seats[i]+'.jpg'}))
      }
      if(lag)await all(p=>p.evaluate(()=>window.slowPeers()))
      async function advance(payload,layer){
        const host=await command(payload)
        const views=await all(async p=>{
          await p.waitForFunction(([tick,life,elapsed])=>{
            const [received,stamp,shown]=window.watchedTick()
            return received===tick&&stamp===life&&Math.abs(shown-elapsed)<1e-6
          },[host.tick,host.life,host.tick*STEP])
          return p.evaluate(name=>window.inspect(name),layer)
        })
        for(const v of views){
          const actor=host.players[v.id]
          assert.deepEqual([v.hp,v.armor],[actor.hp,actor.armor])
          assert.deepEqual(v.hpAll,host.players.map(q=>[q.hp,q.armor]))
          assert.equal(v.blind,actor.blind)
          assert.deepEqual(v.score,host.score)
          assert.deepEqual(v.events,views[0].events)
          assert.deepEqual(v.blast,host.blast)
          assert.deepEqual(v.cloud,host.cloud)
          assert.deepEqual(v.pulse,host.pulse)
        }
        return {host,views}
      }
      const cases=[['flash','open'],['smoke','open'],['orb','open']]
      if(profile)cases.unshift(['orb','open'],['orb','open'])
      if(!live)cases.push(['orb','move'],['flash','cover'],['smoke','cover'],['orb','cover'])
      for(const [kind,variant] of cases){
        const tag=kind+'-'+variant
        const initial=await advance({kind,variant,steps:1})
        await all(p=>p.evaluate(track=>{
          window.record()
          if(track)window.tracking={seat:window.currentSeat(),hp:+document.getElementById('hp').textContent,armor:+document.getElementById('armor').textContent}
        },live))
        await pages[0].evaluate(orb=>{
          const button=orb?0:2
          const c=document.getElementById('world')
          c.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,buttons:orb?1:2,button}))
          c.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,buttons:0,button}))
        },kind==='orb')
        if(live){
          const launched=await command({fire:true,steps:1,live:true})
          if(kind==='orb')assert.ok(launched.pulse,'missing host pulse')
          const clients=await all(async p=>{
            await p.waitForFunction(()=>window.tracking?.clear,null,{timeout:16000}).catch(async error=>{
              const info=await p.evaluate(()=>({log:window.tracking,events:window.observed.map(e=>[e.type,e.tick]),latest:window.watchedTick()}))
              console.error('Incomplete trial',kind,JSON.stringify(info))
              throw error
            })
            return p.evaluate(()=>{
              const row=window.tracking
              window.tracking=null
              return row
            })
          })
          console.log('Observed',kind,JSON.stringify(clients.map(c=>[c.seat,c.burst,c.first,c.hit,c.alert,c.gap])))
          for(const c of clients){
            assert.equal(c.id,clients[0].id)
            assert.equal(c.burst,clients[0].burst)
            assert.ok(c.first>=c.burst)
            assert.ok(!c.gunFlash,'Utility must not fire the weapon selected after use')
            if(kind==='flash')assert.ok(c.white&&c.daze)
            if(kind==='smoke'){assert.ok(c.cloud);assert.equal(!!c.inside,c.seat!==0)}
            if(kind==='orb'&&c.seat>=5){
              assert.equal(c.hit,c.first,'Health/armor and shock wave must share a frame')
              assert.equal(c.alert,c.first,'Damage alert must share the impact frame')
            }else assert.equal(c.hit,undefined)
          }
          const seen=clients.map(c=>c.seenAt)
          const skew=Math.max(...seen)-Math.min(...seen)
          const arrivals=clients.map(c=>c.receivedAt)
          console.log('Delivery spread (ms)',Math.max(...arrivals)-Math.min(...arrivals),'max draw (ms)',Math.max(...clients.map(c=>c.drawMs)))
          results.push({kind,skew,clients})
          console.log(kind,'10 real-time views, first visible frame spread (ms)',skew)
          continue
        }
        const start=await advance({fire:true,steps:1})
        const travel=kind==='orb'?start.host.pulse.travel:FLIGHT_SECONDS[kind]
        const before=await advance({steps:Math.ceil(travel/STEP-1e-8)-1})
        assert.ok(!before.host.cloud&&!before.host.blast)
        assert.ok(before.views.every(v=>!v.white&&!v.blind&&!v.events.length))
        const base=initial.host.players.map(p=>[p.hp,p.armor])
        assert.deepEqual(before.views[0].hpAll,base)
        const release=await advance({steps:1})
        const b=release.host.blast
        assert.ok(b&&b.tick===release.host.tick&&b.kind===kind)
        const range=(id,snapshot)=>Math.hypot(...snapshot.host.players[id].position.map((v,k)=>v+(k===1?1:0)-point(b)[k]))
        if(kind==='orb')assert.ok(!release.host.pulse)
        const impact=await advance({steps:kind==='smoke'?2:5},'burst')
        await photos(tag)
        const counts=impact.views.map(v=>v.changed)
        console.log(tag,'blast pixels',counts)
        const effects=impact.views[0].events.filter(e=>e.type==='effect')
        const hits=impact.views[0].events.filter(e=>e.type==='hit')
        assert.equal(effects.length,1)
        assert.equal(effects[0].projectile,b.id)
        assert.equal(effects[0].tick,b.tick)
        for(const v of impact.views){
          const visible=variant!=='cover'||v.id!==9
          assert.equal(v.visible,visible,tag+' seat '+v.id)
          assert.deepEqual(v.center,point(b))
          assert.ok(visible?v.changed>12:v.changed===0,tag+' pixels '+JSON.stringify(v))
          if(kind==='orb'&&visible)assert.ok(v.radius>0)
        }
        let later
        if(kind==='flash'){
          for(const v of impact.views){
            const blocked=variant==='cover'&&v.id===9
            assert.equal(v.white,blocked?0:1)
            if(!blocked)assert.match(v.status,/闪光致盲/)
          }
          later=await advance({steps:187},'daze')
          await photos(tag+'-after')
          for(const v of later.views){
            const blocked=variant==='cover'&&v.id===9
            if(blocked){assert.equal(v.changed,0);assert.equal(v.white,0);continue}
            assert.match(v.status,/眩晕中/)
            assert.ok(v.white>0&&v.white<1&&v.changed>50&&v.drift)
          }
        }else if(kind==='smoke'){
          later=await advance({steps:58},'mist')
          await photos(tag+'-after')
          for(const v of later.views){
            const blocked=variant==='cover'&&v.id===9
            assert.ok(blocked?v.changed===0:v.changed>100,'mist '+v.id+' '+v.changed)
            if(variant==='open')assert.equal(v.status,v.id===0?'':'烟幕中')
          }
        }else{
          const ids=hits.map(h=>h.to)
          assert.deepEqual(ids,variant==='cover'?[5,6]:variant==='move'?[5,7,8,9]:[5,6,7,8,9])
          if(variant==='move'){
            for(const [id,exits] of [[6,true],[7,false]]){
              assert.equal(range(id,before)<5,exits)
              assert.equal(range(id,release)<5,!exits)
            }
          }
          for(const q of release.host.players){
            const e=hits.find(e=>e.to===q.id)
            if(!e){assert.deepEqual([q.hp,q.armor],base[q.id]);continue}
            const [x,y,z]=q.position
            const raw=Math.round(70-10*Math.hypot(x-b.x,y+1-b.y,z-b.z))
            const absorbed=Math.min(base[q.id][1],Math.floor(raw*armorFor(q.tier).absorb/100))
            assert.equal(e.tick,b.tick)
            assert.equal(e.projectile,b.id)
            assert.deepEqual([q.hp,q.armor],[100-raw+absorbed,base[q.id][1]-absorbed])
            assert.deepEqual([e.amount,e.absorbed],[raw-absorbed,absorbed])
          }
          assert.equal(release.host.score[1],initial.host.score[1]-hits.reduce((n,h)=>n+h.amount,0))
          assert.deepEqual(release.views[0].hpAll,impact.views[0].hpAll)
        }
        if(kind!=='orb'){
          assert.equal(hits.length,0)
          assert.deepEqual(impact.views[0].hpAll,base)
        }
        const clear=await advance({steps:kind==='orb'?32:kind==='flash'?Math.round(FLASH_SECONDS/STEP)-192:Math.round(SMOKE_SECONDS/STEP)-60})
        assert.ok(clear.views.every(v=>!v.pulse&&!v.cloud&&!v.blast&&!v.blind&&!v.white&&!v.status))
        assert.deepEqual(clear.views[0].hpAll,impact.views[0].hpAll)
        assert.deepEqual(clear.views[0].events,impact.views[0].events)
        assert.deepEqual(errors,[])
        results.push({kind,variant,tick:b.tick,origin:point(b),flight:b.endAge,hits,steps:b.tick-start.host.tick,
          clients:impact.views.map(v=>({id:v.id,pixels:v.changed,white:v.white,blind:v.blind,hp:v.hp,armor:v.armor,
            range:kind==='orb'?[range(v.id,before),range(v.id,release)]:undefined,protected:release.host.players[v.id].shield>0,
            before:base[v.id],later:later?.views.find(w=>w.id===v.id)?.changed}))})
        console.log(tag,'all ten clients agree, hits',hits.map(e=>[e.to,e.amount,e.absorbed]))
      }
    })
  }finally{
    const suffix=lag?'-lag':profile?'-profile':live?'-live':''
    await writeFile('.qa/lan-blasts'+suffix+'.json',JSON.stringify(results,null,2))
  }
}
