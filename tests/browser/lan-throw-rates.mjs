import {fixtureSource} from '../fixture-page.mjs'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {build} from 'esbuild'
import {Match,STEP} from '../../src/match.js'
import {flightPosition} from '../../src/utility.js'
import {browserRates,trials,prepare,record,emptyTrace,key,simulate,compare,metrics,distance} from '../throw-rate-fixture.mjs'
import {motionTrials,predicted,checkGuide} from '../throw-motion.mjs'

if(process.argv.includes('--host')){
  const tick=Match.prototype.tick
  let request,trace
  process.on('message',trial=>{request=trial})
  Match.prototype.tick=function(){
    if(request){
      const trial=request,owner=this.players[0]
      request=null
      prepare(this,owner,trial)
      const open=trial.scene==='flat'||(trial.motion&&!trial.motion.wall)
      const positions=open?[[4,6],[4,4],[4,2],[4,-1],[9,-6],[10.5,-3],[10.6,1],[12,4],[12,6]]:
        [[-3,4],[-2,6],[-1,7],[.3,8],[2,8],[4,7],[5,6],[5,5],[5,4]]
      for(const target of this.players.slice(1).filter(p=>!p.bot)){
        const [x,z]=positions[target.id-1]
        Object.assign(target,{x,y:0,z,yaw:Math.atan2(x-(open?8.4:2.8),z-(open?3:4)),
          pitch:-.15,life:target.life+1,blind:0})
      }
      trace=emptyTrace()
      process.send({life:owner.life})
    }
    const bots=this.players.map(p=>p.bot)
    for(const p of this.players)p.bot=false
    tick.call(this,STEP)
    this.players.forEach((p,i)=>p.bot=bots[i])
    if(trace){
      record(this,trace)
      if(trace.end){process.send(trace);trace=null}
    }
  }
  await import('../fixture-host.mjs')
}else await main()

// Every page renders from the actual WebSocket feed on its own wall-clock
// schedule. Observe the drawn meshes as well as the incoming contact events.
async function sample({trial,hz,start}){
  cancelAnimationFrame(frame)
  const draw=view.draw,ws=socket
  let shown
  view.draw=function(world,...args){shown=world;return draw.call(this,world,...args)}
  const events=[],rendered=[],channel=new MessageChannel()
  function listen(e){
    const packet=JSON.parse(e.data)
    if(packet.events)events.push(...packet.events.filter(e=>['throw','bounce','effect'].includes(e.type)))
  }
  ws.addEventListener('message',listen)
  const interval=1000/hz
  const motion=trial.motion
  const keyEvent=(code,down)=>document.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code}))
  let started=false,jumped=false,guide
  function atRelease(p){
    if(!motion)return true
    const travel=Math.hypot(p.x-trial.x,p.z-trial.z)
    if(!started){
      if(motion.code)keyEvent(motion.code,true)
      started=true
    }
    if(!motion.jump)return travel>=motion.steps*5.8/60-1e-6
    if(!jumped){
      if(travel<(motion.lead??0)*5.8/60-1e-6)return false
      keyEvent('Space',true)
      keyEvent('Space',false)
      jumped=true
      return false
    }
    if(p.grounded)return false
    if(motion.steps===8)return p.y>=.69&&p.vy>1.5
    if(motion.steps===20)return p.y>1.15&&Math.abs(p.vy)<1.25
    return p.vy<0&&p.y<=.8
  }
  const buttons=trial.mode==='far'?[1]:trial.mode==='near'?[2]:[1,2]
  function action(down){
    for(const bit of buttons)canvas.dispatchEvent(new MouseEvent(down?'mousedown':'mouseup',
      {button:bit===1?0:2,buttons:down?throwButtons|bit:throwButtons&~bit,bubbles:true}))
  }
  try{
    if(!playing||paused)throw Error('Inactive client')
    if(myId===0)action(true)
    let due=performance.now(),first,prior,preview,launched=false,frames=0,maxGap=0
    while(true){
      const remaining=due-performance.now()
      if(remaining>5)await new Promise(done=>setTimeout(done,remaining-2))
      while(performance.now()<due)await new Promise(done=>{
        channel.port1.onmessage=done
        channel.port2.postMessage(0)
      })
      const now=performance.now()
      if(myId===0&&!launched&&preview&&performance.timeOrigin+now>=start&&atRelease(shown.players[0])){
        if(motion)guide=captureGuide(view.effects.guide,shown.players[0],shown.tick)
        action(false)
        launched=true
      }
      run(now)
      cancelAnimationFrame(frame)
      const g=view.effects.guide
      if(g?.visible){
        if(myId!==0)throw Error('Remote preview')
        preview=point(g.marker.position)
      }
      const b=shown.projectiles[0]
      if(b){
        const obj=view.effects.items.get(b.id)
        if(!obj||b.mode!==trial.mode||b.kind!==trial.kind||g?.visible)throw Error('Wrong displayed projectile')
        rendered.push({age:b.age,...point(obj.position)})
        first??=now
      }
      if(first!==undefined){
        if(prior!==undefined)maxGap=Math.max(maxGap,now-prior)
        prior=now
        frames++
      }
      const e=shown.explosions[0]
      if(e){
        if(b||e.kind!==trial.kind||e.mode!==trial.mode||shown.players[0].ammo[trial.slot])throw Error('Wrong detonation state')
        const blast=view.effects.blasts.items.get(e.id)
        if(!blast||!first||frames<4)throw Error('Insufficient flight or missing blast')
        return {seat:myId,hz,actualHz:(frames-1)*1000/(now-first),maxGap,events,rendered,preview,guide,end:point(blast.position)}
      }
      if(!playing||paused||performance.timeOrigin+now>start+5500)throw Error('Timed out in seat '+myId)
      due+=interval
      if(due<=now)due+=interval*Math.ceil((now-due)/interval)
    }
  }finally{
    if(myId===0&&motion?.code)keyEvent(motion.code,false)
    view.draw=draw
    channel.port1.close()
    channel.port2.close()
    ws.removeEventListener('message',listen)
    last=performance.now()
    frame=requestAnimationFrame(run)
  }
}

async function main(){
  const quick=process.argv.includes('--quick')
  const moving=process.argv.includes('--moving')
  const full=process.argv.includes('--full')
  const seats=full?[0,5,1,6,2,7,3,8,4,9]:[0,5,1]
  const output='.qa/throw-'+(moving?'motion-':'rates-')+'lan'+(full?'-ten':'')+(quick?'-quick':'')+'.json'
  await mkdir('.qa',{recursive:true})
  const [html,game,wallets]=await Promise.all([readFile('index.html','utf8'),fixtureSource(),
    mkdtemp(resolve('.qa/throw-rate-host-'))])
  const entry=game+"\nimport {point} from '../tests/throw-rate-fixture.mjs'\nimport {captureGuide} from '../tests/throw-motion.mjs'\nwindow.sampleThrow="+sample.toString()+
    '\nwindow.readyTrial=()=>state?.players[0]?.life'
  const bundle=await build({stdin:{contents:entry,resolveDir:resolve('src')},bundle:true,write:false,minify:true,
    target:'es2020',format:'iife',loader:{'.webp':'dataurl'}})
  const source=html.slice(0,html.indexOf('<script>'))+'<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(done=>probe.close(done))
  const server=fork(new URL(import.meta.url),['--host'],{windowsHide:true,stdio:['ignore','pipe','inherit','ipc'],
    env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:wallets}})
  const stopped=once(server,'exit'),rows=[],clients=[],errors=[]
  const ack=()=>once(server,'message',{signal:AbortSignal.timeout(15000)}).then(r=>r[0])
  let browser
  try{
    await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host failed to start'))])
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    for(const seat of seats){
      const p=await browser.newPage({viewport:{width:480,height:300},reducedMotion:'no-preference'})
      p.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,320))})
      await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({music:false,muted:true,quality:0})))
      await p.goto('http://127.0.0.1:'+port)
      await p.setContent(source)
      for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(selector)
      await p.waitForSelector('#game:visible')
      clients.push(p)
      if(full)console.log('Connected seat',seat)
    }
    const refs=new Map(trials.map(t=>[key(t),simulate(t,60)]))
    for(let i=0;i<(quick||full?1:browserRates.length);i++){
      const rates=full?[60,30,75,90,120,144,165,240,50,100]:[0,3,5].map(n=>browserRates[(i+n)%browserRates.length])
      const cases=moving?(quick?motionTrials.filter((t,j)=>j%6===0):motionTrials):quick?[trials[0],trials[5],trials[6],trials[10]]:trials
      for(const trial of cases){
        const ready=ack()
        server.send(trial)
        const {life}=await ready
        const result=ack()
        result.catch(()=>{})
        await Promise.all(clients.map(p=>p.waitForFunction(n=>window.readyTrial()===n,life)))
        const start=Date.now()+(full?550:220)
        const views=await Promise.all(clients.map((p,j)=>p.evaluate(config=>window.sampleThrow(config),{trial,hz:rates[j],start})))
        const trace=await result,shownGuide=views[0].guide
        const base=moving?predicted(trial,shownGuide):refs.get(key(trial))
        const guide=moving?checkGuide(shownGuide,trace,base):undefined
        if(moving)assert.ok(guide.exact&&guide.hits<1e-7&&guide.end<1e-7,key(trial)+' '+JSON.stringify(guide))
        const diff=compare(trial,base,trace)
        assert.deepEqual(views.map(r=>r.seat),seats)
        assert.deepEqual(errors,[])
        const observations=views.map(view=>{
          const {seat,hz,actualHz,maxGap,events,rendered,preview,end}=view
          assert.deepEqual(events,views[0].events)
          assert.equal(events.filter(e=>e.type==='throw').length,1)
          assert.equal(events.filter(e=>e.type==='effect').length,1)
          const hits=events.filter(e=>e.type==='bounce')
          assert.equal(hits.length,base.hits.length)
          const contacts=Math.max(0,...hits.map((e,j)=>distance(e,base.hits[j])))
          const render=Math.max(...rendered.map(s=>distance(s,flightPosition(base.path,s.age))))
          const burst=distance(end,base.end)
          const prediction=preview?distance(preview,base.end):0
          assert.ok([render,contacts,burst,prediction].every(v=>v<1e-7),JSON.stringify({seat,hz,render,contacts,burst,prediction}))
          return {seat,hz,actualHz,maxGap,frames:rendered.length,render,contacts,burst,prediction}
        })
        rows.push({key:key(trial),rates,...metrics(trace),hits:trace.hits,end:trace.end,diff,observations,
          guide,pose:shownGuide?.player,lag:shownGuide?trace.start-shownGuide.at:undefined})
        if(moving&&!quick&&rows.length%12===0){
          await writeFile(output,JSON.stringify(rows,null,2))
          console.log('Verified',rows.length,'moving throws through',key(trial))
        }
      }
      console.log('LAN',rates,'throws verified across all seats',rows.length)
    }
  }finally{
    await browser?.close()
    server.kill()
    await stopped
    await writeFile(output,JSON.stringify(rows,null,2))
  }
}
