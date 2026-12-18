import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {Match,inputFor} from '../../src/match.js'

// Use the production host and the real simulation/transport. The isolated
// test process only advances on command so all three views see the same play.
if(process.argv.includes('--fixture')){
  const tick=Match.prototype.tick
  const queue=[]
  process.on('message',message=>queue.push(message))
  Match.prototype.tick=function(dt){
    if(!queue.length)return
    // Keep the replay on the flat quay, outside the central B1 ramp.
    const {id,targets,x=2.55,remaining,preset}=queue.shift()
    const attacker=this.players[id]
    const flags=this.players.map(p=>p.bot)
    for(const p of this.players)p.bot=false
    if(preset)Object.assign(attacker,{streak:preset,kills:preset,bestStreak:preset})
    Object.assign(attacker,{shield:0,x,z:attacker.team?-8:8,yaw:attacker.team?Math.PI:0,
      pitch:0,hp:100,spawnIn:0,slot:targets.length>1?3:0,cooldown:0,swap:0,reload:0,held:false,recoilX:0,recoilY:0})
    targets.forEach((idx,k)=>{
      Object.assign(this.players[idx],{x:x+k*.8,z:attacker.team?-4:4,shield:0,hp:1,armor:0})
    })
    if(remaining)this.score[1-attacker.team]=remaining
    this.inputs={[id]:inputFor(attacker,{fire:true,slot:attacker.slot})}
    tick.call(this,dt)
    this.inputs={}
    for(let n=0;n<42;n++)tick.call(this,dt)
    this.players.forEach((p,i)=>p.bot=flags[i])
  }
  await import('../fixture-host.mjs')
}else{
  await run()
}

async function run(){
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(resolve=>probe.close(resolve))
  const server=fork(new URL(import.meta.url),['--fixture'],{
    cwd:new URL('../../',import.meta.url),windowsHide:true,
    stdio:['ignore','pipe','inherit','ipc'],env:{...process.env,PORT:String(port)}
  })
  const errors=[]
  let browser
  try{
    await once(server.stdout,'data')
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    async function join(name,host=false){
      const p=await browser.newPage({viewport:{width:1280,height:720}})
      p.setDefaultTimeout(10000)
      p.on('pageerror',e=>{console.error(e);errors.push(e)})
      await p.goto('http://127.0.0.1:'+port)
      await p.click('#profile')
      await p.fill('#name',name)
      await p.keyboard.press('Enter')
      await p.click('#mode')
      await p.click('[data-action=m1]')
      await p.fill('#room','CHAIN')
      if(host){
        await p.click('.bonus-editor summary')
        assert.equal(await p.textContent('#bonusSummary'),'3 杀 −10　/　10 杀 −45')
        await p.fill('#bonusBase','0')
        await p.click('[data-action=confirm]')
        assert.ok(await p.isVisible('#bonusBase'))
        await p.fill('#bonusBase','12')
        await p.fill('#bonusStep','4')
        assert.equal(await p.textContent('#bonusSummary'),'3 杀 −12　/　10 杀 −40')
        await p.screenshot({path:'.qa/streak-options.jpg',quality:90})
      }
      await p.click('[data-action=confirm]')
      await p.click('#start')
      await p.waitForSelector('#game:visible')
      await p.waitForSelector('#blue:not(:empty)')
      return p
    }
    const a=await join('逐风',true),b=await join('海岸线'),c=await join('飞雪')
    const peers=[a,b,c]
    const shot=(p,name)=>p.screenshot({path:'.qa/streak-'+name+'.jpg',quality:92})
    const see=(p,tier)=>p.waitForSelector('.streak-banner[data-streak="'+tier+'"]')
    const clear=()=>Promise.all(peers.map(p=>p.waitForSelector('.streak-banner',{state:'detached'})))
    const standings=async(red,blue)=>Promise.all(peers.map(async p=>{
      await p.waitForFunction(([r,b])=>+document.getElementById('red').textContent===r&&+document.getElementById('blue').textContent===b,[red,blue])
    }))
    server.send({id:0,targets:[6],x:8.4})
    await standings(3599,3600)
    server.send({id:0,targets:[7],x:-7})
    await standings(3598,3600)
    for(const p of peers)assert.equal(await p.locator('.streak-banner').count(),0)
    server.send({id:0,targets:[5]})
    await Promise.all(peers.map(p=>see(p,3)))
    await standings(3585,3600)
    await Promise.all(peers.map(async(p,i)=>{
      const banner=p.locator('.streak-banner')
      assert.equal(await banner.getAttribute('data-side'),['self','enemy','ally'][i])
      const text=await banner.textContent()
      assert.ok(text.includes(['你已达成','敌方警报','我方捷报'][i]))
      assert.ok(text.includes('逐风')&&text.includes((i===1?'我方':'敌方')+'战力额外 −12'))
      assert.equal(await banner.locator('.streak-rank b').evaluate(el=>getComputedStyle(el).animationName),'streak-count')
      await p.waitForTimeout(450)
      await shot(p,['self','enemy','ally'][i])
    }))
    assert.equal(await b.locator('#respawn').isVisible(),true)
    await clear()
    assert.match(await a.textContent('#streakMeter'),/3 连杀.*−16/)
    await a.keyboard.down('Tab')
    await a.waitForSelector('#scores:visible')
    assert.match(await a.textContent('#board'),/3 杀起扣 12 点/)
    await shot(a,'scores')
    await a.keyboard.up('Tab')
    await c.setViewportSize({width:390,height:844})
    await b.emulateMedia({reducedMotion:'reduce'})
    await b.setViewportSize({width:844,height:390})
    server.send({id:0,targets:[8,9]})
    await Promise.all(peers.map(p=>see(p,4)))
    await Promise.all(peers.map(p=>see(p,5)))
    await standings(3547,3600)
    assert.equal(await b.locator('.streak-rank b').evaluate(el=>getComputedStyle(el).animationName),'none')
    await c.waitForTimeout(400)
    await Promise.all([shot(c,'portrait'),shot(b,'landscape')])
    await clear()
    await c.setViewportSize({width:1280,height:720})
    server.send({id:6,preset:9,targets:[0]})
    await Promise.all(peers.map(p=>see(p,10)))
    await standings(3547,3559)
    assert.ok(!await a.locator('#streakMeter').isVisible())
    assert.match(await c.textContent('.streak-banner'),/我方战力额外 −40.*已封顶/)
    await c.waitForTimeout(400)
    await shot(c,'cap')
    await clear()
    server.send({id:1,preset:2,targets:[7],remaining:6})
    await Promise.all(peers.map(p=>see(p,3)))
    assert.match(await a.textContent('.streak-banner'),/敌方战力额外 −5/)
    await a.waitForSelector('[data-action=again]')
    assert.match(await a.textContent('.streak-result'),/个人最高连杀 5.*额外扣除敌方战力 48/)
    assert.equal(await a.getAttribute('#overlay','data-outcome'),'win')
    assert.equal(await b.getAttribute('#overlay','data-outcome'),'loss')
    await clear()
    await a.waitForTimeout(1450)
    await shot(a,'end')
    assert.deepEqual(errors,[])
    console.log('Three live clients: self, ally, enemy, respawn, queued tiers, cap, host settings and capped final deduction passed')
  }finally{
    server.kill()
    await browser?.close()
  }
}
