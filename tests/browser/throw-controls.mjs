import assert from 'node:assert/strict'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {throwModes} from '../../src/utility.js'

// Place the player on a repeatable clear line, then use the game's real
// mouse, touch, inventory, match, HUD and Three.js rendering paths.
const [html,game]=await Promise.all([readFile('index.html','utf8'),readFile('src/game.js','utf8')])
const fixtures=`
window.prepare=(kind,swap=0)=>{
  const n=kind==='flash'?5:4
  for(const actor of sim.players)actor.bot=false
  sim.projectiles=[];sim.explosions=[];sim.clouds=[];sim.inputs={}
  Object.assign(me,{x:8.4,y:0,z:7,yaw:0,pitch:0,shield:0,blind:0,life:me.life+1,slot:n,press:0,
    swap,cooldown:0,held:false,queuedThrow:false,aim:false,recoilX:0,recoilY:0})
  me.ammo[4]=me.ammo[5]=0
  me.ammo[n]=1
  resetHud()
  window.log=[]
  if(!sim.watched){
    const notify=sim.emit.bind(sim)
    sim.emit=e=>{
      notify(e)
      const b=sim.projectiles.at(-1)
      window.log.push({...e,initial:e.type==='throw'?[b.dx,b.dy,b.dz]:null})
    }
    sim.watched=true
  }
  sync()
}
window.readThrow=()=>{
  const g=view.effects.guide
  return {yaw,pitch,aim,buttons:throwButtons,ammo:me.ammo.slice(4),slot:me.slot,
    preview:g?.visible?g.marker.position.toArray():null,log:window.log}
}
`
const code=await build({stdin:{contents:game+fixtures,resolveDir:resolve('src')},bundle:true,write:false,
  loader:{'.webp':'dataurl'},format:'iife',minify:true,target:'es2020'})
const source=html.slice(0,html.indexOf('<script>'))+'<script>'+code.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const report=[],errors=[]
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b)
async function open(touch){
  const page=await browser.newPage({hasTouch:touch,isMobile:touch,viewport:touch?{width:844,height:390}:{width:1152,height:648}})
  page.setDefaultTimeout(9000)
  page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({music:false,muted:true,quality:1})))
  await page.route('http://127.0.0.1/',r=>r.fulfill({body:source,contentType:'text/html; charset=utf-8'}))
  await page.goto('http://127.0.0.1/')
  await page.click('#start')
  await page.waitForSelector('#game:visible')
  await page.waitForFunction(()=>window.readThrow().slot===0)
  return page
}
const read=p=>p.evaluate(()=>window.readThrow())
const shot=(p,name)=>p.screenshot({path:'.qa/throw-'+name+'.jpg',quality:94,animations:'disabled'})
async function prepare(p,kind,swap=0){
  await p.evaluate(([kind,swap])=>window.prepare(kind,swap),[kind,swap])
  await p.waitForFunction(name=>document.getElementById('weapon').textContent===name&&
    !document.getElementById('throwGuide').hidden&&!window.readThrow().preview,kind==='flash'?'闪光弹':'烟雾弹')
}
const waitAim=(p,mode)=>p.waitForFunction(label=>window.readThrow().preview&&
  document.getElementById('throwLabel').textContent===label,throwModes[mode].label)
async function check(p,kind,mode,held,input){
  await p.waitForFunction(()=>window.log.some(e=>e.type==='effect'))
  const result=await read(p)
  const event=type=>result.log.filter(e=>e.type===type)
  assert.equal(event('throw').length,1)
  assert.equal(event('effect').length,1)
  assert.equal(event('shot').length,0)
  const [start]=event('throw'),[end]=event('effect')
  assert.equal(start.mode,mode)
  assert.equal(start.weapon,kind)
  assert.equal(start.projectile,end.projectile)
  assert.equal(end.mode,mode)
  const {speed,lift}=throwModes[mode]
  near(start.initial[0],-Math.sin(held.yaw)*Math.cos(held.pitch)*speed)
  near(start.initial[1],lift+Math.sin(held.pitch)*speed)
  near(start.initial[2],-Math.cos(held.yaw)*Math.cos(held.pitch)*speed)
  const endpoint=[end.x,end.y,end.z]
  held.preview.forEach((x,i)=>near(x,endpoint[i]))
  assert.deepEqual(result.ammo,[0,0])
  assert.ok(!result.preview&&!result.aim)
  assert.equal(result.slot,0)
  assert.equal(await p.isVisible('#throwGuide'),false)
  assert.equal(await p.textContent('#aim'),'瞄准')
  report.push({kind,mode,input,preview:held.preview,endpoint,initial:start.initial,
    yaw:held.yaw,pitch:held.pitch,contacts:event('bounce').length})
  console.log(input,kind,mode,endpoint.map(n=>n.toFixed(3)),event('bounce').length,'contacts')
}
try{
  const p=await open(false)
  await p.mouse.move(575,324)
  for(const kind of ['smoke','flash'])for(const mode of ['far','mid','near']){
    await prepare(p,kind)
    if(kind==='smoke'&&mode==='far')await shot(p,'ready')
    const button=mode==='near'||mode==='mid'&&kind==='flash'?'right':'left'
    const other=button==='right'?'left':'right'
    await p.mouse.down({button})
    if(mode==='mid')await p.mouse.down({button:other})
    await waitAim(p,mode)
    if(kind==='smoke'&&mode==='far')await p.waitForTimeout(1450)
    const held=await read(p)
    const range=Math.hypot(held.preview[0]-8.4,held.preview[2]-7)
    assert.ok((await p.textContent('#throwHint')).includes(range.toFixed(1)+' 米'))
    assert.equal(held.log.length,0)
    assert.ok(!held.aim)
    assert.equal(held.ammo[kind==='flash'?1:0],1)
    await shot(p,kind+'-'+mode)
    await p.mouse.up({button})
    if(mode==='mid')await p.mouse.up({button:other})
    await check(p,kind,mode,held,'mouse')
  }
  await prepare(p,'smoke')
  await p.mouse.down({button:'right'})
  await waitAim(p,'near')
  const before=await read(p)
  await p.mouse.move(663,244,{steps:10})
  await p.waitForFunction(()=>Math.abs(window.readThrow().yaw)>.05&&window.readThrow().pitch>.05)
  const changed=await read(p)
  assert.notDeepEqual(changed.preview,before.preview)
  await shot(p,'direction')
  await p.mouse.up({button:'right'})
  await check(p,'smoke','near',changed,'drag')
  await prepare(p,'smoke')
  await p.mouse.down()
  await waitAim(p,'far')
  await p.keyboard.press('1')
  await p.mouse.up()
  await p.waitForFunction(()=>window.readThrow().slot===0&&!window.readThrow().preview)
  assert.equal((await read(p)).ammo[0],1)
  assert.deepEqual((await read(p)).log,[])
  await p.mouse.down({button:'right'})
  await p.waitForFunction(()=>window.readThrow().aim)
  await p.mouse.up({button:'right'})
  await p.waitForFunction(()=>!window.readThrow().aim)
  await prepare(p,'flash',.35)
  await p.mouse.click(663,244,{button:'right'})
  await p.waitForFunction(()=>window.log.some(e=>e.type==='throw'))
  assert.equal((await read(p)).log[0].mode,'near')
  await p.close()

  const t=await open(true),cdp=await t.context().newCDPSession(t)
  const finger=async(id,num)=>{
    const r=await t.locator(id).boundingBox()
    return {x:r.x+r.width/2,y:r.y+r.height/2,id:num}
  }
  const dispatch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
  for(const mode of ['far','near','mid']){
    await prepare(t,'smoke')
    const a=await finger('#fire',1),b=await finger('#aim',2)
    await dispatch('touchStart',mode==='near'?b:a)
    if(mode==='mid')await dispatch('touchStart',a,b)
    await waitAim(t,mode)
    await shot(t,'touch-'+mode)
    const held=await read(t)
    if(mode==='mid')await dispatch('touchEnd',a)
    await dispatch('touchEnd')
    await check(t,'smoke',mode,held,'touch')
  }
  await prepare(t,'flash')
  await dispatch('touchStart',await finger('#aim',3))
  await waitAim(t,'near')
  await dispatch('touchCancel')
  await t.waitForFunction(()=>!window.readThrow().preview)
  assert.equal((await read(t)).ammo[1],1)
  assert.deepEqual((await read(t)).log,[])
  assert.deepEqual(errors,[])
  console.log('Direction, swap, cancellation, dual-button release and regular gun aiming passed')
}finally{
  await browser.close()
  await writeFile('.qa/throw-controls.json',JSON.stringify(report,null,2))
}
