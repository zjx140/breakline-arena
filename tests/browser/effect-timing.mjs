import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {build} from 'esbuild'

const rates=[30,60,75,90,120,144,165,240]
const full=process.argv.includes('--webgl')
const paced=process.argv.includes('--paced')
const mode=full?(paced?'live':'webgl'):(paced?'paced':'fixed')
// Compile the real game with a test-only way to deliver frame timestamps
// and put two projectiles on their last flight tick. No hooks ship in HTML.
const [html,game]=await Promise.all([readFile('index.html','utf8'),readFile('src/game.js','utf8')])
const probe=`
import {launch,FLIGHT_SECONDS,inSmoke} from './utility.js'
import {flashFrame} from './utility-view.js'
window.measureEffects=async function(mode,hz){
  cancelAnimationFrame(frame)
  if(!playing||paused||!sim)throw Error('No active solo match')
  const realTime=mode==='paced'||mode==='live'
  const render=mode==='native'||mode==='webgl'||mode==='live'
  const original=view.draw
  // Real-time pacing at high rates tests the simulation, camera projection
  // and DOM without the software GPU. Native and WebGL trials draw every frame.
  if(!render)view.draw=(_,player)=>flashFrame(player,false,view.camera,innerHeight)
  sim.players=[me]
  sim.time=300
  simClock=new MatchClock()
  Object.assign(me,{x:8.4,y:0,z:5,yaw:0,pitch:0,blind:0})
  yaw=pitch=0
  // The flash resolves first. The smoke then centres on the eye, so the
  // smoke-in-view indicator lasts until removal, including its thinning tail.
  for(const kind of ['smoke','flash']){
    launch(sim,me,kind)
    Object.assign(sim.projectiles.at(-1),{x:me.x,y:1.58,z:kind==='flash'?2:me.z,
      dx:0,dy:0,dz:0,age:FLIGHT_SECONDS[kind]-STEP})
  }
  sim.tick()
  sync()
  if(me.blind!==6||sim.clouds.length!==1||sim.clouds[0].age!==0)throw Error('Bad test burst')
  if(render){
    const gl=view.renderer.getContext()
    view.draw(sim,{...me,blind:2.8},0,0,0)
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4))
  }
  const status=$('visionStatus'),veil=$('flashVeil'),target=$('target')
  const nextFrame=()=>new Promise(requestAnimationFrame)
  const delay=ms=>new Promise(done=>setTimeout(done,ms))
  const channel=new MessageChannel()
  async function until(target){
    const rest=target-performance.now()
    if(rest>5)await delay(rest-2)
    while(performance.now()<target)await new Promise(done=>{
      channel.port1.onmessage=done
      channel.port2.postMessage(0)
    })
    return performance.now()
  }
  const startTick=sim.tickNumber
  const start=last=simAt=mode==='native'?await nextFrame():performance.now()
  let whiteEnd,flashEnd,smokeEnd,maxStep=0,frames=0,due=0,wasDizzy=false
  let prior=start
  while(smokeEnd==null){
    let stamp=start+due
    if(frames){
      if(mode==='native')stamp=await nextFrame()
      if(realTime)stamp=await until(stamp)
      if(mode==='webgl'&&frames%32===0)await delay(0)
    }
    run(stamp)
    cancelAnimationFrame(frame)
    const ms=stamp-start
    maxStep=Math.max(maxStep,stamp-prior)
    prior=stamp
    if(!frames&&(veil.hidden||Number(veil.style.opacity)!==1||!status.textContent.includes('闪光致盲')))throw Error('Missing whiteout')
    if(whiteEnd==null&&status.textContent.includes('眩晕中')){
      whiteEnd=ms
      if(sim.tickNumber-startTick<120)throw Error('Premature daze')
    }
    if(!veil.hidden&&Number(veil.style.opacity)<.5&&target.style.translate)wasDizzy=true
    if(whiteEnd==null&&Number(veil.style.opacity)!==1)throw Error('Whiteout released early')
    if(flashEnd==null&&veil.hidden){
      if(me.blind||target.style.translate||!status.textContent.includes('烟幕中'))throw Error('Incomplete recovery')
      flashEnd=ms
    }
    if(sim.clouds.length){
      if(!inSmoke(sim.clouds,me.x,me.y+1.58,me.z))throw Error('Smoke cut off early')
    }else{
      if(!status.hidden||sim.tickNumber-startTick<480)throw Error('Wrong smoke lifetime')
      smokeEnd=ms
    }
    if(ms>10000||!playing||paused)throw Error('Match clock stalled')
    frames++
    const interval=hz?1000/hz:0
    due=realTime?Math.max(due+interval,(Math.floor(ms/interval)+1)*interval):frames*interval
  }
  channel.port1.close()
  channel.port2.close()
  view.draw=original
  if(!wasDizzy||flashEnd==null)throw Error('Missing daze or clear phase')
  return {mode,hz,frames:frames-1,measuredHz:(frames-1)*1000/smokeEnd,maxStep,
    white:whiteEnd,daze:flashEnd-whiteEnd,total:flashEnd,smoke:smokeEnd}
}
`
const code=await build({stdin:{contents:game+probe,resolveDir:resolve('src')},bundle:true,write:false,
  loader:{'.webp':'dataurl'},format:'iife',target:'es2020',minify:true})
const pageSource=html.slice(0,html.indexOf('<script>'))+'<script>'+code.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const results=[],errors=[]
try{
  await mkdir('.qa',{recursive:true})
  const p=await b.newPage({viewport:{width:480,height:300},reducedMotion:'no-preference'})
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  await p.route('http://127.0.0.1/',r=>r.fulfill({body:pageSource,contentType:'text/html; charset=utf-8'}))
  await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true})))
  await p.goto('http://127.0.0.1/')
  await p.click('#start')
  await p.waitForSelector('#game:visible')
  async function run(mode,hz){
    const data=await p.evaluate(([mode,hz])=>window.measureEffects(mode,hz),[mode,hz])
    const row=Object.fromEntries(Object.entries(data).map(([k,v])=>[k,typeof v==='number'?+v.toFixed(3):v]))
    console.log(JSON.stringify(row))
    results.push(row)
    const tolerance=mode==='fixed'||mode==='webgl'?.001:data.maxStep+.1
    for(const [key,ms] of Object.entries({white:2000,daze:4000,total:6000,smoke:8000})){
      assert.ok(Math.abs(data[key]-ms)<=tolerance,key+' drifted '+(data[key]-ms)+' ms')
    }
    if(mode==='webgl'||mode==='fixed')assert.equal(data.frames,hz*8)
    assert.deepEqual(errors,[])
  }
  if(!full&&!paced)await run('native',0)
  for(const hz of rates)await run(mode,hz)
}finally{
  await b.close()
  await writeFile('.qa/effect-timing-'+mode+'.json',JSON.stringify(results,null,2))
}
