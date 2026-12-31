// Unmodified production client + ordinary browser network events.
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {writeFile,mkdtemp,mkdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
await mkdir('.qa',{recursive:true})
const data=await mkdtemp(resolve('.qa/full-reserve-'))
const root=process.env.BREAKLINE_TEST_PACKAGE??process.cwd()
const exe=process.env.BREAKLINE_TEST_PACKAGE?join(root,'runtime','node.exe'):process.execPath
const service=spawn(exe,['server.mjs'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit'],
  env:{...process.env,BREAKLINE_ORIGIN:'',BREAKLINE_HOST:'127.0.0.1',BREAKLINE_TLS_CERT:'',BREAKLINE_TLS_KEY:'',
    BREAKLINE_DATA_DIR:data,PORT:'0'}})
const stopped=once(service,'exit')
// Contexts in one Chrome process share networking and RTC threads. The
// offline emulator of one player must not throttle the surviving peers.
const browsers=[],list=[],errors=[]
const roster=new Map(),changes=[]
const deadline=25000
const log=(...m)=>console.log('election live',Date.now(),...m)
const statuses=async pages=>Promise.all(pages.map(p=>p.evaluate(()=>{
 const el=document.getElementById('game')
 return {ref:Number(el.dataset.referee),order:el.dataset.standbys?.split(',').map(Number),t:document.getElementById('time').textContent,
    role:document.getElementById('peerRole').textContent,visible:!el.hidden,recover:!!document.getElementById('rejoinSeconds')?.offsetWidth}
})))
const seats=[0,5,1,6,2,7,3,8,4,9],page=id=>list[seats.indexOf(id)]
async function board(p,count){
 await p.keyboard.down('Tab')
 try{
   await p.waitForFunction(n=>document.querySelectorAll('#board .stand-in').length===n&&
     document.getElementById('board').innerText.includes('Live09'),count,{timeout:10000})
   return await p.locator('#board').innerText()
 }finally{await p.keyboard.up('Tab')}
}
let db
try{
 const [line]=await Promise.race([once(service.stdout,'data',{signal:AbortSignal.timeout(14000)}),stopped.then(()=>assert.fail('centre failed'))])
 const origin=String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0]
 db=new DatabaseSync(join(data,'accounts.sqlite'),{readOnly:true})
 const role=()=>db.prepare('SELECT m.id,p.nickname FROM matches m JOIN participants p ON m.leader=p.route AND m.id=p.game').get()
 for(let i=0;i<10;i++){
   const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
   browsers.push(browser)
   const context=await browser.newContext({viewport:{width:720,height:438},deviceScaleFactor:.625})
   const p=await context.newPage()
   p.setDefaultTimeout(deadline)
   p.on('pageerror',e=>{errors.push(e.message);console.log('page error',i,e.message.slice(0,130))})
   p.on('websocket',ws=>{
     ws.on('framesent',({payload})=>{
       const m=JSON.parse(payload)
       if(m.type==='lead')changes.push([Date.now()%100000,i,'claimed',m.term])
     })
     ws.on('framereceived',({payload})=>{
       const m=JSON.parse(payload)
       if(m.type==='welcome')roster.set(m.id,i)
       if(m.type==='welcome'||m.type==='peers'&&[1,2,3].includes(i))
         changes.push([Date.now()%100000,i,m.type,m.term,roster.get(m.leader),m.ids?.length,m.plan?.ids.map(id=>roster.get(id))])
     })
     ws.on('close',()=>changes.push([Date.now()%100000,i,'close']))
   })
   const name='Live0'+i
   const reg=await context.request.post(origin+'/api/register',{headers:{Origin:origin},
     data:{username:name,nickname:name,password:randomBytes(18).toString('hex')}})
   assert.equal(reg.status(),200)
   await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({matchMode:1,lastRoom:'CHECK',
     quality:0,mapId:'mall',roundCount:1,difficulty:0,music:false,muted:true})))
   await p.goto(origin)
   await p.waitForFunction(()=>document.getElementById('profile').dataset.auth==='in')
   await p.click('#start')
   await p.waitForSelector(i===9?'#game:visible':'#waitingRoom:visible')
   list.push(p)
   log('joined',i)
 }
 await Promise.all(list.map(p=>p.waitForSelector('#game:visible')))
 const before=role()
 assert.equal(before.nickname,'Live00')
 let leader=0
 const transfers=[]
 for(let trial=0;trial<(process.argv.includes('--repeat')?3:1);trial++){
   const boardBefore=await board(page(leader),0)
   for(let i=0;i<10;i++)assert.ok(boardBefore.includes('Live0'+i))
   let views
   for(let n=0;n<20;n++){
     await new Promise(r=>setTimeout(r,n===0?7500:360))
     views=await statuses(list)
     if(views.every(v=>v.ref===leader&&v.order?.length===2&&v.order.join()===views[0].order.join()))break
   }
   assert.ok(views.every(v=>v.ref===leader&&v.order?.join()===views[0].order.join()))
   const [one,two]=views[0].order
   assert.equal(views[0].ref,leader)
   assert.equal(new Set([leader,one,two]).size,3)
   const down=[page(leader),page(one)],alive=list.filter(p=>!down.includes(p))
   log('order',views[leader])
   const start=Date.now()
   await Promise.all(down.map(p=>p.context().setOffline(true)))
   const disabled=Date.now()-start
   await Promise.all(alive.map(p=>p.waitForFunction(id=>document.getElementById('game').dataset.referee===String(id)&&
     !document.getElementById('rejoinSeconds')?.offsetWidth,two,{timeout:deadline})))
   const elapsed=Date.now()-start
   const active=await statuses(alive)
   assert.ok(active.every(v=>v.visible&&!v.recover&&v.ref===two))
   const b=await board(page(two),2)
   for(let i=0;i<10;i++)assert.ok(b.includes('Live0'+i))
   log('after dual network outage',disabled,elapsed,role())
   assert.equal(role().nickname,'Live0'+seats.indexOf(two))
   assert.equal(role().id,before.id)
   await page(two).keyboard.down('Tab')
   await page(two).waitForSelector('#peerRole:visible')
   assert.equal(await page(two).locator('#toast').isVisible(),false)
   await page(two).screenshot({path:'.qa/election-live-hold.jpg',quality:94,scale:'css'})
   await page(two).keyboard.up('Tab')
   await Promise.all(down.map(p=>p.context().setOffline(false)))
   await Promise.all(list.map(p=>p.waitForFunction(id=>document.getElementById('game').dataset.referee===String(id)&&
     !document.getElementById('rejoinSeconds')?.offsetWidth,two,{timeout:deadline})))
   const b2=await board(page(two),0)
   for(let i=0;i<10;i++)assert.ok(b2.includes('Live0'+i))
   const rejoined=Date.now()-start
   assert.ok(rejoined<60000)
   const resumed=await statuses(list)
   assert.ok(resumed.every(r=>r.ref===two&&r.visible&&!r.recover))
   assert.ok(resumed.every(r=>r.order.length===2&&r.order.every(id=>id!==leader&&id!==one)),
     'recently disconnected seats outranked the seven uninterrupted candidates')
   assert.equal(role().id,before.id)
   assert.equal(role().nickname,'Live0'+seats.indexOf(two))
   log('rejoined',rejoined,resumed[0].role)
   const term=trial+2
   const claims=changes.filter(c=>c[2]==='claimed'&&c[3]===term).map(c=>seats[c[1]])
   assert.deepEqual([...new Set(claims)],[two],'unexpected authority claim in term '+term)
   transfers.push({leader,order:[one,two],term,claims,disconnectMs:disabled,transferMs:elapsed,
     rejoinedMs:rejoined,beforeReturn:active.map(v=>v.ref),after:resumed.map(v=>v.ref)})
   leader=two
 }
 const timer=setInterval(async()=>log('in match',(await statuses([page(leader)]))[0]),50000)
 try{
   await Promise.all(list.map(p=>p.waitForSelector('#overlay[data-outcome]',{timeout:360000})))
   await Promise.all(list.map(p=>p.waitForFunction(()=>document.querySelector('[data-sync]')?.textContent==='已同步至中心服务器',null,{timeout:deadline})))
 }finally{clearInterval(timer)}
 const wallets=await Promise.all(list.map(async p=>(await (await p.request.get(origin+'/api/session')).json()).wallet))
 const result=wallets[0].results[0],score=result.total.score
 for(const [i,w] of wallets.entries()){
    const record=w.results[0],reward=3600-score[1-(i%2)]
    assert.equal(record.id,before.id)
    assert.equal(record.total.me,seats[i])
    assert.equal(record.total.players[seats[i]].name,'Live0'+i)
    assert.deepEqual(record.total.players,result.total.players)
    assert.deepEqual(record.total.score,score)
    assert.equal(w.balance,13000+reward)
    assert.deepEqual(w.entries.map(x=>x.amount),[reward,-3000,16000])
    assert.equal(record.total.money.balance,w.balance)
 }
 assert.equal(db.prepare('SELECT COUNT(*) n FROM ledger').get().n,30)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM results').get().n,10)
 for(const [,who,type,term] of changes)if(type==='claimed'&&term>1)
   assert.equal(seats[who],transfers[term-2]?.order[1],'unexpected promotion after rejoining')
 assert.deepEqual(errors,[])
 const report={transfers,score,seconds:result.rounds[0].duration,balances:wallets.map(w=>w.balance)}
 await writeFile('.qa/election-live.json',JSON.stringify(report,null,2))
 console.log('PASS live',JSON.stringify(report))
}catch(e){
 console.log('diagnostics',JSON.stringify(changes.slice(-50)))
 console.log('online',await Promise.all(list.map(p=>p.evaluate(()=>navigator.onLine))))
 console.error('failure status',JSON.stringify((await statuses(list)).map(v=>[v.ref,v.order,v.t,v.recover])));throw e
}
finally{db?.close();await Promise.all(browsers.map(b=>b.close()));service.kill();await stopped}
