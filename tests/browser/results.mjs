import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {Match} from '../../src/match.js'
import {TEAM_POINTS} from '../../src/rules.js'

const room=new Match(1,'harbor',undefined,()=>.05)
const blue=room.join({name:'逐风'}),red=room.join({name:'夜航'})
const opening=JSON.stringify(room.snapshot())
const titles={win:'胜利',loss:'战败',draw:'平局'}
const portrait={width:390,height:844},landscape={width:844,height:390}
const desktop={width:1440,height:900}
function standings(tied){
  // Damage, eliminations, deaths, criticals, best streak and team bonus.
  const left=[[803,7,3,3,5,48],[722,6,4,2,4,25],[580,5,4,2,3,10],[464,4,5,1,2,0],[318,3,5,1,2,0]]
  const right=tied?
    [[796,7,5,2,5,48],[720,6,4,1,4,25],[595,5,6,2,3,10],[451,4,5,0,2,0],[325,3,5,1,2,0]]:
    [[711,6,5,3,4,25],[606,5,4,2,3,10],[489,4,6,2,3,10],[387,3,5,1,2,0],[314,3,5,0,2,0]]
  const frame=JSON.parse(opening)
  frame.finished=true
  frame.time=0
  frame.score=[TEAM_POINTS,TEAM_POINTS]
  const stats=[...left,...right]
  frame.players.forEach((p,i)=>{
    const [damage,kills,deaths,critical,bestStreak,bonusPoints]=stats[i]
    Object.assign(p,{damage,kills,deaths:deaths+Number(tied&&i<4),critical,bestStreak,bonusPoints,shield:0})
    frame.score[1-p.team]-=damage+bonusPoints
  })
  return frame
}
const final=standings(false),tie=standings(true)
assert.ok(final.score[0]>final.score[1])
assert.equal(tie.score[0],tie.score[1])

// Observe the game's real Web Audio output with a silent analyser branch.
function monitor(volume){
  localStorage.setItem('breakline-v1',JSON.stringify({music:false,volume,quality:1}))
  window.cues=[]
  const connect=AudioBufferSourceNode.prototype.connect
  const start=AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.connect=function(node,...args){
    if(node instanceof GainNode)this.fader=node
    return connect.call(this,node,...args)
  }
  AudioBufferSourceNode.prototype.start=function(...args){
    const b=this.buffer
    if(b.duration>=.6||b.numberOfChannels===2){
      const data=b.getChannelData(0)
      let fingerprint=0
      for(let i=0;i<data.length;i+=17)fingerprint=(Math.imul(fingerprint,31)+Math.round(data[i]*100000))|0
      const cue={fingerprint,duration:b.duration,channels:b.numberOfChannels,loop:this.loop,
        gain:this.fader?.gain.value,peak:0,ended:false}
      window.cues.push(cue)
      const meter=this.context.createAnalyser()
      meter.fftSize=1024
      this.fader?.connect(meter)
      const samples=new Float32Array(meter.fftSize)
      const timer=setInterval(()=>{
        meter.getFloatTimeDomainData(samples)
        cue.peak=Math.max(cue.peak,...samples)
      },20)
      this.addEventListener('ended',()=>{clearInterval(timer);cue.ended=true})
    }
    return start.apply(this,args)
  }
}

await mkdir('.qa',{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const errors=[]
async function run(mobile){
  const volume=mobile?20:60
  const p=await browser.newPage({viewport:mobile?portrait:desktop,hasTouch:mobile,isMobile:mobile,
    deviceScaleFactor:mobile?2:1,reducedMotion:'no-preference'})
  p.setDefaultTimeout(15000)
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text())}})
  await p.addInitScript(monitor,volume)
  let peer,seat,rounds=0
  await p.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await p.routeWebSocket('ws://127.0.0.1/play',socket=>{
    socket.onMessage(raw=>{
      if(JSON.parse(raw).type!=='join')return
      peer=socket
      socket.send(JSON.stringify({type:'ready',id:seat.id}))
      socket.send(opening)
    })
  })
  await p.goto('http://127.0.0.1/')
  const click=selector=>mobile?p.tap(selector):p.click(selector)
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]'])await click(selector)
  const overlay=p.locator('#overlay')
  const home='[data-action=home]',again='[data-action=again]'
  async function begin(player){
    seat=player
    const old=peer
    await click(rounds&&await overlay.isVisible()?again:'#start')
    await p.waitForSelector('#game:visible')
    await p.waitForSelector('#overlay',{state:'hidden'})
    await p.waitForFunction(()=>document.getElementById('time').textContent==='05:00')
    await p.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)})
    assert.notEqual(peer,old)
    assert.ok(!(await overlay.getAttribute('data-outcome')))
    await p.waitForFunction(()=>window.cues.every(c=>c.ended))
    rounds++
  }
  async function capture(name){
    const layout=await overlay.evaluate(el=>{
      const banner=el.querySelector('.result-banner')
      const {top,bottom}=banner.getBoundingClientRect()
      const items=[...banner.querySelectorAll('.result-word,.result-english,.result-score,.result-emblem')]
      const cropped=items.filter(node=>{
        const r=node.getBoundingClientRect()
        return r.height>0&&(r.top<top-1||r.bottom>bottom+1)
      }).map(node=>node.getAttribute('class'))
      const nodes=[el,...el.querySelectorAll('article,#body,.result-details,.boards,table,.result-banner,.streak-result,button[data-action=home],button[data-action=again]')]
      const overflow=nodes.filter(node=>{
        const rect=node.getBoundingClientRect()
        const clipped=['hidden','clip'].includes(getComputedStyle(node).overflowX)
        return rect.left< -1||rect.right>innerWidth+1||(!clipped&&node.scrollWidth>node.clientWidth+1)
      }).map(node=>[node.className||node.tagName,node.scrollWidth,node.clientWidth])
      return {cropped,overflow}
    })
    await p.screenshot({path:'.qa/result-'+name+'.jpg',quality:95})
    assert.deepEqual(layout,{cropped:[],overflow:[]},name+' '+JSON.stringify(layout))
  }
  async function finish(outcome,muted=false){
    const expected=outcome==='draw'?tie:final
    const me=expected.players[seat.id]
    const previous=await p.evaluate(()=>window.cues.length)
    // Deliver the same terminal snapshot twice before the disconnect arrives.
    const payload=JSON.stringify(expected)
    peer.send(payload)
    peer.send(payload)
    await p.waitForSelector('#overlay[data-outcome='+outcome+'] .result-banner:visible')
    const {motion,reduced}=await overlay.evaluate(el=>({
      reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
      motion:el.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().duration>20)
        .filter(a=>a.effect.getKeyframes().some(k=>k.transform||k.translate||k.rotate||k.scale))
        .map(a=>a.animationName)
    }))
    if(reduced)assert.deepEqual(motion,[],'Reduced motion must suppress moving effects: '+motion.join(', '))
    else assert.ok(motion.length>0,'Expected an animated reveal')
    assert.equal(await p.textContent('#title'),'对战'+titles[outcome])
    assert.equal(await overlay.locator('.result-word').textContent(),titles[outcome])
    assert.deepEqual(await overlay.locator('.result-score strong').allTextContents(),expected.score.map(String))
    assert.equal(await overlay.locator(me.team?'.result-score.red em':'.result-score.blue em').textContent(),'我方')
    assert.equal(await overlay.locator('.boards tbody tr').count(),10)
    assert.equal(await overlay.locator('.boards tr.self').count(),1)
    assert.ok((await overlay.locator('.boards tr.self').textContent()).includes(me.name))
    assert.deepEqual(await overlay.locator('.streak-result b').allTextContents(),[String(me.bestStreak),String(me.bonusPoints)])
    for(const action of [home,again])assert.ok(await p.isEnabled(action))
    await p.waitForTimeout(750)
    const reachable=await overlay.locator('.result-actions button').evaluateAll(buttons=>buttons.map(btn=>{
      const {x,y,width,height}=btn.getBoundingClientRect()
      return btn.contains(document.elementFromPoint(x+width/2,y+height/2))
    }))
    assert.deepEqual(reachable,[true,true],'Both actions must receive clicks during the reveal')
    await p.waitForTimeout(750)
    const {history,cues}=await p.evaluate(()=>({history:JSON.parse(localStorage.getItem('breakline-v1')).history,cues:window.cues}))
    assert.equal(history.length,rounds)
    assert.equal(history[0].result,titles[outcome])
    assert.equal(history[0].score,expected.score[me.team]+' : '+expected.score[1-me.team])
    assert.equal(cues.length,previous+Number(!muted),'One cue per result when sound is on')
    if(muted)return
    const cue=cues.at(-1)
    assert.ok(cue.duration>=.6&&cue.duration<=2.4&&cue.channels===2&&!cue.loop&&cue.peak>0,JSON.stringify(cue))
    assert.ok(Math.abs(cue.gain-volume/100)<.001)
    await capture(outcome+(mobile?'-portrait':''))
    if(mobile){
      await p.setViewportSize(landscape)
      await p.waitForTimeout(1500)
      await capture(outcome+'-landscape')
      await p.setViewportSize(portrait)
    }
    return cue.fingerprint
  }
  const signatures=[]
  for(const outcome of ['win','loss','draw']){
    // Both perspectives use precisely the same final team totals.
    await begin(outcome==='loss'?red:blue)
    signatures.push(await finish(outcome))
  }
  assert.equal(new Set(signatures).size,3)
  await click(home)
  await p.waitForSelector('#lobby:visible')
  if(!mobile){
    await p.emulateMedia({reducedMotion:'reduce'})
    await click('#sound')
    await begin(blue)
    await finish('win',true)
    await click(home)
    await p.waitForSelector('#lobby:visible')
  }
  assert.ok(!(await overlay.getAttribute('data-outcome')))
  await p.close()
  return signatures
}
try{
  const mobileSounds=await run(true)
  const desktopSounds=await run(false)
  assert.deepEqual(mobileSounds,desktopSounds)
  assert.deepEqual(errors,[])
  console.log('Results: both teams, draw, single playback, volume, mute, reduced motion, restart and mobile layouts passed')
}finally{await browser.close()}
