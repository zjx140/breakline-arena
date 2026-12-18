import {strict as assert} from 'node:assert'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {Match,STEP} from '../../src/match.js'
import {launch,FLIGHT_SECONDS} from '../../src/utility.js'

// Keep clients in the same exposure and let the real host clock and
// WebSocket broadcast run freely. Only the initial burst is scripted.
if(process.argv.includes('--host')){
  const tick=Match.prototype.tick,join=Match.prototype.join
  let trigger=false,active
  process.on('message',()=>{trigger=true})
  Match.prototype.join=function(...args){
    const p=join.apply(this,args)
    Object.assign(p,{x:8.4,y:0,z:5,yaw:0,pitch:0})
    return p
  }
  Match.prototype.tick=function(){
    const owner=this.players[0],flags=this.players.map(p=>p.bot)
    for(const p of this.players)p.bot=false
    this.inputs={}
    if(trigger){
      trigger=false
      for(const kind of ['smoke','flash']){
        launch(this,owner,kind)
        Object.assign(this.projectiles.at(-1),{x:owner.x,y:1.58,z:kind==='flash'?2:owner.z,
          dx:0,dy:0,dz:0,age:FLIGHT_SECONDS[kind]-STEP})
      }
      active={start:this.tickNumber+1,when:performance.now()}
    }
    tick.call(this)
    this.players.forEach((p,i)=>p.bot=flags[i])
    if(!active)return
    const n=this.tickNumber-active.start
    if(!n)assert.ok(this.players.filter(p=>!p.bot).every(p=>p.blind===6))
    if(owner.blind<=4+1e-9)active.white??=n
    if(!owner.blind)active.total??=n
    if(!this.clouds.length){
      process.send({...active,smoke:n,elapsed:performance.now()-active.when})
      active=null
    }
  }
  await import('../fixture-host.mjs')
}else await main()

// Pace the unmodified client's game loop with the browser's wall clock.
// The server, packets, simulation steps and HUD receive no synthetic time.
function observe(){
  localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true}))
  const native=requestAnimationFrame.bind(window)
  const channel=new MessageChannel()
  const pending=new Map()
  let id=0,last=0,hz=0
  const cancel=cancelAnimationFrame.bind(window)
  window.cancelAnimationFrame=n=>n<0?pending.delete(n):cancel(n)
  window.prepareRate=rate=>{
    hz=rate
    window.observed={target:rate,frames:0,maxGap:0}
  }
  channel.port1.onmessage=({data:id})=>drive(id)
  function drive(id){
    if(!pending.has(id))return
    const now=performance.now(),period=1000/hz,left=last+period-now
    if(left>4)return setTimeout(()=>drive(id),left-2)
    if(left>0)return channel.port2.postMessage(id)
    last=now-last>2*period?now:last+period
    const callback=pending.get(id)
    pending.delete(id)
    callback(now)
    const r=window.observed
    if(r.end)return
    const status=document.getElementById('visionStatus')
    const white=status.textContent.includes('闪光致盲')
    const visible=!document.getElementById('flashVeil').hidden
    if(!r.start){
      if(!visible||!white)return
      r.start=now
      r.absoluteStart=performance.timeOrigin+now
    }
    if(r.previous)r.maxGap=Math.max(r.maxGap,now-r.previous)
    r.previous=now
    r.frames++
    const elapsed=now-r.start
    if(!white)r.white??=elapsed
    if(!visible)r.total??=elapsed
    if(status.hidden){
      r.smoke=elapsed
      r.end=performance.timeOrigin+now
      r.hz=(r.frames-1)*1000/elapsed
      r.daze=r.total-r.white
    }
  }
  window.requestAnimationFrame=fn=>{
    if(!hz)return native(fn)
    const n=--id
    pending.set(n,fn)
    channel.port2.postMessage(n)
    return n
  }
}

async function main(){
  await mkdir('.qa',{recursive:true})
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(done=>probe.close(done))
  const wallets=await mkdtemp(resolve('.qa/lan-timing-'))
  const server=fork(new URL(import.meta.url),['--host'],{windowsHide:true,
    stdio:['ignore','pipe','inherit','ipc'],env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:wallets}})
  const stopped=once(server,'exit'),errors=[],results=[]
  let browser
  try{
    await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host failed to start'))])
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    const clients=[]
    for(let i=0;i<2;i++){
      const p=await browser.newPage({viewport:{width:480,height:300},reducedMotion:'no-preference'})
      p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
      await p.addInitScript(observe)
      await p.goto('http://127.0.0.1:'+port)
      for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(selector)
      await p.waitForSelector('#game:visible')
      clients.push(p)
    }
    for(const rates of [[30,144],[60,240],[75,165],[90,120]]){
      await Promise.all(clients.map((p,i)=>p.evaluate(hz=>window.prepareRate(hz),rates[i])))
      const ack=once(server,'message',{signal:AbortSignal.timeout(20000)})
      server.send('burst')
      const [host]=await ack
      assert.deepEqual([host.white,host.total,host.smoke],[120,360,480])
      const rows=await Promise.all(clients.map(async p=>{
        await p.waitForFunction(()=>window.observed.end,null,{polling:50,timeout:6000})
        return p.evaluate(()=>window.observed)
      }))
      for(const r of rows){
        const {target,hz,white,daze,total,smoke,maxGap}=r
        console.log('LAN',JSON.stringify({target,hz,white,daze,total,smoke,maxGap},(_,v)=>typeof v==='number'?+v.toFixed(2):v))
        for(const [value,expected] of [[white,2000],[daze,4000],[total,6000],[smoke,8000]]){
          assert.ok(Math.abs(value-expected)<=maxGap+1000/30,'extra delay beyond a rendered frame and host packet')
        }
      }
      results.push({host,rows})
      assert.deepEqual(errors,[])
    }
  }finally{
    await browser?.close()
    server.kill()
    await stopped
    await writeFile('.qa/effect-timing-lan.json',JSON.stringify(results,null,2))
  }
}
