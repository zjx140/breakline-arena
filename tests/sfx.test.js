import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

test('all six shot effects have distinct, softer, shorter and darker quiet variants', async t => {
  const [browser, source] = await Promise.all([
    chromium.launch({channel:'chrome',headless:true}),
    readFile(new URL('../src/sfx.js',import.meta.url))
  ])
  t.after(()=>browser.close())
  const page = await browser.newPage()
  const results = await page.evaluate(async url => {
    const {playShot} = await import(url)
    const rate=48000
    const noise=new AudioBuffer({length:rate/2,sampleRate:rate,numberOfChannels:1})
    const data=noise.getChannelData(0)
    let seed=0x45af3
    for(let n=0;n<data.length;n++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      data[n]=seed/(2**31)-1
    }
    async function render(kind,quiet,gain) {
      const ctx=new OfflineAudioContext(1,rate/2,rate)
      const played=playShot(ctx,noise,kind,quiet,gain)
      const audio=(await ctx.startRendering()).getChannelData(0)
      let energy=0, peak=0, difference=0, duration=0
      for(let n=0;n<audio.length;n++){
        const v=audio[n]
        if (!Number.isFinite(v)) throw Error('Invalid audio data')
        energy+=v*v
        difference+=(v-(audio[n-1]||0))**2
        peak=Math.max(peak,Math.abs(v))
        if(Math.abs(v)>1e-6) duration=(n+1)/rate
      }
      // The first difference weights higher frequencies more strongly.
      // Its RMS relative to the signal is independent of playback gain.
      return {played,peak,duration,rms:Math.sqrt(energy/audio.length),brightness:Math.sqrt(difference/(energy||1))}
    }
    const shots=[]
    for (const kind of ['rifle','smg','sniper','shotgun','heavy','pistol']) {
      shots.push({kind,normal:await render(kind,false,1),quiet:await render(kind,true,1)})
    }
    return {shots, muted:await render('rifle',false,0), distant:await render('rifle',false,.25)}
  },'data:text/javascript;base64,'+source.toString('base64'))
  for(const {kind,normal,quiet} of results.shots) {
    assert.ok(normal.played && quiet.played,kind)
    assert.ok(normal.peak<.7 && quiet.peak<.35*normal.peak,kind)
    assert.ok(quiet.rms>.0001 && quiet.rms<.5*normal.rms,kind)
    assert.ok(quiet.duration<.7*normal.duration,kind)
    assert.ok(quiet.brightness<.75*normal.brightness,kind)
    t.diagnostic(kind+' peak '+normal.peak.toFixed(3)+' / '+quiet.peak.toFixed(3)+
      ', RMS '+normal.rms.toFixed(4)+' / '+quiet.rms.toFixed(4)+
      ', brightness '+normal.brightness.toFixed(3)+' / '+quiet.brightness.toFixed(3))
  }
  for(const mode of ['normal','quiet']) {
    const times=results.shots.map(r=>Math.round(1000*r[mode].duration))
    const tones=results.shots.map(r=>r[mode].brightness.toFixed(3))
    assert.equal(new Set(times).size,6)
    assert.equal(new Set(tones).size,6)
  }
  assert.equal(results.muted.played,false)
  assert.equal(results.muted.peak,0)
  assert.ok(Math.abs(results.distant.rms/results.shots[0].normal.rms-.25)<1e-5)
})
