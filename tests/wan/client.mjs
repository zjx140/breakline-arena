import {observeChannels} from './observe.mjs'
import {submitRegistration} from './receipt.mjs'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {networkInterfaces} from 'node:os'
import {writeFile} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {chromium} from 'playwright-core'

// Each service has its own bridge. Use a real browser and the public URL,
// with no RTC stubs, modified clocks or server-side test endpoints.
const {URL:origin,ROLE:role,CODE:code,QA_LOGIN:username}=process.env
assert.match(username??'',/^qa[a-f0-9]{22}$/,'Start this client through the managed WAN test runner')
const rounds=Number(process.env.ROUNDS||1)
const seats=Number(process.env.SEATS||2),index=Number(process.env.SEAT||0)
const multi=process.env.TEST_NAT==='multi',recover=process.env.RECOVER==='1'
assert.ok([1,2,3].includes(rounds))
assert.match(origin,/^https:\/\/[a-z0-9.-]+$/i)
assert.match(code,/^[A-Z0-9]{8}$/)
console.log(role,networkInterfaces().eth0.find(a=>a.family==='IPv4').cidr)
const first=role==='first',name=multi?'网测'+index:first?'网测甲':'网测乙'
// All simulated LANs share the Docker host's monotonic clock. Separate
// Chromium processes can capture different wall-clock offsets at startup.
// Map each browser's observations onto the host clock using the fastest
// local round trip. This is test instrumentation, never part of gameplay.
async function hostClock(page){
  let best={rtt:Infinity}
  const now=()=>Number(process.hrtime.bigint())/1e6
  for(let i=0;i<12;i++){
    const before=now()
    const stamp=await page.evaluate(()=>performance.timeOrigin+performance.now())
    const after=now()
    if(after-before<best.rtt)best={rtt:after-before,offset:(before+after)/2-stamp}
  }
  return best
}
if(index>1)await wait((index-2)*1300)
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,
  args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']})
try{
  const page=await browser.newPage({viewport:seats===10?{width:580,height:368}:{width:740,height:444}})
  const errors=[]
  let ice=0,mapped=0,welcomes=0,continued=0,start=0,signalBytes=0
  let parked=0,leases=0,inPlay=false,polls=0,historyReads=0
  let roster=0,returnMs=0,recovered=false,entryAt,locked=false
  const parkSizes=[],live=new Set()
  const calls={},downloads=[]
  function countRequest(path){
    const group=path.startsWith('/art/')?'/art':path
    calls[group]=(calls[group]??0)+1
  }
  async function waitForPark(size,after=0){
    const until=Date.now()+48000
    while(parked<=after||live.size||parkSizes.at(-1)!==size){
      if(Date.now()>=until)throw Error('Failed to park '+JSON.stringify({size,parkSizes,live:live.size,roster}))
      await wait(100)
    }
  }
  page.on('request',r=>{
    const path=new URL(r.url()).pathname
    if(new URL(r.url()).origin===origin)countRequest(path)
    if(path==='/api/seat'&&r.postDataJSON()?.action==='keep')leases++
    if(path==='/api/lobby'&&inPlay&&r.postDataJSON()?.view==='ping')polls++
    if(path==='/api/history'||path==='/api/transactions')historyReads++
    if(path==='/api/settlements')inPlay=false
  })
  page.on('requestfinished',r=>{
    if(new URL(r.url()).origin!==origin)return
    downloads.push(r.sizes().then(s=>s.responseBodySize+s.responseHeadersSize).catch(()=>0))
  })
  page.setDefaultTimeout(60000)
  page.on('pageerror',e=>{errors.push(e.message);console.warn(e.message.slice(0,160))})
  await page.addInitScript(observeChannels,multi?'full':process.env.TEST_NAT==='1')
  page.on('websocket',ws=>{
    countRequest('/signal')
    live.add(ws)
    ws.on('close',()=>live.delete(ws))
    for(const event of ['framesent','framereceived'])ws.on(event,({payload})=>{
    signalBytes+=Buffer.byteLength(payload)
    const m=JSON.parse(payload)
    if(m.type==='welcome'){
      if(!start)start=Date.now()
      welcomes++
      if(m.continued)continued++
      console.log(role,'session',{welcomes,continued,elapsed:Math.round((Date.now()-start)/1000)})
    }
    if(m.type==='ice'){
      ice++
      if(m.candidate.includes(' typ srflx'))mapped++
    }
    if(m.type==='peers'){roster=m.ids.length;locked=!!m.started}
    if(m.type==='parked'){
      if(multi&&(!m.epoch||m.interval!==(locked?Math.min(4000*roster,15000):4000)||m.delay<=0||m.delay>m.interval))
        errors.push('Wrong lease schedule')
      parked++
      parkSizes.push(roster)
      console.log(role,'idle signaling at',Math.round((Date.now()-start)/1000),'seconds, players',roster)
    }
    if(!['hello','welcome','offer','answer','ice','peers','dial','lead','standbys','alive','away','done','exit','park','parked','launch','running'].includes(m.type)||
       /"(players|handover|yaw|approval_key|approvalKey|password|balance)":/.test(payload))
      errors.push('Unexpected signaling '+m.type)
    })
  })
  await page.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({quality:0,muted:true,music:false})))
  await page.goto(origin,{waitUntil:'domcontentloaded'})
  const enter=page.getByRole('button',{name:'Enter site'})
  if(origin.endsWith('.pinggy-free.link')&&await enter.isVisible())await enter.click()
  await page.waitForSelector('#networkActions:visible')
  console.log(role,'lobby ready')
  await page.click('#profile')
  await page.click('[data-action=register]')
  const pass=randomBytes(20).toString('hex')
  await page.fill('#account-username',username)
  await page.fill('#account-nickname',name)
  await page.fill('#account-password',pass)
  await page.fill('#account-confirm',pass)
  await submitRegistration(page,origin,username,name,'/tmp/breakline-registration.json')
  await page.waitForSelector('#profile[data-auth=in]')
  console.log(role,'signed in')
  if(first){
    await page.click('#browse')
    await page.click('[data-social=create]')
    await page.click('[data-action=list0]')
    await page.click('[data-action=round'+rounds+']')
    await page.fill('#room',code)
    entryAt=Date.now()
    await page.click('[data-action=confirm]')
  }else{
    await page.click('#browse')
    await page.fill('#socialInput',code)
    entryAt=Date.now()
    await page.click('#socialForm button')
  }
  if(index>seats){
    await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('房间已满'))
    assert.ok(await page.isHidden('#game'))
    assert.equal(welcomes,0)
    console.log('QA_FULL_REJECTED',index)
  }else{
  await page.waitForSelector('#waitingRoom:visible,#battleLoading:visible,#game:visible',{timeout:30000}).catch(async e=>{
    console.log('Failed to join',await page.innerText('#toast'),{ice,mapped,signalBytes})
    throw e
  })
  const entryMs=Date.now()-entryAt
  console.log(role,'admitted after',entryMs,'ms')
  inPlay=true
  if(multi&&seats<10&&(first||index===seats-1)){
    await waitForPark(first?1:seats-1)
    await writeFile('/tmp/ready','parked')
  }else if(first)await writeFile('/tmp/ready','ready')
  if(first&&seats<10){
    await page.waitForFunction(n=>document.getElementById('waitCount').textContent===n+' / 10',seats,{timeout:85000})
    await page.click('#startRoom')
  }
  await page.waitForSelector('#battleLoading:visible',{timeout:120000})
  if(seats===10&&index===seats)await writeFile('/tmp/full','10')
  await page.waitForSelector('#game:visible',{timeout:130000})
  const entry=await page.evaluate(()=>window.directStats.entry)
  const required=seats*(seats-1)/2
  assert.deepEqual(entry,{links:seats-1,done:required,total:required})
  console.log(role,'first gameplay frame',JSON.stringify(entry))
  await page.waitForFunction(()=>Number.isFinite(window.directStats.drawnAt))
  const clock=multi?await hostClock(page):{rtt:0,offset:0}
  if(!multi)await page.waitForFunction(()=>document.getElementById('peerRole').textContent.includes('第一备用'),null,{timeout:85000})
  await page.waitForTimeout(1000)
  await page.keyboard.down('w')
  await page.waitForTimeout(750)
  await page.keyboard.up('w')
  await page.mouse.down()
  await page.waitForTimeout(600)
  await page.mouse.up()
  await page.keyboard.press('p')
  await page.waitForSelector('[data-action=resume]')
  const transport=await page.innerText('#body')
  const pairs=await page.evaluate(()=>window.directPairs())
  console.log(role,'RTC pairs',pairs,{ice,mapped,signalBytes})
  assert.equal(pairs.length,seats-1)
  assert.ok(pairs.some(p=>['host','srflx','prflx'].includes(p.local)&&['host','srflx','prflx'].includes(p.remote)))
  assert.ok(pairs.every(p=>p.local!=='relay'&&p.remote!=='relay'))
  if(multi||process.env.TEST_NAT==='1'){
    assert.ok(mapped>0)
    assert.ok(pairs.every(p=>['srflx','prflx'].includes(p.remote)&&p.protocol==='udp'))
  }
  await page.click('[data-action=resume]')
  const report=setInterval(async()=>{
    const value=await page.evaluate(async()=>({pairs:(await window.directPairs()).length,
      delta:window.directStats.deltas,bytes:window.directStats.bytes,time:document.getElementById('time').textContent})).catch(()=>null)
    console.log(role,'RTC traffic',JSON.stringify(value))
  },30000)
  try{
    if(multi){
      await waitForPark(seats)
      const stableCount=parked
      const channelCount=await page.evaluate(()=>window.directStats.channels)
      if(recover){
        if(index===seats){
          await wait(26000)
          await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
          await page.waitForFunction(()=>!window.openChannelCount())
          await wait(16000)
          const backAt=Date.now()
          await page.evaluate(()=>window.dispatchEvent(new Event('online')))
          await page.waitForFunction(n=>window.openChannelCount()===n,seats-1,{timeout:23000})
          returnMs=Date.now()-backAt
        }else await waitForPark(seats-1,stableCount)
        await waitForPark(seats,stableCount)
        const restored=await page.evaluate(()=>window.directPairs())
        assert.equal(restored.length,seats-1)
        assert.ok(restored.every(p=>p.local!=='relay'&&['srflx','prflx'].includes(p.remote)&&p.protocol==='udp'))
        assert.equal(await page.evaluate(()=>window.directStats.channels),channelCount+(index===seats?seats-1:1))
        recovered=true
        console.log(role,'direct recovery verified',returnMs,'ms')
      }
      const previous=welcomes,bytes=await page.evaluate(()=>window.directStats.bytes)
      await wait(20000)
      assert.equal(welcomes,previous)
      assert.equal(live.size,0)
      assert.ok(await page.evaluate(()=>window.directStats.bytes)>bytes)
    }
    for(let round=1;round<rounds;round++){
      await page.waitForSelector('#roundReady:visible',{timeout:390000})
      await page.click('#roundReady')
      await page.waitForSelector('#roundBreak',{state:'hidden',timeout:120000})
    }
    await page.waitForSelector('#overlay[data-outcome]',{timeout:390000})
    await page.waitForFunction(()=>document.querySelector('[data-sync]')?.textContent==='已同步至中心服务器')
  }finally{clearInterval(report)}
  const wallet=await page.evaluate(async()=> (await (await fetch('/api/session')).json()).wallet)
  const match=wallet.results[0]
  const stats=await page.evaluate(()=>window.directStats)
  assert.equal(stats.early,0)
  assert.ok(stats.loadingAt<stats.entryAt&&stats.drawnAt>=stats.entryAt)
  console.log(role,'final',match?.id,match?.rounds.map(r=>r.score),{...stats,ice,mapped,signalBytes,welcomes,continued,balance:wallet.balance})
  assert.equal(wallet.career.completed,1)
  assert.equal(match.rounds.length,rounds)
  if(multi){
    assert.ok(parked>=1&&leases>0)
    assert.equal(historyReads,0)
    assert.equal(polls,0)
  }else if(Date.now()-start>300000)assert.ok(parked||continued,'Expected sleep or a seamless socket renewal')
  assert.equal(wallet.entries.filter(e=>e.kind==='entry').length,1)
  assert.equal(match.rounds[0].players.filter(p=>!p.bot&&!p.standIn).length,seats)
  assert.equal(match.total.money.balance,wallet.balance)
  assert.equal(wallet.entries.reduce((n,e)=>n+e.amount,0),wallet.balance)
  assert.match(transport,/P2P 直连/)
  assert.equal(stats.text,0)
  assert.equal(stats.turn,0)
  assert.ok(first?stats.controls>100:stats.deltas>100)
  assert.ok(signalBytes<stats.bytes/10)
  // A new browser, with no cookie jar or local storage, must see the
  // very same cloud balance and match when signing back in.
  // Spread the post-match checks so ten clients do not contend for
  // the same instance's four password verification slots at once.
  if(multi)await wait((index-1)*300)
  const fresh=await browser.newContext()
  const response=await fresh.request.post(origin+'/api/login',{headers:{Origin:origin},data:{username,password:pass}})
  assert.equal(response.status(),200)
  countRequest('/api/login')
  const saved=await response.json()
  assert.equal(saved.wallet.balance,wallet.balance)
  assert.equal(saved.wallet.results[0].id,match.id)
  console.log(role,'fresh login and persisted history passed')
  assert.deepEqual(errors,[])
  const downloaded=(await Promise.all(downloads)).reduce((a,b)=>a+b,(await response.body()).byteLength)
  console.log('QA_RESULT '+JSON.stringify({role,index,seats,pairs:pairs.length,game:match.id,score:match.rounds.map(r=>r.score),
    entryMs,returnMs,recovered,parkSizes,calls,downloaded,seconds:match.rounds[0].duration,
    entryAt:stats.entryAt+clock.offset,frameAt:stats.frameAt+clock.offset,drawnAt:stats.drawnAt+clock.offset,
    clockRtt:clock.rtt,early:stats.early,videoFrames:stats.videoFrames,
    humans:match.rounds[0].players.filter(p=>!p.bot&&!p.standIn).length,bytes:stats.bytes,
    delta:stats.deltas,keyframes:stats.keyframes,continued,parked,leases,polls,historyReads,signalBytes,mapped,balance:wallet.balance}))
  await fresh.close()
  }
}finally{await browser.close()}
