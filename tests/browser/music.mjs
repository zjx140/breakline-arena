import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try {
  const p=await b.newPage({viewport:{width:1366,height:768}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e);console.error(e)})
  p.setDefaultTimeout(8000)
  await p.addInitScript(()=>{
    const start=AudioBufferSourceNode.prototype.start
    const connect=AudioBufferSourceNode.prototype.connect
    window.loops=[]
    AudioBufferSourceNode.prototype.connect=function(destination,...args){
      const result=connect.call(this,destination,...args)
      if(this.loop&&destination instanceof GainNode){
        // Measure the real post-fader signal, leaving the original route intact.
        this.meter=this.context.createAnalyser()
        this.meter.fftSize=1024
        destination.connect(this.meter)
      }
      return result
    }
    AudioBufferSourceNode.prototype.start=function(...args){
      if(this.loop){
        const source=this
        const entry={source,ended:false,meter:this.meter}
        window.loops.push(entry)
        this.addEventListener('ended',()=>entry.ended=true)
      }
      return start.apply(this,args)
    }
  })
  await p.goto(pathToFileURL('index.html').href)
  const count=()=>p.evaluate(()=>window.loops.filter(t=>!t.ended).length)
  assert.equal(await count(),0)
  await p.click('#music')
  await p.waitForSelector('#music.playing')
  await p.waitForFunction(()=>{
    const loop=window.loops[0]
    const frame=new Float32Array(1024)
    loop.meter.getFloatTimeDomainData(frame)
    loop.level=Math.max(...frame)
    return loop.level>.001
  })
  const values=await p.evaluate(()=>{
    const {source,level}=window.loops[0]
    const buffer=source.buffer, a=buffer.getChannelData(0)
    let peak=0,energy=0
    for(const sample of a){
      peak=Math.max(peak,Math.abs(sample))
      energy+=sample*sample
    }
    return {state:source.context.state,channels:buffer.numberOfChannels,seconds:buffer.duration,
      peak,rms:Math.sqrt(energy/a.length),playing:level,seam:Math.abs(a[0]-a.at(-1))}
  })
  console.log('Lobby loop',values)
  assert.equal(values.state,'running')
  assert.equal(values.channels,2)
  assert.ok(values.seconds>50&&values.playing>0)
  assert.ok(values.peak<1&&values.rms>.01&&values.seam<.02)
  await p.screenshot({path:'.qa/music.jpg',quality:92})
  await p.click('#help')
  await p.click('[data-action=close].primary')
  assert.equal(await count(),1)
  await p.click('#music')
  await p.waitForTimeout(300)
  assert.equal(await count(),0)
  await p.reload()
  await p.click('#settings')
  assert.equal(await count(),0,'saved off preference')
  await p.locator('#musicVolume').fill('30')
  await p.click('[data-action=save]')
  await p.waitForSelector('#music.playing')
  assert.equal(await count(),1)
  await p.click('#start')
  await p.waitForSelector('#game:visible')
  await p.waitForTimeout(450)
  assert.equal(await count(),0)
  await p.keyboard.press('p')
  assert.equal(await count(),0)
  await p.click('[data-action=home]')
  await p.waitForSelector('#music.playing')
  assert.equal(await count(),1)
  await p.reload()
  await p.click('#settings')
  await p.waitForSelector('#music.playing')
  assert.equal(await p.inputValue('#musicVolume'),'30')
  assert.equal(await count(),1)
  assert.deepEqual(errors,[])
} finally {
  await b.close()
}
