import {observeChannels} from '../wan/observe.mjs'
// Exercise the shipped page with separate cookie jars. No game debug hooks.
import {startRun,interruptible,browserOptions,finishBrowser} from '../qa/run.mjs'
import {submitRegistration} from '../wan/receipt.mjs'
import {localServerEnv} from '../../scripts/qa-env.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'

await mkdir('.qa',{recursive:true})
const dir=await mkdtemp(resolve('.qa/online-'))
const blocked=process.argv.includes('--blocked')
const cluster=process.argv.includes('--cluster')
const resting=cluster&&!process.argv.includes('--rollover')
async function parked(...pages){
  if(!resting)return
  await Promise.all(pages.map(async p=>{
    const until=Date.now()+18000
    while(!p.parked||p.liveSocket||p.parked!==p.welcomes){
      assert.ok(Date.now()<until,'Signaling failed to park for '+pages.length+' players')
      await p.waitForTimeout(100)
    }
    await p.waitForFunction(n=>document.querySelector('#waitingRoom').hidden?
      window.openChannelCount()===n-1:window.openChannelCount()===0&&document.getElementById('waitCount').textContent===n+' / 10',pages.length)
  }))
  console.log('Parked with',pages.length,'players')
}
const remote=process.argv.find(v=>v.startsWith('--url='))?.slice(6)
let server,stopped,origin=remote,browser
const suffix=randomBytes(4).toString('hex'),code=suffix.toUpperCase()
const password=randomBytes(24).toString('hex'),errors=[],clients=[]
const names=['飞翼','夜鹰','天际']
let qa
const login=(name,i)=>qa?qa.login(i):name+suffix
const interrupt=interruptible(()=>browser?.close())
const shot=(p,file)=>p.screenshot({path:dir+'/'+file+'.jpg',quality:87})
const pause=async p=>{
  await p.keyboard.press('p')
  await p.waitForSelector('[data-action=resume]')
}
const exit=async p=>{
  await p.click('[data-action=home]')
  await p.waitForSelector('#lobby:visible')
}
const action=(p,key)=>p.click('[data-social="'+key+'"]')
async function player(name,nickname,viewport,transport){
  interrupt.check()
  const index=names.indexOf(nickname)
  const username=login(name,index)
  const p=await browser.newPage({viewport})
  const started=Date.now()
  clients.push(p)
  p.setDefaultTimeout(remote?45000:17000)
  p.on('pageerror',e=>errors.push(e.message.slice(0,160)))
  p.on('console',m=>{if(m.text().includes('WebRTC initialization'))console.error(name,m.text())})
  p.on('requestfailed',r=>{if(!r.url().includes('/art/'))console.warn(name,new URL(r.url()).pathname,r.failure()?.errorText)})
  p.on('response',r=>{if(r.status()>=400)console.warn(name,new URL(r.url()).pathname,r.status())})
  p.on('request',r=>{
    if(!r.url().startsWith('data:')&&new URL(r.url()).origin!==origin)errors.push('Unexpected external request')
  })
  p.on('websocket',ws=>{
    p.liveSocket=ws
    ws.on('close',()=>{if(ws===p.liveSocket)p.liveSocket=null})
    if(new URL(ws.url()).pathname!=='/signal')errors.push('Unexpected socket')
    for(const event of ['framesent','framereceived'])ws.on(event,({payload})=>{
      const msg=JSON.parse(payload)
      if(msg.type==='welcome'&&event==='framereceived')p.welcomes=(p.welcomes??0)+1
      if(msg.type==='parked'&&event==='framereceived')p.parked=p.welcomes
      if(!['hello','welcome','peers','offer','answer','ice','dial','standbys','lead','alive','away','done','exit','park','parked','launch','running'].includes(msg.type)||
          /"(players|handover|approvalKey|approval_key|password|verifier|balance|ledger|input|yaw)":/.test(payload))
        errors.push('Unexpected signaling data '+msg.type)
    })
  })
  if(transport!=='unavailable')await p.addInitScript(observeChannels)
  await p.addInitScript(type=>{
    localStorage.setItem('breakline-v1',JSON.stringify({music:false,quality:0,muted:true}))
    if(type==='unavailable')window.RTCPeerConnection=undefined
    if(type==='blocked')RTCPeerConnection.prototype.addIceCandidate=async()=>{}
  },transport)
  await p.goto(origin,{waitUntil:'domcontentloaded'})
  if(remote&&new URL(origin).hostname.endsWith('.pinggy-free.link')&&
      await p.getByRole('button',{name:'Enter site'}).isVisible())
    await p.getByRole('button',{name:'Enter site'}).click()
  await p.waitForSelector('#networkActions:visible')
  console.log(name,'lobby ready after',Date.now()-started,'ms')
  await p.click('#friends')
  await p.click('[data-action=register]')
  await p.fill('#account-username',username)
  await p.fill('#account-nickname',nickname)
  await p.fill('#account-password',password)
  await p.fill('#account-confirm',password)
  if(qa)await submitRegistration(p,origin,username,nickname,qa.receipt(index))
  else await p.click('#account-form button[type=submit]')
  await p.waitForSelector('#socialCaption:not(:empty)')
  console.log(name,'registered')
  return p
}
try{
  console.log('Browser QA',dir)
  if(!origin){
    server=spawn(process.execPath,[process.argv.includes('--cluster')?'tests/cloud-host.mjs':'server.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
      env:{...localServerEnv(cluster),PORT:'0',QA_PARK_AFTER:resting?'1750':'0',BREAKLINE_DATA_DIR:dir,BREAKLINE_ORIGIN:'',BREAKLINE_HOST:'127.0.0.1'}})
    stopped=once(server,'exit')
    const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(12000)})
    origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  }else assert.match(origin,/^https:\/\/[a-z0-9.-]+$/i)
  qa=startRun(remote||(process.argv.includes('--cluster')&&origin),code,names)
  browser=await chromium.launch({...browserOptions(),channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  const a=await player('Wing','飞翼',{width:1180,height:720},blocked?'blocked':'normal')
  const b=await player('Hawk','夜鹰',{width:390,height:844},blocked?'blocked':'normal')
  const c=await player('Sky','天际',{width:930,height:580},blocked?'unavailable':'normal')
  await a.fill('#socialInput',login('Hawk',1))
  await a.click('#socialForm button')
  await a.waitForSelector('[data-state=outgoing]')
  await action(b,'refresh')
  await b.waitForSelector('[data-state=incoming]')
  await shot(b,'request-mobile')
  await action(b,'accept')
  await b.waitForSelector('[data-state=online]')
  await action(a,'refresh')
  await a.waitForSelector('[data-state=online]')
  await a.click('[data-action=close]')
  await shot(a,'lobby')
  await a.click('#browse')
  await action(a,'create')
  await a.fill('#room',code)
  await a.click('[data-action=confirm]')
  await a.waitForSelector('#startRoom:visible')
  assert.equal(await a.textContent('#waitCode'),code)
  assert.equal(await a.textContent('#waitCount'),'1 / 10')
  await shot(a,'waiting-solo')
  await parked(a)
  await action(b,'refresh')
  await b.waitForSelector('[data-state=playing]')
  await shot(b,'friend-mobile')
  await action(c,'rooms')
  await c.waitForSelector('[data-room="'+code+'"]')
  await c.fill('#socialInput','无结果')
  assert.equal(await c.locator('[data-room]').count(),0)
  await c.fill('#socialInput',code.toLowerCase())
  await shot(c,'rooms')
  const friendAt=Date.now()
  await action(b,'join')
  if(blocked){
    await b.waitForSelector('#waitingRoom:visible')
    await action(c,'join')
    await c.waitForFunction(()=>document.getElementById('toast').textContent.includes('不支持 WebRTC'))
    await a.click('#startRoom')
    await b.waitForSelector('#battleLoading:visible')
    await b.waitForTimeout(18500)
    for(const p of [b,c])assert.ok(await p.isHidden('#game'))
    assert.equal(await b.evaluate(()=>window.directStats.deltas),0)
    assert.ok(await b.isVisible('#meshProgress'))
    assert.equal(await b.textContent('#loadPercent'),'0%')
    assert.ok(await a.isHidden('#game'))
    await b.click('#leaveLoading')
    await a.waitForSelector('#game:visible')
    assert.deepEqual(errors,[])
    console.log('Both blocked ICE and missing WebRTC fail closed without a relay')
  }else{
  await b.waitForSelector('#waitingRoom:visible')
  assert.ok(await b.isHidden('#startRoom'))
  await shot(b,'waiting-mobile')
  console.log('Friend joined in',Date.now()-friendAt,'ms')
  await parked(a,b)
  const searchAt=Date.now()
  await action(c,'join')
  await c.waitForSelector('#waitingRoom:visible')
  console.log('Search joined in',Date.now()-searchAt,'ms')
  await parked(a,b,c)
  for(const p of [a,b,c]){
    await p.waitForFunction(()=>document.querySelector('#waitCount').textContent==='3 / 10')
    assert.equal(await p.evaluate(()=>window.directStats.channels),0)
    assert.ok(await p.isHidden('#game'))
    assert.equal(await p.locator('#waitingRoom .wait-empty').count(),7)
    assert.equal(await p.locator('#waitingRoom .wait-host').count(),1)
  }
  await b.evaluate(()=>document.querySelector('#startRoom').click())
  await shot(a,'waiting-host')
  await shot(b,'waiting-friend')
  await b.setViewportSize({width:844,height:390})
  await shot(b,'waiting-landscape')
  assert.ok(await a.isVisible('#waitingRoom'))
  await a.click('#startRoom')
  await Promise.all([a,b,c].map(p=>p.waitForSelector('#battleLoading:visible')))
  await Promise.all([a,b,c].map(p=>p.waitForSelector('#game:visible')))
  for(const p of [a,b,c])assert.ok(await p.isHidden('#waitingRoom'))
  await b.keyboard.down('w')
  await b.waitForTimeout(1250)
  await b.keyboard.up('w')
  for(const p of [b,c]){
    await p.waitForFunction(()=>window.directStats.deltas>10)
    const stats=await p.evaluate(()=>window.directStats)
    assert.equal(stats.text,0)
    assert.equal(stats.turn,0)
    assert.ok(stats.keyframes>0)
    if(remote)assert.ok(stats.stun>0)
    console.log('Binary RTC',stats,await p.evaluate(()=>window.directPairs()))
  }
  const frames=p=>p.evaluate(()=>window.directStats.deltas)
  // A loss immediately before a periodic keyframe repairs itself without
  // a resync request. Drop the first delta *after* that keyframe instead.
  const baseline=await b.evaluate(()=>{
    window.skipDeltaAfterFull=true
    const {keyframes,resync}=window.directStats
    return {keyframes,resync}
  })
  await b.waitForFunction(({resync,keyframes})=>window.directStats.dropped===1&&
    window.directStats.resync>resync&&window.directStats.keyframes>=keyframes+2,baseline)
  const beforeReset=await frames(b)
  await b.waitForFunction(n=>window.directStats.deltas>n+8,beforeReset)
  if(resting){
    // Loading reopens the lobby sockets. A renewal before the last player
    // parks is expected and must not count as a wake during idle play.
    await parked(a,b,c)
    const before=await frames(b),welcomes=[a,b,c].map(p=>p.welcomes)
    await b.waitForTimeout(13000)
    assert.ok(await frames(b)>before+120)
    assert.deepEqual([a,b,c].map(p=>p.welcomes),welcomes)
    assert.ok([a,b,c].every(p=>!p.liveSocket&&p.parked===p.welcomes))
    assert.ok(welcomes[0]>=3&&welcomes[1]>=2)
    await c.evaluate(()=>window.dispatchEvent(new Event('offline')))
    await b.waitForFunction(()=>window.openChannelCount()===1)
    await parked(a,b)
    await c.evaluate(()=>window.dispatchEvent(new Event('online')))
    await c.waitForFunction(()=>window.openChannelCount()===2)
    await parked(a,b,c)
    assert.ok([a,b,c].every((p,i)=>p.welcomes>=welcomes[i]+(i<2?2:1)))
    console.log('No idle rotations, live direct frames, parked with AI stand-in, three-seat rejoin passed')
  }else if(cluster){
    const before=await frames(b)
    await b.waitForTimeout(11700)
    assert.ok(await frames(b)>before+120)
    assert.ok(b.welcomes>=3)
    console.log('Direct frames through multiple signaling renewals',await frames(b)-before)
  }
  await pause(b)
  assert.match(await b.innerText('#body'),/P2P 直连/)
  await b.click('[data-action=friends]')
  await b.waitForSelector('[data-state=same]')
  assert.equal(await b.locator('[data-social=join]').count(),0)
  await shot(b,'same-game')
  await b.click('[data-action=close]')
  await b.click('[data-action=resume]')
  const before=await frames(b)+await frames(c)
  await a.close()
  await b.waitForFunction(()=>!document.querySelector('#game').hidden&&document.querySelector('#game').dataset.referee!=='0')
  await c.waitForFunction(()=>!document.querySelector('#game').hidden&&document.querySelector('#game').dataset.referee!=='0')
  await c.waitForTimeout(1250)
  assert.ok(await frames(b)+await frames(c)>before+5)
  assert.equal(await b.getAttribute('#game','data-referee'),await c.getAttribute('#game','data-referee'))
  console.log('Direct referee takeover after tab close passed')
  await pause(c);await exit(c)
  // The departing player may have been elected first. Wait for the
  // surviving seat to finish the second handover before pressing P.
  await b.waitForFunction(()=>document.getElementById('game').dataset.referee==='5'&&
    document.getElementById('overlay').hidden&&!document.getElementById('peerRole').textContent.includes('第一备用'))
  await pause(b);await exit(b)
  await b.click('#friends')
  await b.waitForSelector('[data-state=offline]',{timeout:40000})
  await action(b,'askRemove')
  await action(b,'remove')
  await b.waitForSelector('.social-empty')
  assert.deepEqual(errors,[])
  console.log('Registration, friendship, search, direct joins, same match, disconnect and removal passed')
  }
}catch(e){
  console.error('Errors',errors)
  for(const [i,p] of clients.entries())if(!p.isClosed()){
    console.error(i,await p.evaluate(()=>['title','account-error','socialError','toast','time','peerRole'].map(id=>document.getElementById(id)?.textContent)).catch(()=>null))
    await shot(p,'failed-'+i).catch(()=>{})
  }
  throw e
}finally{
  await finishBrowser({browser,server,stopped,qa,interrupt})
}
