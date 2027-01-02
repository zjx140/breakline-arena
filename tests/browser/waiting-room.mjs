// Real WebSockets and RTC. The optional long run waits out all 180 seconds
// on the actual page, including a change of referee during assembly.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {once} from 'node:events'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {ROOM_WAIT_MS} from '../../src/rules.js'
import {startRun,interruptible,browserOptions,finishBrowser} from '../qa/run.mjs'
import {recordRegistration} from '../wan/receipt.mjs'
import {localServerEnv} from '../../scripts/qa-env.mjs'

const timed=process.argv.includes('--timeout')
const remote=process.argv.find(v=>v.startsWith('--url='))?.slice(6)
if(remote)assert.match(remote,/^https:\/\/[a-z0-9.-]+$/i)
await mkdir('.qa',{recursive:true})
const dir=await mkdtemp(resolve('.qa/assembly-'))
const code=randomBytes(4).toString('hex').toUpperCase()
const errors=[]
let server,stopped,browser,origin=remote
let qa
const interrupt=interruptible(()=>browser?.close())
const display=p=>p.textContent('#waitTime').then(text=>text.split(':').reduce((a,n)=>a*60+Number(n),0))
const roster=(p,count)=>p.waitForFunction(n=>!document.getElementById('waitingRoom').hidden&&
  document.getElementById('waitCount').textContent===n+' / 10',count)
const checkBalance=async p=>{
  const profile=await (await p.request.get(origin+'/api/session')).json()
  assert.equal(profile.wallet.balance,16000)
  assert.equal(profile.wallet.results.length,0)
  assert.equal(profile.wallet.entries.length,1)
}
const inspect=async(p,where)=>{
  const info=await p.evaluate(()=>{
    const q=s=>document.querySelector(s)
    return {width:q('#waitingRoom').clientWidth,content:q('#waitingRoom').scrollWidth,
      time:q('#waitTime').textContent,count:q('#waitCount').textContent,game:q('#game').hidden,
      blue:q('#waitBlue').children.length,red:q('#waitRed').children.length}
  })
  assert.equal(info.width,info.content)
  assert.ok(info.game)
  assert.deepEqual([info.blue,info.red],[5,5])
  await p.screenshot({path:dir+'/'+where+'.png'})
  console.log(where,info.time,info.count)
}
async function client(index,name,width,height){
  interrupt.check()
  const p=await browser.newPage({viewport:{width,height}})
  p.setDefaultTimeout(25000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('websocket',ws=>ws.on('framereceived',({payload})=>{
    const m=JSON.parse(payload)
    if(m.type==='welcome'&&!p.deadline)p.deadline=Date.now()+m.waitMs
  }))
  const username=qa?qa.login(index):'pre'+index+code
  const register=await p.request.post(origin+'/api/register',{headers:{Origin:origin},
    data:{username,nickname:name,password:randomBytes(24).toString('hex')}})
  assert.equal(register.status(),200)
  if(qa)await recordRegistration(register,origin,username,name,qa.receipt(index))
  await p.addInitScript(({code,index})=>localStorage.setItem('breakline-v1',JSON.stringify({
    music:false,muted:true,quality:0,matchMode:1,lastRoom:code,listed:true,
    mapId:index?'harbor':'canyon',roundCount:index?2:1
  })),{code,index})
  await p.goto(origin)
  await p.waitForSelector('#profile[data-auth=in]')
  return p
}
try{
  if(!origin){
    server=spawn(process.execPath,[process.argv.includes('--cluster')?'tests/cloud-host.mjs':'server.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
      env:{...localServerEnv(process.argv.includes('--cluster')),PORT:'0',BREAKLINE_HOST:'127.0.0.1',
        BREAKLINE_DATA_DIR:dir,BREAKLINE_ORIGIN:''}})
    stopped=once(server,'exit')
    const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)})
    origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  }
  console.log('Waiting room QA',dir)
  qa=startRun(remote||(process.argv.includes('--cluster')&&origin),code,['蓝锋先锋','赤焰一号','晴空'])
  browser=await chromium.launch({...browserOptions(),channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  const host=await client(0,'蓝锋先锋',1280,800)
  const guest=await client(1,'赤焰一号',390,844)
  const late=await client(2,'晴空',840,460)
  await host.click('#start')
  await roster(host,1)
  assert.ok(await display(host)>=176)
  await inspect(host,'host')
  await host.waitForTimeout(timed?24000:2200)
  await guest.click('#start')
  await Promise.all([host,guest].map(p=>roster(p,2)))
  await inspect(guest,'guest')
  assert.equal(await guest.textContent('#waitMap'),'赤岩峡谷')
  assert.ok(Math.abs(await display(host)-await display(guest))<=1)
  assert.ok(await guest.isHidden('#startRoom'))
  await guest.evaluate(()=>document.getElementById('startRoom').click())
  await host.waitForTimeout(500)
  assert.ok(await host.isHidden('#game'))
  await guest.click('#leaveRoom')
  await roster(host,1)
  await checkBalance(guest)
  await guest.waitForSelector('#lobby:visible')
  await guest.click('#start')
  await roster(guest,2)
  if(timed)await host.waitForTimeout(42000)
  await inspect(host,'duo')
  const remaining=await display(host)
  await host.click('#leaveRoom')
  await host.waitForSelector('#lobby:visible')
  await checkBalance(host)
  await guest.waitForSelector('#startRoom:visible')
  await roster(guest,1)
  assert.ok(await display(guest)<=remaining+1)
  await inspect(guest,'successor')
  for(const [width,height] of [[320,568],[568,320],[844,390],[390,844]]){
    await guest.setViewportSize({width,height})
    await inspect(guest,'host-'+width)
    assert.ok(await guest.evaluate(()=>{
      const start=document.querySelector('#startRoom').getBoundingClientRect()
      const leave=document.querySelector('#leaveRoom').getBoundingClientRect()
      return start.bottom<=innerHeight&&start.right<=innerWidth&&leave.top>=0&&leave.right<=innerWidth
    }),'waiting controls fit '+width+'x'+height)
  }
  await late.click('#start')
  await Promise.all([guest,late].map(p=>roster(p,2)))
  assert.ok(await late.isHidden('#startRoom'))
  assert.ok(Math.abs(await display(guest)-await display(late))<=1)
  assert.ok(await display(late)<=remaining+1)
  await inspect(late,'after-transfer')
  if(timed){
    await guest.waitForTimeout(Math.max(0,host.deadline-Date.now()-4500))
    await inspect(guest,'last-seconds')
    await checkBalance(guest)
    await checkBalance(late)
  }else await guest.click('#startRoom')
  await Promise.all([guest,late].map(p=>p.waitForSelector('#game:visible')))
  const elapsed=Date.now()-host.deadline+ROOM_WAIT_MS
  if(timed)assert.ok(elapsed>ROOM_WAIT_MS-1000&&elapsed<ROOM_WAIT_MS+10000,'Started after '+elapsed+' ms')
  for(const p of [guest,late]){
    assert.ok(await p.isHidden('#waitingRoom'))
    assert.equal(await p.getAttribute('#game','data-map'),'canyon')
    await p.waitForFunction(()=>/^0?5:00|^0?4:5\d/.test(document.getElementById('time').textContent))
    await checkBalance(p)
  }
  console.log('Game opened after',elapsed,'ms with 5 minutes intact')
  await host.click('#browse')
  await host.waitForSelector('[data-room="'+code+'"] .full')
  assert.equal(await host.textContent('[data-room="'+code+'"] .full'),'已开局')
  await host.fill('#socialInput',code)
  await host.click('#socialForm button')
  await host.waitForFunction(()=>document.getElementById('toast').textContent.includes('已开始'))
  assert.ok(await host.isHidden('#game'))
  await checkBalance(host)
  assert.deepEqual(errors,[])
  console.log('PASS shared deadline, host succession, no early charge, role control and late join rejection')
}finally{
  await finishBrowser({browser,server,stopped,qa,interrupt})
}
