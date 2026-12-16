import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
const p=await b.newPage({viewport:{width:860,height:540}})
p.setDefaultTimeout(10000)
const errors=[]
p.on('pageerror',e=>{errors.push(e);console.error(e)})
// Accelerate animation timestamps only. The same 60 Hz match simulation still runs each tick.
await p.addInitScript(()=>{
 const raf=window.requestAnimationFrame.bind(window)
 let t
 window.requestAnimationFrame=cb=>raf(now=>cb(t=(t??now)+155))
})
await p.goto(pathToFileURL('index.html').href)
await p.evaluate(()=>{
 window.outcomes=[]
 const el=document.getElementById('respawn')
 new MutationObserver(()=>{
  const next=el.hidden?'revive':el.textContent
  if(window.outcomes.at(-1)!==next)window.outcomes.push(next)
 }).observe(el,{attributes:true,attributeFilter:['hidden']})
})
await p.click('#settings')
await p.click('[data-action="q0"]')
await p.click('[data-action="save"]')
await p.click('#start')
await p.waitForSelector('#game:visible')
await p.waitForTimeout(900)
await p.screenshot({path:'.qa/battle.jpg',quality:94})
await p.waitForSelector('[data-action="again"]',{timeout:180000})
await p.waitForTimeout(1450)
assert.equal(await p.locator('#streakLayer .streak-banner').count(),0)
console.log('outcomes',await p.evaluate(()=>[...new Set(window.outcomes)]))
await p.screenshot({path:'.qa/end.jpg',quality:92})
console.log('end',await p.textContent('#body'))
await p.click('[data-action="again"]')
await p.waitForSelector('#game:visible')
await p.waitForFunction(()=>document.querySelector('#time').textContent.startsWith('04:'))
await p.keyboard.press('p')
await p.click('[data-action=home]')
await p.reload()
await p.click('[data-page=career]')
console.log('career',await p.textContent('#body'))
assert.equal(await p.locator('.list .entry').count(),1)
assert.equal(errors.length,0)
}finally{await b.close()}
