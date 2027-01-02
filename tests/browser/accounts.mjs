import {chromium} from 'playwright-core'
import {localServerEnv,qaEnv} from '../../scripts/qa-env.mjs'
import {build} from 'esbuild'
import {readFile,mkdir,mkdtemp} from 'node:fs/promises'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'

await mkdir('.qa',{recursive:true})
const dir=await mkdtemp(resolve('.qa/accounts-web-'))
let port=0,server,stopped,origin,browser
const cluster=process.argv.includes('--cluster')
const runId=cluster?randomBytes(4).toString('hex'):''
const errors=[],network=[],password='Game test '+randomBytes(16).toString('hex')
async function boot(){
  server=spawn(process.execPath,[cluster?'tests/cloud-host.mjs':'server.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...localServerEnv(cluster),BREAKLINE_DATA_DIR:dir,PORT:String(port),BREAKLINE_ORIGIN:'',BREAKLINE_HOST:'127.0.0.1',
      QA_RENEW:'15000'}})
  stopped=once(server,'exit')
  const [line]=await Promise.race([once(server.stdout,'data',{signal:AbortSignal.timeout(15000)}),stopped.then(()=>assert.fail('Account server failed'))])
  origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  port=+new URL(origin).port
}
async function stop(){
  if(server){server.kill();await stopped;server=null}
}
// Only shorten round timers and arrange the respawn shop. Network, auth,
// gear authorization and settlement requests use the production code.
function probe(){
  window.details=()=>({id:myId,life:me?.life,round:state?.round,waiting,playing,intermission:state?.intermission,
    transport:roomLink?.mesh.transport,parked:!!roomLink?.mesh.parked,open:roomLink?.mesh.ws?.readyState===1,
    host:!!roomLink?.room,standbys:state?.standbys,connected:roomLink?.mesh.links.size,armor:me?.armorTier,hp:me?.hp,
    humans:state?.players.filter(p=>!p.bot).length,
    gold:roomBook?.balance,online:cloud.wallet.balance,pending:cloud.pending,err:cloud.error,gameId,
    names:state?.players.map(p=>p.name),toast:$('toast').textContent,dialog:lobby.dialog})
  window.endTestRound=score=>{
    const m=roomLink.room.sim
    for(const p of m.players)p.shield=30
    m.score=score;m.time=STEP
  }
  window.prepareShop=()=>{
    const m=roomLink.room.sim
    m.players[5].shield=0
    m.applyHits(m.players[0],'ak',new Map([[m.players[5],{head:200}]]))
  }
  window.buyArmor=()=>new Promise(resolve=>equip({...validateGear(me),armorTier:5},880,resolve))
}
const source=(await readFile('src/game.js','utf8'))+'\n;('+probe.toString()+')()'
const bundle=await build({stdin:{contents:source,resolveDir:resolve('src')},write:false,bundle:true,
  target:'es2020',minify:true,format:'iife',loader:{'.webp':'dataurl'}})
const attach=async p=>{
  const text=await p.evaluate(()=>fetch('/index.html').then(r=>r.text()))
  const body=text.slice(0,text.indexOf('<script>'))+'<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
  await p.setContent(body)
}
async function client({mode=1,instrument=true,width=1060,height=680,code='PEER9',rounds=2}={}){
  const p=await browser.newPage({viewport:{width,height}})
  p.archiveReads=[]
  p.seatKeeps=0
  p.on('request',req=>{
    const path=new URL(req.url())
    if(['/api/history','/api/transactions'].includes(path.pathname))p.archiveReads.push(path.pathname+path.search)
    if(path.pathname==='/api/seat'&&req.postDataJSON()?.action==='keep')p.seatKeeps++
  })
  p.setDefaultTimeout(17500)
  p.on('pageerror',err=>{errors.push(err.message);console.error('Page error',err.message.slice(0,120))})
  if(process.env.BREAKLINE_DIAGNOSTICS)p.on('console',m=>{
    if(m.type()==='error')console.log('Chrome',m.text().slice(0,125))
  })
  p.on('websocket',ws=>{
    assert.match(ws.url(),/\/signal$/)
    ws.on('framesent',({payload})=>{
      const item=JSON.parse(payload)
      if(['bridge','relay'].includes(item.type))errors.push('Forbidden game transport '+item.type)
      if(/"(players|password|history|secret|session|approvalKey|pulses|projectiles|score|wallet|tickets|receipts|positions|balance|loots|input|yaw)":/.test(payload))
        errors.push('Unexpected signalling data '+item.type)
    })
  })
  p.on('response',r=>{
    if(r.url().includes('/api/')){
      network.push([new URL(r.url()).pathname,r.status()])
      if(r.status()>=400)console.log('Request status',new URL(r.url()).pathname,r.status())
    }
  })
  await p.addInitScript(({mode,code,rounds})=>{
    if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({
      matchMode:mode,lastRoom:code,roundCount:rounds,quality:0,muted:true,music:false,difficulty:0}))
  },{mode,code,rounds})
  await p.goto(origin+(instrument?'/index.html':'/'))
  if(instrument)await attach(p)
  await p.waitForFunction(()=>document.querySelector('#nickname').textContent!=='连接中')
  return p
}
async function login(p,username,nickname,pass=password){
  if(!await p.isVisible('#account-form'))await p.click('#profile')
  if(nickname)await p.click('[data-action=register]')
  await p.fill('#account-username',username+runId)
  if(nickname)await p.fill('#account-nickname',nickname)
  await p.fill('#account-password',pass)
  if(nickname)await p.fill('#account-confirm',pass)
  await p.click('#account-form button[type=submit]')
  await p.waitForSelector('#account-form',{state:'detached'})
}
const profile=p=>p.evaluate(()=>fetch('/api/session').then(r=>r.json()))
const details=p=>p.evaluate(()=>window.details())
const wait=(p,fn,arg)=>p.waitForFunction(fn,arg,{timeout:22000})
const clickHome=async p=>{await p.click('[data-action=home]');await p.waitForSelector('#lobby:visible')}
const checkStorage=async p=>{
  const data=await p.evaluate(()=>({session:{...sessionStorage},local:{...localStorage},cookies:document.cookie}))
  assert.equal(data.cookies,'')
  assert.ok(!JSON.stringify(data).includes(password))
  assert.ok(!data.local['breakline-room-coins-v1'])
  assert.ok(!data.local['breakline-player-v1'])
  assert.equal(JSON.parse(data.local['breakline-v1']).history?.length??0,0)
}
const screenshot=(p,name)=>p.screenshot({path:'.qa/cloud-'+name+'.jpg',quality:90})
let a,b
try{
  await boot()
  browser=await chromium.launch({env:qaEnv(),channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  a=await client()
  await a.click('#start')
  await a.waitForSelector('#account-form')
  await screenshot(a,'login')
  assert.equal(await a.isVisible('#game'),false)
  await a.click('[data-action=close]')
  await login(a,'alice99','云隼')
  await screenshot(a,'lobby')
  assert.equal((await profile(a)).wallet.balance,16000)
  b=await client()
  await login(b,'bravo99','北风')
  await a.click('#start')
  await a.waitForSelector('#startRoom:visible')
  await b.click('#start')
  await b.waitForSelector('#waitingRoom:visible')
  await wait(a,()=>document.getElementById('waitCount').textContent==='2 / 10')
  assert.ok(await b.isHidden('#startRoom'))
  assert.equal((await profile(a)).wallet.balance,16000)
  assert.equal((await profile(b)).wallet.balance,16000)
  await a.click('#startRoom')
  await Promise.all([a,b].map(p=>p.waitForSelector('#game:visible')))
  await wait(a,()=>window.details().connected===1&&window.details().names[5]==='北风')
  for(const p of [a,b]){
    const s=await details(p)
    assert.equal(s.transport,'P2P 直连')
    assert.equal(s.gold,13000)
    assert.equal((await profile(p)).wallet.balance,16000)
    await checkStorage(p)
  }
  console.log('center-test two registered peers in real WebRTC, entry still provisional')
  if(cluster){
    const sleepBoth=()=>Promise.all([a,b].map(p=>wait(p,()=>window.details().parked&&
      !window.details().open&&window.details().humans===2&&window.details().connected===1)))
    await sleepBoth()
    const game=(await details(a)).gameId
    await b.evaluate(()=>window.dispatchEvent(new Event('offline')))
    await wait(a,()=>window.details().humans===1&&window.details().connected===0&&window.details().parked)
    await b.evaluate(()=>window.dispatchEvent(new Event('online')))
    await sleepBoth()
    assert.equal((await details(b)).gameId,game)
    assert.equal((await details(b)).id,5)
    assert.equal((await details(b)).gold,13000)
    console.log('center-test two-player room slept through reserved seat and resumed the original seat')
  }
  await a.evaluate(()=>window.prepareShop())
  await wait(b,()=>window.details().hp===0)
  const receipt=await b.evaluate(()=>window.buyArmor())
  assert.equal(receipt.cost,880)
  await wait(b,()=>window.details().hp>0&&window.details().armor===5)
  assert.equal((await details(b)).gold,12120)
  await a.evaluate(()=>window.endTestRound([2600,1800]))
  for(const [i,p] of [a,b].entries()){
    await wait(p,()=>window.details().round===1&&window.details().intermission>0&&!window.details().pending)
    const {wallet}=await profile(p)
    assert.equal(wallet.balance,[14800,13120][i])
    assert.equal(wallet.results[0].rounds.length,1)
    assert.equal(wallet.results[0].total,undefined)
    assert.equal(wallet.entries.filter(r=>r.kind==='entry').length,1)
    assert.equal(wallet.entries.filter(r=>r.kind==='discount').length,i)
  }
  console.log('center-test round one, 20% discount, one entry and separate team incomes passed')
  await a.click('#roundReady')
  await wait(b,()=>document.getElementById('roundReadyCount')?.textContent==='已确认 1 / 2')
  assert.equal((await details(a)).round,1)
  await b.click('#roundReady')
  await wait(a,()=>window.details().round===2)
  await stop()
  await a.evaluate(()=>window.endTestRound([0,1200]))
  for(const p of [a,b]){
    await p.waitForSelector('#overlay[data-outcome]')
    await wait(p,()=>window.details().pending===1)
    const pending=await p.evaluate(()=>Object.entries(localStorage).find(([key])=>key.startsWith('breakline-receipt-v1:'))?.[1])
    assert.ok(pending&&!/"(x|z|yaw|pitch|clouds|pulses|approvalKey|session|inputs)":/.test(pending))
  }
  await boot()
  // The owner must recover using only the persisted outbox after a reload.
  await a.reload()
  await b.evaluate(()=>window.dispatchEvent(new Event('online')))
  for(const [i,p] of [a,b].entries()){
    await wait(p,()=>!Object.keys(localStorage).some(k=>k.startsWith('breakline-receipt-v1:')))
    const {wallet}=await profile(p)
    assert.equal(wallet.balance,[17200,16720][i])
    assert.equal(wallet.entries.filter(r=>r.kind==='entry').length,1)
    assert.equal(wallet.entries.filter(r=>r.kind==='income').length,2)
    assert.equal(wallet.results[0].rounds.length,2)
    assert.equal(wallet.results[0].total.money.balance,wallet.balance)
    await checkStorage(p)
    if(i)await clickHome(p)
    else await p.waitForSelector('#lobby:visible')
  }
  console.log('center-test outage and retry after restart, exact multi-round totals passed')
  await a.click('#profile')
  await a.fill('#account-nickname','银翼')
  await a.click('#account-form button[type=submit]')
  await a.waitForSelector('#account-form',{state:'detached'})
  await a.click('#profile')
  await a.click('[data-action=logout]')
  await a.waitForFunction(()=>document.querySelector('#profile').dataset.auth==='out')
  assert.equal((await profile(a)).user,null)
  const other=await client({instrument:false,width:390,height:844})
  await other.click('#profile')
  await other.click('[data-action=register]')
  await screenshot(other,'register-mobile')
  await other.click('[data-action=login]')
  await login(other,'alice99')
  assert.equal(await other.textContent('#nickname'),'银翼')
  assert.equal((await profile(other)).wallet.balance,17200)
  assert.deepEqual(other.archiveReads,[])
  await other.click('#wallet')
  await other.waitForSelector('.cash-log')
  await other.locator('.ledger-lines summary').last().click()
  assert.match(await other.locator('.ledger-lines[open]').innerText(),/AK-47/)
  await screenshot(other,'wallet-mobile')
  await other.click('[data-action=close]')
  await other.click('nav [data-page=career]')
  await other.waitForSelector('[data-action=report0]')
  assert.deepEqual(other.archiveReads,['/api/transactions','/api/history?view=summary'])
  await other.click('[data-action=report0]')
  await other.waitForSelector('.report-tabs')
  assert.equal(await other.locator('.report-tabs button').count(),3)
  assert.match(other.archiveReads[2],/^\/api\/history\?game=[a-f0-9]{32}$/)
  await other.click('[data-action=close]')
  await other.click('[data-action=report0]')
  await other.waitForSelector('.report-tabs')
  assert.equal(other.archiveReads.length,3)
  await other.click('[data-action=close]')
  await other.click('[data-action=close]')
  await other.click('#mode')
  await other.click('[data-action=m0]')
  await other.click('[data-action=confirm]')
  assert.equal(await other.textContent('#coins'),'16,000')
  await other.evaluate(()=>localStorage.clear())
  await other.reload()
  await other.waitForFunction(()=>document.querySelector('#nickname').textContent==='银翼')
  assert.equal((await profile(other)).wallet.balance,17200)
  console.log('center-test new device, profile, transaction history, career, offline wallet separation passed')
  // A permanently invalid record must not reset the wallet or trap this
  // player in an endless retry loop. Only this isolated test profile is used.
  const badKey='breakline-receipt-v1:'+(await profile(other)).user.id+':invalid:0'
  await other.evaluate(key=>localStorage.setItem(key,JSON.stringify({game:'invalid',report:{round:0}})),badKey)
  await other.reload()
  await other.waitForFunction(()=>document.querySelector('#nickname').textContent==='银翼')
  await other.click('#wallet')
  await other.click('[data-action=resolve]')
  await other.click('[data-action=confirm]')
  await wait(other,key=>!localStorage.getItem(key),badKey)
  assert.equal((await profile(other)).wallet.balance,17200)
  console.log('center-test failed receipt reconciliation preserves server funds')
  // Play in a different room. Kill the elected browser while the other
  // two are still connected. The former owner will never post a result.
  const owner=await client({rounds:1,code:'NEXT'})
  await login(owner,'alice99')
  await owner.click('#start')
  await owner.waitForSelector('#startRoom:visible')
  const challenger=await client({rounds:1,code:'NEXT'})
  await login(challenger,'bravo99')
  await challenger.click('#start')
  await challenger.waitForSelector('#waitingRoom:visible')
  const ally=await client({rounds:1,code:'NEXT'})
  await login(ally,'charlie99','小满')
  await ally.click('#start')
  await ally.waitForSelector('#waitingRoom:visible')
  await owner.click('#startRoom')
  await Promise.all([owner,challenger,ally].map(p=>p.waitForSelector('#game:visible')))
  await wait(owner,()=>window.details().connected===2&&window.details().names[1]==='小满')
  const {gameId:game,standbys}=await details(owner)
  const successor=standbys[0]===5?challenger:ally
  await owner.evaluate(()=>window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),{capture:true}))
  await owner.close()
  await wait(successor,()=>window.details().host&&window.details().playing)
  await successor.evaluate(()=>window.endTestRound([1800,500]))
  for(const p of [ally,challenger]){
    await p.waitForSelector('#overlay[data-outcome]')
    await wait(p,()=>!window.details().pending)
  }
  for(const [p,value] of [[other,17300],[ally,16100],[challenger,15520]]){
    const {wallet}=await profile(p)
    assert.equal(wallet.balance,value)
    assert.equal(wallet.results[0].id,game)
    assert.equal(wallet.entries.filter(e=>e.game===game&&e.kind==='entry').length,1)
    assert.equal(wallet.entries.filter(e=>e.game===game&&e.kind==='income').length,1)
  }
  assert.ok((await profile(other)).wallet.results[0].rounds[0].players[0].standIn)
  console.log('center-test cross-room balances, P2P host migration and reserved account payout passed')
  if(process.argv.includes('--full')){
    for(const p of [a,b,other,challenger,ally])await p.close()
    const party=[]
    // In the cloud test any seat may need to finish after an election.
    for(let i=0;i<10;i++){
      const p=await client({rounds:1,code:'FIVE',instrument:cluster||i===0,width:720,height:450})
      await login(p,'match'+i,'参赛者'+i)
      await p.click('#start')
      await p.waitForSelector(i===9?'#game:visible':'#waitingRoom:visible')
      party.push(p)
    }
    await Promise.all(party.map(p=>p.waitForSelector('#game:visible')))
    console.log('center-test ten admitted players started automatically without clicking launch')
    await wait(party[0],()=>window.details().connected===9&&window.details().humans===10)
    let leader=party[0]
    if(cluster){
      const full=()=>Promise.all(party.map(p=>wait(p,()=>window.details().parked&&
        !window.details().open&&window.details().humans===10&&window.details().connected===9)))
      await full()
      const game=(await details(party[0])).gameId
      await party[0].waitForTimeout(16200)
      assert.ok(party.every(p=>p.seatKeeps>0))
      console.log('center-test ten WebSockets retired, real authenticated seat renewals succeeded')
      const drop=p=>p.evaluate(()=>window.dispatchEvent(new Event('offline')))
      const back=p=>p.evaluate(()=>window.dispatchEvent(new Event('online')))
      await drop(party[9])
      await wait(party[0],()=>window.details().open&&window.details().humans===9)
      await back(party[9])
      await full()
      await drop(party[0])
      await wait(party[1],()=>window.details().playing&&window.details().open&&
        document.querySelector('#game').dataset.referee!=='0')
      await back(party[0])
      await full()
      const states=await Promise.all(party.map(details))
      assert.ok(states.every(s=>s.gameId===game))
      assert.equal(states.filter(s=>s.host).length,1)
      leader=party[states.findIndex(s=>s.host)]
      assert.notEqual(leader,party[0])
      console.log('center-test follower and referee disconnects woke all peers, rejoined and parked again')
    }
    await leader.evaluate(()=>window.endTestRound([501,2001]))
    await Promise.all(party.map(async (p,i)=>{
      await p.waitForSelector('#overlay[data-outcome]')
      await wait(p,()=>document.querySelector('[data-sync]')?.textContent==='已同步至中心服务器')
      const {wallet}=await profile(p)
      const amount=i%2?3099:1599
      assert.equal(wallet.balance,13000+amount)
      assert.deepEqual(wallet.entries.map(v=>v.amount),[amount,-3000,16000])
      assert.equal(wallet.results[0].total.money.balance,wallet.balance)
      assert.equal(wallet.career.completed,1)
      await checkStorage(p)
    }))
    console.log('center-test 10 browser accounts, both teams and exactly-once settlement passed')
  }
  assert.deepEqual(errors,[])
  assert.ok(network.some(r=>r[0]==='/api/settlements'&&r[1]===200))
}catch(e){
  for(const p of [a,b].filter(p=>p&&!p.isClosed())){
    console.error('Account state',await details(p).catch(()=>null),await p.locator('#account-error').textContent({timeout:250}).catch(()=>null))
  }
  throw e
}finally{await browser?.close();await stop()}
