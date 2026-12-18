import {fixturePage} from '../fixture-page.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { Match } from '../../src/match.js'
import { DEFAULT_ARMOR, armorFor, MAX_HP, RESPAWN, resolveDamage } from '../../src/rules.js'

// Deterministic LAN fixture. Serve the compiled client without a real server
// or live AI; the scene, HUD and its clock run normally in the browser.
const match = new Match()
const me = match.join({name:'先锋'})
const ally = match.players[1], rival = match.players[5]
Object.assign(me, {shield:0, pitch:-.105})
Object.assign(ally, {shield:0, name:'北辰', x:-2.75, z:16.9, yaw:-2.45})
Object.assign(rival, {shield:0, name:'赤潮', x:-.98, z:16.9, yaw:2.65})
function hit(from, target, base) {
  const result = resolveDamage(target,{chest:base})
  if (result.kill) {
    target.spawnIn = RESPAWN
    from.kills++
    target.deaths++
  }
  from.damage += result.amount
  match.score[target.team] -= result.amount
  match.events.push({type:'hit', id:from.id, to:target.id, weapon:'ak', ...result, points:result.amount})
  return result
}
function revive(player) {
  Object.assign(player,{hp:MAX_HP, armor:armorFor(player.armorTier).capacity, life:player.life+1, spawnIn:0})
}

const browser = await chromium.launch({channel:'chrome', headless:true, args:['--enable-unsafe-swiftshader']})
try {
  const page = await browser.newPage({viewport:{width:1366,height:768}})
  const errors = []
  page.setDefaultTimeout(9000)
  page.on('pageerror', e=>{errors.push(e); console.error(e)})
  const shot = name => page.screenshot({path:'.qa/combat-'+name+'.jpg', quality:93})
  const stat = async (id, expected) => assert.equal(Number(await page.textContent('#'+id)), expected, id)
  let peer
  await page.route('http://127.0.0.1/',async route=>route.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await page.routeWebSocket('ws://127.0.0.1/play', socket=>{
    peer=socket
    socket.onMessage(raw=>{
      if (JSON.parse(raw).type!=='join') return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(match.snapshot()))
    })
  })
  await page.goto('http://127.0.0.1/')
  await page.click('#mode')
  await page.click('[data-action=m1]')
  await page.click('[data-action=confirm]')
  await page.click('#start')
  await page.waitForSelector('#game:visible')
  async function publish() {
    peer.send(JSON.stringify(match.snapshot()))
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  }
  // Sample the two adjacent actor regions directly from WebGL before the
  // compositor adds names or hit notifications. Compare to the empty quay.
  async function sample() {
    return page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=260; canvas.height=180
      const ctx=canvas.getContext('2d')
      ctx.drawImage(document.getElementById('world'),180,250,520,360,0,0,260,180)
      const pixels=ctx.getImageData(0,0,260,180).data
      done(Array.from(pixels.filter((_,i)=>i%4!==3)))
    })))
  }
  await publish()
  await stat('hp',MAX_HP)
  await stat('armor',DEFAULT_ARMOR)
  const opacity=()=>page.locator('#damage').evaluate(el=>Number(el.style.opacity))
  assert.equal(await opacity(),0)
  const standing=await sample()
  const impact=hit(me,rival,36)
  await publish()
  assert.match(await page.innerText('#impact'),new RegExp('胸部.*'+impact.amount+' 生命.*'+impact.absorbed+' 护甲'))
  await stat('red',match.score[1])
  await shot('impact')

  hit(me,rival,100)
  hit(match.players[6],ally,140)
  assert.equal(ally.hp+rival.hp,0)
  await publish()
  await stat('blue',match.score[0])
  await stat('red',match.score[1])
  async function fallAt(t,name) {
    ally.spawnIn=rival.spawnIn=RESPAWN-t
    await publish()
    await shot(name)
    return sample()
  }
  const falling=await fallAt(.48,'fall')
  const down=await fallAt(1.45,'down')
  await fallAt(2.25,'dissolve')
  const clear=await fallAt(RESPAWN-.05,'clear')
  revive(ally); revive(rival)
  await publish()
  const restored=await sample()
  function silhouette(image,left) {
    let n=0, sumY=0
    for(let y=0;y<180;y++)for(let x=left;x<left+130;x++){
      const i=3*(y*260+x)
      const d=Math.abs(image[i]-clear[i])+Math.abs(image[i+1]-clear[i+1])+Math.abs(image[i+2]-clear[i+2])
      if(d>80){n++;sumY+=y}
    }
    assert.ok(n>300,'Actor should remain visible through collapse before fading')
    return sumY/n
  }
  for(const left of [0,130]) {
    const [up,mid,ground,back]=[standing,falling,down,restored].map(image=>silhouette(image,left))
    console.log(left?'Red':'Blue','actor vertical centers',up,mid,ground,back)
    assert.ok(mid>up+3 && ground>mid+3,'Expected a gradual fall on each side')
    assert.ok(Math.abs(back-up)<4,'Respawn should restore the standing pose')
  }

  await page.waitForSelector('#notice',{state:'hidden'})
  hit(rival,me,36)
  await publish()
  assert.ok(await opacity()>0)
  assert.equal(await page.locator('#damage.hurt:not(.danger)').count(),1)
  await stat('hp',me.hp)
  await stat('armor',me.armor)
  await shot('hurt')
  hit(rival,me,78)
  await publish()
  await stat('hp',me.hp)
  await stat('armor',0)
  await stat('blue',match.score[0])
  await page.waitForSelector('#damage.danger:not(.hurt) strong')
  // The emergency pulse survives the short hit flash and varies over time.
  await page.waitForFunction(()=>Number(document.getElementById('damage').style.opacity)>.7)
  await shot('critical')
  await page.waitForFunction(()=>Number(document.getElementById('damage').style.opacity)<.52)
  hit(rival,me,36)
  await publish()
  me.spawnIn=RESPAWN-1.2
  await publish()
  assert.match(await page.innerText('#respawn'),/赤潮/)
  assert.equal(await opacity(),0)
  await page.waitForFunction(()=>document.getElementById('bar').getBoundingClientRect().width===0)
  await shot('self')
  revive(me)
  await publish()
  await stat('hp',MAX_HP)
  await stat('armor',DEFAULT_ARMOR)
  assert.equal(await page.isVisible('#respawn'),false)
  assert.equal(await opacity(),0)
  assert.equal(await page.isVisible('#damage strong'),false)
  await page.waitForFunction(()=>['bar','armorBar'].every(id=>{
    const bar=document.getElementById(id)
    return bar.getBoundingClientRect().width>=bar.parentNode.getBoundingClientRect().width-.5
  }))
  await shot('revived')
  assert.deepEqual(errors,[])
} finally {
  await browser.close()
}
