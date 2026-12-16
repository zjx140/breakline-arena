import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {armorTypes} from '../../src/rules.js'
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const errors=[]
try{
  const page=await browser.newPage({viewport:{width:1366,height:768}})
  page.setDefaultTimeout(8000)
  page.on('pageerror',error=>errors.push(error))
  const shot=id=>page.screenshot({path:'.qa/armor-'+id+'.jpg',quality:91})
  const action=key=>page.click('[data-action="'+key+'"]')
  const open=()=>page.click('[data-page="armor"]')
  const checkArmor=async tier=>{
    const suit=armorTypes[tier-1]
    await page.waitForFunction(name=>document.getElementById('armorName').textContent===name,suit.name)
    assert.equal(await page.textContent('#armor'),String(suit.capacity))
    assert.equal(await page.textContent('#armorPace'),'移速 '+suit.speed+'%')
    assert.equal(await page.locator('#armorBar').evaluate(el=>el.style.width),'100%')
  }
  await page.goto(pathToFileURL('index.html').href)
  assert.equal(await page.textContent('#armorSummary'),'标准甲')
  await shot('lobby')
  await open()
  assert.equal(await page.locator('.suit-card').count(),5)
  assert.equal(await page.locator('.suit-card[aria-pressed=true]').getAttribute('data-action'),'tier3')
  await page.waitForFunction(()=>[...document.querySelectorAll('.suit-art img')].every(i=>i.naturalWidth>100))
  const samples=await page.locator('.suit-art img').evaluateAll(imgs=>imgs.map(img=>img.src))
  assert.equal(new Set(samples).size,5)
  for(const a of armorTypes){
    await action('tier'+a.tier)
    assert.equal(await page.locator('.suit-card[aria-pressed=true] strong').textContent(),a.name)
    const armorCost=Math.floor(40*a.absorb/100)
    assert.ok((await page.textContent('#suitExample')).includes('护甲 −'+armorCost+'生命 −'+(40-armorCost)))
    const stats=await page.locator('.suit-card[aria-pressed=true] .suit-stat b').allTextContents()
    assert.deepEqual(stats,[String(a.capacity),a.absorb+'%',a.speed+'%'])
  }
  await shot('picker')
  await action('equipArmor')
  await page.reload()
  assert.equal(await page.textContent('#armorSummary'),'堡垒甲')
  await page.click('#armorQuick')
  await action('tier2')
  await action('close')
  assert.equal(await page.textContent('#armorSummary'),'堡垒甲')
  await page.click('#start')
  await checkArmor(5)
  await shot('hud')
  await page.keyboard.press('p')
  await action('armor')
  await action('tier1')
  await action('equipArmor')
  await page.waitForTimeout(150)
  await checkArmor(5)
  await page.keyboard.press('p')
  await action('home')
  assert.equal(await page.textContent('#armorSummary'),'超轻甲')
  await page.click('#start')
  await checkArmor(1)
  await page.keyboard.press('b')
  await action('steady')
  await action('armor')
  await action('tier4')
  await action('equipArmor')
  assert.equal(await page.getAttribute('[data-action=steady]','aria-pressed'),'true')
  assert.equal(await page.textContent('.suit-edit'),'重型甲')
  await action('equip')
  await page.waitForTimeout(120)
  await checkArmor(1)
  await page.keyboard.press('p')
  await action('home')
  await page.reload()
  assert.equal(await page.textContent('#armorSummary'),'重型甲')
  await page.setViewportSize({width:390,height:844})
  await shot('mobile-lobby')
  await open()
  for(const [width,height,name] of [[390,844,'portrait'],[844,390,'landscape'],[320,640,'narrow']]){
    await page.setViewportSize({width,height})
    await shot(name)
    assert.ok(await page.evaluate(()=>['article','.suit-grid','.suit-card'].every(sel=>{
      const el=document.querySelector(sel)
      return el.scrollWidth<=el.clientWidth+1
    })),name)
  }
  assert.deepEqual(errors,[])
  console.log('Five armor cards, preview, HUD, persistence, cancel and next-life selection passed')
} finally {
  await browser.close()
}
