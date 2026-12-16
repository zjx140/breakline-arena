import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdir} from 'node:fs/promises'
import {createServer} from 'node:net'
import {fork} from 'node:child_process'
import {chromium} from 'playwright-core'
import {Match,STEP} from '../../src/match.js'
import {tally,outcomeFor,INTERMISSION} from '../../src/rounds.js'

// Drive one real local WebSocket host. Keep the clock still between test
// actions, then let the production tick decide each result and transition.
if(process.argv.includes('--host')){
  const tick=Match.prototype.tick,orders=[]
  process.on('message',command=>orders.push(command))
  Match.prototype.tick=function(){
    if(!orders.length)return
    const {score,advance}=orders.shift()
    if(score){
      this.score=score
      this.time=score.includes(0)?180:STEP
      this.players[0].damage+=120
      tick.call(this)
    }else{
      for(let frame=0;frame<Math.round(advance/STEP);frame++)tick.call(this)
    }
    process.send({round:this.round,roundCount:this.roundCount,intermission:this.intermission,finished:this.finished})
  }
  await import('../../server.mjs')
}else await run()

async function run(){
  await mkdir('.qa',{recursive:true})
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(resolve=>probe.close(resolve))
  const server=fork(new URL(import.meta.url),['--host'],{
    cwd:new URL('../../',import.meta.url),windowsHide:true,env:{...process.env,PORT:String(port)},
    stdio:['ignore','pipe','inherit','ipc']
  })
  const stopped=once(server,'exit')
  const errors=[]
  let browser
  try{
    await Promise.race([once(server.stdout,'data'),stopped.then(()=>assert.fail('Host failed to start'))])
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    const send=async command=>{
      const reply=once(server,'message',{signal:AbortSignal.timeout(10000)})
      server.send(command)
      return (await reply)[0]
    }
    const saved=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-v1')))
    const shot=(p,name)=>p.screenshot({path:'.qa/rounds-'+name+'.jpg',quality:94,animations:'disabled'})
    const click=(p,name)=>p.click('[data-action="'+name+'"]')
    const wide={width:1280,height:800},mobile={width:390,height:844},landscape={width:844,height:390}
    async function join(name,n,viewport=wide){
      const touch=viewport===mobile
      const p=await browser.newPage({viewport,hasTouch:touch,isMobile:touch,reducedMotion:touch?'reduce':'no-preference'})
      p.setDefaultTimeout(15000)
      p.on('pageerror',e=>{console.error(e);errors.push(e.message)})
      p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
      await p.addInitScript(()=>{
        window.cues=0
        const play=AudioBufferSourceNode.prototype.start
        AudioBufferSourceNode.prototype.start=function(...args){
          if(!this.loop&&this.buffer.numberOfChannels===2&&this.buffer.duration<2.5)window.cues++
          return play.apply(this,args)
        }
      })
      await p.goto('http://127.0.0.1:'+port)
      await p.click('#profile')
      await p.fill('#name',name)
      await p.keyboard.press('Enter')
      await p.click('#mode')
      await click(p,'round'+n)
      if(n===10)await shot(p,'settings')
      await click(p,'m1')
      await p.fill('#room','BL202612')
      assert.equal(await p.textContent('#roundChoices [aria-pressed=true]'),String(n))
      if(touch)await shot(p,'settings-mobile')
      await click(p,'confirm')
      assert.equal((await saved(p)).roundCount,n)
      await p.click('#start')
      await p.waitForSelector('#game.series:visible')
      return p
    }
    const a=await join('晓风',10)
    const b=await join('暮雨',2,mobile)
    const waitRound=async(p,n)=>{
      await p.waitForFunction(n=>document.getElementById('roundBreak').hidden&&
        document.getElementById('roundNo').textContent==='第 '+n+' / 10 局',n)
      assert.equal(await p.isVisible('#roundStatus'),true)
    }
    await Promise.all([waitRound(a,1),waitRound(b,1)])
    await shot(a,'hud')
    await shot(b,'hud-mobile')
    const waitBreak=async(p,n,outcome)=>{
      await p.waitForFunction(n=>!document.getElementById('roundBreak').hidden&&
        document.querySelectorAll('#roundBreak .round-chip').length===n,n)
      assert.equal(await p.getAttribute('#roundBreak','data-result'),outcome)
      assert.equal(await p.isVisible('#hud'),false)
      assert.equal((await saved(p)).history.length,0)
    }
    const scores=[[60,0],[0,200],[50,50],[9,0],[450,450],[70,0],[1000,0],[5,0],[0,2000],[0,3400]]
    let c
    for(const [i,score] of scores.entries()){
      const state=await send({score})
      assert.equal(state.round,i+1)
      assert.equal(state.roundCount,10)
      if(i===9){assert.ok(state.finished);break}
      assert.equal(state.intermission,INTERMISSION)
      await Promise.all([waitBreak(a,i+1,outcomeFor(score,0)),waitBreak(b,i+1,outcomeFor(score,1))])
      if(!i){
        await send({advance:2})
        await a.waitForFunction(()=>document.getElementById('roundSeconds').textContent==='3')
        c=await join('迟来的队友',1,{width:800,height:490})
        await waitBreak(c,1,'win')
        assert.equal(await c.textContent('#roundSeconds'),'3')
        // Pausing a network client must not hold the server at the boundary.
        await b.tap('#touchPause')
        await b.waitForSelector('[data-action=resume]')
        await send({advance:INTERMISSION-2})
        await waitRound(c,2)
        assert.equal(await c.textContent('#blueWins'),'1 胜')
        assert.equal(await b.isVisible('[data-action=resume]'),true)
        await b.tap('[data-action=resume]')
        await c.close()
      }else{
        if(i===7){
          await a.waitForTimeout(470)
          await shot(a,'break')
          await shot(b,'break-mobile')
        }
        await send({advance:INTERMISSION})
      }
      await Promise.all([waitRound(a,i+2),waitRound(b,i+2)])
      const totals=tally(scores.slice(0,i+1).map(score=>({score,duration:0})))
      for(const p of [a,b]){
        assert.equal(await p.textContent('#blueWins'),totals.wins[0]+' 胜')
        assert.equal(await p.textContent('#redWins'),totals.wins[1]+' 胜')
      }
      if(i===7){
        await a.keyboard.down('Tab')
        await a.waitForSelector('#scores:visible')
        assert.match(await a.textContent('#board'),/5 胜 · 剩余战力 3600/)
        await a.keyboard.up('Tab')
        await a.waitForSelector('#scores',{state:'hidden'})
        await shot(a,'hud-late')
      }
    }
    for(const [team,p] of [a,b].entries()){
      await p.waitForSelector('#overlay[data-outcome]')
      assert.equal(await p.getAttribute('#overlay','data-outcome'),team?'loss':'win')
      assert.deepEqual(await p.locator('.result-score strong').allTextContents(),['5','3'])
      assert.equal(await p.locator('.round-record .round-chip').count(),10)
      const {history}=await saved(p)
      assert.equal(history.length,1)
      const r=history[0]
      assert.deepEqual([r.wins,r.losses,r.draws],team?[3,5,2]:[5,3,2])
      assert.equal(r.roundCount,10)
      if(!team)assert.equal(r.damage,1200)
      assert.equal(await p.evaluate(()=>window.cues),10,'one cue per completed round')
    }
    await a.waitForTimeout(1450)
    await shot(a,'end')
    await shot(b,'end-mobile')
    await b.setViewportSize(landscape)
    await shot(b,'end-wide-mobile')
    await a.click('.round-record summary')
    assert.equal(await a.locator('.round-record tbody tr').count(),10)
    assert.match(await a.textContent('.round-record tbody tr:last-child'),/3400.*战败/)
    await shot(a,'details')
    await click(a,'home')
    await a.click('[data-page=career]')
    assert.match(await a.textContent('.match-record'),/5 胜 3 负 2 平/)
    await shot(a,'history')
    // A guest starts the rematch in the same room. It should replay ten
    // rounds, without replacing that guest's saved local two-round setting.
    await click(b,'again')
    await waitRound(b,1)
    assert.equal((await saved(b)).roundCount,2)
    assert.equal(await b.textContent('#blueWins'),'0 胜')
    await b.tap('#touchPause')
    await click(b,'home')
    assert.equal((await saved(b)).history.length,1)
    assert.deepEqual(errors,[])
    console.log('Ten-round WebSocket match passed with host, guest, late join, mobile pause, tally, cues, ledger and replay')
  }finally{
    await browser?.close()
    server.kill()
    await stopped
  }
}
