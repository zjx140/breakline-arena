import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'

const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const errors=[]
try{
  for(const touch of [false,true]){
    const p=await browser.newPage({hasTouch:touch,isMobile:touch,viewport:touch?{width:844,height:390}:{width:1366,height:768}})
    p.on('pageerror',e=>{errors.push(e);console.error(e)})
    p.setDefaultTimeout(7000)
    // Keep the first random pad in the central lane and off the pistol draw.
    // All motion, keyboard/touch controls and pickup checks use the real client.
    await p.addInitScript(()=>{
      const rand=Math.random
      window.randomBase=.63
      Math.random=()=>window.randomBase+rand()*.035
    })
    const shot=n=>p.screenshot({path:'.qa/supply-'+(touch?'mobile-':'')+n+'.jpg',quality:92})
    const use=(key,button)=>touch?p.tap('#'+button):p.keyboard.press(key)
    const wait=(selector,text)=>p.waitForFunction(([s,t])=>document.querySelector(s).textContent.includes(t),[selector,text])
    const cdp=await p.context().newCDPSession(p)
    async function walkTo(selector){
      if(touch){
        const box=await p.locator('#stick').boundingBox()
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+7}]})
      }else await p.keyboard.down('w')
      await p.waitForSelector(selector+':visible')
      if(touch)await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      else await p.keyboard.up('w')
    }
    await p.goto(pathToFileURL('index.html').href)
    await p.click('#equipped')
    await p.click('[data-action=focus]')
    await p.click('[data-action=equip]')
    await p.click('#start')
    await p.waitForSelector('#game:visible')
    await wait('#weapon','AK-47')
    await shot('spawn')
    if(touch)await p.tap('#fire')
    else {await p.mouse.down();await p.mouse.up()}
    await wait('#ammo','29')
    await walkTo('#refillAction')
    await shot('refill')
    await use('f','refillAction')
    await wait('#ammo','30')
    await wait('#refillDetail','冷却')
    await walkTo('#lootAction')
    await wait('#lootName','替换')
    const name=(await p.textContent('#lootName')).replace('替换 ','')
    assert.notEqual(name,'AK-47')
    await shot('weapon')
    await use('g','dropAction')
    await wait('#weapon','USP-S')
    await wait('#lootName','拾取 '+name)
    await use('e','lootAction')
    await wait('#weapon',name)
    await wait('#lootName','AK-47')
    await shot('picked')
    await use('e','lootAction')
    await wait('#weapon','AK-47')
    await wait('#modList','聚焦')
    await wait('#lootName',name)
    await shot('swapped')
    await use('p','touchPause')
    await p.click('[data-action=home]')
    // A different draw puts the module on the centre lane instead.
    await p.evaluate(()=>window.randomBase=.76)
    await p.click('#start')
    await p.waitForSelector('#game:visible')
    await wait('#weapon','AK-47')
    await walkTo('#refillAction')
    await shot('mod-station')
    await walkTo('#lootAction.module')
    await wait('#lootName','装配 稳定芯片')
    await wait('#lootDetail','AK-47')
    await shot('mod')
    await use('e','lootAction')
    await wait('#modList','聚焦 · 稳定')
    await wait('#inventoryNotice','已装配稳定芯片')
    assert.equal(await p.isVisible('#lootAction'),false)
    if(touch){
      const [mods,reload]=await Promise.all(['#modList','#reload'].map(s=>p.locator(s).boundingBox()))
      assert.ok(mods.y>reload.y+reload.height,'Reload button should clear equipped module names')
    }
    await shot('mod-equipped')
    await use('g','dropAction')
    await wait('#weapon','USP-S')
    await wait('#lootDetail','2 配件')
    await use('e','lootAction')
    await wait('#weapon','AK-47')
    await wait('#modList','聚焦 · 稳定')
    if(!touch){
      await p.keyboard.press('p')
      await p.click('[data-action=home]')
      await p.click('#start')
      await wait('#weapon','AK-47')
      await p.waitForFunction(()=>document.querySelector('#modList').textContent==='聚焦')
      for(const next of ['USP-S','光刃','脉冲弹','空手']){
        await p.keyboard.press('g')
        await wait('#weapon',next)
      }
      assert.equal(await p.isVisible('#target'),false)
      await p.keyboard.press('e')
      await p.waitForFunction(()=>document.querySelector('#weapon').textContent!=='空手')
      assert.ok(await p.isVisible('#target'))
    }
    console.log(touch?'Touch':'Keyboard','refill, drop, pick up',name,'install module and reclaim modified item passed')
    await p.close()
  }
  assert.deepEqual(errors,[])
}finally{await browser.close()}
