import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
import {weapons} from '../../src/gear.js'

// Read the bundled file, including its own data, rather than a development server.
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try {
  const page=await browser.newPage({viewport:{width:1366,height:768}})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e))
  await page.goto(pathToFileURL('index.html').href)
  await page.click('#equipped')
  const displayed=await page.evaluate(()=>{
    const rows={}
    for(const category of document.querySelectorAll('.tabs button')){
      document.querySelector('.tabs [data-action="'+category.dataset.action+'"]').click()
      for(const choice of document.querySelectorAll('.options button')){
        const id=choice.dataset.action
        document.querySelector('.options [data-action="'+id+'"]').click()
        rows[id.slice(2)]=document.querySelector('.reload-duration strong').textContent
      }
    }
    return rows
  })
  assert.equal(Object.keys(displayed).length,34)
  for(const w of Object.values(weapons).filter(w=>w.mode))
    assert.equal(displayed[w.id],w.load.toFixed(1)+' 秒',w.id)
  const choose=id=>page.click('[data-action="'+id+'"]')
  for(const id of ['glock','negev']){
    const w=weapons[id]
    if(id==='negev')await page.click('#equipped')
    await choose(w.kind)
    await choose('id'+id)
    await page.screenshot({path:'.qa/reload-'+id+'.jpg',quality:90})
    await choose('equip')
    await page.click('#start')
    await page.waitForSelector('#game:visible')
    if(w.kind==='pistol')await page.keyboard.press('2')
    await page.waitForFunction(name=>document.querySelector('#weapon').textContent===name,w.name)
    await page.waitForTimeout(360)
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForFunction(n=>Number(document.querySelector('#ammo').textContent)<n,w.clip)
    await page.evaluate(()=>{
      window.countdown=[]
      const info=document.querySelector('#info')
      window.timerObserver=new MutationObserver(()=>{
        if(info.textContent.startsWith('换弹中'))window.countdown.push(Number(info.textContent.split(/\s+/)[1]))
      })
      window.timerObserver.observe(info,{childList:true})
    })
    await page.keyboard.press('r')
    await page.waitForFunction(()=>window.countdown.length>0)
    await page.waitForFunction(n=>Number(document.querySelector('#ammo').textContent)===n,w.clip)
    const times=await page.evaluate(()=>{
      window.timerObserver.disconnect()
      return window.countdown
    })
    assert.ok(times[0]<=w.load&&times[0]>w.load-.2)
    assert.ok(times.every((t,i)=>t>0&&(!i||t<times[i-1])))
    assert.ok(times.at(-1)<=.2)
    assert.equal(await page.textContent('#reserve'),' / '+(w.reserve-1))
    console.log(id,'countdown',times[0],'to',times.at(-1),'then full')
    await page.keyboard.press('p')
    await choose('home')
  }
  assert.deepEqual(errors,[])
}finally{await browser.close()}
