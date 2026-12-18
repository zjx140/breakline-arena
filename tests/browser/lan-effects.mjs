import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {mkdir,writeFile} from 'node:fs/promises'
import {PerspectiveCamera,Vector3} from 'three'
import {Match,STEP} from '../../src/match.js'
import {EMPTY_SLOT} from '../../src/gear.js'
import {EXPLOSION_SECONDS} from '../../src/utility.js'

// A real WebSocket host with controlled time and standing room for observers
// on both teams. Rendering and inputs use the unmodified standalone client.
const poses={0:[8.4,9],1:[13.5,6.7],5:[11.7,-8.5],6:[-4.05,0],2:[8.65,-4.6]}
function place(p){
  const [x,z]=p.bot?[-18+p.id*.4,-20]:poses[p.id]
  Object.assign(p,{x,y:0,z,yaw:Math.atan2(x-8.4,z),pitch:-Math.atan(1.58/Math.hypot(x-8.4,z)),
    primary:null,secondary:null,slot:EMPTY_SLOT,shield:0,blind:0,life:p.life+1,swap:0,cooldown:0,press:0,
    held:false,moving:0,grounded:true,recoilX:0,recoilY:0})
  p.ammo.fill(0)
}
if(process.argv.includes('--host')){
  const orders=[],tick=Match.prototype.tick,join=Match.prototype.join,snapshot=Match.prototype.snapshot
  process.on('message',m=>orders.push(m))
  Match.prototype.join=function(config){
    const p=join.call(this,config)
    place(p)
    return p
  }
  Match.prototype.snapshot=function(){
    const s=snapshot.call(this)
    // A/B check in the exact same frame. Leave the cloud, exposure, HUD,
    // actors and camera in place while measuring just the indicated layer.
    if(this.omit==='explosions'){s.explosions=[];s.bursts=[]}
    if(this.omit==='pulses')s.pulses=[]
    if(this.omit==='clouds')s.clouds=[]
    if(this.omit==='projectiles')s.projectiles=[]
    return s
  }
  Match.prototype.tick=function(){
    if(!orders.length)return
    const order=orders[0]
    const a=this.players[0]
    if(order.fire&&!this.inputs[0]?.press)return
    orders.shift()
    const flags=this.players.map(p=>p.bot)
    if(order.slot!==undefined){
      this.inputs={}
      this.clouds.length=this.pulses.length=this.explosions.length=this.projectiles.length=0
      this.loot.length=0
      this.supplies.stations=[]
      this.players.forEach(place)
      a.slot=order.slot
      if(a.slot===0)a.primary='ak'
      a.ammo[a.slot]=a.slot===0?30:1
    }
    this.omit=order.omit
    for(const p of this.players)p.bot=false
    for(let i=0;i<(order.steps??0);i++){
      this.inputs=order.fire&&i===0?{0:this.inputs[0]}:{}
      tick.call(this,STEP)
    }
    this.players.forEach((p,i)=>p.bot=flags[i])
    process.send({tick:this.tickNumber,slot:a.slot,balls:this.projectiles,pulses:this.pulses,blasts:this.explosions,clouds:this.clouds.length})
  }
  await import('../fixture-host.mjs')
}else await run()

function watch(){
  localStorage.setItem('breakline-v1',JSON.stringify({music:false,muted:true,quality:0}))
  const Base=WebSocket
  window.observed=[]
  window.WebSocket=class extends Base{
    constructor(...args){
      super(...args)
      this.addEventListener('message',({data})=>{
        const packet=JSON.parse(data)
        if(packet.type==='ready')window.seat=packet.id
        if(!packet.players)return
        window.latest=packet
        window.observed.push(...packet.events)
      })
    }
  }
}
function measure(mode){
  return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const world=document.getElementById('world'),gl=world.getContext('webgl2')
    const {width:w,height:h}=world
    const pixels=new Uint8Array(w*h*4)
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    if(mode==='base'||mode==='control'){
      window.base=pixels
      done(mode==='control'?world.toDataURL('image/jpeg',.94).split(',')[1]:null)
      return
    }
    let changed=0,max=0,x=0,y=0
    const along=Array.isArray(mode)?mode.map(()=>0):[]
    for(let i=0;i<pixels.length;i+=4){
      const d=Math.max(Math.abs(pixels[i]-base[i]),Math.abs(pixels[i+1]-base[i+1]),Math.abs(pixels[i+2]-base[i+2]))
      max=Math.max(max,d)
      if(d>35){
        changed++;x+=i/4%w;y+=Math.floor(i/4/w)
        for(let j=0;j<along.length;j++){
          const [u,v]=mode[j]
          if(Math.hypot(i/4%w-u*w,Math.floor(i/4/w)-v*h)<8)along[j]++
        }
      }
    }
    done({changed,max,along,center:changed?[Math.round(x/changed),Math.round(y/changed)]:null,
      error:gl.getError(),image:mode==='save'?world.toDataURL('image/jpeg',.94).split(',')[1]:null})
  })))
}
async function run(){
  await mkdir('.qa',{recursive:true})
  const portProbe=createServer()
  portProbe.listen(0,'127.0.0.1')
  await once(portProbe,'listening')
  const {port}=portProbe.address()
  await new Promise(resolve=>portProbe.close(resolve))
  const server=fork(new URL(import.meta.url),['--host'],{
    cwd:new URL('../../',import.meta.url),windowsHide:true,stdio:['ignore','pipe','inherit','ipc'],
    env:{...process.env,PORT:String(port)}
  })
  const stopped=once(server,'exit')
  const errors=[],peers=[],report={}
  let browser
  try{
    await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host exited'))])
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    async function join(id,name){
      const page=await browser.newPage({viewport:{width:840,height:525},reducedMotion:'reduce'})
      page.setDefaultTimeout(20000)
      page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
      page.on('console',m=>{if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text())})
      await page.addInitScript(watch)
      await page.goto('http://127.0.0.1:'+port)
      for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await page.click(selector)
      await page.waitForSelector('#game:visible')
      await page.waitForFunction(()=>window.latest&&document.getElementById('blue').textContent)
      assert.equal(await page.evaluate(()=>window.seat),id)
      peers.push(page)
      console.log('Connected',name,id)
      return page
    }
    const command=async order=>{
      const ack=once(server,'message',{signal:AbortSignal.timeout(20000)})
      server.send(order)
      const [result]=await ack
      await Promise.all(peers.map(page=>page.waitForFunction(({tick,omit,balls,pulses,blasts,clouds})=>{
        const f=window.latest
        return f.tick===tick&&f.clouds.length===(omit==='clouds'?0:clouds)&&f.projectiles.length===(omit==='projectiles'?0:balls.length)&&
          f.pulses.length===(omit==='pulses'?0:pulses.length)&&f.explosions.length===(omit==='explosions'?0:blasts.length)
      },{...result,omit:order.omit})))
      return result
    }
    async function vacate(){
      const p=peers.pop()
      await p.keyboard.press('p')
      await p.click('[data-action=home]')
      await p.close()
    }
    const owner=await join(0,'thrower')
    await join(5,'opponent')
    await join(1,'teammate')
    const blocked=await join(6,'behind control tower')
    async function compare(layer,kind){
      await command({omit:layer})
      const controls=await Promise.all(peers.map(p=>p.evaluate(measure,layer==='explosions'?'control':'base')))
      const frame=await command({})
      const counts=await Promise.all(peers.map(async(p,i)=>{
        const {image,error,changed,max}=await p.evaluate(measure,layer==='explosions'?'save':'check')
        assert.equal(error,0)
        if(image)await writeFile('.qa/sync-'+kind+'-'+i+'.jpg',Buffer.from(image,'base64'))
        if(controls[i])await writeFile('.qa/sync-'+kind+'-'+i+'-control.jpg',Buffer.from(controls[i],'base64'))
        return {changed,max}
      }))
      if(layer==='explosions')report[kind]={tick:frame.tick,blast:frame.blasts[0],counts}
      console.log(kind,layer,'tick',frame.tick,'visible pixel changes',counts.map(s=>s.changed))
      for(const [i,p] of peers.entries()){
        const {changed}=counts[i]
        if(p===blocked)assert.equal(changed,0,'solid wall must hide '+kind+' '+layer)
        else if(layer==='explosions')assert.ok(changed>65,kind+' missing for observer '+i)
        else if(p!==owner)assert.ok(changed>4,kind+' flight missing for observer '+i)
      }
    }
    async function release(slot,steps){
      await command({slot,steps:1})
      await owner.waitForFunction(n=>window.latest.players[0].slot===n,slot)
      await owner.evaluate(()=>{
        const canvas=document.getElementById('world')
        canvas.dispatchEvent(new MouseEvent('mousedown',{button:0,buttons:1,bubbles:true}))
        document.dispatchEvent(new MouseEvent('mouseup',{button:0,buttons:0,bubbles:true}))
      })
      return command({fire:true,steps})
    }
    for(const [slot,kind] of [[5,'flash'],[4,'smoke'],[3,'orb']]){
      const initial=await release(slot,1)
      const ball=(initial.balls[0]??initial.pulses[0])
      assert.equal(ball.kind,kind)
      const flight=await command({steps:kind==='orb'?6:41})
      assert.ok((flight.balls[0]??flight.pulses[0]).age>0)
      if(kind==='smoke'){
        const watcher=await join(2,'mid-flight observer')
        const ballAtJoin=await watcher.evaluate(()=>window.latest.projectiles[0])
        assert.deepEqual(ballAtJoin,flight.balls[0])
        assert.ok(ballAtJoin.trail.length>3)
      }
      await compare(kind==='orb'?'pulses':'projectiles',kind)
      if(kind==='smoke'){
        await vacate()
        await owner.waitForFunction(()=>window.latest.players[2].bot)
      }
      const explosion=await command({steps:kind==='orb'?10:kind==='smoke'?51:28})
      const [blast]=explosion.blasts
      assert.equal(blast.kind,kind)
      assert.equal(blast.id,ball.id)
      assert.ok(blast.age>0&&blast.age<.14)
      assert.equal(explosion.pulses.length+explosion.balls.length,0)
      const late=await join(2,'late observer')
      assert.deepEqual(await late.evaluate(()=>window.observed),[],'do not replay pre-join audio or HUD events')
      const states=await Promise.all(peers.map(p=>p.evaluate(()=>{
        const {frame,events,traces,...state}=window.latest
        return state
      })))
      for(const state of states.slice(1))assert.deepEqual(state,states[0])
      assert.deepEqual(states[0].explosions,[blast])
      if(kind==='flash'){
        for(const id of [0,5,1])assert.ok(states[0].players[id].blind>0)
        assert.equal(states[0].players[6].blind,0)
        assert.ok(await owner.isVisible('#flashVeil'))
        assert.equal(await blocked.isVisible('#flashVeil'),false)
        assert.equal(await late.isVisible('#flashVeil'),false)
      }
      if(kind==='smoke')assert.equal(states[0].clouds[0].id,ball.id)
      await compare('explosions',kind)
      if(kind==='smoke')await compare('clouds',kind)
      const expired=await command({steps:Math.ceil(EXPLOSION_SECONDS[kind]/STEP)})
      assert.deepEqual(expired.blasts,[])
      await vacate()
      await owner.waitForFunction(()=>window.latest.players[2].bot)
    }
    // Observe a regular trace at two points on its path and at the contact.
    // Let the preceding blast and its smoke expire before the clean frame.
    await command({slot:0,steps:1})
    await Promise.all(peers.map(p=>p.evaluate(measure,'base')))
    await release(0,3)
    const streams=await Promise.all(peers.map(p=>p.evaluate(()=>window.observed)))
    for(const stream of streams.slice(1))assert.deepEqual(stream,streams[0])
    assert.equal(new Set(streams[0].map(e=>e.seq)).size,streams[0].length)
    const shot=streams[0].find(e=>e.type==='shot'&&e.paths)
    assert.deepEqual(shot.origin,[8.4,1.58,9])
    for(const page of peers.slice(1)){
      const me=await page.evaluate(()=>window.latest.players[window.seat])
      const camera=new PerspectiveCamera(70,840/525,.12,210)
      camera.position.set(me.x,me.y+1.58,me.z)
      camera.rotation.set(me.pitch,me.yaw,0,'YXZ')
      camera.updateMatrixWorld()
      const probes=[.46,.74,1].map(t=>{
        const p=new Vector3(...shot.origin).lerp(new Vector3(...shot.end),t).project(camera)
        return [(p.x+1)/2,(p.y+1)/2]
      })
      const {along}=await page.evaluate(measure,probes)
      console.log('Bullet at two points and impact, seat',me.id,along)
      if(page===blocked)assert.deepEqual(along,[0,0,0])
      else assert.ok(along.every(n=>n>0),'Missing bullet sample in seat '+me.id)
    }
    assert.deepEqual(errors,[])
    await writeFile('.qa/lan-effects.json',JSON.stringify(report,null,2))
    console.log('Shared flights and all three explosions verified on real browser canvases, including late join, cover, expiry and flash exposure')
  }finally{
    await browser?.close()
    server.kill()
    await stopped
  }
}
