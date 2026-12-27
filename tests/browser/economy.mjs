import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {createServer} from 'node:net'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {Match,STEP} from '../../src/match.js'

if(process.argv.includes('--host')){
  const tick=Match.prototype.tick,queue=[]
  process.on('message',m=>queue.push(m))
  Match.prototype.tick=function(){
    if(!queue.length)return
    const {steps=0,death,score,finish}=queue.shift()
    if(death!==undefined)Object.assign(this.players[death],{hp:0,spawnIn:3})
    if(score)this.score=score
    if(finish)this.time=STEP
    const bot=this.players.map(p=>p.bot)
    this.players.forEach(p=>p.bot=false)
    for(let i=0;i<steps;i++){this.inputs={};tick.call(this,STEP)}
    this.players.forEach((p,i)=>p.bot=bot[i])
    process.send({tick:this.tickNumber,round:this.round,finished:this.finished})
  }
  await import('../fixture-host.mjs')
}else await run()

async function run(){
  await mkdir('.qa',{recursive:true})
  const storage=await mkdtemp(resolve('.qa/coins-host-'))
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(done=>probe.close(done))
  let server,stopped
  async function host(){
    server=fork(new URL(import.meta.url),['--host'],{cwd:new URL('../../',import.meta.url),windowsHide:true,
      stdio:['ignore','pipe','inherit','ipc'],env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:storage}})
    stopped=once(server,'exit')
    await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host exited'))])
  }
  async function command(order){
    const reply=once(server,'message',{signal:AbortSignal.timeout(10000)})
    server.send(order)
    return (await reply)[0]
  }
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  const errors=[]
  const click=(p,id)=>p.click('[data-action="'+id+'"]')
  const shot=(p,name)=>p.screenshot({path:'.qa/coins-'+name+'.jpg',quality:94,animations:'disabled'})
  const bank=(p,key='breakline-coins-v1')=>p.evaluate(key=>JSON.parse(localStorage.getItem(key)),key)
  const balance=(p,amount)=>p.waitForFunction(n=>Number(document.getElementById('hudCoins').textContent.replaceAll(',',''))===n,amount)
  const bill=async(p,n)=>assert.equal(await p.getAttribute('.purchase','data-cost'),String(n))
  async function page(mobile=false){
    const p=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1366,height:768},hasTouch:mobile,isMobile:mobile})
    p.setDefaultTimeout(13000)
    p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.addInitScript(()=>{
      if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({music:false,muted:true,quality:0}))
    })
    return p
  }
  async function enter(p,n=1){
    await p.goto('http://127.0.0.1:'+port)
    await p.click('#mode')
    await click(p,'m1')
    await p.fill('#room','COINS')
    await click(p,'round'+n)
    await click(p,'confirm')
    await p.click('#start')
    await p.waitForSelector('#game:visible')
  }
  async function die(p,id=0){
    await command({death:id,steps:1})
    await p.waitForSelector('#respawn:visible')
    await p.keyboard.press('b')
    await p.waitForSelector('.sale')
    await p.waitForFunction(()=>document.getElementById('shopTimer')?.textContent.includes('秒'))
  }
  async function change(p){
    await click(p,'equip')
    await p.waitForSelector('#overlay',{state:'hidden'})
    await command({steps:181})
    await p.waitForSelector('#respawn',{state:'hidden'})
  }
  try{
    const solo=await page()
    await solo.goto(pathToFileURL('index.html').href)
    await solo.click('#wallet')
    await shot(solo,'wallet')
    await solo.click('.price-list summary')
    assert.equal(await solo.locator('[data-product]').count(),44)
    assert.deepEqual(await solo.locator('[data-product=ak] td').allTextContents(),['2,000','1,600'])
    assert.deepEqual(await solo.locator('[data-product=armor5] td').allTextContents(),['1,100','880'])
    await shot(solo,'prices')
    await solo.click('.price-list summary')
    await click(solo,'armory')
    await bill(solo,3000)
    await click(solo,'steady')
    await bill(solo,3300)
    await click(solo,'secondary')
    await click(solo,'steady')
    await bill(solo,3300)
    await click(solo,'close')
    await solo.reload()
    assert.equal(await bank(solo),null)
    assert.equal(await solo.textContent('#coins'),'16,000')
    await solo.click('#profile')
    await solo.fill('#name','改名测试')
    await solo.keyboard.press('Enter')
    assert.equal(await bank(solo),null)
    await solo.evaluate(()=>localStorage.setItem('breakline-coins-v1',JSON.stringify({balance:3000})))
    await solo.reload()
    await solo.click('#start')
    await balance(solo,0)
    await solo.keyboard.press('b')
    await click(solo,'idm4')
    await bill(solo,2050)
    assert.ok(await solo.isDisabled('[data-action=equip]'))
    await shot(solo,'insufficient')
    await click(solo,'restore')
    await bill(solo,0)
    await click(solo,'close')
    await solo.keyboard.press('p')
    await click(solo,'home')
    assert.equal((await bank(solo)).balance,3000,'abandoning an unsettled round must leave the prior balance intact')
    await solo.evaluate(()=>localStorage.setItem('breakline-coins-v1',JSON.stringify({balance:0})))
    await solo.reload()
    await solo.click('#wallet')
    await shot(solo,'aid')
    assert.equal((await bank(solo)).balance,0)
    assert.equal(await solo.textContent('#coins'),'2,400')
    await click(solo,'close')
    await solo.click('#start')
    await shot(solo,'budget')
    await click(solo,'budget')
    await balance(solo,500)
    await solo.waitForFunction(()=>document.getElementById('armorName').textContent==='超轻甲')
    assert.equal(await solo.textContent('#weapon'),'UMP-45')
    await solo.close()
    console.log('Offline wallet, no preview fees, no extra welcome on rename/reload, low balance and budget gear passed')

    await host()
    const a=await page(),b=await page(),c=await page(true)
    await enter(a,2);await enter(b)
    await Promise.all([balance(a,13000),balance(b,13000)])
    await command({score:[3200,1400],steps:1})
    await enter(c)
    await balance(c,13000)
    await die(a)
    await click(a,'idm4')
    await click(a,'steady')
    await click(a,'armor')
    await click(a,'tier5')
    await bill(a,2760)
    await shot(a,'armor-discount')
    await click(a,'equipArmor')
    await bill(a,2760)
    await command({steps:240})
    await a.waitForFunction(()=>document.getElementById('shopTimer')?.textContent.includes('21'))
    await shot(a,'discount')
    assert.equal(await bank(a,'breakline-room-coins-v1'),null)
    await change(a)
    await balance(a,10240)
    assert.equal(await a.textContent('#weapon'),'M4A4')
    assert.equal(await a.textContent('#armorName'),'堡垒甲')
    await die(a)
    await click(a,'idak')
    await click(a,'armor');await click(a,'tier3');await click(a,'equipArmor')
    await bill(a,0)
    await change(a)
    assert.equal(await a.textContent('#weapon'),'AK-47')
    await balance(a,10240)
    await die(a)
    await click(a,'idm4');await click(a,'armor');await click(a,'tier5');await click(a,'equipArmor')
    await bill(a,0)
    await change(a)
    await balance(a,10240)
    await die(b,5)
    await click(b,'idm4')
    await bill(b,1640)
    await command({steps:1510})
    await b.waitForSelector('.sale',{state:'hidden'})
    await bill(b,2050)
    await click(b,'close')
    await balance(b,13000)
    await command({death:1,steps:1})
    await c.waitForSelector('#respawnShop:visible')
    for(const [width,height] of [[844,390],[568,320],[320,568],[390,844]]){
      await c.setViewportSize({width,height})
      const usable=await c.evaluate(()=>{
        const panel=document.getElementById('respawn').getBoundingClientRect()
        const button=document.getElementById('respawnShop'),b=button.getBoundingClientRect()
        const separate=b.top>=panel.bottom||b.left>=panel.right
        return separate&&Math.min(panel.top,b.top)>innerHeight*.62&&b.right<=innerWidth&&b.bottom<=innerHeight&&
          button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
      })
      assert.ok(usable,'respawn price button needs a clear touch target at '+width)
    }
    await shot(c,'death')
    await c.tap('#respawnShop')
    await c.waitForSelector('.sale')
    await c.tap('[data-action=quiet]')
    await bill(c,160)
    await shot(c,'mobile-discount')
    await c.tap('[data-action=close]')
    await command({steps:184})
    await balance(c,13000)
    console.log('LAN respawn, discount expiry, free re-equip, armor and touch cancellation passed')
    await command({score:[2600,600],finish:true,steps:1})
    for(const [p,credit] of [[a,'3,000'],[b,'1,000'],[c,'3,000']]){
      await p.waitForSelector('#roundMoney:visible')
      assert.ok((await p.textContent('#roundMoney')).includes('每人 +'+credit))
    }
    await shot(a,'round')
    // A can select any already-paid item between rounds without a fee.
    await a.keyboard.press('b')
    await bill(a,0)
    await click(a,'idak')
    await bill(a,0)
    await click(a,'close')
    // B buys one new module for round two, retaining all previous gear.
    await b.keyboard.press('b')
    await bill(b,0)
    await click(b,'quiet')
    await bill(b,200)
    await click(b,'equip')
    await b.waitForSelector('#overlay',{state:'hidden'})
    assert.equal((await bank(b,'breakline-room-coins-v1')).balance,14000)
    await command({steps:300})
    await Promise.all([balance(a,13240),balance(b,13800),balance(c,16000)])
    assert.equal(await b.textContent('#modList'),'消音')
    assert.equal(await a.textContent('#weapon'),'M4A4')
    assert.equal(await a.textContent('#armorName'),'堡垒甲')
    await command({score:[0,1000],finish:true,steps:1})
    for(const [p,earned,spent,gold] of [[a,5600,5760,15840],[b,4600,3200,17400],[c,5600,3000,18600]]){
      await p.waitForSelector('#moneyReport')
      const [record]=(await bank(p,'breakline-v1')).history
      assert.equal(record.money.earned,earned)
      assert.equal(record.money.spent,spent)
      assert.equal(record.money.balance,gold)
      const local=await bank(p,'breakline-room-coins-v1')
      assert.equal(local.balance,gold)
      assert.equal(local.entries.filter(e=>e.kind==='income').length,2)
      assert.equal(local.entries.filter(e=>e.kind==='entry').length,1)
      assert.equal(local.entries[0].receipt.spent,p===b?200:0)
      assert.equal(local.entries.filter(e=>e.kind==='welcome').length,1)
      assert.equal(await bank(p),null)
    }
    await shot(a,'result')
    await c.tap('.round-record summary')
    await shot(c,'details')
    await click(a,'home')
    await a.click('#wallet')
    await shot(a,'history')
    await b.close();await c.close()
    server.kill();await stopped
    await host()
    await enter(a)
    await balance(a,11940)
    assert.equal((await bank(a,'breakline-room-coins-v1')).entries.filter(e=>e.kind==='entry').length,1)
    assert.equal((await bank(a,'breakline-room-coins-v1')).entries.filter(e=>e.kind==='welcome').length,1)
    assert.deepEqual(errors,[])
    console.log('Two-round per-member payouts, late join, balance history, separate wallets and restart persistence passed')
  }finally{
    await browser.close()
    if(server){server.kill();await stopped}
  }
}
