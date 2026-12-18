import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {mkdir} from 'node:fs/promises'
import {Match,inputFor} from '../../src/match.js'
import {HALF_X,HALF_Z} from '../../src/level.js'

// Keep the other players at spawn. The real match handles the local
// player's walking, ramp collisions, climbing and transition onto the deck.
const room=new Match(1,'harbor',undefined,()=>.05)
const me=room.join({name:'海风'})
for(const player of room.players)player.bot=false
me.slot=1
for(let i=0;i<150;i++)room.tick()
const {ladders,tunnels}=room.level
assert.equal(tunnels.length,1)
assert.equal(ladders.length,4)
const [tunnel]=tunnels
const ladder=ladders.find(l=>l.x>0&&l.dz===1)
assert.ok(ladder,'Expected a ladder facing the blue spawn')

await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:1600,height:900}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
  p.setDefaultTimeout(15000)
  await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({music:false,muted:true,quality:2})))
  const inputs=new EventEmitter()
  let peer
  await p.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await p.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      const msg=JSON.parse(raw)
      if(msg.type==='input'&&msg.z<-.99)inputs.emit('forward',msg)
      if(msg.type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(room.snapshot()))
    })
  })
  await p.goto('http://127.0.0.1/')
  assert.equal(await p.textContent('#mapName'),'白昼港')
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(selector)
  await p.waitForSelector('#game[data-map=harbor]:visible')
  await p.waitForFunction(()=>document.getElementById('location').textContent.includes('白昼港'))
  const moving=once(inputs,'forward',{signal:AbortSignal.timeout(8000)})
  await p.keyboard.down('w')
  const [forward]=await moving
  await p.keyboard.up('w')
  assert.equal(forward.x,0)
  assert.equal(forward.z,-1)
  function walk(until,direction=1){
    room.inputs[me.id]=inputFor(me,{...forward,z:forward.z*direction})
    for(let i=0;i<360&&!until();i++)room.tick()
    assert.ok(until(),'Route blocked at '+JSON.stringify([me.x,me.y,me.z]))
  }

  // A fresh camera pose per snapshot preserves the simulation coordinates.
  // The HUD clock acknowledges that the client drew the requested viewpoint.
  let sequence=0
  async function show(route,yaw=0,pitch=0){
    const frame=room.snapshot()
    frame.time=290-(++sequence)
    frame.players=frame.players.slice()
    frame.players[me.id]={...me,life:me.life+sequence,moving:0,yaw,pitch}
    peer.send(JSON.stringify(frame))
    await p.waitForFunction(time=>document.getElementById('time').textContent===time,'04:'+frame.time%60)
    const hint=p.locator('#routeHint')
    assert.equal(await hint.isVisible(),!!route)
    if(route)assert.match(await hint.textContent(),route)
    assert.equal(await hint.evaluate(el=>el.classList.contains('sublevel')),me.y<-.23)
  }
  async function capture(name){
    const pixels=await p.evaluate(async ({halfX,halfZ,ladders})=>{
      await new Promise(requestAnimationFrame)
      const world=document.getElementById('world')
      const small=document.createElement('canvas')
      small.width=400
      small.height=225
      const c=small.getContext('2d')
      c.drawImage(world,0,0,small.width,small.height)
      const rgba=c.getImageData(0,0,small.width,small.height).data
      let cyan=0,gold=0,sum=0,squares=0
      for(let i=0;i<rgba.length;i+=4){
        const r=rgba[i],g=rgba[i+1],b=rgba[i+2]
        if(r<100&&g>170&&b>190)cyan++
        if(r>210&&g>115&&g<235&&b<100)gold++
        const light=(r+g+b)/3
        sum+=light;squares+=light*light
      }
      const count=rgba.length/4
      const mini=document.getElementById('mini'),map=mini.getContext('2d')
      const scale=Math.min(mini.width/(2*halfX+3),mini.height/(2*halfZ+3))
      const sample=(x,z,r=0)=>map.getImageData(Math.round(mini.width/2+x*scale)-r,
        Math.round(mini.height/2+z*scale)-r,2*r+1,2*r+1).data
      const arrows=ladders.filter(l=>{
        const zone=sample(l.x,l.z+.75*l.dz,6)
        for(let i=0;i<zone.length;i+=4)if(zone[i]>235&&zone[i+1]>190&&zone[i+2]<120)return true
        return false
      }).length
      return {cyan,gold,contrast:Math.sqrt(squares/count-(sum/count)**2),arrows,
        deck:sample(10,14.25)[3],tunnel:[...sample(1.25,3.8)],ramp:[...sample(1.25,7.5)]}
    },{halfX:HALF_X,halfZ:HALF_Z,ladders})
    assert.ok(pixels.contrast>20,'Expected a rendered scene at '+name)
    await p.screenshot({path:'.qa/harbor-'+name+'.jpg',quality:95})
    return pixels
  }

  walk(()=>me.z<=12.2)
  assert.equal(me.y,0)
  await show(null,0,-.17)
  await p.waitForSelector('#hint',{state:'hidden',timeout:30000})
  const entrance=await capture('entrance')
  assert.ok(entrance.cyan>100&&entrance.deck>240)
  assert.equal(entrance.arrows,4)
  assert.ok(entrance.ramp[1]>entrance.ramp[0]+60)
  walk(()=>me.z<=8.1)
  assert.ok(me.y<0&&me.y>-tunnel.depth)
  await show(/地下通道/,0,-.36)
  await capture('ramp')
  walk(()=>me.z<=4.3)
  assert.equal(me.y,-tunnel.depth)
  await show(/地下通道/,0,-.045)
  const inside=await capture('tunnel')
  assert.ok(inside.cyan>100&&inside.deck<100)
  assert.ok(inside.tunnel[3]>entrance.tunnel[3])
  walk(()=>me.z<=0)
  assert.equal(me.y,-tunnel.depth)
  await show(/地下通道/)
  walk(()=>me.z<=-tunnel.length/2-.5)
  assert.equal(me.y,0)
  assert.equal(me.x,0)
  await show(null)

  for(const l of ladders){
    Object.assign(me,{x:l.x,y:0,z:l.z+3.2*l.dz,grounded:true,vy:0,climbing:0})
    if(l===ladder){
      await show(/自动攀爬/,-.18,-.07)
      const approach=await capture('ladder')
      assert.ok(approach.gold>100&&approach.deck===entrance.deck)
    }
    walk(()=>me.climbing&&me.y>=1,l.dz)
    assert.equal(ladders[me.climbing-1],l)
    if(l===ladder)await show(/攀爬中.*%/,0,.48)
    walk(()=>me.grounded&&!me.climbing&&Math.abs(me.z-l.z)>1.55,l.dz)
    assert.equal(me.y,l.h)
    await show(/高处平台/,l.dz===1?.48:Math.PI+.48,-.25)
    if(l===ladder)await capture('platform')
  }
  assert.deepEqual(errors,[])
  console.log('Harbor: W through the tower underpass, radar layers and all four ladders passed')
}finally{await browser.close()}
