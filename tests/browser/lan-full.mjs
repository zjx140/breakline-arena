import {chromium} from 'playwright-core'
import {build} from 'esbuild'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {TEAM_POINTS} from '../../src/rules.js'
import {STARTING_GOLD,quote} from '../../src/economy.js'

// Optional real-time soak. No simulation fixtures, shortened timer or
// client hooks into game state. Compare the referee’s outgoing RTC data with both receiving channels.
await mkdir('.qa',{recursive:true})
const walletDir=await mkdtemp(resolve('.qa/live-accounts-'))
let port=0
const server=spawn(process.execPath,['tests/signal-host.mjs'],{windowsHide:true,env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:walletDir}})
const stopped=once(server,'exit')
const errors=[],clients=[]
const decoder=(await build({entryPoints:['src/peer-codec.js'],format:'iife',globalName:'testWire',
  write:false,bundle:true,target:'es2020'})).outputFiles[0].text
let browser
try{
  const [intro]=await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host failed to start'))])
  port=Number(intro.toString().match(/127\.0\.0\.1:(\d+)/)[1])
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  async function join(name,delay){
    const page=await browser.newPage({viewport:{width:800,height:500}})
    const client={page,name,frames:new Map(),counts:{},positions:new Set(),lives:new Set(),delay}
    clients.push(client)
    await page.addInitScript({content:decoder+'\nwindow.testWire=testWire;'})
    page.setDefaultTimeout(20000)
    page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
    page.on('console',m=>{
      if(m.text().includes('WebRTC initialization'))console.error(m.text())
      if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text())
    })
    await page.exposeFunction('sampleRTC',(payload,key)=>{
      const frame=JSON.parse(payload)
      if(!frame.players||frame.handover.waitMs!==undefined)return
      client.id??=frame.handover.members.find(row=>row[0]===key)[1]
      client.first??=frame.frame
      const hash=createHash('sha256').update(payload).digest('hex')
      if(client.frames.has(frame.frame)){
        if(client.frames.get(frame.frame)!==hash&&frame.frame>client.first+2&&frame.traces===undefined)
          errors.push('Different outgoing copies '+frame.frame)
        return
      }
      client.frames.set(frame.frame,hash)
      client.last=frame
      const me=frame.players[client.id]
      client.positions.add([me.x,me.y,me.z].join('/'))
      client.lives.add(me.life)
      for(const e of frame.events){
        const key=e.type==='shot'&&e.weapon==='orb'?'orb':e.type
        client.counts[key]=(client.counts[key]||0)+1
      }
      if(!client.id&&frame.frame%900===0)console.log('Frame',frame.frame,frame.score,'remaining',Math.ceil(frame.time),'s')
    })
    await page.addInitScript(({delay,first})=>{
      if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true}))
      let route
      const WS=WebSocket
      window.WebSocket=class extends WS{
        constructor(...params){
          super(...params)
          this.addEventListener('message',event=>{
            const msg=JSON.parse(event.data)
            if(msg.type==='welcome')route=msg.id
            if(msg.players||msg.events||msg.score)throw Error('Game data on the signalling socket')
          })
        }
      }
      const open=RTCPeerConnection.prototype.createDataChannel
      RTCPeerConnection.prototype.createDataChannel=function(...args){
        const c=open.apply(this,args)
        const rx=new window.testWire.FrameDecoder()
        let due=0,n=0
        function collect(chunk){
          const frame=rx.receive(chunk)?.value
          if(frame?.handover)window.sampleRTC(JSON.stringify(frame),route)
        }
        if(first){
          const send=c.send.bind(c)
          c.send=raw=>{collect(raw);send(raw)}
        }else c.addEventListener('message',e=>{if(e.isTrusted)collect(e.data)})
        if(delay){
          const pending=[]
          const flush=()=>{
            while(pending.length){
              const wait=pending[0].due-performance.now()
              if(wait>0){setTimeout(flush,wait);return}
              c.dispatchEvent(pending.shift().copy)
            }
          }
          for(const kind of ['message','close'])c.addEventListener(kind,e=>{
            if(!e.isTrusted)return
            e.stopImmediatePropagation()
            const now=performance.now()
            due=Math.max(due+.1,now+delay+(++n%5)*7)
            const copy=kind==='message'?new MessageEvent(kind,{data:e.data}):new Event(kind)
            pending.push({copy,due})
            if(pending.length===1)flush()
          })
        }
        return c
      }
    },{delay,first:clients.length===1})
    await page.goto('http://127.0.0.1:'+port)
    await page.click('#profile')
    await page.fill('#name',name)
    await page.keyboard.press('Enter')
    await page.click('#mode')
    await page.click('[data-action=m1]')
    await page.fill('#room','LIVE60')
    await page.click('[data-action=confirm]')
    await page.click('#start')
    await page.waitForSelector('#waitingRoom:visible')
    return page
  }
  const a=await join('同行',0),b=await join('对岸',55),c=await join('回声',0)
  await a.click('#startRoom')
  await Promise.all([a,b,c].map(p=>p.waitForSelector('#blue:not(:empty)')))
  for(let n=0;n<50&&clients.some(c=>c.id===undefined);n++)await a.waitForTimeout(50)
  assert.deepEqual(clients.map(p=>p.id),[0,5,1])
  assert.ok((await Promise.all([a,b,c].map(p=>p.evaluate(()=>localStorage.getItem('breakline-room-coins-v1'))))).every(r=>!r))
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
    const stored=wallet
    assert.deepEqual(await readdir(walletDir),[])
    assert.equal(stored.results.length,1)
    assert.equal(stored.results[0].total.players.length,10)
    assert.deepEqual(stored.results[0].rounds[0].score,score)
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
