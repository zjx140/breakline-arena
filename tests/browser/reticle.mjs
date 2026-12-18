import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {Match,STEP,inputFor} from '../../src/match.js'
import {weapons,current,gearList} from '../../src/gear.js'
import {MAX_HP,RESPAWN} from '../../src/rules.js'

// Controlled LAN snapshots keep unrelated AI and network timing out of the test.
// The compiled page renders the actual game, including its normal frame loop.
const match=new Match()
const me=match.join({name:'先锋'})
const ally=match.players[1], rival=match.players[5]
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  await mkdir('.qa',{recursive:true})
  const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:2})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e);console.error(e)})
  page.setDefaultTimeout(9000)
  let peer
  await page.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await page.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      if(JSON.parse(raw).type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(match.snapshot()))
    })
  })
  await page.goto('http://127.0.0.1/')
  await page.click('#settings')
  assert.equal(await page.locator('.sight-samples svg').count(),6)
  await page.locator('#overlay .panel').screenshot({path:'.qa/reticle-settings.png',scale:'css'})
  await page.click('[data-action=c1]')
  assert.equal(await page.locator('.sight-samples .sight-line').first().evaluate(el=>getComputedStyle(el).stroke),'rgb(139, 255, 69)')
  await page.click('[data-action=save]')
  await page.click('#mode')
  await page.click('[data-action=m1]')
  await page.click('[data-action=confirm]')
  await page.click('#start')
  await page.waitForSelector('#game:visible')
  const shot=(name,full=false)=>page.screenshot({
    path:'.qa/reticle-'+name+'.png',
    clip:full?undefined:{x:550,y:270,width:180,height:180}
  })
  function equip(kind){
    const w=Object.values(weapons).find(w=>w.kind===kind)
    if(w.kind==='pistol')me.secondary=w.id
    else if(w.mode)me.primary=w.id
    Object.assign(me,{slot:gearList(me).indexOf(w.id),heat:0,recoilX:0,recoilY:0,
      swap:0,aim:false,reload:0,cooldown:0,held:false,shield:0,mods:{}})
    me.ammo[me.slot]=w.clip
  }
  function feedback(from,to,kill=false){
    match.events.push({type:'hit',id:from.id,to:to.id,weapon:current(from).id,part:'chest',
      amount:20,absorbed:0,critical:false,kill,points:20})
  }
  function publish(){
    // One clock change per snapshot gives us a DOM acknowledgement, including
    // for inputs that must NOT change any reticle property.
    const n=--match.time
    peer.send(JSON.stringify(match.snapshot()))
    return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
  }
  async function read(state='idle',clock='',rest=null){
    const handle=await page.waitForFunction(({kind,state,clock,rest})=>{
      const root=document.querySelector('#target'),svg=root.querySelector('svg')
      if(clock&&document.querySelector('#time').textContent!==clock)return
      if(root.dataset.kind!==kind||root.dataset.state!==state||!svg||!svg.getClientRects().length)return
      const gap=Number(root.dataset.gap)
      if(!Number.isFinite(gap)||(rest!==null&&Math.abs(gap-rest)>.25))return
      const color=getComputedStyle(root).color,rect=svg.getBoundingClientRect()
      const marks=[...svg.querySelectorAll('path,line,circle,rect,polygon,polyline,ellipse')].filter(el=>{
        const style=getComputedStyle(el)
        return el.getClientRects().length&&style.visibility!=='hidden'&&+style.opacity>0
      })
      // Inspect drawn geometry, not just the category label on the container.
      // A cross and four corner brackets can have equal stroke length.
      // Sample the path itself so neither class names nor length alone decide.
      const shape=marks.map(el=>Array.from({length:16},(_,i)=>{
        const {x,y}=el.getPointAtLength(el.getTotalLength()*(i+.5)/16)
        return [x.toFixed(2),y.toFixed(2)]
      }))
      const tinted=marks.some(el=>el.matches('.sight-line')&&getComputedStyle(el).stroke===color)
        &&marks.some(el=>el.matches('circle')&&getComputedStyle(el).fill===color)
      return {color,gap,shape:JSON.stringify(shape),tinted,
        centered:Math.abs(rect.left+rect.width/2-innerWidth/2)<1&&Math.abs(rect.top+rect.height/2-innerHeight/2)<1}
    },{kind:current(me).kind,state,clock,rest})
    const sample=await handle.jsonValue()
    await handle.dispose()
    assert.ok(sample.centered,'SVG centered on the screen')
    assert.ok(sample.tinted,'visible SVG marks inherit the reticle color')
    return sample
  }

  const shapes=new Set(),expansion={}
  for(const kind of ['rifle','smg','heavy','pistol','shotgun','sniper','blade','orb']){
    equip(kind)
    const rest=await read('idle',publish())
    // Leave time for the preceding class's brief tracer to disappear.
    await page.waitForTimeout(180)
    await shot(kind)
    if(!current(me).mode)continue
    shapes.add(rest.shape)
    match.step(me,inputFor(me,{fire:true}),STEP)
    const fired=await read('idle',publish())
    expansion[kind]=fired.gap-rest.gap
    assert.ok(expansion[kind]>0,kind+' must expand after a shot')
    assert.notEqual(fired.shape,rest.shape,kind+' must redraw its marks')
    if(kind==='shotgun')await shot('expanded')
    if(kind==='rifle'){
      for(let n=0;n<7;n++)match.step(me,inputFor(me,{fire:true}),STEP)
      assert.ok((await read('idle',publish())).gap>fired.gap,'repeated shots accumulate')
    }
    for(let i=0;i<150;i++)match.step(me,inputFor(me),STEP)
    const recovered=await read('idle',publish(),rest.gap)
    assert.equal(recovered.shape,rest.shape,kind+' must restore its marks')
  }
  assert.equal(shapes.size,6,'six distinct sets of SVG marks')
  assert.ok(expansion.sniper>expansion.pistol&&expansion.heavy>expansion.smg)
  console.log('Observed firing expansion by class',expansion)

  equip('rifle')
  const base=await read('idle',publish())
  assert.equal(base.color,'rgb(139, 255, 69)','selected grass-green setting')
  me.mods={[me.primary]:['steady']}
  match.step(me,inputFor(me,{fire:true}),STEP)
  const damped=await read('idle',publish())
  assert.ok(damped.gap>base.gap&&damped.gap-base.gap<expansion.rifle,'stabilized expansion')
  equip('rifle')
  await read('idle',publish(),base.gap)
  feedback(ally,rival,true)
  assert.equal((await read('idle',publish())).color,base.color)
  feedback(rival,me)
  assert.equal((await read('idle',publish())).color,base.color)
  await page.waitForSelector('#damage.hurt',{state:'detached'})
  feedback(me,rival)
  const hit=await read('hit',publish())
  assert.equal(hit.color,'rgb(255, 220, 80)','hit gold')
  await shot('hit')
  assert.equal((await read()).color,base.color)
  feedback(me,rival,true)
  feedback(me,match.players[6]) // A secondary hit must not obscure the elimination.
  const kill=await read('kill',publish())
  assert.equal(kill.color,'rgb(255, 69, 69)','kill red')
  await shot('kill')
  assert.equal((await read()).color,base.color)
  console.log('Reticle colors: idle, hit, kill',base.color,hit.color,kill.color)

  equip('sniper')
  me.aim=true
  await read('idle',publish())
  await page.waitForSelector('#zoom:visible')
  await page.waitForSelector('#target[data-scoped=true] svg')
  const scoped=await read()
  assert.equal(scoped.color,base.color)
  await shot('scope',true)
  match.step(me,inputFor(me,{aim:true,fire:true}),STEP)
  assert.ok((await read('idle',publish())).gap>scoped.gap,'scope still reacts to firing')
  for(let i=0;i<150;i++)match.step(me,inputFor(me,{aim:true}),STEP)
  await read('idle',publish(),scoped.gap)
  feedback(me,rival)
  assert.equal((await read('hit',publish())).color,hit.color)
  await shot('scope-hit')
  feedback(me,rival,true)
  assert.equal((await read('kill',publish())).color,kill.color)
  assert.ok(await page.isVisible('#zoom'))
  await shot('scope-kill')
  me.hp=0;me.spawnIn=RESPAWN
  feedback(rival,me,true)
  publish()
  await page.waitForSelector('#respawn:visible')
  await page.waitForSelector('#target svg',{state:'hidden'})
  me.life++;me.hp=MAX_HP;me.spawnIn=0
  equip('rifle')
  assert.equal((await read('idle',publish(),base.gap)).color,base.color)
  assert.deepEqual(errors,[])
}finally{await browser.close()}
