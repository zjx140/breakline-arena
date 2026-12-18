import assert from 'node:assert/strict'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {weapons} from '../../src/gear.js'

// Feed the real mouse listeners and compare the view's forward axis at
// every rendered frame, including transitions into and out of a life.
async function exercise({hz,sensitivity,zoom}){
  cancelAnimationFrame(frame)
  if(!locked||!live()||!sim)throw Error('An active locked game is required')
  sim.players=[me]
  resetHud()
  clearInput()
  s.sensitivity=sensitivity
  Object.assign(me,{yaw:0,pitch:0,blind:0,recoilX:0,recoilY:0})
  yaw=pitch=0
  aim=zoom
  simClock=new MatchClock()
  const origin=last=simAt=performance.now()+10
  const step=1000/hz,k=.0021*sensitivity/100/(zoom?current(me).zoom:1)
  let expectedYaw=0,expectedPitch=0,peak=0,n=0
  function draw(ms){
    run(origin+ms)
    cancelAnimationFrame(frame)
    const a=view.camera.matrixWorld.elements
    const target=[Math.sin(expectedYaw)*Math.cos(expectedPitch),-Math.sin(expectedPitch),
      Math.cos(expectedYaw)*Math.cos(expectedPitch)]
    const error=Math.max(Math.abs(yaw-expectedYaw),Math.abs(pitch-expectedPitch),
      Math.abs(a[8]-target[0]),Math.abs(a[9]-target[1]),Math.abs(a[10]-target[2]))
    peak=Math.max(peak,error)
    if(!(error<1e-7))throw Error(JSON.stringify({hz,sensitivity,zoom,ms,expectedYaw,expectedPitch,yaw,pitch,error}))
    n++
  }
  function event(type,dx,dy,time,samples){
    const args={bubbles:true,movementX:dx,movementY:dy,pointerType:'mouse'}
    const e=type==='pointermove'?new PointerEvent(type,args):new MouseEvent(type,args)
    Object.defineProperty(e,'timeStamp',{value:origin+time})
    if(samples)Object.defineProperty(e,'getCoalescedEvents',{value:()=>samples})
    canvas.dispatchEvent(e)
  }
  function packet(points){
    if(!points.length)return
    const samples=points.map(([timeStamp,movementX,movementY])=>({timeStamp:origin+timeStamp,movementX,movementY}))
    const sum=axis=>samples.reduce((v,p)=>v+p[axis],0)
    const x=sum('movementX'),y=sum('movementY'),t=points.at(-1)[0]
    event('pointermove',x,y,t,samples)
    event('mousemove',x,y,t)
  }
  try{
    // A smooth 1,500 px flick is split differently at every refresh rate.
    // Some individual DOM events exceed the maximum for one device report.
    let index=0
    for(let ms=0;ms<=250+step;ms+=step){
      const reports=[]
      while(index<200&&index+1<=ms+1e-8){
        const x=i=>Math.round(750*(1-Math.cos(Math.PI*i/200)))
        const dx=x(index+1)-x(index),dy=index%8===0?1:0
        reports.push([++index,dx,dy])
        expectedYaw-=dx*k
        expectedPitch-=dy*k
      }
      packet(reports)
      draw(ms)
    }
    const sweep=yaw
    // Repeat large warps for several frames. Stopping input must never
    // release a backlog. Also verify mixed valid motion in a damaged batch.
    for(let ms=300;ms<540;ms+=step){
      event('mousemove',960,-540,ms)
      event('mousemove',960,-540,ms+.1)
      event('mousemove',-640,360,ms+.2)
      event('mousemove',-640,360,ms+.3)
      draw(ms+1)
    }
    for(let ms=550;ms<660;ms+=step)draw(ms)
    packet([[701,4,-2],[702,960,540],[703,960,540],[704,-1,3]])
    expectedYaw-=3*k
    expectedPitch-=k
    draw(710)
    packet(Array.from({length:64},(_,i)=>[720+i*.05,40,0]))
    draw(724)
    event('mousemove',-4,-5,728)
    expectedYaw+=4*k
    expectedPitch+=5*k
    draw(730)
    draw(790)
    return {hz,sensitivity,zoom,frames:n,sweepDegrees:Math.abs(sweep*180/Math.PI),peak}
  }finally{
    clearInput()
    last=simAt=performance.now()
    frame=requestAnimationFrame(run)
  }
}

const [game,html]=await Promise.all([readFile('src/game.js','utf8'),readFile('index.html','utf8')])
const entry=game+'\nwindow.exercise='+exercise.toString()+
  '\nwindow.cameraState=()=>({yaw,pitch,locked,paused,life,sensitivity:s.sensitivity})'+
  '\nwindow.nextLife=()=>{me.hp=0;me.spawnIn=STEP}'
const built=await build({stdin:{contents:entry,resolveDir:resolve('src')},bundle:true,write:false,
  minify:true,target:'es2020',format:'iife',loader:{'.webp':'dataurl'}})
const pageSource=html.slice(0,html.indexOf('<script>'))+'<script>'+built.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const rows=[],errors=[]
try{
  await mkdir('.qa',{recursive:true})
  const p=await browser.newPage({viewport:{width:640,height:400}})
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(10000)
  await p.route('http://127.0.0.1/',r=>r.fulfill({body:pageSource,contentType:'text/html; charset=utf-8'}))
  await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true,sensitivity:999999})))
  await p.goto('http://127.0.0.1/')
  await p.click('#start')
  const waitLock=()=>p.waitForFunction(()=>window.cameraState()?.locked)
  await waitLock()
  assert.equal(await p.evaluate(()=>window.cameraState().sensitivity),220)
  for(const hz of [30,60,75,90,120,144,165,240]){
    for(const sensitivity of [20,100,220])for(const zoom of [false,true]){
      rows.push(await p.evaluate(config=>window.exercise(config),{hz,sensitivity,zoom}))
    }
    console.log('Verified camera axes',hz,'Hz, 20 / 100 / 220 percent, normal and zoomed')
  }
  for(const transition of ['blur','unlock','respawn','resize','visibility']){
    const {yaw,pitch,life,stamp}=await p.evaluate(()=>({...window.cameraState(),stamp:performance.now()}))
    await p.waitForTimeout(20)
    if(transition==='respawn'){
      await p.evaluate(()=>window.nextLife())
      await p.waitForFunction(previous=>window.cameraState().life>previous,life)
    }else if(transition==='resize')await p.setViewportSize({width:690,height:420})
    else if(transition==='visibility')await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    else{
      if(transition==='blur')await p.evaluate(()=>window.dispatchEvent(new Event('blur')))
      else await p.evaluate(()=>document.exitPointerLock())
      await p.click('[data-action=resume]')
      await waitLock()
    }
    await p.waitForTimeout(60)
    const baseline=await p.evaluate(()=>window.cameraState())
    if(transition!=='respawn')assert.deepEqual([baseline.yaw,baseline.pitch],[yaw,pitch])
    const after=await p.evaluate(old=>{
      for(const [dx,dy,timeStamp] of [[30,15,old],[640,-360],[640,-360],[5,-2]]){
        const event=new MouseEvent('mousemove',{movementX:dx,movementY:dy,bubbles:true})
        if(timeStamp!==undefined)Object.defineProperty(event,'timeStamp',{value:timeStamp})
        document.getElementById('world').dispatchEvent(event)
      }
      return window.cameraState()
    },stamp)
    const k=.0021*baseline.sensitivity/100
    assert.ok(Math.abs(after.yaw-baseline.yaw+5*k)<1e-7,transition+' horizontal')
    assert.ok(Math.abs(after.pitch-baseline.pitch-2*k)<1e-7,transition+' vertical')
    await p.waitForTimeout(100)
    assert.deepEqual(await p.evaluate(()=>window.cameraState()),after)
  }
  await p.close()
  const drag=await browser.newPage({viewport:{width:640,height:400}})
  drag.on('pageerror',e=>errors.push(e.message))
  await drag.route('http://127.0.0.1/',r=>r.fulfill({body:pageSource,contentType:'text/html; charset=utf-8'}))
  await drag.addInitScript(()=>{
    localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true,sensitivity:'invalid'}))
    HTMLCanvasElement.prototype.requestPointerLock=()=>Promise.reject(new DOMException('Unavailable','NotAllowedError'))
  })
  await drag.goto('http://127.0.0.1/')
  await drag.click('#start')
  await drag.waitForSelector('#game:visible')
  const read=()=>drag.evaluate(()=>window.cameraState())
  const idle=await read()
  assert.equal(idle.locked,false)
  assert.equal(idle.sensitivity,100)
  await drag.mouse.move(320,200)
  assert.deepEqual(await read(),idle)
  await drag.mouse.down({button:'right'})
  await drag.mouse.move(350,215,{steps:5})
  const turned=await read()
  const k=.0021/weapons.ak.zoom
  assert.ok(Math.abs(turned.yaw-idle.yaw+30*k)<1e-7)
  assert.ok(Math.abs(turned.pitch-idle.pitch+15*k)<1e-7)
  await drag.evaluate(()=>{
    for(const clientX of [1350,2350,350]){
      document.dispatchEvent(new MouseEvent('mousemove',{buttons:2,clientX,clientY:215}))
    }
  })
  assert.deepEqual(await read(),turned)
  await drag.mouse.up({button:'right'})
  await drag.mouse.move(500,280,{steps:6})
  assert.deepEqual(await read(),turned)
  assert.deepEqual(errors,[])
  await writeFile('.qa/look-stability.json',JSON.stringify(rows,null,2))
  console.log('Real scene frames',rows.reduce((n,r)=>n+r.frames,0),'maximum error',Math.max(...rows.map(r=>r.peak)))
  console.log('Blur, lock reacquisition, life change, resize, visibility, idle and unlocked dragging passed')
}finally{await browser.close()}
