import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {weapons,damageText} from '../../src/gear.js'

const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await b.newPage({viewport:{width:1366,height:768}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e);console.error(e)})
  p.setDefaultTimeout(10000)
  const click=id=>p.click('[data-action="'+id+'"]')
  const shot=id=>p.screenshot({path:'.qa/cores-'+id+'.jpg',quality:92})
  await p.goto(pathToFileURL('index.html').href)
  await p.click('#equipped')
  const data=await p.evaluate(()=>{
    const action=id=>document.querySelector('[data-action="'+id+'"]').click()
    const read=sel=>document.querySelector(sel).textContent
    const result={}
    for(const tab of document.querySelectorAll('.tabs [data-action]')){
      action(tab.dataset.action)
      for(const item of document.querySelectorAll('.choice')){
        const id=item.dataset.action
        action(id)
        result[id.slice(2)]=['standard','flare','drift'].map(key=>{
          action(key)
          return [read('.damage-stat strong'),read('.choice.selected .damage-label'),read('.loadout .selected .damage-label')]
        })
        action('standard')
      }
    }
    return result
  })
  assert.equal(Object.keys(data).length,34)
  for(const [id,values] of Object.entries(data)){
    for(const [i,key] of ['standard','flare','drift'].entries()){
      const label=damageText(weapons[id],[key])
      assert.deepEqual(values[i],[label,'伤害 '+label,'伤害 '+label],id+' '+key)
    }
  }
  await click('pistol')
  await click('idusp')
  await click('drift')
  await click('shotgun')
  await click('idnova')
  await click('flare')
  assert.equal(await p.textContent('.damage-stat small'),'全中 171')
  await shot('multi')
  await click('rifle')
  await click('idak')
  await click('steady')
  const preview=()=>p.getAttribute('.bench-view img','src')
  const plain=await preview()
  await click('flare')
  const flare=await preview()
  await click('drift')
  const drift=await preview()
  assert.equal(new Set([plain,flare,drift]).size,3)
  await click('flare')
  await shot('armory')
  await click('compare')
  const rows=await p.locator('.damage-table tbody tr').evaluateAll(rows=>rows.map(row=>[row.dataset.weapon,...[...row.querySelectorAll('td')].map(td=>td.textContent)]))
  assert.equal(rows.length,36)
  for(const [id,normal,high,low,current] of rows){
    const w=weapons[id]
    assert.equal(normal,damageText(w))
    assert.equal(high,w.mode?damageText(w,['flare']):'—')
    assert.equal(low,w.mode?damageText(w,['drift']):'—')
    assert.equal(current,id==='ak'||id==='nova'?high:id==='usp'?low:normal)
  }
  await shot('table')
  await p.setViewportSize({width:390,height:844})
  await shot('mobile-table')
  const fits=()=>p.evaluate(()=>[...document.querySelectorAll('article,.damage-scroll,.workbench,.options')].every(e=>e.scrollWidth<=e.clientWidth+1))
  assert.ok(await fits())
  await p.click('.primary[data-action="close"]')
  await shot('mobile')
  assert.ok(await fits())
  await p.setViewportSize({width:1366,height:768})
  assert.equal(await p.textContent('.damage-stat strong'),'40')
  await click('equip')
  await p.reload()
  await p.click('#equipped')
  assert.equal(await p.getAttribute('[data-action=flare]','aria-pressed'),'true')
  await click('standard')
  await click('close')
  await p.click('#start')
  await p.waitForSelector('#game:visible')
  await p.waitForFunction(()=>document.querySelector('#itemDamage').textContent==='伤害 40')
  assert.equal(await p.textContent('#modList'),'稳定 · 耀斑')
  await shot('play')
  for(const [slot,label] of [[2,'31'],[3,'65'],[4,'最高 70'],[1,'40']]){
    await p.keyboard.press(String(slot))
    await p.waitForFunction(value=>document.querySelector('#itemDamage').textContent==='伤害 '+value,label)
  }
  await p.keyboard.press('b')
  await click('standard')
  await click('equip')
  await p.waitForTimeout(200)
  assert.equal(await p.textContent('#itemDamage'),'伤害 40')
  await p.keyboard.press('p')
  await click('home')
  await p.click('#start')
  await p.waitForFunction(()=>document.querySelector('#itemDamage').textContent==='伤害 36')
  assert.deepEqual(errors,[])
  console.log('34 core selectors, 36 comparison rows, per-slot HUD, persistence and deferred changes passed')
}finally{
  await b.close()
}
