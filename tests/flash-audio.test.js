import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {FLASH_SECONDS} from '../src/utility.js'

test('rendered flash mix ducks ongoing effects, restores them and fades out a single volume-controlled ring',async t=>{
  const [browser,src]=await Promise.all([
    chromium.launch({channel:'chrome',headless:true}),
    readFile(new URL('../src/flash-audio.js',import.meta.url))
  ])
  t.after(()=>browser.close())
  const p=await browser.newPage()
  const results=await p.evaluate(async ({url,seconds})=>{
    const {createFlashAudio}=await import(url)
    const rate=48000
    async function render(volume,changes=[],duration=seconds){
      const ctx=new OfflineAudioContext(2,rate*(seconds+1),rate)
      const mix=createFlashAudio(ctx,seconds)
      // The left channel carries the probe plus the mono ring. The right
      // isolates the ring, even while the gain on the probe is changing.
      const probe=ctx.createConstantSource()
      const merge=ctx.createChannelMerger(2)
      probe.offset.value=.25
      probe.connect(merge,0,0)
      merge.connect(mix.effects)
      probe.start()
      const changesDone=[[.10,duration,volume],...changes].map(async ([time,left,level])=>{
        await ctx.suspend(time)
        mix.update(left,level)
        await ctx.resume()
      })
      const rendered=await ctx.startRendering()
      await Promise.all(changesDone)
      const left=rendered.getChannelData(0),right=rendered.getChannelData(1)
      function windowAt(time){
        const start=Math.round(time*rate)
        const count=rate*.025
        let sum=0,energy=0
        for(let i=start;i<start+count;i++){
          sum+=left[i]-right[i]
          energy+=right[i]*right[i]
        }
        return {gain:sum*4/count,ring:Math.sqrt(energy/count)}
      }
      return [.03,.16,.4,.74,1.15,2.1,3.1,4.1,5.1,6.04,6.18].map(windowAt)
    }
    return {
      full:await render(1),half:await render(.5),muted:await render(0),
      cancelled:await render(1,[[.52,0,1]]),silenced:await render(1,[[.52,1.98,0]]),
      repeat:await render(1,[[.7,seconds-.6,1],[1,seconds-.9,1]],.95),
      weak:await render(1,[],.48)
    }
  },{url:'data:text/javascript;base64,'+src.toString('base64'),seconds:FLASH_SECONDS})
  const {full,half,muted,cancelled,silenced,repeat,weak}=results
  const restored=frame=>Math.abs(frame.gain-1)<.0001&&frame.ring<.00001
  assert.ok(restored(full[0])&&restored(full.at(-1)))
  assert.ok(full[1].gain>.19&&full[1].gain<.23)
  assert.ok(full[1].ring>.01&&full[1].ring<.02)
  for(let i=2;i<full.length-1;i++){
    assert.ok(full[i].gain>full[i-1].gain)
    assert.ok(full[i].ring<full[i-1].ring)
    assert.ok(Math.abs(half[i].ring/full[i].ring-.5)<.03)
  }
  assert.ok(muted.every(restored))
  for(const frames of [cancelled,silenced,weak]){
    assert.ok(frames[1].ring>0&&frames.slice(3).every(restored))
  }
  assert.ok(weak[1].gain>full[1].gain&&weak[1].ring<full[1].ring)
  assert.ok(repeat[4].ring>.008&&repeat.every(f=>f.ring<.02)&&restored(repeat.at(-1)))
  t.diagnostic('Effect gain and ring RMS at onset, mid-recovery and finish '+JSON.stringify([full[1],full[4],full.at(-1)]))
})
