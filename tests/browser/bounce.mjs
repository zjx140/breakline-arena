import {fixturePage} from '../fixture-page.mjs'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {PerspectiveCamera,Vector3} from 'three'
import {Match,STEP} from '../../src/match.js'
import {EMPTY_SLOT} from '../../src/gear.js'
import {advanceEffects,launch} from '../../src/utility.js'

// A stationary observer to one side of the harbour tower sees both contacts.
const room=new Match(1,'harbor',undefined,()=>.3)
const me=room.join({name:'观察员'}),owner=room.join({name:'云端'})
// Keep loose pickups and held models out of the contact area.
room.loot.length=0
for(const p of [me,owner]){
  Object.assign(p,{shield:0,slot:EMPTY_SLOT,primary:null,secondary:null})
  p.ammo.fill(0)
}
Object.assign(me,{x:4.3,z:4.7,yaw:1.16,pitch:-.24})
Object.assign(owner,{x:2.1,z:5.5,yaw:0,pitch:0})
const initial=structuredClone(room.snapshot())
const viewport={width:1152,height:648}
const camera=new PerspectiveCamera(70,viewport.width/viewport.height,.045,210)
camera.position.set(me.x,me.y+1.58,me.z)
camera.rotation.set(me.pitch,me.yaw,0,'YXZ')
camera.updateMatrixWorld()

// Snapshots share the live projectile array. Keep each sampled frame and its
// one-shot events independent, including the frames before each collision.
function flight(kind){
  room.projectiles.length=0
  launch(room,owner,kind)
  const frames=[],hits=[]
  while(room.projectiles.length&&hits.length<2){
    const state=structuredClone(room.snapshot())
    if(state.events.some(e=>e.type==='bounce'))hits.push(frames.length)
    frames.push(state)
    advanceEffects(room,STEP)
  }
  assert.equal(hits.length,2)
  for(let i=0;i<4;i++){
    frames.push(structuredClone(room.snapshot()))
    advanceEffects(room,STEP)
  }
  return {kind,frames,hits}
}
const flights=['smoke','flash'].map(flight)

function observeAudio(volume){
  localStorage.setItem('breakline-v1',JSON.stringify({music:false,volume,muted:false}))
  const links=new WeakMap(),connect=AudioNode.prototype.connect
  AudioNode.prototype.connect=function(output,...args){
    const result=connect.call(this,output,...args)
    links.set(this,output)
    return result
  }
  const start=AudioBufferSourceNode.prototype.start
  let effects
  window.bounceSounds=[]
  AudioBufferSourceNode.prototype.start=function(...args){
    const filter=links.get(this),pan=links.get(filter),gain=links.get(pan),bus=links.get(gain)
    // Ordinary UI clicks use a half-second buffer and the same effects bus.
    if(this.buffer.duration===.5)effects=gain
    if(this.buffer.duration>=.12&&this.buffer.duration<=.32){
      window.bounceSounds.push(this.buffer.numberOfChannels===1&&!this.loop&&
        filter instanceof BiquadFilterNode&&filter.type==='lowpass'&&pan instanceof StereoPannerNode&&
        gain instanceof GainNode&&gain.gain.value>0&&bus instanceof GainNode&&bus===effects&&
        links.get(bus)===this.context.destination&&this.buffer.getChannelData(0).some(s=>Math.abs(s)>.01))
    }
    return start.apply(this,args)
  }
}

// Compare the area under the projected ball with the same empty scene.
function capture(point){
  return new Promise(done=>requestAnimationFrame(()=>{
    const world=document.getElementById('world')
    const canvas=document.createElement('canvas')
    canvas.width=world.width
    canvas.height=world.height
    const ctx=canvas.getContext('2d')
    ctx.drawImage(world,0,0)
    if(!point){window.emptyScene=ctx;done();return}
    const x=Math.round((1+point.x)*world.width/2)-14,y=Math.round((1-point.y)*world.height/2)-14
    const before=window.emptyScene.getImageData(x,y,28,28).data
    const after=ctx.getImageData(x,y,28,28).data
    let changed=0
    for(let i=0;i<after.length;i+=4){
      if(Math.abs(after[i]-before[i])+Math.abs(after[i+1]-before[i+1])+Math.abs(after[i+2]-before[i+2])>50)changed++
    }
    // Save exactly the WebGL frame we measured, without the first-person HUD.
    done({changed,image:canvas.toDataURL('image/jpeg',.94).split(',')[1]})
  }))
}

async function check(browser,volume){
  const page=await browser.newPage({viewport,reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
  page.setDefaultTimeout(15000)
  await page.addInitScript(observeAudio,volume)
  let peer
  await page.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await page.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      if(JSON.parse(raw).type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(initial))
    })
  })
  await page.goto('http://127.0.0.1/')
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await page.click(selector)
  await page.waitForSelector('#game:visible')
  let time=initial.time,starts=0
  async function send(state){
    peer.send(JSON.stringify({...state,time:--time}))
    const clock=[Math.floor(time/60),time%60].map(t=>String(t).padStart(2,'0')).join(':')
    await page.waitForFunction(t=>document.getElementById('time').textContent===t,clock)
    assert.deepEqual(errors,[])
    assert.deepEqual(await page.evaluate(()=>window.bounceSounds),Array(starts).fill(true))
  }
  await send(initial)
  if(volume)await page.evaluate(capture)
  for(const {kind,frames,hits} of flights){
    await send(frames[0])
    for(const [index,frame] of hits.entries()){
      const surface=index?'floor':'wall',state=frames[frame]
      const event=state.events.find(e=>e.type==='bounce'),ball=state.projectiles[0]
      const before=frames[frame-4],after=frames[frame+4]
      assert.equal(event.id,owner.id)
      assert.equal(event.projectile,ball.id)
      assert.equal(event.weapon,kind)
      assert.equal(ball.bounces,index+1)
      assert.ok(index?event.ny>.99:event.nz>.99)
      const axis=index?'dy':'dz'
      assert.ok(before.projectiles[0][axis]<0&&ball[axis]>0)
      await send(before)
      if(volume)starts++
      await send(state)
      // The same ball still carries lastBounce on the next broadcast.
      await send({...state,events:[]})
      await send(after)
      if(volume){
        const point=new Vector3().copy(after.projectiles[0]).project(camera)
        const {changed,image}=await page.evaluate(capture,point)
        assert.ok(changed>60,kind+' '+surface+' changed only '+changed+' px')
        await writeFile('.qa/bounce-'+kind+'-'+surface+'.jpg',Buffer.from(image,'base64'))
      }
    }
  }
  assert.deepEqual(errors,[])
  console.log('Bounce snapshots passed',{volume,starts,errors})
  await page.close()
}

await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  await check(browser,55)
  await check(browser,0)
}finally{await browser.close()}
