import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {Match,STEP,inputFor} from '../../src/match.js'
import {weapons} from '../../src/gear.js'
import {INTERMISSION} from '../../src/rounds.js'
import {FLASH_SECONDS} from '../../src/utility.js'
import {qaEnv} from '../../scripts/qa-env.mjs'

// A controlled room using the production simulation, broadcast and client.
// Aim at open sky so impacts and hit feedback cannot pass for shot sounds.
if(process.argv.includes('--host')){
  const tick=Match.prototype.tick,commands=[]
  process.on('message',command=>commands.push(command))
  Match.prototype.tick=function(){
    if(!commands.length)return
    const {shooters=[],weapon,quiet=false,finish=false,blind,advance,mirror=false}=commands.shift()
    const flags=this.players.map(p=>p.bot)
    // Suppress bot fire during shots, but retain real bot flags for
    // intermission votes. Unoccupied seats must not block a small room.
    if(!this.intermission)for(const p of this.players)p.bot=false
    this.inputs={}
    if(mirror){
      Object.assign(this.players[1],{x:5,z:21})
      Object.assign(this.players[5],{x:-5,z:21})
    }
    if(blind!==undefined)this.players[0].blind=blind
    for(const id of shooters){
      const p=this.players[id],slot=+(weapons[weapon].kind==='pistol')
      p[slot?'secondary':'primary']=weapon
      p.mods=quiet?{[weapon]:['quiet']}:{}
      Object.assign(p,{slot,held:false,swap:0,cooldown:0,heat:0,recoilX:0,recoilY:0,reload:0})
      p.ammo[slot]=weapons[weapon].clip
      this.inputs[id]=inputFor(p,{slot,fire:true,press:p.press+1,pitch:1.35,single:true})
    }
    if(finish)this.time=STEP
    tick.call(this,advance??STEP)
    this.players.forEach((p,i)=>p.bot=flags[i])
    const events=this.events.map(e=>({type:e.type,id:e.id,seq:e.seq,quiet:e.quiet,weapon:e.weapon,
      origin:e.origin,impact:e.paths?.some(path=>path[0].surface)}))
    process.send({tick:this.tickNumber,events,players:this.players.map(({x,y,z,team})=>({x,y,z,team}))})
  }
  await import('../fixture-host.mjs')
}else await run()

// Observe the actual game effects bus after its volume envelope. The
// AudioWorklet reads a parallel, output-less branch. Keep the game's
// existing destination intact and exclude the separate results/ringing bus.
function instrument(){
  localStorage.setItem('breakline-v1',JSON.stringify({muted:false,volume:55,music:false,quality:0,roundCount:2}))
  const links=new WeakMap(),started=[]
  const connect=AudioNode.prototype.connect
  AudioNode.prototype.connect=function(to,...args){
    links.set(this,to)
    return connect.call(this,to,...args)
  }
  let bus,ctx,meter
  const start=AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start=function(...args){
    const volume=links.get(this),output=links.get(volume)
    if(this.buffer?.duration===.5&&volume instanceof BiquadFilterNode){
      bus=links.get(output)
      ctx=this.context
    }
    if(volume instanceof GainNode&&output instanceof GainNode&&this.buffer.numberOfChannels===1){
      started.push({route:output===bus&&links.get(bus)===ctx.destination,
        level:volume.gain.value,duck:output.gain.value,time:ctx.currentTime,
        duration:this.buffer.duration,peak:this.buffer.getChannelData(0).reduce((m,v)=>Math.max(m,Math.abs(v)),0)})
    }
    return start.apply(this,args)
  }
  window.initMeter=async()=>{
    if(!ctx||!bus||links.get(bus)!==ctx.destination)throw Error('Effects bus not connected')
    const url=URL.createObjectURL(new Blob([`
      class Meter extends AudioWorkletProcessor {
        constructor(){
          super()
          this.peak=this.energy=this.samples=0
          this.port.onmessage=({data})=>{
            this.port.postMessage({peak:this.peak,energy:this.energy,samples:this.samples,
              audio:this.audio?.slice(0,this.used)})
            this.audio=data==='record'?new Float32Array(sampleRate):null
            this.used=0
            this.peak=this.energy=this.samples=0
          }
        }
        process(inputs){
          const channel=inputs[0]?.[0]
          if(channel)for(const v of channel){
            if(this.audio&&(this.used||v)&&this.used<this.audio.length)this.audio[this.used++]=v
            this.peak=Math.max(this.peak,Math.abs(v))
            this.energy+=v*v
            this.samples++
          }
          return true
        }
      }
      registerProcessor('bus-meter',Meter)
    `],{type:'text/javascript'}))
    await ctx.audioWorklet.addModule(url)
    URL.revokeObjectURL(url)
    meter=new AudioWorkletNode(ctx,'bus-meter',{numberOfInputs:1,numberOfOutputs:0})
    connect.call(bus,meter)
    return ctx.state
  }
  window.readMeter=(record=false)=>new Promise(resolve=>{
    meter.port.onmessage=({data})=>resolve({...data,sources:started.splice(0),ctx:ctx.state,
      audio:data.audio&&Array.from(data.audio),duck:bus.gain.value,rate:ctx.sampleRate})
    meter.port.postMessage(record?'record':'sample')
  })
  const Base=WebSocket
  window.received=[]
  window.WebSocket=class extends Base{
    constructor(...args){
      super(...args)
      this.addEventListener('message',({data})=>{
        const s=JSON.parse(data)
        if(s.type==='ready')window.seat=s.id
        if(!s.players)return
        if(s.tick!==window.roomTick)window.audioAtTick=ctx?.currentTime
        window.roomTick=s.tick
        window.bots=s.players.map(p=>p.bot)
        for(const e of s.events)if(e.type==='shot')window.received.push(e.seq)
      })
    }
  }
  window.sampleWhen=async tick=>{
    const until=performance.now()+12000
    while(window.roomTick<tick||window.roomTick===undefined){
      if(performance.now()>until)throw Error('Shot snapshot missing on seat '+window.seat)
      await new Promise(r=>setTimeout(r,12))
    }
    const last=started.at(-1)
    // Allow gain recovery to finish on the audio clock even when ten
    // simultaneously rendered views stall the audio thread.
    const untilAudio=last?last.time+last.duration+.02:(window.audioAtTick??ctx.currentTime)+.06
    while(ctx.currentTime<untilAudio){
      if(performance.now()>until)throw Error('Audio clock stalled on seat '+window.seat)
      await new Promise(r=>setTimeout(r,15))
    }
    const sample=await window.readMeter()
    return {...sample,received:window.received.splice(0)}
  }
}

// Keep the measured levels. Pad each isolated excerpt with silence only.
async function saveExcerpts(clips){
  const rate=clips[0].rate
  const wav=Buffer.alloc(44+clips.length*rate*2)
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4)
  wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28)
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34)
  wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
  for(const [n,clip] of clips.entries()){
    assert.equal(clip.rate,rate)
    assert.ok(clip.audio.length>rate*.1&&clip.audio.length<=rate)
    assert.equal(clip.audio.reduce((m,v)=>Math.max(m,Math.abs(v)),0),clip.peak)
    clip.audio.forEach((v,i)=>wav.writeInt16LE(Math.round(v*32767),44+(n*rate+i)*2))
  }
  await writeFile('.qa/lan-shot-audio.wav',wav)
}
async function run(){
  const quick=process.argv.includes('--quick')
  const count=quick?3:10
  await mkdir('.qa',{recursive:true})
  const wallets=await mkdtemp(resolve('.qa/shot-sound-'))
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(done=>probe.close(done))
  const server=fork(new URL(import.meta.url),['--host'],{cwd:new URL('../../',import.meta.url),windowsHide:true,
    stdio:['ignore','pipe','inherit','ipc'],env:{...qaEnv(),PORT:String(port),BREAKLINE_WALLET_DIR:wallets}})
  const stopped=once(server,'exit')
  const errors=[],pages=[],seats=[]
  let browser
  try{
    await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host exited early'))])
    browser=await chromium.launch({channel:'chrome',env:qaEnv(),headless:true,args:['--enable-unsafe-swiftshader']})
    const wait=ms=>new Promise(done=>setTimeout(done,ms))
    const all=fn=>Promise.all(pages.map(fn))
    async function connect(){
      const p=await browser.newPage({viewport:{width:580,height:350}})
      p.setDefaultTimeout(20000)
      p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
      p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
      await p.addInitScript(instrument)
      await p.goto('http://127.0.0.1:'+port)
      for(const q of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(q)
      await p.waitForSelector('#game:visible')
      await p.waitForFunction(()=>window.roomTick!==undefined)
      assert.equal(await p.evaluate(()=>window.initMeter()),'running')
      const seat=await p.evaluate(()=>window.seat)
      pages.push(p);seats.push(seat)
    }
    for(let i=0;i<count;i++)await connect()
    assert.equal(new Set(seats).size,count)
    console.log('Active Web Audio listeners',seats)
    const send=async command=>{
      const reply=once(server,'message',{signal:AbortSignal.timeout(15000)})
      server.send(command)
      return (await reply)[0]
    }
    const clear=async()=>{
      await wait(350)
      await all(p=>p.evaluate(()=>{window.received=[];return window.readMeter()}))
    }
    const measure=async command=>{
      const result=await send(command)
      const seq=result.events.map(e=>e.seq)
      assert.equal(result.events.length,command.shooters?.length??0)
      for(const e of result.events){
        assert.equal(e.type,'shot')
        assert.ok(!e.impact,'Keep unrelated impact audio out of the measured signal')
        assert.equal(e.weapon,command.weapon)
        assert.equal(e.quiet,!!command.quiet)
      }
      await all(p=>p.waitForFunction(t=>window.roomTick>=t,result.tick,{polling:20}))
      await wait(command.shooters?.length?100:140)
      const outputs=await all(p=>p.evaluate(t=>window.sampleWhen(t),result.tick))
      for(const [i,output] of outputs.entries()){
        assert.equal(output.ctx,'running')
        assert.deepEqual(output.received,seq,'Received events on '+seats[i])
      }
      return {...result,outputs}
    }
    const stats={ally:0,enemy:0,self:0,quiet:0,nearest:Infinity,farthest:0,minPeak:1}
    const heard=new Map(seats.map(id=>[id,new Set()]))
    async function check(id,weapon,quiet=false,opts={}){
      if(opts.record)await pages[0].evaluate(()=>window.readMeter(true))
      const {outputs,players,events}=await measure({shooters:[id],weapon,quiet,...opts})
      const origin=events[0].origin
      for(const [i,m] of outputs.entries()){
        const listener=seats[i],p=players[listener]
        const type=id===listener?'self':p.team===players[id].team?'ally':'enemy'
        const distance=Math.hypot(origin[0]-p.x,origin[2]-p.z)
        const info=JSON.stringify({id,weapon,quiet,listener,type,distance,opts,m:{...m,audio:undefined}})
        if(listener===opts.silent){
          assert.equal(m.sources.length,0,info)
          assert.equal(m.peak,0,info)
          continue
        }
        assert.equal(m.sources.length,1,info)
        const [s]=m.sources
        assert.ok(s.route&&m.samples>0&&m.energy>0&&m.peak>.0001,info)
        const target=(type==='self'?1:.38/(1+.16*distance))*.55
        assert.ok(Math.abs(s.level-target)<1e-6,info)
        // Web Audio can defer applying an automated gain until there is
        // input. Measure the actual waveform, not a stale JS parameter.
        const ratio=m.peak/(s.peak*s.level)
        if(opts.ducked&&listener===0)assert.ok(ratio>.19&&ratio<.24,info)
        else assert.ok(Math.abs(ratio-1)<.001,info)
        if(!opts.extra){
          stats[type]++
          if(quiet)stats.quiet++
          if(id!==listener){
            heard.get(listener).add(id)
            stats.nearest=Math.min(stats.nearest,distance)
            stats.farthest=Math.max(stats.farthest,distance)
            stats.minPeak=Math.min(stats.minPeak,m.peak)
          }
        }
      }
      return outputs
    }

    await clear()
    const silence=await measure({})
    assert.ok(silence.outputs.every(m=>m.peak===0&&m.sources.length===0))
    const ids=quick?['ak','usp','mp9']:Object.values(weapons).filter(w=>w.mode).map(w=>w.id)
    for(const [i,weapon] of ids.entries()){
      const shooter=seats[i%count]
      const regular=await check(shooter,weapon)
      const quiet=await check(shooter,weapon,true)
      for(const [j,s] of regular.entries())assert.ok(quiet[j].peak<s.peak*.36)
      if((i+1)%5===0)console.log(i+1,'normal / quiet pairs measured')
    }
    for(const [listener,senders] of heard)assert.equal(senders.size,count-1,'Incomplete listeners for '+listener)
    console.log('Individually isolated shots passed',stats)

    const far=await check(5,'ak',false,{extra:true,record:true})
    const ally=await check(1,'ak',false,{mirror:true,extra:true,record:true})
    const rival=await check(5,'ak',false,{extra:true,record:true})
    const quiet=await check(5,'ak',true,{extra:true,record:true})
    assert.ok(far[0].peak<rival[0].peak&&quiet[0].peak<rival[0].peak)
    assert.ok(Math.abs(ally[0].peak-rival[0].peak)<1e-6,'Equal distance must not favour a team')
    await measure({blind:FLASH_SECONDS})
    const ducked=await check(5,'ak',false,{extra:true,ducked:true,record:true})
    await measure({blind:0})
    const restored=await check(5,'ak',false,{extra:true,record:true})
    assert.ok(ducked[0].peak<restored[0].peak*.35&&ducked[0].peak>restored[0].peak*.1)
    assert.ok(Math.abs(restored[0].peak-rival[0].peak)<1e-6)
    const clips=[ally,rival,far,quiet,ducked,restored].map(group=>group[0])
    console.log('Seat 0 measured peaks, ally / opponent / far / quiet / dazed / restored',clips.map(c=>c.peak))
    const listener=pages[0]
    async function volume(value){
      await listener.keyboard.press('p')
      await listener.click('[data-action=settings]')
      await listener.locator('#volume').fill(String(value))
      await listener.click('[data-action=save]')
      await listener.click('[data-action=resume]')
      await clear()
    }
    await volume(0)
    await check(1,'ak',false,{silent:0,extra:true})
    await volume(55)
    await listener.keyboard.press('p')
    await listener.waitForSelector('[data-action=resume]')
    await clear()
    await check(5,'ak',false,{silent:0,extra:true})
    await listener.click('[data-action=resume]')
    await clear()
    const volley=await measure({shooters:seats,weapon:'ak'})
    for(const m of volley.outputs)assert.ok(m.sources.length===count&&m.peak>0&&m.peak<1)
    console.log('Equal distance, flash, recovery, zero volume and simultaneous fire passed')
    await check(5,'ak',false,{finish:true,extra:true})
    await all(p=>p.waitForSelector('#roundBreak:visible'))
    assert.equal(await listener.textContent('#roundSeconds'),'03:00')
    console.log('Intermission closing shot reached all listeners exactly once')
    const vacant=seats.pop()
    const departing=pages.pop()
    await departing.click('#roundReady')
    await departing.waitForSelector('#roundReady[aria-pressed=true]')
    await departing.keyboard.press('p')
    await departing.click('[data-action=home]')
    await departing.close()
    await listener.waitForFunction(id=>window.bots[id],vacant)
    await connect()
    await pages.at(-1).waitForSelector('#roundBreak:visible')
    assert.equal(await pages.at(-1).getAttribute('#roundReady','aria-pressed'),'false')
    assert.equal(await pages.at(-1).evaluate(()=>window.readMeter().then(s=>s.sources.length)),0)
    const votes=n=>all(p=>p.waitForFunction(txt=>document.querySelector('#roundReadyCount').textContent===txt,
      '已确认 '+n+' / '+count))
    await votes(0)
    await Promise.all(pages.slice(0,-1).map(p=>p.click('#roundReady')))
    await votes(count-1)
    await clear()
    await measure({advance:INTERMISSION})
    await all(p=>p.waitForFunction(()=>document.querySelector('#roundSeconds')?.textContent==='00:00'))
    const late=pages.at(-1)
    assert.equal(await late.locator('#roundRoster li').count(),count)
    assert.ok(await late.locator('#roundBreak').evaluate(panel=>panel.scrollWidth<=panel.clientWidth+1))
    await late.screenshot({path:'.qa/rounds-waiting-'+count+'.png',animations:'disabled'})
    await late.click('#roundReady')
    await votes(count)
    await clear()
    await measure({})
    await all(p=>p.waitForSelector('#roundBreak',{state:'hidden'}))
    await check(0,'ak',false,{finish:true,extra:true})
    await all(p=>p.waitForSelector('#overlay[data-outcome]'))
    assert.deepEqual(errors,[])
    await saveExcerpts(clips)
    console.log('No replay on late join. Last shot of the match reached all seats.')
  }finally{
    await browser?.close()
    server.kill()
    await stopped
  }
}
