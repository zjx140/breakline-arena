import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
 const p=await b.newPage({viewport:{width:1366,height:768},hasTouch:true,isMobile:true})
 p.setDefaultTimeout(4500)
 const errors=[]
 p.on('pageerror',e=>{console.error(e);errors.push(e)})
 const shot=n=>p.screenshot({path:'.qa/'+n+'.jpg',quality:90})
 await p.goto(pathToFileURL('index.html').href)
 await shot('lobby')
 await p.tap('#equipped')
 await shot('gear')
 await p.tap('[data-action="pistol"]')
 await shot('pistols')
 await p.tap('[data-action="iddeagle"]')
 await p.tap('[data-action="equip"]')
 await p.setViewportSize({width:844,height:390})
 await shot('landscape')
 await p.tap('#start')
 await p.waitForTimeout(450)
 const gap=await p.evaluate(()=>{
   const range=new Range()
   range.selectNodeContents(document.getElementById('hp'))
   return document.getElementById('bar').getBoundingClientRect().left-range.getBoundingClientRect().right
 })
 assert.ok(gap>=5,'HP number and health bar should be separated')
 await p.tap('#fire')
 await p.waitForTimeout(280)
 await shot('touch')
 console.log('ammo', await p.textContent('#ammo'))
 assert.equal(await p.textContent('#ammo'),'29')
 await p.tap('#swap')
 await p.waitForTimeout(470)
 console.log('slot',await p.textContent('#weapon'))
 assert.equal(await p.textContent('#weapon'),'Desert Eagle')
 await p.tap('#touchPause')
 await p.tap('[data-action=home]')
 await p.setViewportSize({width:390,height:844})
 await shot('portrait')
 assert.ok(!errors.length)
}finally{await b.close()}
