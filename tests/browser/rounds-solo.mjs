import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {TEAM_POINTS} from '../../src/rules.js'

await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  const p=await browser.newPage({viewport:{width:960,height:600}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  p.setDefaultTimeout(12000)
  // Speed up rAF timestamps only. Keep the full 60 Hz rules, including
  // all bot decisions and the real intermission countdown in the file.
  await p.addInitScript(()=>{
    const raf=requestAnimationFrame.bind(window)
    let time=0,previous=0
    window.requestAnimationFrame=cb=>raf(now=>{
      if(now!==previous){
        const fast=window.fast&&document.getElementById('roundBreak')?.hidden
        time=Math.max(now,time+(fast?155:Math.min(80,now-previous)))
        previous=now
      }
      cb(time)
    })
  })
  const click=id=>p.click('[data-action="'+id+'"]')
  const saved=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-v1')))
  const shot=name=>p.screenshot({path:'.qa/rounds-'+name+'.jpg',quality:94})
  await p.goto(pathToFileURL('index.html').href)
  await p.click('#mode')
  assert.equal(await p.locator('#roundChoices button').count(),10)
  assert.equal(await p.textContent('#roundChoices [aria-pressed=true]'),'1')
  for(let n=10;n>=2;n--){
    await click('round'+n)
    assert.equal(await p.textContent('#roundChoices [aria-pressed=true]'),String(n))
  }
  await click('maps')
  await click('choose')
  assert.equal(await p.textContent('#roundChoices [aria-pressed=true]'),'2')
  await click('confirm')
  assert.equal((await saved()).roundCount,2)
  await p.reload()
  assert.match(await p.textContent('#modeDetail'),/2 局/)
  await p.click('#mode')
  await click('round8')
  await click('close')
  assert.equal((await saved()).roundCount,2)
  await p.click('#settings')
  await click('q0')
  await click('save')
  await p.click('#start')
  await p.waitForSelector('#roundStatus:visible')
  assert.equal(await p.textContent('#roundNo'),'第 1 / 2 局')
  await p.evaluate(()=>{window.fast=true})
  await p.waitForSelector('#roundBreak:visible',{timeout:210000})
  await p.keyboard.press('p')
  await p.waitForSelector('[data-action=resume]')
  const seconds=await p.textContent('#roundSeconds')
  assert.equal((await saved()).history.length,0)
  const first=await p.getAttribute('#roundBreak','data-result')
  await p.waitForTimeout(1100)
  assert.equal(await p.textContent('#roundSeconds'),seconds,'solo pause must freeze the countdown')
  await p.evaluate(()=>{window.fast=false})
  await click('resume')
  await shot('solo-break')
  await p.waitForFunction(()=>document.getElementById('roundNo').textContent==='第 2 / 2 局')
  assert.equal(await p.isVisible('#roundBreak'),false)
  assert.equal(await p.textContent('#blueWins'),(first==='win'?1:0)+' 胜')
  assert.equal(await p.textContent('#redWins'),(first==='loss'?1:0)+' 胜')
  assert.equal(await p.textContent('#blue'),String(TEAM_POINTS))
  assert.equal(await p.textContent('#red'),String(TEAM_POINTS))
  assert.equal(await p.isVisible('#respawn'),false)
  assert.equal(await p.isVisible('#flashVeil'),false)
  assert.equal(await p.isVisible('#zoom'),false)
  await shot('solo-next')
  await p.evaluate(()=>{window.fast=true})
  await p.waitForSelector('[data-action=again]',{timeout:210000})
  await p.evaluate(()=>{window.fast=false})
  const {history}=await saved()
  assert.equal(history.length,1)
  const {wins,losses,draws}=history[0]
  assert.equal(wins+losses+draws,2)
  assert.equal(await p.getAttribute('#overlay','data-outcome'),wins>losses?'win':wins<losses?'loss':'draw')
  assert.equal(await p.locator('.round-chip').count(),2)
  await p.waitForTimeout(1400)
  await shot('solo-end')
  await click('again')
  await p.waitForFunction(()=>document.getElementById('roundNo').textContent==='第 1 / 2 局')
  assert.equal(await p.textContent('#blueWins'),'0 胜')
  assert.equal(await p.textContent('#redWins'),'0 胜')
  await p.keyboard.press('p')
  await click('home')
  await p.click('#mode')
  await click('round1')
  await click('confirm')
  await p.click('#start')
  await p.waitForSelector('#game:visible')
  assert.equal(await p.isVisible('#roundStatus'),false)
  assert.equal(await p.isVisible('#roundBreak'),false)
  assert.equal((await saved()).history.length,1)
  assert.deepEqual(errors,[])
  console.log('Two complete offline rounds, pause, reset, one final record, replay and single round passed',{wins,losses,draws})
}finally{await browser.close()}
