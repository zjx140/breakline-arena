import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdir} from 'node:fs/promises'
import {SMOKE_SECONDS} from '../../src/utility.js'

await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const errors=[]
try{
  for(const kind of ['smoke','flash']){
    const smoke=kind==='smoke',name=smoke?'烟雾弹':'闪光弹',touch=!smoke
    const p=await browser.newPage({hasTouch:touch,isMobile:touch,viewport:touch?{width:844,height:390}:{width:1280,height:720}})
    p.on('pageerror',e=>{errors.push(e);console.error(e)})
    p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
    p.setDefaultTimeout(10000)
    const cdp=await p.context().newCDPSession(p)
    const shot=n=>p.screenshot({path:'.qa/utility-'+kind+'-'+n+'.jpg',quality:94})
    const waitText=(id,text)=>p.waitForFunction(([id,text])=>document.getElementById(id).textContent.includes(text),[id,text])
    const use=(key,id)=>touch?p.tap('#'+id):p.keyboard.press(key)
    const steer=async(x,z)=>{
      if(!touch)return z?p.keyboard.down('w'):p.keyboard.up('w')
      const b=await p.locator('#stick').boundingBox()
      await cdp.send('Input.dispatchTouchEvent',z?
        {type:'touchStart',touchPoints:[{x:b.x+b.width*(.5+x*.36),y:b.y+b.height*(.5+z*.36)}]}:
        {type:'touchEnd',touchPoints:[]})
    }
    // Two deterministic rolls, with normal movement, simulation and rendering.
    await p.addInitScript(({base,seconds})=>{
      const rand=Math.random
      Math.random=()=>base+.01*rand()
      window.hissCount=0
      const start=AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start=function(...args){
        if(this.buffer.duration===seconds&&!this.loop)window.hissCount++
        return start.apply(this,args)
      }
    },{base:smoke?.13:.64,seconds:SMOKE_SECONDS})
    await p.goto(pathToFileURL('index.html').href)
    await p.click('#start')
    await waitText('weapon','AK-47')
    await waitText(kind+'Count','3')
    await shot('start')
    await steer(0,-1)
    if(touch){
      await p.waitForSelector('#refillAction:visible')
      await steer(0,0)
      await steer(.82,-1)
    }
    await p.waitForSelector('#lootAction[data-utility='+kind+']:visible')
    await steer(0,0)
    await waitText('lootName',name)
    await waitText('lootDetail','不刷新')
    await shot('prompt')
    await use('e','lootAction')
    await waitText('weapon',name)
    await waitText(kind+'Count','2')
    await waitText('itemDamage','投掷')
    assert.equal(await p.textContent('#ammo'),'1')
    await shot('equipped')
    if(smoke){
      await p.keyboard.press('1')
      await waitText('weapon','AK-47')
      await p.keyboard.press('5')
      await waitText('weapon',name)
    }else{
      await p.tap('#swap')
      await waitText('weapon','AK-47')
      for(const title of ['USP-S','光刃','脉冲弹','闪光弹']){
        await p.tap('#swap')
        await waitText('weapon',title)
      }
      await waitText('fire','投掷')
      // Keep the test camera on the near side of the low wall. The new
      // rebound can otherwise take the flash completely behind cover.
      const drag=(type,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:y?[{x:430,y}]:[]})
      await drag('touchStart',128)
      await drag('touchMove',210)
      await drag('touchEnd')
    }
    assert.equal(await p.evaluate(()=>window.hissCount),0)
    if(touch)await p.tap('#fire')
    else{await p.mouse.down();await p.mouse.up()}
    await waitText('weapon','AK-47')
    await waitText('inventoryNotice','已投出 '+name)
    await shot('flight')
    if(smoke){
      await p.waitForFunction(()=>document.getElementById('time').textContent<='04:56')
      assert.equal(await p.evaluate(()=>window.hissCount),1)
      await shot('cloud')
      await steer(0,-1)
      await waitText('visionStatus','烟幕中')
      await steer(0,0)
      await shot('inside')
      await p.waitForSelector('#visionStatus',{state:'hidden',timeout:22000})
      await shot('clear')
    }else{
      await p.waitForSelector('#flashVeil:visible')
      await waitText('visionStatus','闪光致盲')
      await shot('veil')
      await waitText('visionStatus','眩晕中')
      await p.waitForFunction(()=>Number(document.querySelector('#flashVeil').style.opacity)<.35)
      await shot('daze')
      await p.waitForSelector('#flashVeil',{state:'hidden'})
      assert.equal(await p.isVisible('#visionStatus'),false)
    }
    await waitText(kind+'Count','2')
    assert.equal(await p.evaluate(()=>window.hissCount),smoke?1:0)
    assert.deepEqual(errors,[])
    console.log(kind,'pickup, stock, select, flight, visible effect and recovery passed')
    await p.close()
  }
}finally{await browser.close()}
