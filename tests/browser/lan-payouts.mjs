import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {join,resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {Match,STEP} from '../../src/match.js'
import {INTERMISSION} from '../../src/rounds.js'
import {walletId} from '../../src/room-wallet.js'

// Use real accounts, browser storage, sockets and host persistence. Only the
// clock and score are controlled, to force distinct and reproducible payouts.
if(process.argv.includes('--host')){
  const tick=Match.prototype.tick,orders=[]
  process.on('message',order=>orders.push(order))
  Match.prototype.tick=function(){
    if(!orders.length)return
    const {score,advance}=orders.shift()
    if(score){this.time=STEP;this.score=score}
    this.inputs={}
    tick.call(this,advance??STEP)
    process.send({round:this.round,finished:this.finished})
  }
  await import('../../server.mjs')
}else await run()

async function run(){
  const readWallet=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-room-coins-v1')))
  const number=txt=>Number(txt.replaceAll(',',''))
  await mkdir('.qa',{recursive:true})
  const directory=await mkdtemp(resolve('.qa/payouts-'))
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(done=>probe.close(done))
  const url='http://127.0.0.1:'+port
  const errors=[],clients=[]
  let host,stopped,browser
  async function boot(){
    host=fork(new URL(import.meta.url),['--host'],{cwd:new URL('../../',import.meta.url),windowsHide:true,
      env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:directory},stdio:['ignore','pipe','inherit','ipc']})
    stopped=once(host,'exit')
    await Promise.race([once(host.stdout,'data'),stopped.then(()=>assert.fail('Failed to start host'))])
  }
  async function command(order){
    const ack=once(host,'message',{signal:AbortSignal.timeout(15000)})
    host.send(order)
    return (await ack)[0]
  }
  const all=fn=>Promise.all(clients.map(fn))
  const disk=async c=>JSON.parse(await readFile(join(directory,c.file),'utf8'))
  async function setup(){
    const page=await browser.newPage({viewport:{width:720,height:480}})
    page.setDefaultTimeout(25000)
    page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
    const c={page,balance:16000,count:0}
    page.on('websocket',socket=>socket.on('framereceived',({payload})=>{
      const packet=JSON.parse(payload)
      if(packet.type==='ready')c.id=packet.id
      if(packet.type==='wallet')c.hostBook=packet.book
      if(packet.players)c.last=packet
    }))
    await page.addInitScript(()=>{
      if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({music:false,quality:0,muted:true}))
    })
    await page.goto(url)
    await page.click('#mode')
    await page.click('[data-action=m1]')
    await page.fill('#room','BANK55')
    await page.click('[data-action=round2]')
    await page.click('[data-action=confirm]')
    c.before=number(await page.textContent('#coins'))
    await page.click('#start')
    await page.waitForSelector('#roundStatus:visible')
    const key=await page.evaluate(()=>JSON.parse(localStorage.getItem('breakline-player-v1')))
    c.file=walletId(key)+'.json'
    c.team=c.last.players[c.id].team
    c.entry=(await readWallet(page)).balance
    assert.equal(c.before,16000)
    assert.equal(c.entry,13000)
    assert.equal((await disk(c)).balance,c.entry)
    clients.push(c)
  }
  async function verify(c,score,round){
    const p=c.page
    const reward=3600-score[1-c.team]
    const start=c.balance
    const spent=round===1?3000:0
    c.balance=start-spent+reward
    await p.waitForSelector(round===1?'#roundMoney:visible':'#moneyReport:visible')
    const [saved,stored]=await Promise.all([readWallet(p),disk(c)])
    for(const w of [c.hostBook,stored,saved]){
      assert.equal(w.balance,c.balance)
      const credits=w.entries.filter(e=>e.kind==='income')
      assert.equal(credits.length,round)
      assert.equal(credits[0].amount,reward)
      assert.equal(credits[0].round,round)
      assert.equal(credits[0].balance,c.balance)
      assert.equal(credits[0].receipt.spent,spent)
      assert.equal(credits[0].receipt.opening,start)
      assert.equal(w.entries.filter(e=>e.kind==='entry').length,1)
      assert.equal(w.entries.filter(e=>e.amount<0).length,1)
      assert.equal(w.entries.filter(e=>e.kind==='welcome').length,1)
      assert.equal(w.entries.reduce((n,e)=>n+e.amount,0),c.balance)
    }
    assert.deepEqual(stored,saved)
    assert.equal(c.last.rounds.at(-1).income[c.team],reward)
    assert.equal(c.hostBook.receipts.length,round)
    const text=await p.textContent(round===1?'#roundMoney':'#moneyReport')
    assert.ok(text.includes(c.balance.toLocaleString('zh-CN')))
    const net=await p.textContent(round===1?'#roundMoney .net-change':'#moneyReport .net-change')
    assert.equal(net,round===1?'净变化 0':c.team?'净变化 +2,690':'净变化 +3,600')
    c.count+=reward
    if(round===2){
      const history=await p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-v1')).history)
      assert.equal(history.length,1)
      assert.equal(history[0].money.earned,c.count)
      assert.equal(history[0].money.balance,c.balance)
      assert.equal(history[0].money.spent,3000)
      assert.equal(c.last.players[c.id].earned,c.count)
    }
    return [c.id,c.team,start,reward,c.balance]
  }
  try{
    await boot()
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    for(let i=0;i<10;i++)await setup()
    assert.equal(new Set(clients.map(c=>c.file)).size,10)
    assert.equal(new Set(clients.map(c=>c.id)).size,10)
    console.log('10 unique accounts, 16,000 before and 13,000 after entry on every account')
    const scores=[[600,600],[910,0]]
    for(const [i,score] of scores.entries()){
      await command({score})
      const rows=await all(c=>verify(c,score,i+1))
      console.log('Seat, team, before, credited, balance',JSON.stringify(rows))
      if(!i){
        await command({advance:INTERMISSION})
        await all(async c=>{
          await c.page.waitForFunction(n=>Number(document.getElementById('hudCoins').textContent.replaceAll(',',''))===n&&document.getElementById('roundBreak').hidden,c.balance)
          assert.equal((await disk(c)).balance,c.balance)
        })
      }
    }
    const blue=clients.find(c=>!c.team)
    await blue.page.setViewportSize({width:1280,height:800})
    await blue.page.screenshot({path:'.qa/payout-match.jpg',quality:94,animations:'disabled'})
    await all(async c=>{
      await c.page.click('[data-action=home]')
      await c.page.waitForSelector('#lobby:visible')
      assert.equal(number(await c.page.textContent('#coins')),c.balance)
      await c.page.click('#wallet')
      assert.equal(await c.page.locator('.cash-entry').count(),4)
      assert.equal(await c.page.locator('.cash-entry .expense').count(),1)
      const receipt=await c.page.textContent('.last-credit')
      assert.ok(receipt.includes('配装支出 0'))
      assert.equal(await c.page.locator('.cash-entry').filter({hasText:'初始配装'}).count(),1)
      assert.ok(receipt.includes('开局前 16,000 → 结算后 '+c.balance.toLocaleString('zh-CN')))
    })
    console.log('All 10 lobby balances, settlement reports, 20 credits and private files reconciled')
    await blue.page.screenshot({path:'.qa/payout-lobby.jpg',quality:94,animations:'disabled'})
    host.kill();await stopped
    await boot()
    const reloaded=await all(async c=>{
      await c.page.reload()
      await c.page.waitForSelector('#wallet:visible')
      const visible=number(await c.page.textContent('#coins'))
      const stored=await disk(c)
      return [c.id,stored.balance,visible,await c.page.textContent('#modeTitle')]
    })
    console.log('After host restart + page reload: seat, disk, lobby, mode',JSON.stringify(reloaded))
    assert.ok(reloaded.every(([,stored,visible,mode])=>stored===visible&&mode==='局域网对战'),'wrong wallet shown after refresh')
    const first=blue.page
    await first.route('**/wallet',route=>route.fulfill({status:204}))
    await first.click('#wallet')
    await first.waitForSelector('.save-warning')
    assert.equal(number(await first.textContent('#coins')),blue.balance)
    await first.click('[data-action=close]')
    await first.unroute('**/wallet')
    await first.click('#wallet')
    await first.waitForSelector('.save-warning',{state:'hidden'})
    await first.click('[data-action=close]')
    await all(async c=>{
      const old=await disk(c)
      // Simulate missing the final private payout before a page reload.
      await c.page.evaluate(()=>localStorage.setItem('breakline-room-coins-v1',JSON.stringify({balance:13000,entries:[]})))
      await c.page.reload()
      await c.page.waitForFunction(amount=>Number(document.getElementById('coins').textContent.replaceAll(',',''))===amount,c.balance)
      assert.deepEqual(await readWallet(c.page),old)
      assert.deepEqual(await disk(c),old,'a balance refresh must never start another paid round')
      assert.equal(await c.page.textContent('#modeDetail'),'#BANK55\n2 局')
      await c.page.click('#mode')
      await c.page.click('[data-action=m0]')
      await c.page.click('[data-action=confirm]')
      assert.equal(number(await c.page.textContent('#coins')),16000)
      await c.page.reload()
      assert.equal(await c.page.textContent('#modeTitle'),'人机对战')
      assert.equal(number(await c.page.textContent('#coins')),16000)
    })
    console.log('Stale-cache recovery, unchanged host files and independent offline wallets passed')
    assert.deepEqual(errors,[])
  }finally{
    await browser?.close()
    if(host){host.kill();await stopped}
  }
}
