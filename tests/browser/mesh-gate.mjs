// One pair cannot exchange ICE / SDP. All paths to the host remain real,
// as do the room clock, data channels, retries, account service and UI.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {observeChannels} from '../wan/observe.mjs'
import {startRun,interruptible,browserOptions,finishBrowser} from '../qa/run.mjs'
import {recordRegistration} from '../wan/receipt.mjs'
import {localServerEnv} from '../../scripts/qa-env.mjs'

const timed=process.argv.includes('--timeout')
const delayed=process.argv.includes('--delay')
const stall=process.argv.includes('--stall')
const transfer=process.argv.includes('--transfer')
const count=process.argv.includes('--full')?10:3
const total=count*(count-1)/2
const suffix=randomBytes(4).toString('hex')
const code=suffix.toUpperCase()
const remote=process.argv.find(v=>v.startsWith('--url='))?.slice(6)
if(remote)assert.match(remote,/^https:\/\/[a-z0-9.-]+$/i)
await mkdir('.qa',{recursive:true})
const dir=await mkdtemp(resolve('.qa/mesh-gate-'))
const pages=[],errors=[],launches=[]
let browser,origin=remote,server,stopped,until
const name=i=>'先锋'+(i+1)
let qa
const interrupt=interruptible(()=>browser?.close())
async function client(i){
  interrupt.check()
  const mobile=count===3&&i===2
  const viewport=mobile?{width:390,height:844}:i?{width:720,height:420}:{width:1280,height:800}
  const p=await browser.newPage({viewport})
  p.setDefaultTimeout(27000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',req=>{
    const path=new URL(req.url()).pathname
    if(path==='/api/settlements')errors.push('unexpected settlement')
    if(path==='/api/seat'&&req.postDataJSON().action==='launch')launches.push(i)
  })
  p.on('websocket',ws=>{
    ws.on('framereceived',({payload})=>{
      const m=JSON.parse(payload)
      if(!i&&m.type==='welcome'&&!until)until=Date.now()+m.waitMs
    })
    ws.on('framesent',({payload})=>{if(JSON.parse(payload).type==='launch')launches.push(i)})
  })
  const username=qa?qa.login(i):'gate'+i+suffix
  const resp=await p.request.post(origin+'/api/register',{headers:{Origin:origin},
    data:{username,nickname:name(i),password:randomBytes(24).toString('hex')}})
  assert.equal(resp.status(),200)
  if(qa)await recordRegistration(resp,origin,username,name(i),qa.receipt(i))
  await p.addInitScript(observeChannels)
  if(stall&&i===1)await p.route('**/art/*.mp4',route=>route.abort())
  if(stall)await p.addInitScript(slow=>{
    // Withhold one browser's final warm-up frame, without blocking its
    // network thread, timers, video or the WebGL rendering itself.
    window.testPaths=[]
    const create=RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel=function(...args){
      const dc=create.apply(this,args)
      window.testPaths.push(dc)
      return dc
    }
    if(!slow)return
    const gl=WebGL2RenderingContext.prototype,finish=gl.finish
    gl.finish=function(...args){
      const done=finish.apply(this,args)
      if(!window.released&&!document.getElementById('battleLoading').hidden){
        const raf=window.requestAnimationFrame
        window.requestAnimationFrame=callback=>{
          window.requestAnimationFrame=raf
          window.allowDraw=()=>{window.released=true;raf.call(window,callback)}
          return -1
        }
      }
      return done
    }
  },i===2)
  await p.addInitScript(({code,other,delay})=>{
    localStorage.setItem('breakline-v1',JSON.stringify({matchMode:1,listed:false,lastRoom:code,quality:0,muted:true,music:false}))
    window.blockPair=!!other
    window.droppedNegotiations=0
    if(delay){
      // Symmetric link delay on this endpoint. Offset its wall clock too;
      // release must not depend on Date.now() being aligned across players.
      const wall=Date.now
      Date.now=()=>wall()+delay*6000
      const make=RTCPeerConnection.prototype.createDataChannel
      RTCPeerConnection.prototype.createDataChannel=function(...args){
        const dc=make.apply(this,args),send=dc.send.bind(dc)
        dc.send=value=>setTimeout(()=>{if(dc.readyState==='open')send(value)},delay)
        dc.addEventListener('message',e=>{
          if(!e.isTrusted)return
          e.stopImmediatePropagation()
          const copy=new MessageEvent('message',{data:e.data})
          setTimeout(()=>dc.dispatchEvent(copy),delay)
        })
        return dc
      }
    }
    window.WebSocket=class extends WebSocket{
      constructor(...args){
        super(...args)
        let names={}
        this.addEventListener('message',e=>{
          const m=JSON.parse(e.data)
          if(m.type==='peers')names=m.names??{}
          if(window.blockPair&&m.from&&names[m.from]===other&&['dial','ice','offer','answer'].includes(m.type)){
            window.droppedNegotiations++
            e.stopImmediatePropagation()
          }
        })
      }
    }
  },{code,other:i>=count-2?name(i===count-1?count-2:count-1):'',delay:delayed?[0,45,135][i]:0})
  await p.goto(origin,{waitUntil:'domcontentloaded'})
  await p.waitForSelector('#profile[data-auth=in]')
  await p.click('#start')
  await p.waitForSelector('#waitingRoom:visible,#battleLoading:visible')
  pages.push(p)
  return p
}
async function assertBlocked(){
  for(const [i,p] of pages.entries()){
    await p.waitForFunction(n=>{
      const bar=document.querySelector('#meshProgress')
      return bar.max===n&&bar.value===n-1
    },total)
    assert.ok(await p.isHidden('#game'))
    assert.ok(await p.isVisible('#battleLoading'))
    assert.equal(await p.evaluate(()=>window.directStats.entry),undefined)
    assert.equal(await p.evaluate(()=>window.openChannelCount()),count-(i>=count-2?2:1))
    assert.ok(await p.isVisible('#meshProgress'))
  }
  assert.deepEqual(launches,[0])
}
try{
  if(!origin){
    server=spawn(process.execPath,[process.argv.includes('--cluster')?'tests/cloud-host.mjs':'server.mjs'],{
      windowsHide:true,stdio:['ignore','pipe','inherit'],env:{...localServerEnv(process.argv.includes('--cluster')),
        PORT:'0',BREAKLINE_HOST:'127.0.0.1',BREAKLINE_DATA_DIR:dir,BREAKLINE_ORIGIN:''}})
    stopped=once(server,'exit')
    const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)})
    origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  }
  console.log('Mesh gate QA',dir)
  qa=startRun(remote||(process.argv.includes('--cluster')&&origin),code,Array.from({length:count},(_,i)=>name(i)))
  browser=await chromium.launch({...browserOptions(),channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  const host=await client(0)
  for(let i=1;i<count;i++)await client(i)
  if(count<10){
    await host.waitForFunction(n=>document.getElementById('waitCount').textContent===n+' / 10',count)
    for(const p of pages){
      assert.equal(await p.evaluate(()=>window.directStats.channels),0)
      assert.equal(await p.evaluate(()=>window.openChannelCount()),0)
      assert.ok(await p.isHidden('#battleLoading'))
    }
    await host.screenshot({path:dir+'/lobby.png'})
    if(timed){
      await host.waitForTimeout(Math.max(0,until-Date.now()-3000))
      for(const p of pages)assert.equal(await p.evaluate(()=>window.directStats.channels),0)
    }else await host.click('#startRoom')
  }
  await assertBlocked()
  assert.ok((await Promise.all(pages.map(p=>p.evaluate(()=>window.droppedNegotiations)))).some(n=>n>0))
  await host.evaluate(()=>document.getElementById('startRoom').onclick())
  await host.waitForTimeout(1300)
  await assertBlocked()
  console.log('Blocked including forced host click:',await host.textContent('#meshCount'),await host.textContent('#loadPercent'))
  for(const [i,p] of pages.entries()){
    const metrics=await p.evaluate(()=>{
      const v=document.getElementById('battleFilm'),box=document.getElementById('meshStatus').getBoundingClientRect()
      return {loop:v.loop,muted:v.muted,inline:v.playsInline,playing:!v.paused&&v.currentTime>0,
        placed:box.right<=innerWidth&&box.right>innerWidth*.85&&box.bottom<=innerHeight&&box.bottom>innerHeight*.8}
    })
    assert.deepEqual(metrics,{loop:true,muted:true,inline:true,playing:!stall||i!==1,placed:true})
    assert.equal(await p.isVisible('#battleFilm'),!stall||i!==1)
    if(stall&&i===1){
      assert.ok(await p.isHidden('#filmToggle'))
      assert.ok(await p.locator('#battleLoading').evaluate(el=>getComputedStyle(el).backgroundImage!=='none'))
    }
  }
  await host.screenshot({path:dir+'/blocked.png'})
  await pages.at(-1).screenshot({path:dir+'/blocked-peer.png'})
  if(timed){
    await host.waitForTimeout(Math.max(0,until-Date.now()+5500))
    await assertBlocked()
    assert.equal(await host.textContent('#waitTime'),'00:00')
    assert.equal(await host.textContent('#waitTimeLabel'),'入场已截止')
    for(const p of pages){
      const {wallet}=await (await p.request.get(origin+'/api/session')).json()
      assert.equal(wallet.balance,16000)
      assert.equal(wallet.results.length,0)
    }
    await host.screenshot({path:dir+'/still-waiting.png'})
    console.log('At 00:00 plus',Date.now()-until,'ms the entire room is still waiting, no charge')
  }
  await Promise.all(pages.map(p=>p.evaluate(()=>{window.blockPair=false})))
  await host.waitForFunction(n=>document.querySelector('#meshProgress').value===n,total)
  assert.equal(await host.textContent('#loadPercent'),'100%')
  await host.screenshot({path:dir+'/connected.png'})
  if(stall){
    await pages[2].waitForFunction(()=>!!window.allowDraw)
    await host.waitForTimeout(3500)
    for(const p of pages)assert.ok(await p.isHidden('#game'))
    console.log('All links complete, slow GPU still holding every client')
    await pages[2].evaluate(()=>window.allowDraw())
    await host.waitForFunction(()=>document.getElementById('meshLabel').textContent.includes('秒后开战'))
    await host.screenshot({path:dir+'/countdown.png'})
    await host.evaluate(()=>window.testPaths.find(dc=>dc.readyState==='open').close())
    await host.waitForFunction(()=>!document.getElementById('meshLabel').textContent.includes('秒后开战'))
    await host.waitForTimeout(2600)
    for(const p of pages)assert.ok(await p.isHidden('#game'))
    console.log('Old target revoked on direct channel loss, all clients still locked')
  }
  if(transfer){
    await Promise.all(pages.map(p=>p.waitForFunction(()=>document.getElementById('meshLabel').textContent.includes('秒后开战'))))
    await host.click('#leaveLoading')
    await host.waitForSelector('#lobby:visible')
    assert.equal(await host.evaluate(()=>window.directStats.entry),undefined)
    for(const p of pages.slice(1)){
      await p.waitForFunction(n=>document.querySelector('#meshProgress').max===n,total-count+1)
      assert.equal(await p.evaluate(()=>window.directStats.entry),undefined)
    }
    console.log('Original host left during countdown, reduced roster still waiting')
  }
  const active=transfer?pages.slice(1):pages
  const required=active.length*(active.length-1)/2
  await Promise.all(active.map(p=>p.waitForSelector('#game:visible')))
  for(const p of active){
    assert.deepEqual(await p.evaluate(()=>window.directStats.entry),{links:active.length-1,done:required,total:required})
    await p.waitForFunction(()=>/^0?5:00|^0?4:5\d/.test(document.querySelector('#time').textContent))
    assert.equal(await p.evaluate(()=>window.directStats.turn),0)
  }
  const timing=await Promise.all(active.map(p=>p.evaluate(()=>window.directStats)))
  const spread=k=>Math.round((Math.max(...timing.map(t=>t[k]))-Math.min(...timing.map(t=>t[k])))*10)/10
  assert.ok(timing.every(t=>t.early===0&&t.entryAt>t.loadingAt))
  console.log('Timing',JSON.stringify({entryMs:spread('entryAt'),frameMs:spread('frameAt'),drawMs:spread('drawnAt'),
    videoFrames:timing.map(t=>t.videoFrames),entry:timing.map(t=>Math.round(t.entryAt-timing[0].entryAt))}))
  assert.ok(spread('entryAt')<100,'start synchronization drift')
  assert.deepEqual(launches,[0])
  assert.deepEqual(errors,[])
  console.log('PASS',active.length,'players,',required,'pairs, one launch, direct on the first gameplay frame')
}catch(e){
  for(const p of pages)console.log('State',await p.evaluate(()=>[window.openChannelCount(),window.droppedNegotiations,
    ...['meshCount','waitCount','waitTime','toast'].map(id=>document.getElementById(id)?.textContent)]).catch(()=>null))
  throw e
}finally{
  await finishBrowser({browser,server,stopped,qa,interrupt})
}
