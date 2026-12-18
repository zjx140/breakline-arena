import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {Match,STEP} from '../../src/match.js'
import {RESPAWN} from '../../src/rules.js'
import {launch,advanceEffects,FLIGHT_SECONDS,FLASH_SECONDS,DAZE_SECONDS} from '../../src/utility.js'

const room=new Match(1,'harbor',undefined,()=>.3)
const me=room.join({}),other=room.join({name:'云端'})
Object.assign(me,{x:8.4,z:5,shield:0})
Object.assign(other,{x:8.4,z:-6,shield:0})
await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:1024,height:600},reducedMotion:'no-preference'})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('console',m=>{
    if(m.type()==='error'||/shader error|invalid_operation|invalid_framebuffer/i.test(m.text())){
      errors.push(m.text())
      console.error(m.text())
    }
  })
  p.setDefaultTimeout(15000)
  let peer
  await p.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await p.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      if(JSON.parse(raw).type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(room.snapshot()))
    })
  })
  await p.goto('http://127.0.0.1/')
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(selector)
  await p.waitForSelector('#game:visible')
  await p.locator('#names .enemy').filter({hasText:other.name}).waitFor({state:'visible'})

  const status=p.locator('#visionStatus')
  const sight=()=>p.locator('#target').evaluate(el=>{
    const r=el.getBoundingClientRect()
    const x=r.x+r.width/2-innerWidth/2,y=r.y+r.height/2-innerHeight/2
    const scope=getComputedStyle(document.getElementById('zoom'),'::before').translate
    return {x,y,distance:Math.hypot(x,y),scope}
  })
  const opacity=()=>p.locator('#flashVeil').evaluate(el=>Number(getComputedStyle(el).opacity))
  const shot=name=>p.screenshot({path:'.qa/daze-'+name+'.jpg',quality:92})
  async function update(blind,hp=100,label=/眩晕/){
    Object.assign(me,{blind,hp,spawnIn:hp?0:RESPAWN})
    room.time--
    peer.send(JSON.stringify(room.snapshot()))
    await p.waitForFunction(time=>document.getElementById('time').textContent===time,'04:'+room.time%60)
    const active=blind>0&&hp>0
    assert.equal(await status.isVisible(),active)
    assert.equal(await p.isVisible('#flashVeil'),active)
    if(active)assert.match(await status.textContent(),label)
  }

  // Sample the WebGL canvas before browser compositing. The CSS veil,
  // status badge and nameplates must never contribute to this comparison.
  const width=480
  async function pixels(){
    return p.evaluate(async w=>{
      await new Promise(requestAnimationFrame)
      const gl=document.getElementById('world').getContext('webgl2')
      const h=144,rgba=new Uint8Array(w*h*4)
      gl.readPixels((gl.drawingBufferWidth-w)/2,(gl.drawingBufferHeight-h)/2,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
      if(gl.getError()!==gl.NO_ERROR)throw new Error('WebGL readback failed')
      const luma=[]
      for(let i=0;i<rgba.length;i+=4)luma.push((rgba[i]+2*rgba[i+1]+rgba[i+2])>>2)
      return luma
    },width)
  }
  // Look for displaced edges in previously uniform areas. A simple
  // brightness change or an opaque screen alone cannot add these edges.
  function compare(original,current){
    let total=0,ghosts=0
    for(let i=0;i<original.length;i++){
      total+=Math.abs(original[i]-current[i])
      if(i%width===0||i%width===width-1)continue
      if(Math.abs(original[i-1]-original[i])<4&&Math.abs(original[i+1]-original[i])<4&&
        Math.abs(current[i+1]-current[i-1])>9)ghosts++
    }
    return {delta:total/original.length,ghosts}
  }
  const baseline=await pixels()
  assert.equal((await sight()).distance,0)
  await shot('normal')
  await update(FLASH_SECONDS,100,/闪光致盲.*2\.0/)
  assert.equal(await opacity(),1)
  await shot('white')
  await update(DAZE_SECONDS+.01,100,/闪光致盲.*0\.1/)
  assert.equal(await opacity(),1)
  await update(DAZE_SECONDS,100,/眩晕中.*4\.0/)
  assert.equal(await opacity(),1)
  await update(DAZE_SECONDS-.05)
  assert.ok(await opacity()<1)
  const peak=2.8
  await update(peak)
  const right=await sight()
  assert.ok(right.x>12&&Math.abs(right.y)>2)
  const active=compare(baseline,await pixels())
  await shot('active')
  await update(2.4)
  const left=await sight()
  assert.ok(left.x<-10&&left.y>3)
  await update(.5)
  assert.ok((await sight()).distance<3)
  await shot('fading')
  await p.emulateMedia({reducedMotion:'reduce'})
  await update(peak)
  assert.ok((await sight()).distance>10,'reduced motion removes camera roll without hiding the aim point')
  const reduced=compare(baseline,await pixels())
  await p.locator('#flashVeil').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
  await shot('reduced')
  await p.emulateMedia({reducedMotion:'no-preference'})
  await update(0)
  assert.equal((await sight()).distance,0)
  const clear=compare(baseline,await pixels())
  console.log('Daze WebGL comparisons', {active,reduced,clear})
  // Allow for small idle motions of the visible characters and pickups.
  assert.ok(active.delta>8&&active.ghosts>2000)
  for(const off of [reduced,clear])assert.ok(off.delta<3&&off.ghosts<1000)

  Object.assign(me,{primary:'awp',aim:true})
  me.ammo[0]=5
  me.reserve[0]=30
  await update(peak)
  await p.waitForSelector('#target[data-scoped=true]')
  await p.waitForFunction(()=>document.getElementById('target').getBoundingClientRect().x+50-innerWidth/2>60)
  const scoped=await sight()
  const [scopeX,scopeY]=scoped.scope.split(' ').map(parseFloat)
  assert.ok(Math.hypot(scopeX-scoped.x,scopeY-scoped.y)<.1)
  assert.ok(scoped.distance>3*right.distance)
  await shot('scope')
  await update(0)
  assert.equal((await sight()).distance,0)
  assert.equal((await sight()).scope,'none')
  Object.assign(me,{primary:'ak',aim:false})
  me.ammo[0]=30
  me.reserve[0]=90
  await update(peak)
  await p.waitForSelector('#target[data-scoped=false]')
  console.log('Sight in CSS pixels during opposite swings and while zoomed',{right,left,scoped})
  await p.setViewportSize({width:880,height:540})
  await update(peak)
  const resized=await pixels()
  await update(0)
  const normal=await pixels()
  assert.ok(compare(normal,resized).ghosts>2000)
  // A smoke pass must return to the daze render target before compositing.
  launch(room,me,'smoke')
  for(let i=0;i<Math.ceil((FLIGHT_SECONDS.smoke+.7)/STEP);i++)advanceEffects(room,STEP)
  assert.equal(room.clouds.length,1)
  await update(peak)
  const combined=await pixels()
  assert.ok(compare(resized,combined).delta>2)
  assert.ok(compare(normal,combined).ghosts>1000)
  room.clouds=[]
  await update(peak,0)
  assert.ok(await p.isVisible('#respawn'))
  assert.equal(await p.locator('#target').evaluate(el=>el.style.translate),'')
  const dead=await pixels()
  await update(0,0)
  assert.ok(compare(dead,await pixels()).delta<3)
  me.life++
  await update(0)
  assert.equal((await sight()).distance,0)
  assert.deepEqual(errors,[])
  console.log('Flash daze, reduced motion, recovery, resize and death passed')
}finally{await browser.close()}
