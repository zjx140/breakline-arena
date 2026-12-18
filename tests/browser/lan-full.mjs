import {chromium} from 'playwright-core'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join as pathFor,resolve} from 'node:path'
import {walletId} from '../../src/room-wallet.js'
import assert from 'node:assert/strict'
import {TEAM_POINTS} from '../../src/rules.js'
import {STARTING_GOLD,quote} from '../../src/economy.js'

// Optional real-time soak. No simulation fixtures, shortened timer or
// client hooks into game state. Hash whole WebSocket broadcasts on receipt.
await mkdir('.qa',{recursive:true})
const walletDir=await mkdtemp(resolve('.qa/live-accounts-'))
const probe=createServer()
probe.listen(0,'127.0.0.1')
await once(probe,'listening')
const {port}=probe.address()
await new Promise(resolve=>probe.close(resolve))
const server=spawn(process.execPath,['server.mjs'],{windowsHide:true,env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:walletDir}})
const stopped=once(server,'exit')
const errors=[],clients=[]
let browser
try{
  await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host failed to start'))])
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  async function join(name,delay){
    const page=await browser.newPage({viewport:{width:800,height:500}})
    const client={page,name,frames:new Map(),counts:{},positions:new Set(),lives:new Set(),delay}
    clients.push(client)
    page.setDefaultTimeout(20000)
    page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
    page.on('console',m=>{if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text())})
    page.on('websocket',socket=>socket.on('framereceived',({payload})=>{
      const frame=JSON.parse(payload)
      if(frame.type==='ready'){client.id=frame.id;return}
      if(!frame.players)return
      client.first??=frame.frame
      if(client.frames.has(frame.frame))errors.push('Duplicate frame '+frame.frame)
      client.frames.set(frame.frame,createHash('sha256').update(payload).digest('hex'))
      client.last=frame
      const me=frame.players[client.id]
      client.positions.add([me.x,me.y,me.z].join('/'))
      client.lives.add(me.life)
      for(const e of frame.events){
        const key=e.type==='shot'&&e.weapon==='orb'?'orb':e.type
        client.counts[key]=(client.counts[key]||0)+1
      }
      if(!client.id&&frame.frame%900===0)console.log('Frame',frame.frame,frame.score,'remaining',Math.ceil(frame.time),'s')
    }))
    await page.addInitScript(delay=>{
      if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true}))
      if(!delay)return
      // Inject an ordered, variable one-way delay into one client's
      // delivery path. Raw packets still travel over the real loopback WS.
      const Base=WebSocket
      window.WebSocket=class extends Base{
        set onmessage(cb){
          if(!cb){super.onmessage=null;this.consumer=null;return}
          this.consumer=cb
          let deadline=0,count=0
          super.onmessage=e=>{
            const now=performance.now()
            deadline=Math.max(deadline+1,now+delay+(++count%5)*7)
            setTimeout(()=>{if(this.consumer===cb)cb.call(this,e)},deadline-now)
          }
        }
        get onmessage(){return this.consumer}
      }
    },delay)
    await page.goto('http://127.0.0.1:'+port)
    await page.click('#profile')
    await page.fill('#name',name)
    await page.keyboard.press('Enter')
    await page.click('#mode')
    await page.click('[data-action=m1]')
    await page.fill('#room','LIVE60')
    await page.click('[data-action=confirm]')
    await page.click('#start')
    await page.waitForSelector('#game:visible')
    await page.waitForSelector('#blue:not(:empty)')
    return page
  }
  const a=await join('同行',0),b=await join('对岸',55),c=await join('回声',0)
  assert.deepEqual(clients.map(p=>p.id),[0,5,1])
  await Promise.all([a,b,c].map(async(p,i)=>{
    await p.keyboard.down(i===2?'KeyD':'KeyA')
    await p.keyboard.press('Space')
    if(i===1)await p.keyboard.press('4')
    await p.waitForTimeout(550)
    await p.keyboard.up(i===2?'KeyD':'KeyA')
    await p.mouse.down()
    await p.waitForTimeout(850)
    await p.mouse.up()
    await p.keyboard.down('w')
    await p.waitForTimeout(1150)
    await p.keyboard.up('w')
    await p.screenshot({path:'.qa/live-room-'+i+'.jpg',quality:90})
  }))
  await c.keyboard.press('p')
  await c.waitForSelector('[data-action=resume]')
  await c.waitForTimeout(1400)
  await c.click('[data-action=resume]')
  console.log('Live game started, players',clients.map(p=>[p.id,p.first,p.delay]))
  await Promise.all(clients.map(async client=>{
    const p=client.page
    await p.waitForSelector('#overlay[data-outcome]',{timeout:360000})
    const {score,players,rounds,finished}=client.last
    assert.equal(finished,true)
    assert.equal(rounds.length,1)
    const me=players[client.id]
    const diff=score[me.team]-score[1-me.team]
    assert.equal(await p.getAttribute('#overlay','data-outcome'),diff>0?'win':diff<0?'loss':'draw')
    const history=await p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-v1')).history)
    assert.equal(history.length,1)
    for(const k of ['kills','damage','deaths','bestStreak','bonusPoints'])assert.equal(history[0][k],me[k])
    const earned=TEAM_POINTS-score[1-me.team],spent=quote({}).total
    const wallet=await p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-room-coins-v1')))
    assert.equal(me.earned,earned)
    assert.equal(history[0].money.earned,earned)
    assert.equal(history[0].money.spent,spent)
    assert.equal(wallet.balance,STARTING_GOLD+earned-spent)
    const key=await p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-player-v1')))
    const stored=JSON.parse(await readFile(pathFor(walletDir,walletId(key)+'.json'),'utf8'))
    assert.deepEqual(stored,wallet)
    assert.equal(stored.entries[0].amount,earned)
    assert.equal(stored.entries[0].receipt.opening,STARTING_GOLD)
    assert.equal(stored.entries[0].receipt.balance,stored.balance)
    assert.deepEqual(wallet.entries.map(e=>e.kind),['income','entry','welcome'])
    assert.ok(players.filter(q=>q.team===me.team).every(q=>q.earned===earned))
    console.log('Verified payout',client.id,{earned,spent,balance:wallet.balance})
    assert.ok(client.positions.size>2)
    await p.screenshot({path:'.qa/live-end-'+client.id+'.jpg',quality:92,animations:'disabled'})
    await p.click('[data-action=home]')
    assert.equal(await p.textContent('#coins'),stored.balance.toLocaleString('zh-CN'))
    await p.reload()
    await p.waitForSelector('#wallet:visible')
    assert.equal(await p.textContent('#modeTitle'),'局域网对战')
    assert.equal(await p.textContent('#coins'),stored.balance.toLocaleString('zh-CN'))
  }))
  const from=Math.max(...clients.map(c=>c.first))+1,end=clients[0].last.frame
  let aligned=0
  for(let n=from;n<=end;n++){
    const all=clients.map(c=>c.frames.get(n))
    if(!all.every(Boolean))continue
    assert.equal(new Set(all).size,1,'frame '+n+' differs')
    aligned++
  }
  const ratio=aligned/(end-from+1)
  assert.ok(ratio>.98,'too many missing frames '+ratio)
  for(const c of clients){
    assert.deepEqual(c.last,clients[0].last)
    assert.ok(c.counts.shot>10&&c.counts.hit>10)
    assert.ok(c.counts.orb>=1)
    console.log(c.name,c.frames.size,'frames',c.positions.size,'positions',c.lives.size,'lives',c.counts)
  }
  assert.deepEqual(errors,[])
  const details={aligned,ratio,from,end,score:clients[0].last.score,rounds:clients[0].last.rounds,
    clients:clients.map(c=>({id:c.id,frames:c.frames.size,lives:c.lives.size,delay:c.delay}))}
  await writeFile('.qa/lan-match.json',JSON.stringify(details,null,2))
  console.log('Real-time LAN match passed',details)
}finally{
  await browser?.close()
  server.kill()
  await stopped
}
