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

const timed=process.argv.includes('--timeout')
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
async function client(i){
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
  const resp=await p.request.post(origin+'/api/register',{headers:{Origin:origin},
    data:{username:'gate'+i+suffix,nickname:name(i),password:randomBytes(24).toString('hex')}})
  assert.equal(resp.status(),200)
  await p.addInitScript(observeChannels)
  await p.addInitScript(({code,other})=>{
    localStorage.setItem('breakline-v1',JSON.stringify({matchMode:1,listed:false,lastRoom:code,quality:0,muted:true,music:false}))
    window.blockPair=!!other
    window.droppedNegotiations=0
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
  },{code,other:i>=count-2?name(i===count-1?count-2:count-1):''})
  await p.goto(origin,{waitUntil:'domcontentloaded'})
  await p.waitForSelector('#profile[data-auth=in]')
  await p.click('#start')
  await p.waitForSelector('#waitingRoom:visible')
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
    assert.ok(await p.isDisabled('#startRoom'))
    assert.equal(await p.evaluate(()=>window.directStats.entry),undefined)
    assert.equal(await p.evaluate(()=>window.openChannelCount()),count-(i>=count-2?2:1))
    assert.ok(await p.isVisible('#meshProgress'))
  }
  assert.deepEqual(launches,[])
}
try{
  if(!origin){
    server=spawn(process.execPath,[process.argv.includes('--cluster')?'tests/cloud-host.mjs':'server.mjs'],{
      windowsHide:true,stdio:['ignore','pipe','inherit'],env:{...process.env,PORT:'0',BREAKLINE_HOST:'127.0.0.1',
        BREAKLINE_DATA_DIR:dir,BREAKLINE_ORIGIN:'',BREAKLINE_TLS_KEY:'',BREAKLINE_TLS_CERT:''}})
    stopped=once(server,'exit')
    const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)})
    origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  }
  console.log('Mesh gate QA',dir)
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  const host=await client(0)
  for(let i=1;i<count;i++)await client(i)
  await assertBlocked()
  assert.ok((await Promise.all(pages.map(p=>p.evaluate(()=>window.droppedNegotiations)))).some(n=>n>0))
  await host.evaluate(()=>document.getElementById('startRoom').onclick())
  await host.waitForTimeout(1300)
  await assertBlocked()
  console.log('Blocked including forced host click:',await host.textContent('#meshCount'))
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
  if(!timed&&count<10){
    await host.waitForSelector('#startRoom:enabled')
    assert.equal(await host.evaluate(()=>document.querySelector('#meshProgress').value),total)
    await host.screenshot({path:dir+'/connected.png'})
    await host.click('#startRoom')
  }
  await Promise.all(pages.map(p=>p.waitForSelector('#game:visible')))
  for(const p of pages){
    assert.deepEqual(await p.evaluate(()=>window.directStats.entry),{links:count-1,done:total,total})
    await p.waitForFunction(()=>/^0?5:00|^0?4:5\d/.test(document.querySelector('#time').textContent))
    assert.equal(await p.evaluate(()=>window.directStats.turn),0)
  }
  assert.deepEqual(launches,[0])
  assert.deepEqual(errors,[])
  console.log('PASS',count,'players,',total,'pairs, one launch, direct on the first gameplay frame')
}catch(e){
  for(const p of pages)console.log('State',await p.evaluate(()=>[window.openChannelCount(),window.droppedNegotiations,
    ...['meshCount','waitCount','waitTime','toast'].map(id=>document.getElementById(id)?.textContent)]).catch(()=>null))
  throw e
}finally{
  await browser?.close()
  if(server){server.kill();await stopped}
}
