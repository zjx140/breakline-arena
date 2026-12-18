import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {Match} from '../../src/match.js'
import {RESPAWN} from '../../src/rules.js'
import {FLASH_SECONDS,DAZE_SECONDS} from '../../src/utility.js'

const room=new Match(1,'harbor',undefined,()=>.3)
const me=room.join({}),other=room.join({})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:880,height:540}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
  p.setDefaultTimeout(15000)
  await p.addInitScript(()=>{
    localStorage.setItem('breakline-v1',JSON.stringify({music:false,quality:0}))
    // Keep the real audio clock and routes. Tap the ringing gain for a
    // waveform reading without sending the analyser back to the speakers.
    const links=new WeakMap(),effects=[],tones=[]
    const connect=AudioNode.prototype.connect
    AudioNode.prototype.connect=function(output,...args){
      const result=connect.call(this,output,...args)
      links.set(this,output)
      return result
    }
    const startEffect=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args){
      if(!this.loop){
        const route=[]
        let node=links.get(this)
        while(node&&node!==this.context.destination&&!route.includes(node)){
          route.push(node)
          node=links.get(node)
        }
        effects.push({bus:node===this.context.destination?route.at(-1):null,
          filtered:route.some(n=>n instanceof BiquadFilterNode)})
      }
      return startEffect.apply(this,args)
    }
    const startTone=OscillatorNode.prototype.start
    OscillatorNode.prototype.start=function(...args){
      const gain=links.get(this),meter=this.context.createAnalyser()
      meter.fftSize=512
      if(gain instanceof GainNode)connect.call(gain,meter)
      const tone={source:this,gain,meter,ended:false}
      tones.push(tone)
      this.addEventListener('ended',()=>tone.ended=true)
      return startTone.apply(this,args)
    }
    window.flashAudio=()=>{
      const bus=effects[0]?.bus
      const live=tones.filter(t=>!t.ended)
      const samples=new Float32Array(512)
      live[0]?.meter.getFloatTimeDomainData(samples)
      return {
        duck:bus?.gain?.value,filtered:effects.filter(s=>s.filtered).length,
        direct:effects.filter(s=>!s.filtered).length,
        shared:bus instanceof GainNode&&effects.every(s=>s.bus===bus),
        separate:tones.every(t=>t.gain instanceof GainNode&&t.gain!==bus&&links.get(t.gain)===t.source.context.destination),
        starts:tones.length,live:live.length,hz:live[0]?.source.frequency.value,
        gain:live[0]?.gain?.gain?.value,peak:Math.max(...samples)
      }
    }
  })
  let peer
  await p.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await p.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      if(JSON.parse(raw).type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(room.snapshot()))
    })
  })
  await p.goto('http://127.0.0.1/')
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(selector)
  await p.waitForSelector('#game:visible')
  async function update(blind,...events){
    me.blind=blind
    room.events.push(...events)
    room.time--
    peer.send(JSON.stringify(room.snapshot()))
    await p.waitForFunction(time=>document.getElementById('time').textContent===time,'04:'+room.time%60)
  }
  const read=()=>p.evaluate(()=>window.flashAudio())
  async function mix(phase){
    const state=await p.waitForFunction(phase=>{
      const s=window.flashAudio()
      if(phase==='clear')return !s.live&&Math.abs(s.duck-1)<.001&&s
      if(s.live!==1||s.peak<=.0001)return false
      return (phase==='strong'?s.duck<.26:s.duck>.51&&s.duck<.97)&&s
    },phase,{polling:15,timeout:2000}).catch(async e=>{
      console.error('Expected',phase,'observed',await read())
      throw e
    })
    const sample=await state.jsonValue()
    assert.ok(sample.shared&&sample.separate,JSON.stringify(sample))
    return sample
  }

  // Hearing a flash in the room does not imply that this player was hit.
  const flash={type:'effect',id:other.id,weapon:'flash',x:other.x,y:1,z:other.z}
  other.blind=FLASH_SECONDS
  await update(0,flash)
  const initial=await read()
  assert.equal(initial.starts,0)
  assert.equal(initial.duck,1)
  other.blind=0
  const shot={type:'shot',id:other.id,weapon:other.primary,end:[me.x,1,me.z],kick:1}
  await update(FLASH_SECONDS,flash,shot,{type:'load',id:me.id})
  const hit=await mix('strong')
  assert.equal(hit.starts,1)
  assert.ok(hit.filtered>=initial.filtered+2&&hit.direct>initial.direct)
  assert.ok(hit.duck>.1&&hit.gain>0&&hit.gain<.1&&hit.peak<.1)
  const opacity=()=>p.locator('#flashVeil').evaluate(el=>Number(el.style.opacity))
  assert.equal(await opacity(),1)
  await update(DAZE_SECONDS)
  assert.equal(await opacity(),1)
  await update(DAZE_SECONDS-.5)
  assert.ok(await opacity()<1,'The whiteout must start clearing during the four seconds of daze')
  await update(FLASH_SECONDS,flash)
  const repeat=await mix('strong')
  assert.equal(repeat.starts,1)
  assert.equal(repeat.hz,hit.hz)
  await update(.85)
  const recovery=await mix('recovering')
  assert.equal(recovery.starts,1)
  assert.ok(recovery.gain<hit.gain)
  // Hold the incoming snapshot steady. Even without a fresh room frame,
  // the audio clock must release both the tone and the shared effects bus.
  const elapsed=await mix('clear')
  assert.equal(elapsed.starts,1)
  assert.ok(await p.isVisible('#flashVeil'))
  await update(0)
  await update(FLASH_SECONDS)
  await mix('strong')
  await update(0)
  await mix('clear')

  await update(FLASH_SECONDS)
  await mix('strong')
  await p.keyboard.press('p')
  await p.waitForSelector('[data-action=resume]')
  await mix('clear')
  await p.click('[data-action=resume]')
  await mix('strong')
  async function changeVolume(value){
    await p.keyboard.press('p')
    await p.click('[data-action=settings]')
    await p.locator('#volume').fill(String(value))
    await p.click('[data-action=save]')
    await p.click('[data-action=resume]')
  }
  const beforeMute=await read()
  await changeVolume(0)
  await update(FLASH_SECONDS,flash,shot)
  assert.equal((await mix('clear')).starts,beforeMute.starts)
  await changeVolume(20)
  const quiet=await mix('strong')
  assert.ok(quiet.peak<.005&&quiet.peak>0)
  await changeVolume(55)
  await mix('strong')
  Object.assign(me,{hp:0,spawnIn:RESPAWN})
  await update(FLASH_SECONDS)
  await mix('clear')
  Object.assign(me,{life:me.life+1,hp:100,spawnIn:0})
  await update(FLASH_SECONDS)
  await mix('strong')
  // Disconnect directly while affected, without first clearing via pause.
  await peer.close({code:1000,reason:'Room closed'})
  await p.waitForSelector('#lobby:visible')
  const left=await mix('clear')
  assert.deepEqual(errors,[])
  console.log('Local ringing and shared effect gain, refresh, recovery, pause, death and exit passed',
    {peak:hit.peak,duck:hit.duck,recovery:recovery.duck,restored:left.duck})
}finally{await browser.close()}
