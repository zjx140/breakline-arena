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
import {throwModes,FLIGHT_SECONDS,flightPosition} from '../../src/utility.js'

// The production host advances the flight. Freeze one instant in midair
// for a per-camera pixel comparison, then resume through the actual burst.
const places=[[8.4,7],[4,6.2],[4,4.3],[4,2.6],[4,.2],[4,-2.4],[9.5,-6],[10.4,1.1],[11.6,4],[12.2,6]]
const xyz=b=>[b.x,b.y,b.z]
function place(p,slot){
  const [x,z]=places[p.id]
  Object.assign(p,{life:p.life+1,x,y:0,z,yaw:p.id?Math.atan2(x-8.4,z-4.8):0,
    pitch:p.id?-.04:0,slot:p.id?0:slot,blind:0,press:0,held:false,aim:false,
    queuedThrow:false,shield:0,swap:0,cooldown:0,recoilX:0,recoilY:0,grounded:true})
  p.ammo[4]=p.ammo[5]=0
  if(!p.id)p.ammo[slot]=1
}
if(process.argv.includes('--host')){
  const orders=[],tick=Match.prototype.tick,snapshot=Match.prototype.snapshot
  let running=false,armed=false,omit=false,trace
  process.on('message',order=>orders.push(order))
  Match.prototype.snapshot=function(){
    const frame=snapshot.call(this)
    if(omit)frame.projectiles=[]
    return frame
  }
  Match.prototype.tick=function(){
    const order=orders.shift()
    if(order?.slot){
      running=omit=false;armed=true
      this.inputs={};this.loot.length=this.stations.length=0
      this.projectiles=[];this.clouds=[];this.explosions=[]
      this.players.forEach(p=>place(p,order.slot))
      trace=[]
      process.send({stage:'ready',life:this.players[0].life})
      return
    }
    if(order?.hide){omit=true;process.send({stage:'hidden'});return}
    if(order?.continue){omit=false;running=true}
    if(armed&&this.inputs[0]?.toss){running=true;armed=false}
    if(!running)return
    const flags=this.players.map(p=>p.bot)
    for(const p of this.players)p.bot=false
    tick.call(this,STEP)
    this.players.forEach((p,i)=>p.bot=flags[i])
    const b=this.projectiles[0]
    if(b){
      trace.push({tick:this.tickNumber,age:b.age,x:b.x,y:b.y,z:b.z,rotation:b.rotation,bounces:b.bounces,rolling:!!b.rolling})
      if(trace.length===21){
        running=false
        process.send({stage:'sample',id:b.id,tick:this.tickNumber,mode:b.mode,pos:xyz(b)})
      }
    }else if(this.explosions[0]?.age>.08){
      running=false
      process.send({stage:'burst',trace,blast:this.explosions[0],tick:this.tickNumber,ammo:this.players[0].ammo})
    }
  }
  await import('../fixture-host.mjs')
}else await main()

function watch(){
  localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true}))
  const Original=WebSocket
  window.WebSocket=class extends Original{
    constructor(...args){
      super(...args)
      this.addEventListener('message',({data})=>{
        const packet=JSON.parse(data)
        if(packet.type==='ready')window.seat=packet.id
        if(!packet.players)return
        window.latest=packet
        if(!window.stream)return
        const b=packet.projectiles[0]
        if(b)window.stream[packet.tick]=[b.id,b.mode,b.age,b.x,b.y,b.z,b.bounces,...b.rotation]
        window.events.push(...packet.events.filter(e=>['throw','bounce','effect','shot'].includes(e.type)))
      })
    }
  }
}

// Inspect actual Three.js transforms after each draw. No simulation or
// input methods are modified in the measured client.
function observe(){
  const draw=View.prototype.draw
  View.prototype.draw=function(state,me,...args){
    const result=draw.call(this,state,me,...args)
    const guide=this.effects.guide
    const ball=state.projectiles[0],item=this.effects.items.get(ball?.id)
    const effect=this.effects.blasts.items.get(state.explosions[0]?.id)
    if(window.recording&&item){
      const a=item.position
      window.rendered.set(state.tick,[ball.id,ball.age,a.x,a.y,a.z,ball.mode])
    }
    if(window.recording&&guide?.visible)window.sawPreview=true
    window.drawn={tick:state.tick,life:me.life,yaw:args[1],pitch:args[2],ball:!!item,preview:guide?.visible?guide.marker.position.toArray():null,
      end:effect?.position.toArray(),ammo:state.players[0].ammo}
    return result
  }
}

function pixels(base){
  return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const c=document.getElementById('world'),gl=c.getContext('webgl2')
    const values=new Uint8Array(c.width*c.height*4)
    gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,values)
    if(base)window.pixels=values
    let count=0
    if(!base)for(let i=0;i<values.length;i+=4){
      const old=window.pixels
      if(Math.max(Math.abs(old[i]-values[i]),Math.abs(old[i+1]-values[i+1]),Math.abs(old[i+2]-values[i+2]))>30)count++
    }
    done({count,error:gl.getError()})
  })))
}

async function main(){
  const quick=process.argv.includes('--quick')
  const seats=quick?[0,5,1]:[0,5,1,6,2,7,3,8,4,9]
  await mkdir('.qa',{recursive:true})
  const [html,game,wallets]=await Promise.all([readFile('index.html','utf8'),fixtureSource(),mkdtemp(resolve('.qa/throw-room-'))])
  const code=await build({stdin:{contents:game+'\n;('+observe.toString()+')()',resolveDir:resolve('src')},
    loader:{'.webp':'dataurl'},bundle:true,write:false,minify:true,format:'iife',target:'es2020'})
  const source=html.slice(0,html.indexOf('<script>'))+'<script>'+code.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(done=>probe.close(done))
  const server=fork(new URL(import.meta.url),['--host'],{windowsHide:true,stdio:['ignore','pipe','inherit','ipc'],
    env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:wallets}})
  const stopped=once(server,'exit'),pages=[],errors=[],report=[]
  const all=fn=>Promise.all(pages.map(fn))
  const message=async(stage,order)=>{
    const result=once(server,'message',{signal:AbortSignal.timeout(20000)})
    if(order)server.send(order)
    const [reply]=await result
    assert.equal(reply.stage,stage)
    return reply
  }
  let browser
  try{
    await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host failed to start'))])
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    for(const seat of seats){
      const p=await browser.newPage({viewport:{width:600,height:360}})
      p.setDefaultTimeout(20000)
      p.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,180))})
      await p.addInitScript(watch)
      await p.goto('http://127.0.0.1:'+port)
      await p.setContent(source)
      for(const button of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(button)
      await p.waitForFunction(()=>window.drawn&&window.latest)
      assert.equal(await p.evaluate(()=>window.seat),seat)
      pages.push(p)
      console.log('Connected seat',seat)
    }
    const owner=pages[0]
    await owner.mouse.move(300,180)
    const trials=['flash','smoke'].flatMap(kind=>['near','mid','far'].map(mode=>({kind,mode})))
    for(const kind of ['flash','smoke'])trials.push({kind,mode:'far',wall:true})
    for(const {kind,mode,wall=false} of trials){
      const slot=kind==='flash'?5:4
      const ready=await message('ready',{slot})
      await all(async p=>{
        await p.waitForFunction(life=>window.drawn.life===life,ready.life)
        await p.evaluate(()=>{
          window.events=[]
          window.stream={}
          window.rendered=new Map()
          window.sawPreview=false
          window.recording=true
        })
      })
      const button=mode==='near'?'right':'left'
      await owner.mouse.down({button})
      if(mode==='mid')await owner.mouse.down({button:'right'})
      if(wall){
        await owner.mouse.move(530,200,{steps:18})
        await owner.waitForFunction(()=>window.drawn.yaw<-.46&&window.drawn.pitch<-.03)
      }
      await owner.waitForFunction(label=>window.drawn.preview&&document.getElementById('throwLabel').textContent===label,throwModes[mode].label)
      const {preview:prediction,yaw,pitch}=await owner.evaluate(()=>window.drawn)
      const aim=await all(p=>p.evaluate(()=>[window.sawPreview,window.latest.projectiles.length]))
      for(let i=0;i<aim.length;i++)assert.deepEqual(aim[i],[i===0,0])
      const mark=message('sample')
      await owner.mouse.up({button})
      if(mode==='mid')await owner.mouse.up({button:'right'})
      if(wall)await owner.mouse.move(300,180,{steps:12})
      const sample=await mark
      assert.equal(sample.mode,mode)
      await all(p=>p.waitForFunction(t=>window.drawn.tick===t&&window.drawn.ball&&!window.drawn.preview,sample.tick))
      if(wall)assert.ok(Math.abs(await owner.evaluate(()=>window.drawn.yaw)-yaw)>.2,'look away after release')
      await all(p=>p.evaluate(pixels,true))
      await message('hidden',{hide:true})
      await all(p=>p.waitForFunction(()=>!window.drawn.ball))
      const counts=await all(p=>p.evaluate(pixels,false))
      console.log(kind,mode,'projectile pixels',counts.map(c=>c.count))
      const end=await message('burst',{continue:true})
      assert.equal(end.blast.id,sample.id)
      assert.equal(end.blast.mode,mode)
      assert.equal(end.blast.kind,kind)
      assert.equal(end.ammo[slot],0)
      await all(p=>p.waitForFunction(t=>window.drawn.tick===t&&window.drawn.end,end.tick))
      const observations=await all(p=>p.evaluate(()=>{
        window.recording=false
        return {seat:window.seat,events:window.events,stream:window.stream,
          render:[...window.rendered.values()],end:window.drawn.end,stock:window.drawn.ammo}
      }))
      const primary=observations[0]
      const hits=primary.events.filter(e=>e.type==='bounce')
      const path=[...end.trace,...hits,{...end.blast,age:end.blast.endAge,rolling:end.blast.endRolling}].sort((a,b)=>a.age-b.age)
      const expected=xyz(end.blast)
      const delta=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]))
      assert.ok(delta(prediction,expected)<1e-6)
      assert.equal(primary.events.filter(e=>e.type==='throw').length,1)
      assert.equal(primary.events.filter(e=>e.type==='effect').length,1)
      assert.ok(!primary.events.some(e=>e.type==='shot'))
      assert.ok(hits.length>0)
      if(wall)assert.ok(hits.some(h=>Math.abs(h.nx)>.9),'side wall bounce')
      const clients=[]
      for(const [i,entry] of observations.entries()){
        assert.deepEqual(entry.events,primary.events)
        assert.deepEqual(entry.stream,primary.stream)
        assert.equal(entry.stock[slot],0)
        assert.equal(counts[i].error,0)
        assert.ok(counts[i].count>3,'in-flight object missing in seat '+entry.seat)
        assert.ok(entry.render.length>=3)
        let error=0
        for(const [id,age,x,y,z,observedMode] of entry.render){
          assert.equal(id,sample.id)
          assert.equal(observedMode,mode)
          error=Math.max(error,delta([x,y,z],xyz(flightPosition(path,age))))
        }
        assert.ok(error<1e-6,'render drift '+entry.seat+' '+error)
        assert.ok(delta(entry.end,expected)<1e-7)
        clients.push({seat:entry.seat,pixels:counts[i].count,frames:entry.render.length,error})
      }
      assert.ok(Math.abs(end.blast.endAge-FLIGHT_SECONDS[kind])<1e-6)
      report.push({kind,mode,wall,yaw,pitch,projectile:sample.id,packets:Object.keys(primary.stream).length,
        prediction,expected,hits:hits.map(xyz),path:path.map(q=>[...xyz(q),q.age]),clients})
      console.log(kind,mode,'validated',clients.length,'views,',hits.length,'contacts and burst',expected)
      assert.deepEqual(errors,[])
    }
  }finally{
    await browser?.close()
    server.kill()
    await stopped
    await writeFile('.qa/throw-lan'+(quick?'-quick':'')+'.json',JSON.stringify(report,null,2))
  }
}
