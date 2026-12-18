import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {Match} from '../../src/match.js'
import {FLASH_SECONDS,SMOKE_SECONDS} from '../../src/utility.js'

const room=new Match(1,'harbor',undefined,()=>.3)
const me=room.join({})
const cloud=(id,x,age)=>({id,x,y:1.12,z:17,age,lo:[x-4,0,13],hi:[x+4,4,21]})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:880,height:540}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
  p.setDefaultTimeout(15000)
  await p.addInitScript(seconds=>{
    localStorage.setItem('breakline-v1',JSON.stringify({music:false,quality:0}))
    const links=new WeakMap(),ordinary=[],voices=[]
    const connect=AudioNode.prototype.connect
    AudioNode.prototype.connect=function(output,...args){
      const result=connect.call(this,output,...args)
      links.set(this,output)
      return result
    }
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args){
      const route=[]
      let node=links.get(this)
      while(node&&node!==this.context.destination&&!route.includes(node)){
        route.push(node)
        node=links.get(node)
      }
      const bus=node===this.context.destination?route.at(-1):null
      // Result cues and the lobby track use stereo. This test measures
      // the mono room effects and the per-cloud audio paths only.
      if(this.buffer.numberOfChannels!==1)return start.apply(this,args)
      if(this.buffer.duration<1)ordinary.push(bus)
      else{
        const [filter,pan,gain]=route
        const valid=this.buffer.duration===seconds&&this.buffer.numberOfChannels===1&&!this.loop&&
          route.length===4&&filter instanceof BiquadFilterNode&&filter.type==='lowpass'&&
          pan instanceof StereoPannerNode&&gain instanceof GainNode&&bus instanceof GainNode
        // The analyser observes the real signal without adding a second output.
        const meter=this.context.createAnalyser()
        meter.fftSize=512
        if(valid)connect.call(gain,meter)
        const entry={valid,bus,offset:args[1]??0,buffer:this.buffer,pan,gain,meter,ended:false}
        voices.push(entry)
        this.addEventListener('ended',()=>entry.ended=true)
      }
      return start.apply(this,args)
    }
    window.smokeAudio=()=>{
      const bus=ordinary[0],live=voices.filter(v=>!v.ended)
      const samples=new Float32Array(512)
      return {
        starts:voices.length,ordinary:ordinary.length,duck:bus?.gain?.value,
        shared:bus instanceof GainNode&&ordinary.every(b=>b===bus)&&voices.every(v=>v.valid&&v.bus===bus),
        independent:['buffer','pan','gain'].every(key=>new Set(live.map(v=>v[key])).size===live.length),
        live:live.map(v=>{
          v.meter.getFloatTimeDomainData(samples)
          return {offset:v.offset,pan:v.pan?.pan?.value,peak:Math.max(...samples)}
        })
      }
    }
  },SMOKE_SECONDS)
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
  function send(clouds,blind=0){
    room.clouds=clouds
    me.blind=blind
    room.time--
    peer.send(JSON.stringify(room.snapshot()))
  }
  const rendered=()=>p.waitForFunction(time=>document.getElementById('time').textContent===time,'04:'+room.time%60)
  async function update(clouds,blind){
    send(clouds,blind)
    await rendered()
  }
  async function check(starts,offsets,ducked=false){
    const state=await p.waitForFunction(({count,ducked})=>{
      const s=window.smokeAudio()
      if(s.live.length!==count||s.live.some(v=>v.peak<=0||!v.pan))return false
      return (ducked?Math.abs(s.duck-.2)<.025:Math.abs(s.duck-1)<.001)&&s
    },{count:offsets.length,ducked},{polling:15,timeout:2000}).catch(async e=>{
      console.error('Expected',starts,offsets,'observed',await p.evaluate(()=>window.smokeAudio()))
      throw e
    })
    const sample=await state.jsonValue()
    assert.equal(sample.starts,starts)
    assert.ok(sample.shared&&sample.independent,JSON.stringify(sample))
    assert.deepEqual(sample.live.map(v=>v.offset).sort(),offsets)
    return sample
  }

  // The first smoke exists only in the snapshot. An accompanying effect
  // event for the second must not stack another short sound on top.
  room.events.push({type:'load',id:me.id})
  await update([])
  const initial=await check(0,[])
  const left=cloud(11,-3,.5),right=cloud(12,3,.25)
  await update([left])
  await check(1,[.5])
  left.age=.75
  await update([left])
  room.events.push({type:'effect',id:me.id,weapon:'smoke',x:right.x,y:right.y,z:right.z})
  await update([right,left])
  const pair=await check(2,[.25,.5])
  assert.equal(pair.ordinary,initial.ordinary)
  assert.ok(pair.live[0].pan<0&&pair.live[1].pan>0)
  await update([left,right],FLASH_SECONDS)
  const flashed=await check(2,[.25,.5],true)
  await update([left,right])
  await check(2,[.25,.5])

  await p.keyboard.press('p')
  await p.waitForSelector('[data-action=resume]')
  await check(2,[])
  // The room continues while the menu is open. Resume at the latest ages.
  left.age=3.25
  right.age=2.5
  send([left,right])
  await p.click('[data-action=resume]')
  await rendered()
  await check(4,[2.5,3.25])
  await update([right])
  await check(4,[2.5])
  right.age=SMOKE_SECONDS
  await update([right])
  await check(4,[])
  // With no more room frames, the final fraction of the clip must still
  // finish naturally instead of restarting from the beginning.
  await update([cloud(13,-2,SMOKE_SECONDS-.5)])
  await check(5,[])
  await update([])
  await check(5,[])

  async function volume(value){
    await p.keyboard.press('p')
    await p.click('[data-action=settings]')
    await p.locator('#volume').fill(String(value))
    await p.click('[data-action=save]')
    await p.click('[data-action=resume]')
  }
  await volume(0)
  await update([cloud(14,-2,.25)])
  await check(5,[])
  await volume(55)
  await check(6,[.25])
  room.finished=true
  peer.send(JSON.stringify(room.snapshot()))
  await p.waitForSelector('[data-action=again]')
  await check(6,[])
  room.finished=false
  room.clouds=[cloud(11,2,.5)]
  await p.click('[data-action=again]')
  await p.waitForSelector('#game:visible')
  await check(7,[.5])
  await peer.close({code:1000,reason:'Room closed'})
  await p.waitForSelector('#lobby:visible')
  await check(7,[])
  assert.deepEqual(errors,[])
  console.log('Smoke audio: distinct sources, flash mix, snapshot offsets, pause, expiry, mute, end and exit passed',
    {pan:pair.live.map(v=>v.pan),duck:flashed.duck})
}finally{await browser.close()}
