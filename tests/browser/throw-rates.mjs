import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {browserRates,trials,key,simulate,compare,metrics} from '../throw-rate-fixture.mjs'
import {motionTrials,checkGuide,predicted} from '../throw-motion.mjs'

const live=process.argv.includes('--live'),quick=process.argv.includes('--quick')
const moving=process.argv.includes('--moving')
const [html,game]=await Promise.all([readFile('index.html','utf8'),readFile('src/game.js','utf8')])
// Compile test-only recorders with the regular input handling, simulation,
// collision engine and WebGL view. Do not replace the flight or the clock.
async function measure({trial,hz,live}){
  cancelAnimationFrame(frame)
  if(!playing||paused||!sim)throw Error('No active match')
  const trace=emptyTrace()
  trace.rendered=[]
  sim.players=[me]
  view.reset()
  resetHud()
  prepare(sim,me,trial)
  sync()
  simClock=new MatchClock()
  const stamp=last=simAt=performance.now()
  const mouse=(down,bit,ms)=>{
    const event=new MouseEvent(down?'mousedown':'mouseup',{button:bit===1?0:2,
      buttons:down?throwButtons|bit:throwButtons&~bit,bubbles:true})
    Object.defineProperty(event,'timeStamp',{value:ms})
    canvas.dispatchEvent(event)
  }
  const buttons=trial.mode==='far'?[1]:trial.mode==='near'?[2]:[1,2]
  for(const bit of buttons)mouse(true,bit,stamp)
  run(stamp)
  cancelAnimationFrame(frame)
  const guide=view.effects.guide
  if(!guide?.visible||sim.projectiles.length)throw Error('Missing preview or early throw')
  trace.preview=point(guide.marker.position)
  const tick=sim.tick
  sim.tick=function(dt){
    tick.call(this,dt)
    record(this,trace)
  }
  const channel=new MessageChannel()
  const delay=ms=>new Promise(done=>setTimeout(done,ms))
  async function waitForTime(due){
    const rest=due-performance.now()
    if(rest>5)await delay(rest-2)
    while(performance.now()<due)await new Promise(done=>{
      channel.port1.onmessage=done
      channel.port2.postMessage(0)
    })
    return performance.now()
  }
  try{
    let start=last=simAt=performance.now()
    const interval=1000/hz
    if(trial.motion){
      const {code,jump:leap,lead=0,steps}=trial.motion
      const keyEvent=(code,down,ms)=>{
        const e=new KeyboardEvent(down?'keydown':'keyup',{code})
        Object.defineProperty(e,'timeStamp',{value:ms})
        document.dispatchEvent(e)
      }
      if(code)keyEvent(code,true,start)
      const takeoff=start+lead*STEP*1000
      const release=takeoff+steps*STEP*1000+7
      let jumped=false
      for(let i=0;;i++){
        const due=Math.min(release,start+i*interval)
        const ms=live?await waitForTime(due):due
        if(leap&&!jumped&&ms>=takeoff){
          keyEvent('Space',true,takeoff)
          keyEvent('Space',false,takeoff)
          jumped=true
        }
        if(ms>=release){start=ms;break}
        run(ms)
        cancelAnimationFrame(frame)
      }
      trace.guide=captureGuide(guide,me,sim.tickNumber)
      trace.preview=trace.guide.end
    }
    for(const bit of buttons)mouse(false,bit,start)
    let previous=start,due=1,frames=0,maxGap=0
    while(!trace.end){
      if(!live&&frames%50===49)await delay(0)
      const target=start+due*interval
      const ms=live?await waitForTime(target):target
      run(ms)
      cancelAnimationFrame(frame)
      frames++
      maxGap=Math.max(maxGap,ms-previous)
      previous=ms
      if(!playing||paused||ms-start>2900)throw Error('Throw failed to complete')
      const b=sim.projectiles[0]
      if(b){
        const item=view.effects.items.get(b.id)
        if(!item?.visible||view.effects.guide.visible)throw Error('Missing live projectile')
        trace.rendered.push({age:b.age,...point(item.position)})
      }
      due=live?Math.max(due+1,Math.floor((ms-start)/interval)+1):due+1
    }
    const blast=view.effects.blasts.items.get(sim.explosions[0]?.id)
    if(!blast||sim.projectiles.length||me.ammo[trial.slot])throw Error('Unexpected terminal state')
    trace.drawn=point(blast.position)
    trace.actualHz=frames*1000/(previous-start)
    trace.frames=frames
    trace.maxGap=maxGap
    return trace
  }finally{
    sim.tick=tick
    channel.port1.close()
    channel.port2.close()
  }
}

const entry=game+"\nimport {prepare,emptyTrace,record,point} from '../tests/throw-rate-fixture.mjs'\nimport {captureGuide} from '../tests/throw-motion.mjs'\nwindow.measure="+measure.toString()
const bundle=await build({stdin:{contents:entry,resolveDir:resolve('src')},bundle:true,write:false,format:'iife',
  minify:true,target:'es2020',loader:{'.webp':'dataurl'}})
const source=html.slice(0,html.indexOf('<script>'))+'<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const results=[],errors=[]
try{
  await mkdir('.qa',{recursive:true})
  const page=await b.newPage({viewport:{width:480,height:300},reducedMotion:'no-preference'})
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  await page.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true})))
  await page.route('http://127.0.0.1/',r=>r.fulfill({body:source,contentType:'text/html; charset=utf-8'}))
  await page.goto('http://127.0.0.1/')
  await page.click('#start')
  await page.waitForSelector('#game:visible')
  const baseline=new Map(trials.map(t=>[key(t),simulate(t,60)]))
  for(const hz of quick?[30,144]:browserRates){
    const rows=[]
    const cases=moving?(quick?motionTrials.filter(t=>t.mode==='near'):motionTrials):quick?[trials[0],trials[5],trials[7],trials[9]]:trials
    for(const trial of cases){
      const measured=await page.evaluate(arg=>window.measure(arg),{trial,hz,live})
      const base=moving?predicted(trial,measured.guide):baseline.get(key(trial))
      const guide=moving?checkGuide(measured.guide,measured,base):undefined
      if(moving&&(!guide.exact||guide.end>1e-7||guide.hits>1e-7||guide.arc>1e-7||guide.time>1e-8))
        throw Error(key(trial)+' '+hz+' Hz '+JSON.stringify(guide))
      const diff=compare(trial,base,measured)
      assert.deepEqual(measured.drawn,{x:measured.end.x,y:measured.end.y,z:measured.end.z})
      assert.ok(measured.rendered.length>2)
      if(!live)assert.ok(Math.abs(measured.actualHz-hz)<1e-6)
      assert.deepEqual(errors,[])
      const row={key:key(trial),hz,actualHz:measured.actualHz,maxGap:measured.maxGap,
        rendered:measured.rendered.length,steps:measured.path.length-measured.hits.length,
        ...metrics(measured),hits:measured.hits,end:measured.end,diff}
      // Save real mesh samples for overlaying each cadence on the reference.
      if(moving){
        Object.assign(row,{guide,pose:measured.guide.player})
        if(!live){
          row.line=measured.guide.vertices
          row.trajectory=measured.path.map(p=>[p.x,p.y,p.z,p.age])
        }
      }else if(!live)row.samples=measured.rendered
      rows.push(row)
      results.push(row)
    }
    const actual=rows.map(r=>r.actualHz)
    const error=Math.max(...rows.flatMap(r=>Object.values(r.diff)))
    console.log(live?'paced':'fixed',hz,'Hz',rows.length,'throws, observed',Math.min(...actual).toFixed(1),'-',Math.max(...actual).toFixed(1),'max deviation',error)
  }
}finally{
  await b.close()
  await writeFile('.qa/throw-'+(moving?'motion-':'rates-')+(live?'live':'fixed')+(quick?'-quick':'')+'.json',JSON.stringify(results,null,2))
}
