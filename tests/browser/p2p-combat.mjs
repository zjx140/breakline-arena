import {runPeers} from './p2p-harness.mjs'
import {combatProbe} from './p2p-combat-probe.mjs'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'

const profiles={
  local:{phase:'air',hz:[30,60,120,144],up:[0,0,0,0],down:[0,0,0,0],jitter:0},
  lag:{phase:'air',hz:[144,30,90,60],up:[8,40,8,17],down:[12,190,0,64],jitter:14},
  hit:{phase:'impact',hz:[60,120,30,165],up:[15,48,25,30],down:[52,260,0,105],jitter:22},
  shop:{phase:'air',hz:[90,75,144,30],up:[20,68,26,12],down:[43,230,0,52],jitter:20,change:true},
  edge:{phase:'edge',hz:[75,144,60,30],up:[15,33,20,24],down:[62,295,0,115],jitter:16},
  offline:{phase:'impact',hz:[120,30,60,240],up:[4,38,16,32],down:[48,210,0,90],jitter:30,noSignal:true},
  silent:{phase:'air',hz:[60,30,120,90],up:[15,42,20,24],down:[22,148,0,65],jitter:23,noSignal:true,silent:true},
  unseen:{phase:'air',hz:[120,60,90,30],up:[0,25,15,12],down:[26,161,0,110],jitter:0,unseen:true},
  full:{phase:'air',hz:[30,60,120,144,75,90,30,60,45,24],up:[8,44,12,24,15,10,18,8,26,38],
    down:[15,215,0,88,80,42,33,19,154,102],jitter:18}
}
const seats=[0,5,1,6,2,7,3,8,4,9]
const sorted=values=>[...values].sort((a,b)=>a-b)
const meanFps=t=>Math.round(t.intervals*10000/t.ms)/10
const bySeat=values=>Object.fromEntries(values.map((v,i)=>[seats[i],v]))
const phaseName=process.argv.slice(2)
for(const name of phaseName.length?phaseName:Object.keys(profiles)){
  const params=profiles[name]
  assert.ok(params,'Unknown profile '+name)
  console.log('Trial',name)
  await runPeers(params.hz.length,ctx=>exercise(ctx,name,params),
    {probe:combatProbe,viewport:{width:480,height:300}})
}

function checkpoint(packet,actual){
  const h=packet.handover
  const expected={...packet,tickNumber:packet.tick,loadouts:h.loadouts,nextEffect:h.nextEffect,eventSeq:h.eventSeq,
    reports:h.reports,opening:h.opening,books:h.books,supplies:{loot:packet.loot,stations:packet.stations,waiting:h.waiting,nextId:h.nextId,recoveryIn:h.recoveryIn}}
  for(const [key,value] of Object.entries(actual)){
    if(key==='players')continue
    assert.deepEqual(value,expected[key],'Handover '+key)
  }
  for(const p of actual.players){
    const source={...packet.players[p.id]}
    if(!source.bot)Object.assign(source,{held:false,aim:false,queuedThrow:false,shopping:false,press:0})
    if(p.id===0)Object.assign(source,{bot:true,takeover:60})
    assert.deepEqual(p,source,'Restored actor '+p.id)
  }
}

function compare(rows,term,start=-Infinity){
  const groups=rows.map(r=>new Map(r.frames.filter(f=>f.term===term&&f.t>=start).map(f=>[f.n,f])))
  const common=[...groups[0].keys()].filter(n=>groups.every(g=>g.has(n)))
  for(const n of common){
    const hashes=groups.map(g=>g.get(n).hash)
    assert.equal(hashes[0]?.length,64)
    assert.equal(new Set(hashes).size,1,'Shared frame '+term+'/'+n)
  }
  assert.ok(common.length>=8,'Only '+common.length+' common frames at term '+term)
  return common.length
}

function checkWallet(status,game,other,change){
  const w=status.records
  assert.ok(status.released)
  assert.equal(w.results.length,1)
  const [series]=w.results
  assert.equal(series.id,game)
  assert.equal(series.rounds.length,2)
  const id=series.total.me,team=Number(id>=5),spent=3000+(change&&id===6?880:0)
  let balance=16000,earned=0
  const wins=[0,0]
  for(const [i,r] of series.rounds.entries()){
    const {score,duration,players,winner}=other.rounds[i]
    assert.equal(r.me,id)
    assert.equal(r.team,team)
    assert.equal(r.round,i+1)
    assert.deepEqual(r.score,score)
    assert.equal(r.duration,duration)
    assert.equal(r.winner,winner)
    if(winner!==null)wins[winner]++
    assert.equal(players.length,10)
    assert.deepEqual(r.players,players)
    const payouts=[3600-score[1],3600-score[0]]
    assert.deepEqual(r.income,payouts)
    assert.equal(r.money.opening,balance)
    assert.equal(r.money.earned,payouts[team])
    assert.equal(r.money.spent,i?0:spent)
    earned+=payouts[team]
    balance+=payouts[team]-(i?0:spent)
    assert.equal(r.money.balance,balance)
    const entries=w.entries.filter(e=>e.kind==='income'&&e.round===i+1)
    assert.equal(entries.length,1)
    assert.equal(entries[0].amount,payouts[team])
    assert.equal(entries[0].balance,balance)
  }
  assert.equal(w.balance,balance)
  assert.deepEqual(series.total.wins,wins)
  assert.deepEqual(series.total.players,other.total.players)
  assert.deepEqual(series.total.score,other.total.score)
  assert.equal(series.total.money.spent,spent)
  assert.equal(series.total.money.earned,earned)
  assert.equal(series.total.money.balance,balance)
  assert.equal(w.entries.filter(e=>e.kind==='entry').length,1)
  assert.equal(w.entries.filter(e=>e.kind==='entry')[0].amount,-3000)
  assert.equal(w.entries.length,spent===3000?4:5)
  if(spent>3000)assert.equal(w.entries.find(e=>e.kind==='discount')?.amount,-880)
  assert.equal(status.history.length,1)
  assert.equal(status.history[0].money.balance,balance)
  return {id,team,spent,earned,balance,amounts:series.rounds.map(r=>r.money.earned)}
}
async function exercise(ctx,name,params){
  const {pages,active,all,summary,state,join,connected,confirmRound,errors,wait,boot,stop,forbidden,pause}=ctx
  const [a,b,c,d]=pages,context=a.context(),count=pages.length
  const start=await summary('ready'),game=start[0].game
  const opt=i=>({hz:params.hz[i],up:bySeat(params.up),down:bySeat(params.down),jitter:params.jitter,
    asymmetric:!!params.down[1],unseen:!!params.unseen})
  const configure=(p,i)=>p.evaluate(cfg=>window.profile(cfg),opt(i))
  const links=(await all(p=>p.evaluate(()=>window.links()))).flat()
  assert.equal(links.length,count*(count-1))
  assert.ok(links.every(l=>l.state==='open'&&l.protocol==='udp'&&['host','prflx'].includes(l.type)&&['host','prflx'].includes(l.remote)))
  await all(configure)
  if(params.noSignal)await stop()
  const prepare=async(owner,change)=>{
    const stage=await owner.evaluate(change=>window.arrange(change),change)
    await all(p=>wait(p,stage=>{
      const f=window.combatState()
      return f?.tick>=stage.start+28&&f.players.every((q,i)=>q.bot||q.life===stage.lives[i])
    },stage))
    return stage
  }
  const stage=await prepare(a,!!params.change)
  await pause(1050)
  const click=(p,b=1)=>p.evaluate(b=>window.trigger(b),b)
  await Promise.all([click(b,2),click(d,2)])
  await wait(a,()=>window.combatState().projectiles.length===2)
  await click(c)
  await wait(a,()=>window.combatState().players[1].damage>0&&window.combatState().players[6].hp<100)
  // A throw changes the inventory revision. Start the jump after the thrower
  // has received that revision, not while still holding the old weapon locally.
  await Promise.all([wait(c,()=>window.combatState().players[1].ammo[0]<30),
    wait(d,()=>window.combatState().players[6].slot===0)])
  await c.keyboard.press('r')
  if(params.change){
    await wait(d,()=>window.combatState().players[6].hp===0)
    await d.evaluate(()=>window.orderArmor())
    await wait(a,()=>window.combatState().players[6].next?.armorTier===5)
  }else{
    await wait(a,()=>window.combatState().players[1].reload>0)
    await d.keyboard.down('KeyD')
    await d.keyboard.down('Space')
    await wait(a,()=>window.combatState().players[6].y>0&&window.combatState().players[1].reload>0)
  }
  if(count===10)await Promise.all(pages.slice(4).map((p,i)=>i%2?p.keyboard.press('Space'):click(p)))
  const fail=await a.evaluate(phase=>window.arm(phase),params.phase)
  // The sender has already stopped all subsequent traffic. A busy ten-tab
  // run can lose the entire last SCTP send on page close. Require proof of
  // one complete copy for the in-flight test. 'unseen' tests zero copies.
  if(count===10)await wait(c,tick=>window.audit.last[1]?.tick===tick,fail.tick)
  // No pagehide, offline event, WebSocket roster removal or RTC close on
  // this path. Drop all referee traffic including heartbeats and keep its
  // tab open until the survivors have independently detected the silence.
  if(params.silent)await Promise.all(pages.slice(1).map(p=>
    wait(p,()=>window.peerStatus().term===2&&window.peerStatus().playing)))
  await a.close()
  const closed=Date.now()
  await all(p=>wait(p,()=>window.peerStatus().term===2&&window.peerStatus().playing))
  const resumed=await summary('promoted')
  const ownerIndex=resumed.findIndex(s=>s.owns),successor=resumed[ownerIndex].id
  const host=active()[ownerIndex]
  assert.ok(resumed.every(s=>s.game===game&&s.referee===successor&&s.term===2&&s.players[0][5]>0&&s.players[0][1]===start[0].players[0][1]))
  if(params.noSignal)await boot()
  await d.keyboard.up('KeyD')
  await d.keyboard.up('Space')
  await all(p=>wait(p,()=>window.audit.frames.filter(f=>f.term===2).length>=20))
  const logs=await all(p=>p.evaluate(()=>window.result()))
  const old=logs.map(l=>l.last[1]),fresh=old.reduce((a,b)=>a.tick>b.tick?a:b)
  const restore=logs[ownerIndex].resume
  const firstBackup=fresh.handover.plan.ids[0]
  assert.equal(successor,fresh.handover.members.find(m=>m[0]===firstBackup)[1])
  assert.equal(logs.filter(row=>row.resume).length,1)
  const elapsed=Math.round(Math.max(...logs.map(l=>l.frames.find(f=>f.term===2).at))-fail.at)
  if(params.silent)assert.ok(elapsed>=4400)
  const oldTicks=old.map(f=>f.tick)
  console.log('handover',JSON.stringify({phase:params.phase,source:fail.tick,oldTicks,restored:restore.tickNumber,elapsed,closed:closed-fail.at}))
  assert.equal(restore.tickNumber,fresh.tick)
  if(params.unseen)assert.ok(fresh.tick<fail.tick)
  else assert.equal(fresh.tick,fail.tick)
  if(params.down[1])assert.ok(oldTicks[0]<fresh.tick)
  for(const l of logs)assert.ok(l.first[2].tick>fresh.tick)
  checkpoint(fresh,restore)
  if(params.phase!=='edge'){
    assert.ok(restore.supplies.loot.some(q=>q.source==='drop'))
    assert.ok(restore.supplies.waiting.length)
    assert.ok(restore.players[1].reload>0)
    assert.ok(restore.players[5].mods)
    if(params.change)assert.equal(restore.players[6].next.armorTier,5)
    else assert.ok(restore.players[6].y>0&&restore.players[6].moving>0)
    assert.equal(restore.projectiles.length,2)
    if(params.unseen){
      assert.equal(restore.pulses.length,0)
      assert.equal(restore.players[0].ammo[3],1)
    }else if(params.phase==='air')assert.equal(restore.pulses.length,1)
    else assert.ok(restore.explosions.some(e=>e.kind==='orb')&&restore.players[5].hp<100)
    await all(p=>wait(p,()=>window.combatState()?.clouds.length>0&&window.audit.events.some(e=>e.type==='effect'&&e.weapon==='flash')))
  }else{
    assert.ok(restore.intermission>0)
    assert.equal(restore.reports.length,1)
  }
  if(params.noSignal)await pause(2400)
  const oldBalance=13000+(params.phase==='edge'?3600-fresh.score[1]:0)
  const returning=await join(0,context,{balance:oldBalance,settled:params.phase==='edge'})
  await configure(returning,0)
  await connected()
  const recovered=await summary('rejoined')
  assert.ok(recovered.every(s=>s.game===game&&s.referee===successor&&s.term===2&&s.players[0][1]===start[0].players[0][1]))
  if(params.phase!=='edge'){
    if(params.change)await all(p=>wait(p,()=>window.combatState().players[6].armorTier===5))
    await all(p=>wait(p,()=>window.audit.frames.filter(f=>f.term===2).length>=28))
    assert.ok((await all(state)).every(s=>s.records===null))
    await host.evaluate(()=>window.expire())
  }
  await all(p=>wait(p,()=>window.peerStatus().records?.results[0].rounds.length===1))
  const r1=await all(state)
  for(const r of r1){
    assert.ok(!r.records.results[0].total)
    assert.equal(r.records.entries.filter(e=>e.kind==='income').length,1)
    assert.equal(r.records.entries.filter(e=>e.kind==='entry').length,1)
    assert.ok(!forbidden.test(JSON.stringify(r.records)))
  }
  await confirmRound(1)
  const next=await prepare(host,false)
  await click(returning)
  await all(p=>wait(p,x=>window.combatState().score[1]<x,next.score[1]))
  await pause(1200)
  await host.evaluate(()=>window.expire())
  await all(p=>p.waitForSelector('#overlay[data-outcome]',{timeout:8500})).catch(async err=>{
    console.log('Final screens',JSON.stringify(await all(p=>p.evaluate(()=>{
      const {playing,waiting,paused,tick,term,referee,stage,round,history,status,records}=window.peerStatus()
      return {playing,waiting,paused,tick,term,referee,stage,round,history:history.length,coins:records?.balance,status,
        last:window.audit.frames.at(-1)?.t,final:window.audit.end?.tick,overlay:document.getElementById('overlay').textContent.slice(0,48)}
    }))))
    throw err
  })
  const final=await all(state),rows=await all(p=>p.evaluate(()=>window.result()))
  const other=final[0].records.results[0]
  const wallets=final.map(s=>checkWallet(s,game,other,params.change)).sort((a,b)=>a.id-b.id)
  assert.equal(new Set(wallets.map(w=>w.id)).size,count)
  const survivors=rows.slice(0,-1),first=survivors[0]
  const before=compare(survivors,1,stage.start)
  const after=compare(survivors,2),everyone=compare(rows,2)
  for(const row of rows){
    assert.ok(row.end.finished)
    assert.equal(row.frames.at(-1).hash,first.frames.at(-1).hash)
    assert.deepEqual(row.problems.slice(0,3),[])
    assert.ok(row.views[2].hud>8&&row.views[2].actors>0)
    assert.equal(new Set(row.events.map(e=>e.seq)).size,row.events.length,'event replayed')
    assert.ok(row.frames.every((f,i)=>!i||f.n>row.frames[i-1].n&&f.t>row.frames[i-1].t))
  }
  assert.deepEqual(fail.problems.slice(0,3),[])
  const cutTick=restore.tickNumber
  const pulseId=restore.pulses[0]?.id??restore.explosions.find(e=>e.kind==='orb')?.id
  const effectIds=[pulseId,...restore.projectiles.map(q=>q.id)].filter(Number.isInteger)
  if(params.phase!=='edge'){
    for(const row of survivors){
      for(const id of effectIds){
        const effects=row.events.filter(e=>e.type==='effect'&&e.projectile===id)
        assert.equal(effects.length,1,'missing or duplicated effect '+id)
        assert.ok(row.views[2].blasts.includes(id),'blast absent in render '+id)
      }
      assert.ok(row.views[2].smoke>0)
      if(pulseId)assert.equal(row.events.filter(e=>e.type==='hit'&&e.projectile===pulseId&&e.to===5).length,1)
      const relevant=row.events.filter(e=>effectIds.includes(e.projectile)||e.id===1&&e.tick>=stage.start&&e.tick<=cutTick)
      const combat=events=>events.map(({term,...event})=>event)
      assert.ok(relevant.some(e=>e.id===1&&e.type==='shot'&&e.paths?.length))
      assert.deepEqual(combat(relevant),combat(first.events.filter(e=>effectIds.includes(e.projectile)||e.id===1&&e.tick>=stage.start&&e.tick<=cutTick)))
    }
    assert.ok(survivors.some(l=>l.views[2].blind>0))
  }
  assert.deepEqual(errors,[])
  const timings=[fail,...survivors].map((l,i)=>{
    const t=l.timings[2]??l.timings[1],lag=sorted(l.lag)
    return {id:seats[i],target:params.hz[i],fps:meanFps(t),duration:Math.round(t.ms),max:Math.round(t.max),
      delay:lag[Math.floor(lag.length/2)]??0,delay95:lag[Math.floor(lag.length*.95)]??0}
  })
  const report={name,params,players:count,connections:links.length/2,elapsed,oldTicks,source:fail.tick,restored:cutTick,
    first:logs.map(l=>l.first[2].tick),before,after,everyone,timings,views:rows.map(r=>r.views[2]),
    rounds:other.rounds.map(r=>({score:r.score,payout:r.income})),wins:other.total.wins,wallets,
    state:{pulse:restore.pulses.length,grenades:restore.projectiles.length,loot:restore.supplies.loot.length,
      respawns:restore.supplies.waiting.length,shots:first.events.filter(e=>e.type==='shot').length,
      hits:first.events.filter(e=>e.type==='hit').length}}
  await writeFile('.qa/p2p-combat-'+name+'.json',JSON.stringify(report,null,2))
  console.log('PASS',name,elapsed+'ms',before,after,everyone,JSON.stringify(timings.map(r=>r.fps)),JSON.stringify(wallets.map(w=>w.balance)))
}
