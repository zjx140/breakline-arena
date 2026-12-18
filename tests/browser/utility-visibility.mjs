import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {Match,STEP} from '../../src/match.js'
import {launch,advanceEffects,SMOKE_SECONDS,FLASH_SECONDS,FLIGHT_SECONDS} from '../../src/utility.js'

// Drive the actual client with room snapshots so the opponent stays on
// the same pixel while the test checks WebGL output, labels and radar.
const m=new Match(1,'harbor',undefined,()=>.3)
const me=m.join({}),other=m.join({name:'云端'})
Object.assign(me,{x:8.4,z:5,shield:0})
Object.assign(other,{x:8.4,z:-6,shield:0})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:1024,height:600},reducedMotion:'reduce'})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e);console.error(e)})
  p.on('console',msg=>{if(msg.type()==='error'){errors.push(msg.text());console.error(msg.text())}})
  p.setDefaultTimeout(10000)
  let peer
  await p.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await p.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      if(JSON.parse(raw).type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(m.snapshot()))
    })
  })
  await p.goto('http://127.0.0.1/')
  await p.click('#mode')
  await p.click('[data-action=m1]')
  await p.click('[data-action=confirm]')
  await p.click('#start')
  await p.waitForSelector('#game:visible')
  const label=p.locator('#names .enemy').filter({hasText:other.name})
  await label.waitFor({state:'visible'})
  async function inspect(){
    return p.evaluate(({x,z})=>new Promise(done=>requestAnimationFrame(()=>{
      const mini=document.getElementById('mini')
      const scale=Math.min(mini.width/55,mini.height/51)
      const pixel=mini.getContext('2d').getImageData(Math.round(mini.width/2+x*scale),Math.round(mini.height/2+z*scale),1,1).data
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=48
      const c=canvas.getContext('2d'),src=document.getElementById('world')
      c.drawImage(src,src.width/2-24,src.height/2,48,48,0,0,48,48)
      const data=c.getImageData(0,0,48,48).data
      let sum=0,squares=0
      for(let i=0;i<data.length;i+=4){
        const light=(data[i]+data[i+1]+data[i+2])/3
        sum+=light;squares+=light*light
      }
      const count=data.length/4
      done({red:pixel[0]>240&&pixel[1]<130,contrast:Math.sqrt(squares/count-(sum/count)**2)})
    })),{x:other.x,z:other.z})
  }
  const update=async frames=>{
    for(let i=0;i<frames;i++)advanceEffects(m,STEP)
    m.time--
    peer.send(JSON.stringify(m.snapshot()))
    await p.waitForFunction(time=>document.getElementById('time').textContent===time,'04:'+String(m.time%60))
  }
  const clear=await inspect()
  assert.ok(clear.red)
  for(const x of [me.x,me.x-.8,me.x+.8])launch(m,{...me,x},'smoke')
  await update(Math.ceil((FLIGHT_SECONDS.smoke+.7)/STEP))
  assert.equal(m.clouds.length,3)
  await label.waitFor({state:'hidden'})
  const smoke=await inspect()
  assert.ok(!smoke.red&&smoke.contrast<clear.contrast*.65,JSON.stringify({clear,smoke}))
  // A second effect can be active as the player encounters existing fog.
  // The daze compositing pass must retain the smoke from the first pass.
  await p.emulateMedia({reducedMotion:'no-preference'})
  me.blind=2.8
  await update(1)
  const both=await inspect()
  assert.ok(!both.red&&both.contrast<clear.contrast*.65)
  assert.match(await p.textContent('#visionStatus'),/眩晕/)
  await p.setViewportSize({width:880,height:540})
  await update(1)
  assert.ok(!(await inspect()).red)
  await p.emulateMedia({reducedMotion:'reduce'})
  await update(SMOKE_SECONDS/STEP)
  assert.ok((await inspect()).red)
  await label.waitFor({state:'visible'})
  launch(m,me,'flash')
  await update(Math.ceil(FLIGHT_SECONDS.flash/STEP)+3)
  await p.waitForSelector('#flashVeil:visible')
  const color=await p.locator('#flashVeil').evaluate(el=>getComputedStyle(el).backgroundColor)
  assert.equal(color,'rgb(65, 85, 114)')
  assert.ok(!(await inspect()).red)
  await label.waitFor({state:'hidden'})
  await update(Math.ceil(FLASH_SECONDS/STEP))
  assert.ok((await inspect()).red)
  await label.waitFor({state:'visible'})
  assert.equal(await p.isVisible('#flashVeil'),false)
  assert.deepEqual(errors,[])
  console.log('Three clouds, scene contrast, radar, nameplate, resize, reduced motion and recovery passed',clear,smoke)
}finally{await browser.close()}
