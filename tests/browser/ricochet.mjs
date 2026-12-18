import {fixturePage} from '../fixture-page.mjs'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {PerspectiveCamera,Vector3} from 'three'
import {Match} from '../../src/match.js'
import {current,EMPTY_SLOT} from '../../src/gear.js'
import {groundHeight} from '../../src/terrain.js'

// World coordinates for the actor, first contact, observer and camera target.
const scenes=[
  ['floor',[-12,17.9],[-9,0,17.9],[-9.35,1.8,21.3],[-9.3,.8,17.9]],
  ['ramp',[-.65,9.25],[-.65,-2.0625,11.25],[1.75,.5,12.7],[-.65,-1.55,11.25]],
  ['ceiling',[-2.4,.3],[.44,4.05,.3],[0,1.58,4.2],[.1,2.6,.3]],
  ['wall',[15.2,11.45],[17.7,.86,9.1],[17.7,3.55,13.45],[17.6,1,10.4]]
]
const viewport={width:1152,height:648}
const vector=p=>new Vector3().copy(p)
function fixture([name,[x,z],contact,eye,focus],index){
  const room=new Match(1,'canyon',undefined,()=>.3)
  const me=room.join({name:'观察员'}),actor=room.join({name:'云端'})
  room.loot.length=0
  const camera=new PerspectiveCamera(70,viewport.width/viewport.height,.045,210)
  camera.position.fromArray(eye)
  camera.rotation.order='YXZ'
  camera.lookAt(...focus)
  camera.updateMatrixWorld()
  Object.assign(me,{x:eye[0],y:eye[1]-1.58,z:eye[2],pitch:camera.rotation.x,yaw:camera.rotation.y,
    life:index+1,primary:null,secondary:null,slot:EMPTY_SLOT})
  me.ammo.fill(0)
  const y=groundHeight(room.level,x,z,-1)
  const origin=new Vector3(x,y+1.58,z)
  const dir=new Vector3(...contact).sub(origin).normalize()
  Object.assign(actor,{x,y,z,shield:0,life:index+1,pitch:Math.asin(dir.y),yaw:Math.atan2(-dir.x,-dir.z)})
  // Keep the unshielded avatar down the old long trail as a regression case.
  if(name==='floor')Object.assign(room.players[1],{x:-6.35,z,yaw:Math.PI/2,shield:0,life:index+1})
  const empty=structuredClone(room.snapshot())
  room.shoot(actor,{...current(actor),spread:0})
  const shot=room.snapshot()
  assert.deepEqual(shot.score,empty.score)
  assert.ok(!shot.events.some(e=>e.type==='hit'))
  const stats=p=>[p.hp,p.armor,p.damage]
  assert.deepEqual(shot.players.map(stats),empty.players.map(stats))
  const event=shot.events.find(e=>e.type==='shot')
  const [path]=event.paths
  assert.equal(path.length,2,name)
  assert.equal(path[1].surface,undefined)
  assert.ok(vector(path[0]).distanceTo(new Vector3(...contact))<.001,JSON.stringify({name,path}))
  const {nx,ny,nz,surface}=path[0]
  assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<1e-5)
  assert.ok({floor:ny>.99,ceiling:ny<-.99,wall:nz>.99,ramp:ny>0&&ny<.99&&nz<0}[name])
  const hit=vector(path[0])
  const length=hit.distanceTo(vector(path[1]))
  assert.ok(length>.19&&length<=.320001,name+' trail length '+length)
  const incoming=hit.clone().lerp(new Vector3(x,y+1.36,z),.29)
  const outgoing=d=>vector(path[1]).sub(hit).setLength(d).add(hit)
  const probes=[incoming,hit,outgoing(.19),outgoing(1.1)].map(p=>p.project(camera))
  assert.ok(probes.every(p=>Math.abs(p.x)<.92&&Math.abs(p.y)<.92&&p.z<1),name)
  console.log('Room snapshot',name,surface,{points:path.length,length})
  return {name,empty,shot,probes}
}
const cases=scenes.map(fixture)

function instrument(muted){
  localStorage.setItem('breakline-v1',JSON.stringify({music:false,volume:55,muted,mapId:'canyon'}))
  // Keep the render loop running but advance game time only on demand.
  const raf=requestAnimationFrame.bind(window)
  window.requestAnimationFrame=cb=>raf(now=>cb(window.frameTime??now))
  const links=new WeakMap(),connect=AudioNode.prototype.connect
  AudioNode.prototype.connect=function(output,...args){
    const result=connect.call(this,output,...args)
    links.set(this,output)
    return result
  }
  const start=AudioBufferSourceNode.prototype.start,impacts=[]
  let effects,shots=0
  AudioBufferSourceNode.prototype.start=function(...args){
    const first=links.get(this),second=links.get(first),third=links.get(second),bus=links.get(third)
    if(first instanceof GainNode&&second instanceof GainNode){
      shots++
      effects=second
    }
    if(second instanceof StereoPannerNode){
      const valid=first instanceof BiquadFilterNode&&first.type==='lowpass'&&third instanceof GainNode&&
        third.gain.value>0&&bus instanceof GainNode&&links.get(bus)===this.context.destination&&
        !this.loop&&this.buffer.numberOfChannels===1&&this.buffer.getChannelData(0).some(s=>Math.abs(s)>.01)
      impacts.push({valid,bus})
    }
    return start.apply(this,args)
  }
  window.audioReport=()=>({shots,contacts:impacts.length,valid:impacts.every(i=>i.valid&&i.bus===effects)})
}

// Read the actual WebGL image before compositing the first-person HUD. Compare
// small regions along each segment and at the contact to the same quiet scene.
async function measure({dt,probes,baseline,save,reference}){
  do{
    const step=Math.min(145,dt)
    window.frameTime+=step
    await new Promise(requestAnimationFrame)
    dt-=step
  }while(dt>0)
  const world=document.getElementById('world'),canvas=document.createElement('canvas')
  canvas.width=world.width
  canvas.height=world.height
  const ctx=canvas.getContext('2d')
  ctx.drawImage(world,0,0)
  const patches=probes.map((p,i)=>{
    // Keep the short trail sample clear of the bright contact ring.
    const radius=i===2?4:14
    return ctx.getImageData(Math.round((p.x+1)*world.width/2)-radius,
      Math.round((1-p.y)*world.height/2)-radius,radius*2,radius*2).data
  })
  if(baseline)window.clearPatches=patches
  const changed=patches.map((after,j)=>{
    let count=0
    const before=j===2&&reference?reference:window.clearPatches[j]
    for(let i=0;i<after.length;i+=4){
      if(Math.abs(after[i]-before[i])+Math.abs(after[i+1]-before[i+1])+Math.abs(after[i+2]-before[i+2])>45)count++
    }
    return count
  })
  return {changed,near:Array.from(patches[2]),audio:window.audioReport(),
    image:save?canvas.toDataURL('image/jpeg',.94).split(',')[1]:null}
}

// Sparks can cross the near probe after the glint fades. Render the same
// deterministic contacts once without the short segment to isolate its pixels.
const references=new Map()
async function check(browser,muted,control=false){
  const page=await browser.newPage({viewport,reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
  page.setDefaultTimeout(15000)
  await page.addInitScript(instrument,muted)
  let peer,time=300
  await page.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await page.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      if(JSON.parse(raw).type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:0}))
      socket.send(JSON.stringify(cases[0].empty))
    })
  })
  await page.goto('http://127.0.0.1/')
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await page.click(selector)
  await page.waitForSelector('#game:visible')
  await page.evaluate(()=>{window.frameTime=performance.now()})
  async function send(state){
    peer.send(JSON.stringify({...state,time:--time}))
    await page.waitForFunction(t=>document.getElementById('time').textContent===t,'04:'+time%60)
    assert.deepEqual(errors,[])
  }
  for(const {name,empty,shot,probes} of cases){
    async function sample(dt,stage,baseline=false){
      const reference=references.get(name)?.[stage]
      const save=!control&&!muted&&(stage==='path'||stage==='mark')
      const frame=await page.evaluate(measure,{dt,probes,baseline,save,reference})
      if(frame.image)await writeFile('.qa/ricochet-'+name+'-'+stage+'.jpg',Buffer.from(frame.image,'base64'))
      return frame
    }
    await send(empty)
    const base=await sample(16,null,true)
    const eventState=structuredClone(shot)
    if(control)eventState.events.find(e=>e.type==='shot').paths[0].pop()
    await send(eventState)
    const start=await sample(12)
    const reflected=await sample(30,'path')
    await send({...shot,events:[]})
    const brief=await sample(78,'brief')
    const mark=await sample(550,'mark')
    const faded=await sample(3200)
    if(control){
      references.set(name,{path:reflected.near,brief:brief.near})
      continue
    }
    const sounds=mark.audio.contacts-base.audio.contacts
    console.log(name,{muted,sounds,start:start.changed,path:reflected.changed,at120ms:brief.changed,mark:mark.changed,faded:faded.changed})
    assert.ok(start.changed[0]>6&&start.changed[2]<5,name+' first segment')
    assert.ok(reflected.changed[1]>10&&reflected.changed[2]>6,name+' reflected segment')
    assert.ok(brief.changed[2]<5,name+' short trail should be gone by 120 ms')
    assert.ok([start,reflected,brief,mark].every(frame=>frame.changed[3]<5),name+' long trail')
    assert.ok(mark.changed[1]>4&&mark.changed[0]<5&&mark.changed[2]<5,name+' surface mark')
    assert.ok(faded.changed.every(n=>n<5),name+' cleanup')
    assert.ok(mark.audio.valid)
    assert.equal(mark.audio.shots-base.audio.shots,muted?0:1)
    assert.equal(sounds,muted?0:1)
    assert.deepEqual(mark.audio,reflected.audio)
    assert.deepEqual(faded.audio,mark.audio)
    assert.deepEqual(errors,[])
  }
  assert.deepEqual(errors,[])
  console.log('Ricochet rendering passed',{control,muted,errors})
  await page.close()
}

if(!process.argv.includes('--snapshots')){
  await mkdir('.qa',{recursive:true})
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  try{
    await check(browser,false,true)
    await check(browser,false)
    await check(browser,true)
  }finally{await browser.close()}
}
