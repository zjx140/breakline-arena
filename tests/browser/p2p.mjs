import assert from 'node:assert/strict'
import {readdir,writeFile} from 'node:fs/promises'
import {runPeers} from './p2p-harness.mjs'
const full=process.argv.includes('--full'),count=full?10:4
await runPeers(count,async({pages,all,active,connected,confirmRound,summary,state,join,signals,errors,wait,boot,stop,record,forbidden,pause,storage})=>{
  const begin=await summary('mesh')
  const gameId=begin[0].game
  // A channel can open one stats collection before the ICE pair appears.
  await all(p=>p.waitForFunction(async n=>{
    const links=await window.links()
    return links.length===n&&links.every(l=>l.type&&l.remote&&l.sent&&l.received)
  },count-1,{polling:300,timeout:12000}))
  const links=await all(p=>p.evaluate(()=>window.links()))
  const direct=['host','prflx']
  assert.ok(links.flat().every(l=>l.state==='open'&&direct.includes(l.type)&&direct.includes(l.remote)&&l.protocol==='udp'),JSON.stringify(links.flat()))
  assert.ok(links.flat().some(l=>l.sent>10000))
  await all(async p=>{
    assert.deepEqual(await p.evaluate(()=>window.writes.filter(w=>w.key!=='breakline-player-v1')),[])
  })
  assert.deepEqual(await readdir(storage),[])
  const [a,b,c]=pages
  const context=c.context()
  const oldSeat=(await state(c)).players[1][1]
  await c.close()
  await wait(a,()=>window.peerStatus().players[1][5]>0)
  const back=await join(2,context)
  await connected()
  assert.equal((await state(back)).players[1][1],oldSeat)
  await summary('guest returned')
  // Remove the signalling process. Existing direct channels and input
  // must keep working, including the transfer to a different browser.
  await stop()
  const before=await state(a)
  await b.keyboard.down('KeyD')
  await pause(400)
  await b.keyboard.up('KeyD')
  await wait(b,t=>window.peerStatus().tick>t+28,before.tick)
  await summary('signal offline')
  const start=Date.now()
  const old=await state(a)
  await a.close()
  await all(p=>wait(p,id=>window.peerStatus().referee===id&&window.peerStatus().playing,old.standbys[0]))
  const elapsed=Date.now()-start
  await connected()
  const switched=await summary('referee migrated')
  assert.ok(switched.every(p=>p.game===gameId&&p.players[0][5]>0&&p.term===2))
  assert.ok(switched.every(p=>p.tick>=old.tick-8))
  assert.ok(switched.every(p=>p.records===null))
  console.log('Transfer ms',elapsed,'fully connected ms',Date.now()-start)
  await boot()
  await pause(2300)
  const promoted=active()[switched.findIndex(p=>p.owns)]
  await promoted.evaluate(()=>window.endRound([2400,1800]))
  await all(p=>wait(p,()=>window.peerStatus().stage>0))
  const round=await summary('round 1')
  for(const r of round){
    assert.ok(r.remaining>175&&r.remaining<=180)
    assert.deepEqual(r.battlefield,[0,0,0,0,0,0])
    assert.equal(r.records.results.length,1)
    const result=r.records.results[0]
    assert.equal(result.rounds.length,1)
    assert.equal(result.total,undefined)
    assert.equal(result.rounds[0].players.length,10)
    assert.equal(r.records.balance,r.id>=5?14200:14800)
    assert.deepEqual(r.records.entries.map(e=>e.kind),['income','entry','welcome'])
    assert.ok(!forbidden.test(JSON.stringify(r.records)))
    assert.deepEqual(r.history,[])
  }
  await confirmRound(1,{cancel:true,beforeLast:async()=>{
    // The final player is still choosing their loadout past the former
    // five-second automatic restart. Everyone must see the same first round.
    if(!full)await all(p=>wait(p,()=>window.peerStatus().remaining<175))
    const pending=await all(state)
    assert.ok(pending.every(r=>r.round===1&&r.stage&&r.ready.length===pending.length-1))
  }})
  const next=await summary('round 2')
  assert.ok(next.every(p=>p.records.results[0].rounds.length===1))
  // Explicitly relinquish authority. The new host should preserve the
  // remaining peer's seat but immediately free the departing player's slot.
  await promoted.keyboard.press('p')
  await promoted.click('[data-action=home]')
  await promoted.waitForSelector('#lobby:visible')
  await promoted.close()
  const nextHost=active()[0]
  await all(p=>wait(p,()=>window.peerStatus().term===3&&window.peerStatus().playing))
  const second=await summary('voluntary migration')
  assert.ok(second.every(p=>p.players[old.standbys[0]][4]&&!p.players[old.standbys[0]][5]))
  const owner=active()[second.findIndex(p=>p.owns)]??nextHost
  await owner.evaluate(()=>window.endRound([800,1900]))
  await all(p=>p.waitForSelector('#overlay[data-outcome]'))
  const final=await all(state)
  for(const r of final){
    assert.ok(r.released)
    const result=r.records.results[0]
    assert.equal(result.id,gameId)
    assert.equal(result.rounds.length,2)
    assert.deepEqual(result.total.wins,[1,1])
    assert.equal(result.total.result,'draw')
    assert.equal(result.total.players.length,10)
    assert.equal(r.records.balance,r.id>=5?17000:16500)
    assert.deepEqual(r.records.entries.map(e=>e.kind),['income','income','entry','welcome'])
    assert.equal(r.history.length,1)
    assert.equal(r.history[0].money.balance,r.records.balance)
    assert.ok(!forbidden.test(JSON.stringify(r.records)))
  }
  await active()[0].screenshot({path:'.qa/p2p-results.jpg',quality:90})
  const review=active()[0]
  await review.click('[data-action=home]')
  await review.reload()
  await review.click('[data-page=career]')
  await review.click('[data-action=report0]')
  assert.equal(await review.locator('.boards tbody tr').count(),10)
  for(const n of [1,2]){
    await review.click('[data-action=result'+n+']')
    assert.equal(await review.locator('.boards tbody tr').count(),10)
  }
  await review.click('[data-action=total]')
  await review.screenshot({path:'.qa/p2p-archive.jpg',quality:91})
  assert.deepEqual(await readdir(storage),[])
  assert.deepEqual(errors,[])
  const result={gameId,count,elapsed,signals:[...signals],links,record,score:final[0].records.results[0].total.score}
  await writeFile('.qa/p2p-report'+(full?'-full':'')+'.json',JSON.stringify(result,null,2))
  console.log('All direct links, both transfers, wallet, score and memory cleanup passed')
})
