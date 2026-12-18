import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'

await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:810,height:480}})
  p.setDefaultTimeout(15000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{
    if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({music:false,muted:true,quality:0}))
    const set=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value){
      if(this===localStorage&&key==='breakline-coins-v1'&&JSON.parse(value).entries[0]?.kind==='income'&&!window.restore){
        throw new DOMException('Temporary test storage failure','QuotaExceededError')
      }
      return set.call(this,key,value)
    }
    const raf=requestAnimationFrame.bind(window)
    let time
    window.requestAnimationFrame=fn=>raf(now=>fn(time=(time??now)+155))
  })
  const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-coins-v1')))
  const lobby=async amount=>assert.equal(await p.textContent('#coins'),amount.toLocaleString('zh-CN'))
  await p.goto(pathToFileURL('index.html').href)
  await lobby(16000)
  await p.click('#start')
  await p.waitForSelector('#game:visible')
  assert.equal((await read()).balance,13000)
  await p.waitForSelector('#overlay[data-outcome]',{timeout:200000})
  const red=Number(await p.textContent('.result-score.red strong'))
  const earned=3600-red,total=13000+earned
  assert.ok(earned>0)
  assert.equal(await p.textContent('#moneyReport .cash'),total.toLocaleString('zh-CN'))
  assert.equal((await read()).balance,13000,'the stale copy must really be present')
  assert.ok(await p.isVisible('.save-warning'))
  await p.click('[data-action=home]')
  await lobby(total)
  // A reload with the fault still active must use the per-tab recovery copy.
  await p.reload()
  await lobby(total)
  await p.click('#wallet')
  assert.ok(await p.isVisible('.save-warning'))
  await p.click('[data-action=close]')
  await p.evaluate(()=>window.restore=true)
  await p.click('#wallet')
  assert.equal(await p.isVisible('.save-warning'),false)
  const settled=await read()
  assert.equal(settled.balance,total)
  assert.equal(settled.entries[0].amount,earned)
  assert.deepEqual(settled.entries.map(i=>i.kind),['income','entry','welcome'])
  await p.reload()
  await lobby(total)
  assert.deepEqual(await read(),settled)
  assert.deepEqual(errors,[])
  console.log('Solo recovery passed. Prior stored balance, payout, final balance:',13000,earned,total)
}finally{await browser.close()}
