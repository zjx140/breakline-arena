import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {REJOIN_SECONDS} from '../../src/rules.js'

// Launch the unmodified shipped server, including its normal real-time
// simulation and filesystem. No injected game state or synthetic clocks.
await mkdir('.qa',{recursive:true})
const wallets=await mkdtemp(resolve('.qa/lan-restart-'))
const errors=[],pages=[]
let host,stopped,browser,port=0
const all=fn=>Promise.all(pages.map(fn))
const summary={}
const origin=()=>'http://127.0.0.1:'+port
const file=()=>join(wallets,'.rooms',String(port),'room-COLD.json')
async function boot(){
  host=spawn(process.execPath,['server.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:wallets}})
  stopped=once(host,'exit')
  const [line]=await Promise.race([once(host.stdout,'data',{signal:AbortSignal.timeout(10000)}),
    stopped.then(()=>assert.fail('Host failed to start'))])
  const bound=Number(line.toString().match(/127\.0\.0\.1:(\d+)/)[1])
  if(port)assert.equal(bound,port)
  port=bound
}
async function crash(){
  assert.ok(host.kill('SIGKILL'))
  await stopped
  host=null
  await all(p=>p.waitForSelector('#rejoinSeconds:visible'))
}
async function client(name){
  const p=await browser.newPage({viewport:{width:960,height:600}})
  p.on('pageerror',err=>errors.push(err.message))
  p.setDefaultTimeout(14000)
  await p.addInitScript(name=>{
    localStorage.setItem('breakline-v1',JSON.stringify({name,quality:0,muted:true,music:false,
      roundCount:3,lastRoom:'COLD',matchMode:1}))
    const Base=window.WebSocket
    window.joins=[]
    window.attempts=0
    window.WebSocket=class extends Base{
      constructor(...args){
        super(...args)
        window.attempts++
        this.addEventListener('message',e=>{
          const f=JSON.parse(e.data)
          if(f.type==='ready'){
            window.joins.push({id:f.id,code:f.code,resumed:f.resumed,restored:f.restored})
            window.first=null
          }
          if(f.players){
            window.first??=f
            window.latest=f
          }
        })
      }
    }
  },name)
  await p.goto(origin())
  await p.click('#start')
  await p.waitForSelector('#game:visible')
  await p.waitForFunction(()=>window.latest?.roundCount===3)
  pages.push(p)
  return p
}
const shot=(p,name)=>p.screenshot({path:'.qa/host-'+name+'.jpg',quality:91})
const wait=ms=>new Promise(done=>setTimeout(done,ms))
try{
  await boot()
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  const a=await client('落日'),b=await client('破晓'),c=await client('海风')
  const seats=await all(p=>p.evaluate(()=>window.joins[0].id))
  assert.deepEqual(seats,[0,5,1])
  await c.keyboard.press('g')
  await c.waitForFunction(()=>window.latest.players[1].primary===null)
  await b.mouse.down()
  await wait(350)
  await b.mouse.up()
  await b.waitForFunction(()=>window.latest.players[5].ammo[0]<30)
  await wait(620)
  const before=await all(p=>p.evaluate(()=>window.latest.tick))
  await crash()
  const saved=JSON.parse(await readFile(file(),'utf8')).state
  const old=saved.match
  assert.equal(saved.seats.length,3)
  assert.equal(old.players[1].primary,null)
  assert.ok(old.players[5].ammo[0]<30)
  const drop=old.supplies.loot.find(q=>q.source==='drop'&&q.droppedBy===1)
  assert.ok(drop)
  summary.saved={tick:old.tickNumber,time:old.time,score:old.score,drop:drop.id,
    latestTicks:before,ammo:old.players[5].ammo[0]}
  console.log('Killed original host. Last checkpoint',JSON.stringify(summary.saved))
  await shot(a,'lost')
  await wait(2600)
  await boot()
  await all(p=>p.waitForFunction(()=>window.joins.length===2&&window.first&&document.getElementById('overlay').hidden))
  const live=await all(p=>p.evaluate(()=>({
    joined:window.joins[1],first:window.first,attempts:window.attempts,
    balance:JSON.parse(localStorage.getItem('breakline-room-coins-v1'))
  })))
  for(const [i,r] of live.entries()){
    const f=r.first,id=seats[i]
    assert.deepEqual(r.joined,{id,code:'COLD',resumed:true,restored:true})
    assert.equal(f.players[id].seat,old.players[id].seat)
    assert.equal(f.players[id].name,old.players[id].name)
    assert.equal(f.players[id].bot,false)
    assert.equal(f.mapId,old.mapId)
    assert.equal(f.roundCount,3)
    assert.equal(f.round,old.round)
    assert.ok(f.tick>=old.tickNumber&&f.tick<old.tickNumber+180)
    assert.equal(f.players[1].primary,null)
    assert.ok(f.loot.some(q=>q.id===drop.id&&q.droppedBy===1))
    assert.ok(f.players[5].ammo[0]<=old.players[5].ammo[0])
    assert.ok(f.events.every(e=>e.seq>old.eventSeq))
    assert.equal(r.balance.balance,13000)
    assert.deepEqual(r.balance.entries.map(e=>e.kind),['entry','welcome'])
  }
  const first=live.map(r=>r.first).sort((x,y)=>x.tick-y.tick)[0]
  assert.ok(first.tick-old.tickNumber<=2)
  assert.deepEqual(first.score,old.score)
  await all(p=>p.waitForFunction(()=>window.latest.players.filter(q=>!q.bot).length===3))
  await shot(c,'recovered')
  summary.returned=live.map(r=>({seat:r.joined.id,tick:r.first.tick,attempts:r.attempts,balance:r.balance.balance}))
  console.log('Automatic restart recovery',JSON.stringify(summary.returned))
  await a.keyboard.down('KeyD')
  await wait(400)
  await a.keyboard.up('KeyD')
  await c.waitForFunction(t=>window.latest.tick>t+10,first.tick)
  assert.deepEqual(errors,[])
  if(!process.argv.includes('--quick')){
    await crash()
    const start=performance.now()
    console.log('Waiting for real reconnect deadline')
    await all(p=>p.waitForSelector('#lobby:visible',{timeout:REJOIN_SECONDS*1000+9000}))
    const elapsed=performance.now()-start
    assert.ok(elapsed>REJOIN_SECONDS*1000-2200&&elapsed<REJOIN_SECONDS*1000+5000,'timeout '+elapsed)
    await shot(a,'timeout')
    const attempts=await all(p=>p.evaluate(()=>window.attempts))
    await boot()
    await wait(3000)
    await assert.rejects(readFile(file()),e=>e.code==='ENOENT')
    assert.deepEqual(await all(p=>p.evaluate(()=>window.attempts)),attempts)
    for(const p of pages){
      const wallet=await p.evaluate(async()=>{
        const key=JSON.parse(localStorage.getItem('breakline-player-v1'))
        return fetch('/wallet',{headers:{'X-Breakline-Player':key}}).then(r=>r.json())
      })
      assert.equal(wallet.balance,13000)
      assert.equal(wallet.reservation,undefined)
      assert.deepEqual(wallet.entries.map(e=>e.kind),['entry','welcome'])
      assert.ok(await p.isVisible('#lobby'))
    }
    summary.timeoutMs=elapsed
    console.log('No automatic new match or duplicate spending after timeout',Math.round(elapsed),'ms')
  }
  assert.deepEqual(errors,[])
  await writeFile('.qa/host-restart'+(process.argv.includes('--quick')?'-quick':'')+'.json',JSON.stringify(summary,null,2))
}finally{
  await browser?.close()
  if(host){host.kill();await stopped}
}
