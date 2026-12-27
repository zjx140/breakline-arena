import assert from 'node:assert/strict'
import {runPeers} from './p2p-harness.mjs'

// Rejoin with the same browser profile but a new page. The only possible
// source of a live seat is the memory held by another browser.
await runPeers(3,async({pages,all,active,join,summary,connected,state,wait,pause,origin})=>{
  const [a,b,c]=pages
  const before=await summary('ready')
  const game=before[0].game
  const user=b.context(),seat=before[1].players[5][1]
  await b.mouse.down()
  await pause(340)
  await b.mouse.up()
  await wait(a,()=>window.peerStatus().players[5][8]<30)
  await b.close()
  await wait(c,()=>window.peerStatus().players[5][5]>0)
  await a.keyboard.down('Tab')
  await a.waitForSelector('#board .stand-in')
  assert.match(await a.textContent('#board'),/Peer1AI 暂代/)
  await a.screenshot({path:'.qa/p2p-held.jpg',quality:90})
  await a.keyboard.up('Tab')
  const replacement=await join(1,user)
  await connected()
  const restored=await state(replacement)
  assert.equal(restored.players[5][1],seat)
  assert.equal(restored.game,game)
  assert.equal(restored.wallet,13000)
  assert.ok(!restored.records)
  // Simulate loss of the referee's own network without closing its
  // page. On return it must follow the new referee, not overwrite it.
  const transfer=Date.now()
  const successor=(await state(a)).standbys[0]
  await a.context().setOffline(true)
  await a.waitForSelector('#rejoinSeconds:visible')
  assert.equal((await state(a)).owns,false)
  await wait(c,id=>window.peerStatus().referee===id&&window.peerStatus().playing,successor)
  const moved=await state(c)
  assert.equal(moved.game,game)
  await a.context().setOffline(false)
  await connected()
  const after=await summary('isolated referee returned')
  assert.ok(after.every(s=>s.game===game&&s.referee===successor&&s.term===2&&s.tick>=moved.tick))
  assert.ok(after.every(s=>s.wallet===13000&&s.records===null))
  console.log('Offline and recovery in',Date.now()-transfer,'ms without duplicate authority.')
  const departing=successor===5?replacement:c
  const oldLife=restored.players[successor][1]
  await departing.keyboard.press('p')
  await departing.click('[data-action=home]')
  await wait(a,({n,id})=>{
    const s=window.peerStatus()
    return s.playing&&s.term===3&&s.players?.[id][1]!==n
  },{n:oldLife,id:successor})
  assert.ok(!(await state(a)).players[successor][5])
  assert.equal((await state(departing)).records,null)
  await departing.close()
  // Without a browser remaining, a new game cannot resurrect the old one.
  const oldProfile=a.context()
  await Promise.all(active().map(p=>p.close()))
  await pause(550)
  const started=await join(0,oldProfile)
  assert.notEqual((await state(started)).game,game)
  assert.equal((await state(started)).records,null)
  assert.equal((await started.request.get(origin()+'/wallet')).status(),404)
  await started.keyboard.press('p')
  await started.click('[data-action=home]')
  assert.equal((await state(started)).released,true)
  console.log('Guest recovery, free return, immediate exit and last-browser loss passed')
})

// Restore networking before the usual 350 ms election grace period. An
// open channel alone must never be mistaken for an active referee.
await runPeers(3,async({pages,summary,connected,all,state,wait,pause})=>{
  const initial=await summary('brief outage')
  for(let i=0;i<2;i++){
    const p=pages[(await all(state)).findIndex(s=>s.owns)],prior=await state(p)
    assert.ok(prior.owns)
    await p.mouse.down()
    await pause(170)
    const start=Date.now()
    const id=(await state(p)).standbys[0]
    await p.context().setOffline(true)
    await wait(p,()=>window.peerStatus().waiting)
    await pause(30)
    await p.context().setOffline(false)
    const offline=Date.now()-start
    await p.mouse.up()
    await connected()
    await all(q=>wait(q,n=>window.peerStatus().tick>n+12,prior.tick))
    const next=await summary('fast return')
    assert.ok(next.every(s=>s.referee===id&&s.term===prior.term+1&&s.game===initial[0].game))
    assert.ok(next.every(s=>s.wallet===13000&&s.records===null))
    assert.deepEqual(next.map(s=>s.players[s.id][1]),initial.map(s=>s.players[s.id][1]))
    console.log('Outage ms',offline,'all advancing ms',Date.now()-start)
  }
})
