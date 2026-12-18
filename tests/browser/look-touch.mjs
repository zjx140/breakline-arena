import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {Match} from '../../src/match.js'

const room=new Match(1,'harbor',undefined,()=>.05)
const me=room.join({})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:844,height:390},hasTouch:true,isMobile:true})
  p.setDefaultTimeout(12000)
  const cdp=await p.context().newCDPSession(p)
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  const errors=[],frames=new EventEmitter()
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
  await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({music:false,muted:true,quality:0,sensitivity:100})))
  await p.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await p.routeWebSocket('ws://127.0.0.1/play',socket=>{
    socket.onMessage(raw=>{
      const msg=JSON.parse(raw)
      if(msg.type==='input')frames.emit('input',msg)
      if(msg.type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      // No simulation updates, camera resets or recoil between gestures.
      socket.send(JSON.stringify(room.snapshot()))
    })
  })
  await p.goto('http://127.0.0.1/')
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.tap(selector)
  await p.waitForSelector('#fire:visible')
  const center=async(selector,id)=>{
    const b=await p.locator(selector).boundingBox()
    return {id,x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}
  }
  const [stick,fire]=await Promise.all([center('#stick',1),center('#fire',2)])
  const look={id:3,x:340,y:150}
  assert.equal(await p.evaluate(({x,y})=>document.elementFromPoint(x,y).id,look),'world')
  const move=(point,x,y)=>({...point,x:point.x+x,y:point.y+y})
  const delta=(a,b)=>[b.yaw-a.yaw,b.pitch-a.pitch].map(n=>Number(n.toFixed(6)))
  async function sample(type,...touchPoints){
    if(type)await cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
    // Let Chrome deliver coalesced pointer events, then observe the next
    // actual client packet on the room connection.
    await p.evaluate(()=>new Promise(requestAnimationFrame))
    const [packet]=await once(frames,'input',{signal:AbortSignal.timeout(5000)})
    return packet
  }
  const idle=await sample()
  await sample('touchStart',stick)
  const walking=await sample('touchMove',move(stick,0,-32))
  const stopped=await sample('touchEnd')
  assert.ok(walking.z<-.5&&Math.abs(stopped.z)<.001)
  assert.deepEqual(delta(idle,walking),[0,0])
  assert.deepEqual(delta(idle,stopped),[0,0])

  // Calibrate the two opposite ten-by-five pixel drags independently.
  const firing=await sample('touchStart',fire)
  const solo=await sample('touchMove',move(fire,-10,5))
  const released=await sample('touchEnd')
  assert.ok(firing.fire&&solo.fire&&!released.fire)
  const down=await sample('touchStart',look)
  const a=move(look,10,-5),b=move(a,10,-5),c=move(b,10,-5)
  const first=await sample('touchMove',a)
  const both=await sample('touchStart',a,fire)
  const second=await sample('touchMove',b,fire)
  const shifted=move(fire,-10,5)
  const other=await sample('touchMove',b,shifted)
  const third=await sample('touchMove',c,shifted)
  const done=await sample('touchEnd')
  const canvasDrag=delta(down,first),fireDrag=delta(firing,solo)
  const alternated=[delta(both,second),delta(second,other),delta(other,third)]
  console.log('Touch yaw/pitch deltas in radians',{canvasDrag,fireDrag,alternated})
  assert.ok(canvasDrag[0]<0&&canvasDrag[1]>0&&fireDrag[0]>0&&fireDrag[1]<0)
  assert.ok(Math.hypot(...canvasDrag)<.1&&Math.hypot(...fireDrag)<.1)
  assert.ok([both,second,other,third].every(q=>q.fire&&q.press===firing.press+1))
  assert.equal(done.fire,false)
  assert.deepEqual(delta(first,both),[0,0])
  assert.deepEqual(delta(third,done),[0,0])
  assert.deepEqual(alternated,[canvasDrag,fireDrag,canvasDrag])

  // A held look drag must also survive movement on the separate joystick.
  await sample('touchStart',look)
  const held=await sample('touchStart',look,stick)
  const forward=move(stick,0,-32)
  const advancing=await sample('touchMove',look,forward)
  assert.ok(Math.hypot(advancing.x,advancing.z)>.5)
  assert.deepEqual(delta(held,advancing),[0,0])
  const turning=await sample('touchMove',a,forward)
  assert.deepEqual(delta(advancing,turning),canvasDrag)
  await p.evaluate(()=>window.dispatchEvent(new Event('resize')))
  const anchored=await sample('touchMove',move(a,140,25),forward)
  assert.deepEqual(delta(turning,anchored),[0,0])
  const continued=await sample('touchMove',move(b,140,25),forward)
  assert.deepEqual(delta(anchored,continued),canvasDrag)
  const cancelled=await sample('touchCancel')
  assert.equal(Math.hypot(cancelled.x,cancelled.z),0)
  assert.deepEqual(delta(continued,cancelled),[0,0])
  assert.deepEqual(errors,[])
}finally{await browser.close()}
