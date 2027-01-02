import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {build} from 'esbuild'
import {readFile,mkdir,mkdtemp,readdir} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'

export async function runPeers(count,exercise,{probe,viewport,beforeJoin,accounts=false}={}){
const full=count>=8
const code='P2P6',errors=[],pages=[],record=[]
const identities=Array.from({length:count},(_,i)=>i%2?5+(i-1)/2:i/2)
await mkdir('.qa',{recursive:true})
const storage=await mkdtemp(resolve('.qa/p2p-empty-'))
let server,port=0,closed,browser
async function boot(){
  server=spawn(process.execPath,[accounts?'server.mjs':'tests/signal-host.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:storage,BREAKLINE_DATA_DIR:storage,
      BREAKLINE_ORIGIN:'',BREAKLINE_TLS_CERT:'',BREAKLINE_TLS_KEY:'',BREAKLINE_HOST:'127.0.0.1'}})
  closed=once(server,'exit')
  const [text]=await Promise.race([once(server.stdout,'data',{signal:AbortSignal.timeout(15000)}),closed.then(()=>assert.fail('Signalling did not start'))])
  const n=+text.toString().match(/127\.0\.0\.1:(\d+)/)[1]
  if(port)assert.equal(port,n)
  port=n
}
async function stop(){
  server.kill('SIGKILL')
  await closed
  server=null
}
const [html,game]=await Promise.all([readFile('index.html','utf8'),readFile('src/game.js','utf8')])
// Only the measured build has these inspection and round-ending hooks.
// An optional probe can instrument individual browser tests.
function hooks(){
  // Pace only the game's animation callback, using real elapsed browser
  // time. Control messages and the authoritative 60 Hz timer are independent.
  window.paceGame=hz=>{
    const clock=()=>performance.now()
    const raf=requestAnimationFrame.bind(window),cancel=cancelAnimationFrame.bind(window)
    const channel=new MessageChannel(),period=1000/hz
    let ticket=0,pending,when=clock()
    function next(n){
      if(pending!==n)return
      const ms=clock(),left=when-ms
      if(left>4)return setTimeout(()=>next(n),left-2)
      if(left>0)return channel.port2.postMessage(n)
      when=(ms-when>period?ms:when)+period
      pending=null
      run(ms)
    }
    channel.port1.onmessage=e=>next(e.data)
    window.requestAnimationFrame=fn=>{
      if(fn!==run)return raf(fn)
      pending=--ticket
      channel.port2.postMessage(pending)
      return pending
    }
    window.cancelAnimationFrame=n=>{
      if(n>0)return cancel(n)
      if(n===pending)pending=null
    }
    cancel(frame)
    frame=requestAnimationFrame(run)
  }
  window.peerStatus=()=>({
    playing,waiting,paused,id:myId,tick:state?.tick,game:gameId,
    referee:state?.referee,standbys:state?.standbys,owns:!!roomLink?.room,peers:roomLink?.mesh.links.size,
    connected:roomLink?[...roomLink.mesh.links.values()].filter(l=>l.open).length:0,
    round:state?.round,stage:state?.intermission,score:state?.score,term:roomLink?.term,
    ready:state?.readyIds,remaining:state?.breakSeconds,
    players:state?.players.map(p=>[p.id,p.seat,p.name,p.team,p.bot,p.takeover,p.hp,p.armor,p.ammo[0]]),
    wallet:roomBook?.balance,entry:roomBook?.receipts?.length,liveRoom:!!roomLink?.latest,
    battlefield:state&&[state.loot.length,state.stations.length,state.projectiles.length,state.pulses.length,state.clouds.length,state.explosions.length],
    released:!sim&&!state&&!roomLink&&!me&&!timeline.latest,
    records:JSON.parse(localStorage.getItem('breakline-room-coins-v1')),
    history:JSON.parse(localStorage.getItem('breakline-v1'))?.history||[],
    status:document.getElementById('toast').textContent
  })
  window.endRound=scores=>{
    const game=roomLink.room.sim
    game.time=STEP
    game.score=scores
    for(const p of game.players)p.shield=1
  }
  window.links=async()=>Promise.all([...roomLink.mesh.links.values()].map(async l=>{
    const values=[...(await l.pc.getStats()).values()]
    const transport=values.find(v=>v.type==='transport'&&v.selectedCandidatePairId)
    const pair=values.find(v=>v.type==='candidate-pair'&&v.id===transport?.selectedCandidatePairId)??
      values.find(v=>v.type==='candidate-pair'&&v.state==='succeeded'&&v.nominated)
    const ch=values.find(v=>v.type==='data-channel'&&v.state==='open')
    return {state:l.dc.readyState,protocol:values.find(v=>v.id===pair?.localCandidateId)?.protocol,
      remote:values.find(v=>v.id===pair?.remoteCandidateId)?.candidateType,
      type:values.find(v=>v.id===pair?.localCandidateId)?.candidateType,sent:ch?.bytesSent??pair?.bytesSent,received:ch?.bytesReceived??pair?.bytesReceived}
  }))
}
const inspect=probe?'\n;('+probe.toString()+')()':''
const bundle=await build({stdin:{contents:game+'\n;('+hooks.toString()+')()'+inspect,resolveDir:resolve('src')},
  bundle:true,write:false,target:'es2020',format:'iife',minify:true,loader:{'.webp':'dataurl'}})
const pageText=html.slice(0,html.indexOf('<script>'))+'<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
const active=()=>pages.filter(p=>!p.isClosed())
const all=fn=>Promise.all(active().map(fn))
const state=p=>p.evaluate(()=>window.peerStatus())
const wait=(p,fn,data)=>p.waitForFunction(fn,data,{timeout:22000})
const pause=ms=>new Promise(done=>setTimeout(done,ms))
const signals=new Set()
async function join(i,context,expected={},assembling=false){
  context??=await browser.newContext({viewport:viewport??{width:full?540:880,height:full?340:550}})
  const p=await context.newPage()
  p.on('pageerror',e=>{errors.push(e.message);console.error('Page',i,e.message.slice(0,160))})
  p.on('websocket',ws=>{
    assert.ok(ws.url().endsWith('/signal'))
    for(const type of ['framesent','framereceived'])ws.on(type,({payload})=>{
      const msg=JSON.parse(payload)
      signals.add(msg.type)
      if(!['hello','welcome','peers','offer','answer','ice','dial','lead','standbys','alive','away','exit','done','launch','running'].includes(msg.type)||
        /"(players|score|wallet|projectiles|damage|streak|input|balance|charges|events|journal|receipts|handover|price|yaw)":/.test(payload))
        errors.push('Non-signalling packet '+msg.type)
    })
  })
  p.setDefaultTimeout(18000)
  await p.addInitScript(({i,code})=>{
    if(!localStorage.getItem('breakline-v1'))localStorage.setItem('breakline-v1',JSON.stringify({
      name:'Peer'+i,matchMode:1,lastRoom:code,music:false,muted:true,roundCount:2,difficulty:0,quality:0
    }))
    const write=Storage.prototype.setItem
    window.writes=[]
    Storage.prototype.setItem=function(key,value){
      window.writes.push({key,length:value.length})
      return write.call(this,key,value)
    }
  },{i,code})
  const origin='http://127.0.0.1:'+port
  if(accounts&&!expected.returning){
    const name='Peer'+i
    const registered=await context.request.post(origin+'/api/register',{headers:{Origin:origin},
      data:{username:name,nickname:name,password:randomBytes(20).toString('hex')}})
    assert.equal(registered.status(),200)
  }
  const response=await p.goto(origin)
  if(accounts){
    const served=await response.text()
    assert.ok(served.includes('name="breakline-center"'))
    await p.setContent(served.slice(0,served.indexOf('<script>'))+pageText.slice(pageText.indexOf('<script>')))
    await wait(p,()=>document.querySelector('#profile').dataset.auth==='in')
  }else await p.setContent(pageText)
  if(beforeJoin)await beforeJoin(p,i)
  await p.click('#start')
  if(assembling){
    await p.waitForSelector('#waitingRoom:visible,#battleLoading:visible,#game:visible')
    pages.push(p)
    return p
  }
  await p.waitForSelector('#startRoom:visible,#game:visible')
  if(await p.isVisible('#startRoom'))await p.click('#startRoom')
  await verifySeat(p,i,expected)
  pages.push(p)
  return p
}
async function verifySeat(p,i,expected={}){
  await p.waitForSelector('#game:visible').catch(async e=>{
    console.error('Join failed',i,JSON.stringify(await state(p)).slice(0,420))
    throw e
  })
  await wait(p,()=>window.peerStatus().playing)
  const first=await state(p)
  assert.equal(first.id,expected.id??identities[i])
  assert.equal(first.wallet,expected.balance??13000)
  if(!expected.settled)assert.equal(first.records,null)
  console.log('Direct peer',i,'seat',first.id,'referee',first.referee)
}
const summary=async(label)=>{
  const states=await all(state)
  const lines=states.map(p=>[p.id,p.referee,p.term,p.tick,p.connected])
  console.log(label,JSON.stringify(lines))
  record.push({label,lines})
  assert.equal(new Set(states.map(p=>p.game)).size,1)
  assert.equal(new Set(states.map(p=>p.referee)).size,1)
  assert.equal(states.filter(p=>p.owns).length,1)
  assert.equal(errors.length,0)
  return states
}
async function connected(){
  const n=active().length
  await all(p=>wait(p,n=>{
    const s=window.peerStatus()
    return s.playing&&s.connected===n-1&&s.players.filter(q=>!q[4]).length===n
  },n))
}
// Keep one actual browser unconfirmed until every peer sees the same
// roster. A replaced referee or a disconnected player's AI cannot vote.
async function confirmRound(round,{cancel=false,beforeLast}={}){
  const online=active()
  await Promise.all(online.map(async p=>{
    if((await state(p)).paused)await p.click('[data-action=resume]')
    await p.waitForSelector('#roundReady:visible')
  }))
  const seats=await Promise.all(online.map(async p=>(await state(p)).id))
  const last=online.at(-1)
  const checkReady=async count=>{
    const ids=seats.slice(0,count).sort((a,b)=>a-b)
    await Promise.all(online.map(p=>wait(p,({round,ids,n})=>{
      const s=window.peerStatus()
      const button=document.querySelector('#roundReady')
      return s.round===round&&s.stage&&!s.paused&&s.ready?.join()===ids.join()&&
        button&&!button.disabled&&button.getAttribute('aria-pressed')===String(ids.includes(s.id))&&
        document.querySelectorAll('#roundRoster li').length===n&&
        document.querySelectorAll('#roundRoster li.confirmed').length===ids.length&&
        document.querySelector('#roundReadyCount').textContent==='已确认 '+ids.length+' / '+n
    },{round,ids,n:online.length})))
  }
  await checkReady(0)
  await Promise.all(online.slice(0,-1).map(p=>p.click('#roundReady')))
  await checkReady(online.length-1)
  if(cancel&&online.length>1){
    const voter=online.at(-2)
    await voter.click('#roundReady')
    await checkReady(online.length-2)
    await voter.click('#roundReady')
    await checkReady(online.length-1)
  }
  if(beforeLast)await beforeLast(last)
  await last.click('#roundReady')
  await Promise.all(online.map(p=>wait(p,n=>{
    const s=window.peerStatus()
    return s.round===n&&!s.stage&&s.ready?.length===0&&document.querySelector('#roundBreak').hidden
  },round+1)))
  console.log('Round',round,'confirmed by all',online.length,'online players')
}
const forbidden=/"(inputs|loot|nextEffect|restocks|recoilX|positions|yaw|pitch|ammo|playerKey|ticket|clouds|pulses|supplies|loadouts|inventoryVersion|projectiles|handover|x|y|z)":/
try{
  await boot()
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  for(let i=0;i<count;i++)await join(i,undefined,{},true)
  if(count<10)await pages[0].click('#startRoom')
  await Promise.all(pages.map((p,i)=>verifySeat(p,i)))
  await connected()
  await exercise({pages,all,active,connected,confirmRound,summary,state,join,signals,errors,wait,boot,stop,record,forbidden,pause,storage,origin:()=>('http://127.0.0.1:'+port),browser})
  if(!accounts)assert.deepEqual(await readdir(storage),[])
  assert.deepEqual(errors,[])
}finally{
  await browser?.close()
  if(server)await stop()
}
}
