import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'

await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  for(const [width,height] of [[844,390],[390,844]]){
    const p=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true})
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(14000)
    await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({
      quality:0,difficulty:0,muted:true,music:false
    })))
    await p.goto(pathToFileURL('index.html').href)
    await p.tap('#chooseMap')
    await p.tap('[data-action=map-mall]')
    await p.tap('[data-action=floor-3]')
    assert.match(await p.textContent('#mapCaption'),/4F/)
    await p.tap('[data-action=choose]')
    await p.tap('#start')
    await p.waitForSelector('#stick:visible')
    const session=await p.context().newCDPSession(p)
    const move=async(sign,until,extra=0)=>{
      const {x,y,width:w,height:h}=await p.locator('#stick').boundingBox()
      const point={x:x+w/2,y:y+h*(.5+sign*.38)}
      await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]})
      try{
        await p.waitForFunction(until,null,{polling:30,timeout:4800})
        if(extra)await p.waitForTimeout(extra)
      }finally{await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
    }
    await move(-1,()=>!document.getElementById('liftPanel').hidden)
    await p.tap('#liftKeys button')
    await p.waitForFunction(()=>document.querySelector('#liftText').textContent==='已开门')
    await move(-1,()=>document.querySelectorAll('#liftKeys button').length===4,290)
    await p.screenshot({path:'.qa/indoor-touch-'+width+'.jpg',quality:91})
    await p.tap('#liftKeys [data-floor="3"]')
    await p.waitForSelector('#liftKeys [data-floor="3"].queued')
    await p.waitForSelector('#liftKeys [data-floor="3"].current')
    await p.waitForTimeout(680)
    await move(1,()=>document.querySelectorAll('#liftKeys button').length===1,205)
    assert.match(await p.textContent('#routeHint'),/4F/)
    assert.equal(await p.textContent('#weapon'),'AK-47')
    assert.equal(await p.textContent('#ammo'),'30')
    assert.deepEqual(errors,[])
    console.log('map-test',width,height,'Touch call, boarding, floor 4 and exit passed')
    await p.close()
  }
}finally{await browser.close()}
