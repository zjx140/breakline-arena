import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {Match,STEP} from '../src/match.js'
import {launch,advanceEffects} from '../src/utility.js'

// Use the same impact times, surface classification, and strengths as play.
function sequence(level,x,z,pitch,kind){
  const room=new Match(1,level)
  const p=Object.assign(room.join({}),{x,z,pitch,yaw:0})
  launch(room,p,kind)
  while(room.projectiles.length)advanceEffects(room,STEP)
  const events=room.events.filter(e=>e.type==='bounce')
  return {events,listener:{x:x-.65,y:0,z:z+.35}}
}

test('contact sound has distinct surfaces, scales with force and distance, and uses the game effects mix',async t=>{
  const scenes=[
    sequence('harbor',0,5,0,'smoke'),
    sequence('harbor',10,19,0,'flash'),
    sequence('harbor',-4.8,10,0,'smoke'),
    sequence('glacier',14,19,-1.25,'flash')
  ]
  assert.deepEqual(scenes.map(s=>s.events[0].surface),['stone','metal','wood','snow'])
  const [browser,bundle]=await Promise.all([
    chromium.launch({channel:'chrome',headless:true}),
    build({entryPoints:['src/impact-audio.js'],bundle:true,format:'esm',write:false})
  ])
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const data=await page.evaluate(async ({url,scenes})=>{
    const {createImpactAudio}=await import(url)
    const rate=32000
    function stats(samples){
      let peak=0,power=0,change=0,end=0
      for(const [i,x] of samples.entries()){
        if(!Number.isFinite(x))throw Error('Invalid audio sample')
        peak=Math.max(Math.abs(x),peak)
        power+=x*x
        change+=(x-(samples[i-1]||0))**2
        if(Math.abs(x)>.0005)end=i/rate
      }
      return {peak,rms:Math.sqrt(power/samples.length),brightness:Math.sqrt(change/(power||1)),end}
    }
    const position={x:0,y:0,z:5}
    const hit={...scenes[0].events[0],x:2,z:4}
    async function sample({event=hit,listener=position,yaw=0,volume=1,duck=1}={}){
      const ctx=new OfflineAudioContext(2,rate*.4,rate)
      const effects=ctx.createGain()
      effects.gain.value=duck
      effects.connect(ctx.destination)
      createImpactAudio(ctx,effects)(event,listener,yaw,volume)
      const result=await ctx.startRendering()
      return [0,1].map(i=>stats(result.getChannelData(i)))
    }
    const surfaces={}
    for(const surface of ['stone','metal','wood','snow']){
      const [,s]=await sample({event:{...hit,surface}})
      surfaces[surface]=s
    }
    const [left,right]=await sample()
    const [turned]=await sample({yaw:Math.PI})
    const [,soft]=await sample({event:{...hit,strength:.19}})
    const [,mute]=await sample({volume:0})
    const [,ducked]=await sample({duck:.2})
    const [,far]=await sample({listener:{...position,z:20}})
    const [,wall]=await sample({listener:{...position,z:-5}})
    const contact={x:2,y:0,z:4,nx:0,ny:1,nz:0,surface:'stone'}
    const path=[contact,{x:3,y:1,z:3}]
    const [,single]=await sample({event:{paths:[path]}})
    const [,many]=await sample({event:{paths:Array(9).fill(path)}})
    const [,clear]=await sample({event:{paths:[[{x:2,y:3,z:2}]]}})
    // Render four short in-game examples without music or other effects.
    const ctx=new OfflineAudioContext(2,rate*6,rate)
    const play=createImpactAudio(ctx,ctx.destination)
    for(const [i,{events,listener}] of scenes.entries()){
      for(const e of events)play(e,listener,0,1,{boxes:[],solids:[],tunnels:[]},1.5*i+e.age)
    }
    const result=await ctx.startRendering()
    const a=result.getChannelData(0),b=result.getChannelData(1)
    const pcm=new Int16Array(a.length*2)
    for(let i=0;i<a.length;i++){
      pcm[2*i]=Math.round(32767*a[i])
      pcm[2*i+1]=Math.round(32767*b[i])
    }
    let raw=''
    const bytes=new Uint8Array(pcm.buffer)
    for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
    return {rate,pcm:btoa(raw),peaks:[stats(a).peak,stats(b).peak],surfaces,left,right,turned,soft,mute,ducked,far,wall,single,many,clear}
  },{url:'data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'),scenes})
  const {rate,surfaces,left,right,turned,soft,mute,ducked,far,wall}=data
  t.diagnostic(JSON.stringify({surfaces,left,right,soft,far,wall}))
  assert.ok(data.peaks.every(peak=>peak>.05&&peak<.9))
  assert.equal(new Set(Object.values(surfaces).map(s=>s.brightness.toFixed(2))).size,4)
  assert.ok(surfaces.metal.end>surfaces.stone.end&&surfaces.stone.end>surfaces.snow.end)
  assert.ok(surfaces.metal.brightness>surfaces.wood.brightness)
  assert.ok(right.rms>left.rms*2&&Math.abs(turned.rms-right.rms)<.0001)
  assert.ok(soft.rms<right.rms*.5&&soft.brightness<right.brightness)
  assert.equal(mute.peak,0)
  assert.ok(Math.abs(ducked.rms/right.rms-.2)<.001)
  assert.ok(far.rms<right.rms*.5&&wall.brightness<right.brightness*.5)
  assert.ok(data.single.peak>.01)
  assert.deepEqual(data.many,data.single,'Simultaneous pellet marks share one contact sound')
  assert.equal(data.clear.peak,0,'No sound for an open-air endpoint')
  const pcm=Buffer.from(data.pcm,'base64'),header=Buffer.alloc(44)
  header.write('RIFF');header.writeUInt32LE(pcm.length+36,4);header.write('WAVEfmt ',8)
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(2,22)
  header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*4,28)
  header.writeUInt16LE(4,32);header.writeUInt16LE(16,34)
  header.write('data',36);header.writeUInt32LE(pcm.length,40)
  await mkdir('.qa',{recursive:true})
  await writeFile('.qa/bounce-demo.wav',Buffer.concat([header,pcm]))
})
