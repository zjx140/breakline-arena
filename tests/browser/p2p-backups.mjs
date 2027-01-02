import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {runPeers} from './p2p-harness.mjs'
import {electionProbe} from './election-probe.mjs'

const seats=[0,5,1,6,2,7,3,8,4,9]
const bySeat=list=>Object.fromEntries(seats.map((seat,i)=>[seat,list[i]]))
const zero=Array(10).fill(0)
const profiles={
  local:{hz:[45,24,60,30,90,30,75,60,120,45],up:zero,down:zero,jitter:0},
  lag:{hz:[60,15,24,30,60,20,30,120,24,30],up:[5,100,55,125,12,75,95,2,75,140],
    down:[4,130,80,140,26,90,110,3,100,150],jitter:18},
  silent:{hz:[60,24,90,25,15,30,144,24,30,20],up:[0,70,20,65,120,95,2,90,65,110],
    down:[0,120,36,95,120,110,4,135,100,130],jitter:14,offline:true,silent:true},
  outage:{hz:[30,25,20,15,30,144,20,25,90,30],up:[10,110,70,135,90,4,75,65,17,110],
    down:[8,150,90,145,100,4,75,120,27,140],jitter:24,offline:true}
}
const check=(p)=>p.evaluate(()=>window.electionState())
const summary=(r)=>({seat:r.id,referee:r.referee,backups:r.standbys,term:r.term,owner:r.owns,tick:r.tick,error:r.cloudError})
const list=process.argv.slice(2)
for(const name of list.length?list:Object.keys(profiles)){
  const profile=profiles[name]
  assert.ok(profile,'Unknown case '+name)
  console.log('election start',name)
  await runPeers(10,ctx=>exercise(ctx,name,profile),{
    accounts:true,probe:electionProbe,viewport:{width:500,height:320},
    beforeJoin:async(p,i)=>{
      if(i)return
      await p.click('#chooseMap')
      await p.click('[data-action=map-mall]')
      await p.click('[data-action=choose]')
    }
  })
}

// Compare every field transferred to the new Match, before its first
// step. Handoff deliberately clears controls and enables AI for lost seats.
function compareResume(old,actual,out){
  const h=old.handover
  const expected={...old,tickNumber:old.tick,loadouts:h.loadouts,eventSeq:h.eventSeq,nextEffect:h.nextEffect,
    opening:h.opening,reports:h.reports,books:h.books,
    supplies:{loot:old.loot,stations:old.stations,waiting:h.waiting,nextId:h.nextId,recoveryIn:h.recoveryIn}}
  for(const [key,value] of Object.entries(actual)){
    if(key!=='players')assert.deepEqual(value,expected[key],'restored '+key)
  }
  assert.equal(actual.players.length,10)
  for(const p of actual.players){
    const prior={...old.players[p.id],held:false,aim:false,press:0,queuedThrow:false,shopping:false}
    if(out.includes(p.id))Object.assign(prior,{bot:true,takeover:60})
    assert.deepEqual(p,prior,'restored seat '+p.id)
  }
  assert.equal(actual.lifts[0].phase,'moving')
  assert.ok(Math.abs(actual.players[3].y-actual.lifts[0].y)<.000001)
  assert.ok(actual.players[1].reload>0)
  assert.ok(actual.players[9].spawnIn>0)
  assert.ok(actual.supplies.loot.some(p=>p.source==='drop'))
  assert.deepEqual(actual.projectiles.map(q=>q.kind).sort(),['flash','smoke'])
}

async function exercise(ctx,name,profile){
  const {pages,all,active,wait,pause,errors,summary:status,stop,boot,storage,origin,confirmRound}=ctx
  const owner=pages[0],contexts=pages.map(p=>p.context()),pageFor=id=>pages[seats.indexOf(id)]
  const allAtStart=await status('10 connected'),game=allAtStart[0].game
  const links=(await all(p=>p.evaluate(()=>window.links()))).flat()
  assert.equal(links.length,90)
  assert.ok(links.every(l=>l.state==='open'&&l.protocol==='udp'))
  const wallet=async context=>{
    const res=await context.request.get(origin()+'/api/session')
    assert.equal(res.status(),200)
    const {user,wallet}=await res.json()
    assert.ok(user)
    return wallet
  }
  await owner.evaluate(()=>window.endRound([2900,2500]))
  await confirmRound(1)
  await all(p=>wait(p,()=>window.electionState().round===2&&window.electionState().sync===0))
  const opening=await Promise.all(contexts.map(wallet))
  for(const [i,w] of opening.entries()){
    assert.equal(w.results.length,1)
    assert.equal(w.results[0].rounds.length,1)
    assert.equal(w.balance,13000+(i%2?700:1100))
  }
  await all((p,i)=>p.evaluate(options=>window.paceAndDelay(options),{
    hz:profile.hz[i],up:bySeat(profile.up),down:bySeat(profile.down),jitter:profile.jitter,
    loss:profile.jitter&&profile.up[i]>=55?4:0
  }))
  await wait(owner,()=>window.electionState().candidates.length===9)
  // Allow the actual measurements, including delayed ping replies, to
  // replace startup estimates. Never choose a successor in the fixture.
  await pause(9100)
  let view
  for(let attempt=0;attempt<16;attempt++){
    const snapshots=await all(check)
    const f=snapshots[0]
    if(f.standbys.length===2&&snapshots.every(s=>s.term===1&&s.plan===f.plan&&s.role.includes('第一备用')&&
      s.role.includes('第二备用')&&s.standbys.join()===f.standbys.join())){view=f;break}
    await pause(300)
  }
  assert.ok(view,'No shared standby order')
  const [primary,secondary]=view.standbys,out=[0,primary]
  assert.equal(new Set([...out,secondary]).size,3)
  console.log('election nominated',name,view.standbys,'candidates',JSON.stringify(view.candidates.map(m=>[m.id,Math.round(m.score),m.fps,m.links])))
  if(profile.jitter)assert.ok(view.standbys.some(id=>id!==5&&id!==1),'Selection still follows join order')
  await owner.keyboard.down('Tab')
  await owner.waitForSelector('#peerRole:visible')
  await owner.screenshot({path:'.qa/election-'+name+'.jpg',quality:90})
  await owner.keyboard.up('Tab')
  if(profile.offline)await stop()
  const opts={out,second:secondary,at:Date.now()+2400,tail:profile.jitter?210:0,silent:profile.silent}
  const cuts=(await all(p=>p.evaluate(args=>window.armFailure(args),opts))).filter(Boolean)
  assert.equal(cuts.length,2)
  const skew=Math.abs(cuts[1].at-cuts[0].at)
  console.log('election cut',name,JSON.stringify(cuts))
  assert.ok(skew<250,'Faults did not overlap')
  assert.deepEqual(cuts[0].standbys,view.standbys,'Plan changed before failure')
  if(profile.silent){
    const left=pages.filter((p,i)=>!out.includes(seats[i]))
    await Promise.all(left.map(p=>wait(p,()=>window.peerStatus().term===2&&window.peerStatus().connected===7)))
    assert.ok(Date.now()-opts.at>4000)
  }
  await Promise.all(out.map(id=>pageFor(id).close()))
  try{
    await all(p=>wait(p,()=>{const s=window.electionState();return s.term>=2&&s.playing&&s.connected===7}))
  }catch(e){console.log('election timeout',JSON.stringify((await all(check)).map(summary)));throw e}
  const alive=await all(check)
  console.log('election resumed',JSON.stringify(alive.map(summary)))
  assert.equal(alive.length,8)
  assert.deepEqual(alive.filter(s=>s.owns).map(s=>s.id),[secondary])
  for(const s of alive){
    assert.equal(s.game,game);assert.equal(s.referee,secondary);assert.equal(s.term,2)
    assert.ok(out.every(id=>s.players[id][4]&&s.players[id][5]>0))
    assert.ok(s.standbys.length===2&&s.standbys.every(id=>id!==secondary&&!out.includes(id)))
  }
  if(profile.offline){
    await boot()
    await all(p=>wait(p,()=>window.electionState().signal===1))
  }
  await all(p=>wait(p,()=>window.peerStatus().battlefield[4]>0))
  await pause(1400)
  const directory=new DatabaseSync(join(storage,'accounts.sqlite'),{readOnly:true})
  try{
    const chosen=directory.prepare('SELECT p.nickname FROM matches m JOIN participants p ON p.game=m.id AND p.route=m.leader WHERE m.id=?').get(game)
    assert.equal(chosen?.nickname,'Peer'+seats.indexOf(secondary),'Centre recognized another authority')
  }finally{directory.close()}
  await pageFor(secondary).evaluate(()=>window.finishEarly())
  await all(p=>p.waitForSelector('#overlay[data-outcome]',{timeout:14000}))
  await all(p=>wait(p,()=>window.electionState().sync===0&&!window.electionState().cloudError))
  const logs=await all(p=>p.evaluate(()=>window.electionLog()))
  const promoted=logs.find(r=>r.resume)
  const freshest=logs.map(l=>l.before).reduce((a,b)=>a.frame>b.frame?a:b)
  assert.equal(logs.filter(l=>l.resume).length,1)
  assert.equal(promoted,logs[alive.findIndex(p=>p.id===secondary)])
  console.log('election restored',freshest.tick,promoted.resume.tickNumber,'last ticks',logs.map(l=>l.before.tick).join('/'))
  compareResume(freshest,promoted.resume,out)
  if(profile.jitter)assert.ok(promoted.before.tick<freshest.tick,'Successor must recover a newer frame')
  const canonical=logs[0].end
  const frames=logs.map(l=>new Map(l.wire.filter(f=>f.term===2).map(f=>[f.frame,f])))
  const common=[...frames[0].keys()].filter(n=>frames.every(v=>v.has(n)))
  assert.ok(common.length>=25,'Too few common authoritative frames')
  const baseline=frames[alive.findIndex(s=>s.owns)],history=new Map()
  let catchups=0
  for(const group of frames)for(const [n,row] of group){
    assert.equal(row.hash,baseline.get(n)?.hash,'Live state mismatch '+n)
    if(row.history.length>1)catchups++
    for(const [tick,cars,poses] of row.history){
      const ref=history.get(tick)??{poses:[]}
      if(cars){
        if(ref.cars)assert.deepEqual(cars,ref.cars,'Lift history '+tick)
        ref.cars=cars
      }
      for(const [i,pose] of (poses??[]).entries())if(pose){
        if(ref.poses[i])assert.deepEqual(pose,ref.poses[i],'Player history '+tick)
        ref.poses[i]=pose
      }
      history.set(tick,ref)
    }
  }
  for(const n of common){
    const hashes=frames.map(group=>group.get(n).hash)
    assert.equal(hashes[0].length,64)
    assert.equal(new Set(hashes).size,1,'Different frame '+n)
  }
  const effects=promoted.resume.projectiles.concat(promoted.resume.pulses).map(q=>q.id)
  for(const log of logs){
    assert.deepEqual(log.terms,[1,2])
    assert.ok(log.first.tick>freshest.tick)
    assert.ok(log.samples>8)
    assert.deepEqual(log.problems,[])
    for(const id of effects){
      assert.equal(log.events.filter(e=>e.type==='effect'&&e.projectile===id).length,1,'Effect '+id)
      assert.ok(log.rendered.includes(id),'Render '+id)
    }
    assert.deepEqual(log.end.score,canonical.score)
    assert.deepEqual(log.end.players,canonical.players)
    assert.deepEqual(log.end.handover.reports,canonical.handover.reports)
  }
  const wallets=await Promise.all(contexts.map(wallet))
  const money=wallets.map((w,i)=>{
    const seat=seats[i],team=Number(seat>=5),result=w.results[0]
    const amounts=canonical.rounds.map(r=>3600-r.score[1-team])
    const earned=amounts[0]+amounts[1],balance=16000-3000+earned
    assert.equal(result.id,game)
    assert.equal(result.total.me,seat)
    assert.equal(result.rounds.length,2)
    assert.equal(result.total.money.balance,balance)
    assert.equal(result.total.money.earned,earned)
    assert.equal(w.balance,balance)
    assert.deepEqual(w.entries.map(e=>e.kind),['income','income','entry','welcome'])
    assert.deepEqual(w.entries.map(e=>e.amount),[amounts[1],amounts[0],-3000,16000])
    assert.equal(result.total.players[seat].standIn,out.includes(seat))
    assert.deepEqual(result.total.score,canonical.score)
    return {seat,team,amounts,balance}
  })
  // Query the actual centre after every browser has read the result.
  const db=new DatabaseSync(join(storage,'accounts.sqlite'),{readOnly:true})
  try{
    for(const [table,count] of Object.entries({results:20,accounts:10,ledger:40,round_scores:2}))
      assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,count,table)
  }finally{db.close()}
  const report={name,profile,plan:view.standbys,candidates:view.candidates,skewMs:skew,successor:secondary,
    transferMs:Math.round(Math.max(...logs.map(l=>l.first.at))-opts.at),
    survivorTicks:logs.map(l=>l.before.tick),previousTick:promoted.before.tick,restored:promoted.resume.tickNumber,
    common,catchups,rendered:logs.map(l=>l.samples),fps:logs.map(l=>Math.round(l.fps*10)/10),rounds:canonical.rounds,
    objects:{shots:promoted.resume.projectiles.length,pulses:promoted.resume.pulses.length,
      loot:promoted.resume.supplies.loot.length,lift:promoted.resume.lifts[0].y},money}
  await writeFile('.qa/election-'+name+'.json',JSON.stringify(report,null,2))
  assert.deepEqual(errors,[])
  console.log('PASS',name,JSON.stringify({...report,profile:undefined,candidates:undefined,common:common.length,money:money.map(r=>r.balance)}))
}
