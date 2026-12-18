import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {Match,STEP} from '../../src/match.js'
import {INTERMISSION} from '../../src/rounds.js'

if(process.argv.includes('--host')){
  const advance=Match.prototype.tick,orders=[]
  process.on('message',o=>orders.push(o))
  Match.prototype.tick=function(){
    if(!orders.length)return
    const order=orders[0],a=this.players[0]
    if(order.shot&&!this.inputs[0]?.press)return
    orders.shift()
    if(order.prepare){
      Object.assign(a,{hp:61,armor:17,damage:127,kills:2,streak:2,shield:0,press:9})
      a.ammo[0]=19
      const i=this.loot.findIndex(d=>d.weapon==='flash')
      assert.ok(i>=0)
      this.loot.splice(i,1)
      a.ammo[5]=1
      a.inventoryVersion++
    }
    if(order.death!==undefined){
      const q=this.players[order.death]
      Object.assign(q,{hp:0,armor:0,spawnIn:3,fall:null,shield:0})
    }
    if(order.end){this.score=order.end;this.time=STEP}
    for(let n=0;n<(order.ticks??1);n++)advance.call(this,STEP)
    process.send({tick:this.tickNumber,round:this.round,life:a.life,ammo:a.ammo[0],score:this.score})
  }
  await import('../../server.mjs')
}else await run()

function instrument(){
  if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({
    name:window.testName,quality:0,muted:true,music:false,matchMode:1,lastRoom:'HOLD',roundCount:2
  }))
  window.joins=[]
  const Base=window.WebSocket
  window.WebSocket=class extends Base{
    constructor(...args){
      super(...args)
      window.lastSocket=this
      this.addEventListener('message',event=>{
        const m=JSON.parse(event.data)
        if(m.type==='ready'){
          window.joins.push({id:m.id,code:m.code,resumed:m.resumed})
          window.firstFrame=null
          window.seat=m.id
        }else if(m.players){
          window.received=m
          window.firstFrame??=m
        }
      })
    }
  }
}

async function run(){
  await mkdir('.qa',{recursive:true})
  const wallets=await mkdtemp(resolve('.qa/rejoin-pages-'))
  const server=fork(new URL(import.meta.url),['--host'],{
    windowsHide:true,stdio:['ignore','pipe','inherit','ipc'],
    env:{...process.env,PORT:'0',BREAKLINE_WALLET_DIR:wallets}})
  const stopped=once(server,'exit'),errors=[],passed=[]
  const check=text=>{passed.push(text);console.log(text)}
  async function command(order){
    const reply=once(server,'message',{signal:AbortSignal.timeout(12000)})
    server.send(order)
    return (await reply)[0]
  }
  let browser
  try{
    const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(12000)})
    const origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    async function enter(page){
      await page.click('#start')
      await page.waitForSelector('#game:visible')
      await page.waitForFunction(()=>window.received&&window.firstFrame&&!document.querySelector('#blue').hidden)
    }
    async function open(name,context){
      context??=await browser.newContext({viewport:{width:1000,height:650}})
      const p=await context.newPage()
      p.setDefaultTimeout(12000)
      p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)})
      await p.addInitScript({content:'window.testName='+JSON.stringify(name)+';('+instrument.toString()+')()'})
      await p.goto(origin)
      await enter(p)
      return p
    }
    const read=(p,id)=>p.evaluate(i=>window.received.players[i],id)
    const ledger=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-room-coins-v1')))
    const snap=(p,tag)=>p.screenshot({path:'.qa/rejoin-'+tag+'.jpg',quality:90})
    const updated=(p,n)=>p.waitForFunction(t=>window.received?.tick>=t,n)
    const held=async(p,id)=>{
      try{await p.waitForFunction(i=>window.received.players[i].takeover>0,id)}
      catch(error){
        const info=await Promise.all(browser.contexts().flatMap(ctx=>ctx.pages().map(page=>page.evaluate(i=>({
          seat:window.seat,ready:window.lastSocket?.readyState,joins:window.joins,frame:window.received?.frame,
          target:window.received?.players[i]?.takeover,waiting:document.getElementById('rejoinSeconds')?.textContent
        }),id))))
        console.error('Missing hold',id,JSON.stringify(info))
        throw error
      }
    }
    const disconnect=async p=>{
      await p.context().setOffline(true)
      await p.evaluate(()=>window.lastSocket.close())
      await p.waitForSelector('#rejoinSeconds:visible')
    }
    const reconnect=async p=>{
      const n=await p.evaluate(()=>window.joins.length)
      await p.context().setOffline(false)
      await p.waitForFunction(count=>window.joins.length>count&&window.joins.at(-1).resumed&&window.firstFrame&&document.getElementById('overlay').hidden,n)
      await p.waitForSelector('#game:visible')
    }
    const a=await open('北辰')
    let b=await open('白露')
    const c=await open('长风')
    assert.deepEqual(await Promise.all([a,b,c].map(p=>p.evaluate(()=>window.seat))),[0,5,1])
    const setup=await command({prepare:true})
    await updated(c,setup.tick)
    const initial=await read(c,0)
    const startBook=await ledger(a)
    await disconnect(a)
    await held(c,0)
    await a.waitForFunction(()=>Number(document.getElementById('rejoinSeconds').textContent)<60)
    await snap(a,'waiting')
    await c.keyboard.down('Tab')
    await c.waitForSelector('#board .stand-in')
    assert.match(await c.textContent('#board'),/北辰AI 暂代/)
    await snap(c,'standin')
    await c.keyboard.up('Tab')
    const stepped=await command({ticks:35})
    await updated(c,stepped.tick)
    const ai=await read(c,0)
    assert.ok(ai.bot&&ai.takeover>0&&ai.takeover<=60)
    assert.ok(Math.hypot(ai.x-initial.x,ai.z-initial.z)>.1)
    assert.deepEqual([ai.id,ai.name,ai.life,ai.seat,ai.hp,ai.armor,ai.ammo[5]],[0,'北辰',initial.life,initial.seat,61,17,1])
    await reconnect(a)
    const current=await a.evaluate(()=>window.firstFrame.players[0])
    for(const field of ['id','team','seat','life','hp','armor','ammo','damage','kills','x','y','z','yaw','pitch'])
      assert.deepEqual(current[field],ai[field],field)
    assert.ok(!current.bot&&!current.takeover)
    assert.deepEqual(await ledger(a),startBook)
    await a.waitForFunction(()=>document.querySelector('#hp').textContent==='61'&&document.querySelector('#armor').textContent==='17')
    await snap(a,'returned')
    check('The original host browser rejoined the same live body, score, wallet and flash charge.')
    await a.evaluate(()=>{
      const canvas=document.getElementById('world')
      canvas.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1}))
      canvas.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0}))
    })
    const fired=await command({shot:true})
    assert.equal(fired.ammo,current.ammo[0]-1)
    await updated(c,fired.tick)
    check('The very first trigger after recovery fired once, despite a high pre-drop input sequence.')
    await a.reload()
    await a.waitForSelector('#lobby:visible')
    await held(c,0)
    await a.waitForSelector('#start[data-returning]')
    assert.match(await a.textContent('#start'),/返回对局.*免费返回/)
    await snap(a,'lobby')
    await enter(a)
    assert.deepEqual(await a.evaluate(()=>window.joins[0]),{id:0,code:'HOLD',resumed:true})
    assert.equal((await read(a,0)).ammo[0],fired.ammo)
    const context=b.context(),seat=(await read(c,5)).seat
    await b.close()
    await held(c,5)
    b=await open('白露',context)
    assert.equal(await b.evaluate(()=>window.joins[0].resumed),true)
    assert.equal((await read(b,5)).seat,seat)
    assert.equal((await ledger(b)).balance,13000)
    check('Refresh and tab closure returned each original user to their reserved team.')
    // Death-shop holds must never keep a disconnected actor dead.
    const death=await command({death:1})
    await updated(c,death.tick)
    const dead=await read(c,1)
    await c.keyboard.press('b')
    await c.waitForSelector('.sale')
    await a.waitForFunction(()=>window.received.players[1].shopping)
    await disconnect(c)
    await held(a,1)
    assert.equal((await read(a,1)).shopping,false)
    const revive=await command({ticks:182})
    await updated(a,revive.tick)
    assert.equal((await read(a,1)).life,dead.life+1)
    await reconnect(c)
    assert.equal((await read(c,1)).life,dead.life+1)
    assert.equal((await ledger(c)).balance,13000)
    check('A dropped player in the respawn shop did not block revival or pay again.')
    // AI participates on the exact same account when a round ends.
    await disconnect(a)
    await held(c,0)
    await command({end:[2800,2400]})
    await c.waitForSelector('#roundBreak:visible')
    await command({ticks:Math.round(INTERMISSION/STEP)})
    await c.waitForFunction(()=>window.received.round===2)
    await reconnect(a)
    await a.waitForFunction(()=>document.querySelector('#roundNo').textContent.includes('2 / 2'))
    assert.equal((await read(a,0)).seat,initial.seat)
    assert.equal((await read(a,0)).damage,127)
    const wallet=await ledger(a)
    assert.equal(wallet.balance,14200)
    assert.deepEqual(wallet.entries.map(e=>e.kind),['income','entry','welcome'])
    assert.equal(wallet.entries[0].amount,1200)
    check('A live round ended during the hold. The one team payout and one entry were preserved in round two.')
    await a.keyboard.press('p')
    await a.click('[data-action=home]')
    await a.waitForSelector('#lobby:visible')
    await c.waitForFunction(seat=>window.received.players[0].seat>seat&&window.received.players[0].bot,initial.seat)
    assert.ok(!(await read(c,0)).takeover)
    check('Explicit exit freed the original seat immediately.')
    await disconnect(b)
    await held(c,5)
    await command({end:[2400,2500]})
    await c.waitForSelector('#moneyReport')
    await b.context().setOffline(false)
    await b.waitForSelector('#lobby:visible')
    await b.waitForFunction(()=>JSON.parse(localStorage.getItem('breakline-room-coins-v1')).balance===15000)
    const saved=await ledger(b)
    assert.deepEqual(saved.entries.map(e=>e.kind),['income','income','entry','welcome'])
    assert.equal((await b.evaluate(()=>window.joins.length)),1)
    assert.equal((await ledger(c)).balance,15300)
    check('The match ended while offline. Reconciliation returned the final balance without starting or buying into another match.')
    assert.deepEqual(errors,[])
  }finally{
    await browser?.close()
    server.kill()
    await stopped
    await writeFile('.qa/rejoin-checks.json',JSON.stringify({passed,errors},null,2))
  }
}
