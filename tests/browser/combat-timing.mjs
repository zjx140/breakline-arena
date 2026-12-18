import {fixtureSource} from '../fixture-page.mjs'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {fork} from 'node:child_process'
import {createServer} from 'node:net'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {build} from 'esbuild'
import {Match} from '../../src/match.js'
import {arrange,trialStep} from './combat-fixture.js'

if(process.argv.includes('--host')){
  const tick=Match.prototype.tick
  let ready=false,trial
  process.on('message',()=>{ready=true})
  Match.prototype.tick=function(dt){
    if(ready){
      ready=false
      trial=arrange(this)
      process.send({life:trial.life})
    }
    trialStep(this,tick,dt,trial)
    if(trial?.spawn){process.send(trial);trial=null}
  }
  await import('../fixture-host.mjs')
}else await runTrials()

// Bundled into a test copy only. Sample the real presentation state passed
// into WebGL, the actor transforms, the owner's HUD and individual shot events.
async function probe({rate,life,when,fixed}){
  cancelAnimationFrame(frame)
  if(!playing||paused)throw Error('Inactive client')
  const draw=view.draw,shot=view.shot,step=sim?.tick
  const data={rate,seat:myId,frames:0,maxGap:0,shots:[],reloadPose:0,drift:0}
  let trial,shown,start,prior,started=false,stopped=false,released=false
  if(sim){
    trial=arrange(sim)
    life=trial.life
    sync()
    simClock=new MatchClock()
    sim.tick=function(dt){trialStep(this,step,dt,trial)}
  }
  const points=[]
  view.draw=function(state,...rest){
    shown=state
    return draw.call(this,state,...rest)
  }
  view.shot=function(player,event,self,stamp,restore){
    if(player.id===0&&!restore&&player.life===life){
      data.shots.push([event.seq,event.tick])
      const ms=fixed?last:performance.now()
      data.first??=ms
      data.last=ms
    }
    return shot.call(this,player,event,self,stamp,restore)
  }
  const channel=new MessageChannel()
  const delay=ms=>new Promise(done=>setTimeout(done,ms))
  const interval=1000/rate
  const origin=last=simAt=performance.now()
  let due=origin
  const dispatch=(target,event,ms)=>{
    if(fixed)Object.defineProperty(event,'timeStamp',{value:ms})
    target.dispatchEvent(event)
  }
  const w=down=>dispatch(document,new KeyboardEvent(down?'keydown':'keyup',{code:'KeyW'}),origin+(down?0:1500))
  const trigger=down=>dispatch(canvas,new MouseEvent(down?'mousedown':'mouseup',
    {button:0,buttons:down?1:0,bubbles:true}),due)
  try{
    while(!data.spawn){
      if(!fixed){
        if(due-performance.now()>5)await delay(due-performance.now()-2)
        while(performance.now()<due)await new Promise(done=>{
          channel.port1.onmessage=done
          channel.port2.postMessage(0)
        })
      }else if(data.frames%36===0)await delay(0)
      const now=fixed?due:performance.now()
      if(!playing||paused||now-origin>13500)throw Error('Stalled '+JSON.stringify({data,remaining:state.players[0].spawnIn,ammo:state.players[0].ammo[0],paused}))
      const elapsed=fixed?now-origin:performance.timeOrigin+now-when
      if(myId===0){
        if(!started&&elapsed>=-1e-8){w(true);trigger(true);started=true;data.down=elapsed}
        if(!stopped&&elapsed>=1500-1e-8){w(false);stopped=true;data.heldMs=fixed?1500:elapsed-data.down}
        if(!released&&me.reload){trigger(false);released=true}
      }
      run(now)
      cancelAnimationFrame(frame)
      const subject=shown.players[0],own=myId===0,actor=view.actors[0].a
      const tick=shown.tickNumber??shown.tick
      if(!start&&elapsed>=-1e-8)start=now
      if(start!==undefined){
        if(prior!==undefined)data.maxGap=Math.max(data.maxGap,now-prior)
        prior=now
        data.frames++
      }
      if(subject.life===life&&subject.hp>0){
        const position=own?view.camera.position:actor.position
        data.drift=Math.max(data.drift,Math.abs(position.z-subject.z),Math.abs(position.x-subject.x))
        const travelled=7-position.z
        if(travelled>.6&&travelled<8.4)points.push({tick,now,z:position.z})
        if(subject.reload>0){
          data.reload??=now
          if(own){
            if(!$('info').textContent.startsWith('换弹中')||Number($('ammo').textContent)!==0)throw Error('Missing reload progress')
            data.reloadPose=1
          }else{
            const arms=actor.getObjectByName('arms0false')
            const tilt=arms.parent.parent.rotation.z
            const expected=.56*Math.sin(Math.PI*(1-subject.reload/1.9))
            if(Math.abs(tilt-expected)>.0001)throw Error('Incorrect third person reload pose')
            data.reloadPose=Math.max(data.reloadPose,tilt)
          }
        }else if(data.reload&&!data.loaded){
          if(subject.ammo[0]!==50||own&&Number($('ammo').textContent)!==50)throw Error('Magazine restored at wrong time')
          data.loaded=now
        }
      }
      if(subject.life===life&&subject.hp<=0){
        if(own&&$('respawn').hidden)throw Error('No respawn indicator')
        data.death??=now
      }
      if(data.death&&subject.hp>0&&subject.life!==life){
        if(own?!$('respawn').hidden:!actor.visible)throw Error('Missing respawn')
        data.spawn=now
      }
      due=fixed?origin+data.frames*interval:Math.max(due+interval,origin+(Math.floor((now-origin)/interval)+1)*interval)
    }
    const first=points[0],end=points.at(-1)
    data.speed=(first.z-end.z)*60/(end.tick-first.tick)
    // Fit the steady part of the visible path to wall time. Including all
    // frames avoids bias from a stationary sub-frame at either endpoint.
    const average=points.reduce((sum,p)=>sum+p.now,0)/points.length
    const span=points.reduce((sum,p)=>sum+(p.now-average)**2,0)
    data.screenSpeed=points.reduce((sum,p)=>sum+(p.now-average)*(first.z-p.z),0)*1000/span
    data.hz=(data.frames-1)*1000/(data.spawn-start)
    data.burstMs=data.last-data.first
    data.loadMs=data.loaded-data.reload
    data.respawnMs=data.spawn-data.death
    return {data,trial}
  }finally{
    view.draw=draw
    view.shot=shot
    if(sim)sim.tick=step
    channel.port1.close()
    channel.port2.close()
    last=simAt=performance.now()
    frame=requestAnimationFrame(run)
  }
}

async function runTrials(){
  const lan=process.argv.includes('--lan'),fixed=!lan&&!process.argv.includes('--live')
  const quick=process.argv.includes('--quick')
  const rates=[30,60,75,90,120,144,165,240]
  const name=lan?'lan':fixed?'fixed':'live'
  await mkdir('.qa',{recursive:true})
  const [html,game]=await Promise.all([readFile('index.html','utf8'),fixtureSource()])
  const entry=game+"\nimport {arrange,trialStep} from '../tests/browser/combat-fixture.js'\n"+
    'window.measureCombat='+probe.toString()+'\nwindow.actorLife=()=>state?.players[0]?.life'
  const code=await build({stdin:{contents:entry,resolveDir:resolve('src')},bundle:true,write:false,
    loader:{'.webp':'dataurl'},format:'iife',target:'es2020',minify:true})
  const source=html.slice(0,html.indexOf('<script>'))+'<script>'+code.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
  let server,stopped,url='http://127.0.0.1/'
  const clients=[],errors=[],results=[]
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  try{
    if(lan){
      const listener=createServer()
      listener.listen(0,'127.0.0.1')
      await once(listener,'listening')
      const {port}=listener.address()
      await new Promise(done=>listener.close(done))
      url='http://127.0.0.1:'+port+'/'
      const wallets=await mkdtemp(resolve('.qa/combat-test-'))
      server=fork(new URL(import.meta.url),['--host'],{windowsHide:true,stdio:['ignore','pipe','inherit','ipc'],
        env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:wallets}})
      stopped=once(server,'exit')
      await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host failed to start'))])
    }
    for(const seat of lan?[0,5,1]:[0]){
      const page=await browser.newPage({viewport:{width:480,height:300}})
      page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
      page.on('websocket',ws=>ws.on('socketerror',error=>errors.push(String(error))))
      if(!lan)await page.route(url,r=>r.fulfill({body:source,contentType:'text/html; charset=utf-8'}))
      await page.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({primary:'p90',quality:0,music:false,muted:true})))
      await page.goto(url)
      // Use a real same-origin local document for the room connection.
      // A fulfilled interception has no local address in Chromium.
      if(lan)await page.setContent(source)
      if(lan)for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]'])await page.click(selector)
      await page.click('#start')
      await page.waitForSelector('#game:visible',{timeout:8500}).catch(async e=>{
        console.log('Joining failed',await page.evaluate(()=>[location.href,document.getElementById('toast').textContent,document.getElementById('title').textContent,document.getElementById('modeTitle').textContent,document.getElementById('modeDetail').textContent]))
        throw e
      })
      console.log('joined seat',seat)
      clients.push({page,seat})
    }
    for(let i=0;i<(quick?1:rates.length);i++){
      let life,done
      if(lan){
        const ready=once(server,'message',{signal:AbortSignal.timeout(10000)})
        server.send('prepare')
        life=(await ready)[0].life
        done=once(server,'message',{signal:AbortSignal.timeout(22000)})
        done.catch(()=>{})
        await Promise.all(clients.map(({page})=>page.waitForFunction(n=>window.actorLife()===n,life)))
      }
      const when=Date.now()+450
      const views=await Promise.all(clients.map(({page},j)=>page.evaluate(args=>window.measureCombat(args),
        {rate:rates[(i+[0,3,5][j])%rates.length],life,when,fixed})))
      const trial=lan?(await done)[0]:views[0].trial
      const rows=views.map(v=>v.data)
      results.push({trial,rows})
      console.log(name,rates[i],'shots, burst ms, reload ms, speed, respawn ms',trial.shots.length,trial.burstMs.toFixed(2),trial.loadMs,trial.speed.toFixed(4),trial.respawnMs)
      assert.equal(trial.shots.length,50)
      assert.equal(trial.shots.at(-1)[1]-trial.shots[0][1],200)
      assert.equal(trial.loadMs,1900)
      assert.equal(trial.respawnMs,3000)
      assert.ok(Math.abs(trial.speed-6.35)<1e-6)
      if(fixed)assert.equal(trial.moved,90,'a 1.5 s key hold must advance 90 ticks at every frame rate')
      assert.deepEqual(errors,[])
      for(const [j,row] of rows.entries()){
        console.log('View',row.seat,'actual fps, burst, reload, speed, respawn',...[row.hz,row.burstMs,row.loadMs,row.speed,row.respawnMs].map(n=>n.toFixed(2)))
        assert.equal(row.seat,clients[j].seat)
        assert.deepEqual(row.shots,trial.shots)
        assert.ok(row.reloadPose>.54)
        assert.ok(row.drift<1e-7)
        assert.ok(Math.abs(row.speed-6.35)<1e-6)
        assert.ok(Math.abs(row.screenSpeed-6.35)<.2,'observed speed outside tolerance')
        for(const k of ['burstMs','loadMs','respawnMs']){
          const limit=fixed?1000/row.rate+.01:row.maxGap+(lan?1000/30:0)+1
          assert.ok(Math.abs(row[k]-trial[k])<=limit,k+' outside one frame and broadcast interval')
        }
      }
    }
  }finally{
    await browser.close()
    if(server){server.kill();await stopped}
    await writeFile('.qa/combat-timing-'+name+(quick?'-quick':'')+'.json',JSON.stringify(results,null,2))
  }
}
