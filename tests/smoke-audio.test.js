import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import {SMOKE_SECONDS} from '../src/utility.js'

test('continuous smoke hiss follows the scene, stereo listener and game mix',async t=>{
  const [browser,bundle]=await Promise.all([
    chromium.launch({channel:'chrome',headless:true}),
    build({entryPoints:['src/smoke-audio.js'],bundle:true,format:'esm',write:false})
  ])
  t.after(()=>browser.close())
  const p=await browser.newPage()
  const result=await p.evaluate(async ({url,duration})=>{
    const {createSmokeAudio}=await import(url)
    const rate=32000
    const listener={x:0,y:0,z:12}
    const center={id:3,x:0,y:1.4,z:10,age:0}
    async function render({cloud=center,at=listener,yaw=0,volume=1,gain=1,count=1}={}){
      const ctx=new OfflineAudioContext(2,rate*duration,rate)
      const bus=ctx.createGain()
      bus.gain.value=gain
      bus.connect(ctx.destination)
      const mixer=createSmokeAudio(ctx,bus)
      mixer.update(Array.from({length:count},(_,i)=>({...cloud,id:cloud.id+i})),at,yaw,volume)
      const wave=await ctx.startRendering()
      return [wave.getChannelData(0),wave.getChannelData(1)]
    }
    function stats(data,begin=0,end=duration){
      let sum=0,peak=0,difference=0
      const samples=data.subarray(Math.round(begin*rate),Math.round(end*rate))
      for(let i=0;i<samples.length;i++){
        const v=samples[i]
        if(!Number.isFinite(v))throw Error('Non-finite smoke sample')
        peak=Math.max(peak,Math.abs(v))
        sum+=v*v
        difference+=(v-(samples[i-1]||0))**2
      }
      return {rms:Math.sqrt(sum/samples.length),peak,brightness:Math.sqrt(difference/(sum||1))}
    }
    const [left,right]=await render()
    const full=stats(left)
    const side={...center,x:5}
    const before=(await render({cloud:side})).map(c=>stats(c).rms)
    const after=(await render({cloud:side,yaw:Math.PI})).map(c=>stats(c).rms)
    const blocked=stats((await render({at:{...listener,z:-5}}))[0])
    const open=stats((await render({at:{...listener,x:8,z:-5},cloud:{...center,x:8}}))[0])
    const far=stats((await render({at:{...listener,z:22}}))[0])
    const half=stats((await render({volume:.5}))[0])
    const duck=stats((await render({gain:.2}))[0])
    const muted=stats((await render({volume:0}))[0])
    const triple=stats((await render({count:3}))[0])
    const [late]=await render({cloud:{...center,age:5}})
    // A late listener hears the tail only; test it against the original
    // beyond the short smoothing period on the gain and filter.
    let error=0
    for(let i=rate;i<rate*3;i++)error=Math.max(error,Math.abs(late[i]-left[i+5*rate]))
    // Keep a listening sample of the same live Web Audio path.
    const pcm=new Int16Array(left.length*2)
    for(let i=0;i<left.length;i++){
      pcm[2*i]=Math.round(32767*left[i])
      pcm[2*i+1]=Math.round(32767*right[i])
    }
    const bytes=new Uint8Array(pcm.buffer)
    let binary=''
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
    return {rate,bytes:btoa(binary),full,attack:stats(left,.025,.145),sustain:stats(left,1,5),
      end:stats(left,7.6,8),lateEnd:stats(late,3.01,8),error,blocked,open,before,after,
      far,duck,half,muted,triple}
  },{url:'data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'),duration:SMOKE_SECONDS})
  const {rate,bytes,full,attack,sustain,end,lateEnd,error,blocked,open,before,after,far,duck,half,muted,triple}=result
  t.diagnostic(JSON.stringify({attack,sustain,end,full,blocked,open,far,triple,before,after,error}))
  assert.ok(attack.rms>sustain.rms*1.35&&sustain.rms>.008&&end.rms<sustain.rms*.16)
  assert.ok(full.peak<.5&&triple.peak<.8&&triple.rms>full.rms&&triple.rms<full.rms*2)
  assert.ok(before[1]>before[0]*2&&after[0]>after[1]*2)
  assert.ok(far.rms<full.rms*.5)
  assert.ok(blocked.rms<open.rms*.35&&blocked.brightness<open.brightness*.6)
  assert.ok(Math.abs(duck.rms/full.rms-.2)<.001&&Math.abs(half.rms/full.rms-.5)<.001)
  assert.equal(muted.peak,0)
  assert.equal(lateEnd.peak,0)
  assert.ok(error<.001)
  const pcm=Buffer.from(bytes,'base64')
  const header=Buffer.alloc(44)
  header.write('RIFF');header.writeUInt32LE(36+pcm.length,4);header.write('WAVEfmt ',8)
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(2,22)
  header.writeUInt32LE(rate,24);header.writeUInt32LE(4*rate,28)
  header.writeUInt16LE(4,32);header.writeUInt16LE(16,34)
  header.write('data',36);header.writeUInt32LE(pcm.length,40)
  await mkdir('.qa',{recursive:true})
  await writeFile('.qa/smoke-hiss.wav',Buffer.concat([header,pcm]))
})
