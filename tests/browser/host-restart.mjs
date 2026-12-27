import assert from 'node:assert/strict'
import {runPeers} from './p2p-harness.mjs'

// No shutdown hint from the departing referee. Kill the directory as well,
// and let the remaining browsers detect the lost channel independently.
await runPeers(3,async({pages,all,join,stop,boot,state,summary,connected,pause,wait})=>{
  const [a,b,c]=pages,context=a.context()
  const start=await summary('start')
  await stop()
  const first=await state(c)
  await wait(c,t=>window.peerStatus().tick>t+40,first.tick)
  await a.evaluate(()=>window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),{capture:true}))
  const time=Date.now()
  const successor=(await state(a)).standbys[0]
  await a.close()
  await all(p=>wait(p,id=>window.peerStatus().referee===id&&window.peerStatus().playing,successor))
  const elapsed=Date.now()-time
  const resumed=await summary('crash')
  assert.ok(resumed.every(r=>r.game===start[0].game&&r.players[0][5]>0&&r.term===2))
  console.log('Abrupt loss with no signalling host: transfer',elapsed,'ms')
  await boot()
  await pause(2800)
  const again=await join(0,context)
  await connected()
  const next=await summary('former leader is a normal peer')
  assert.ok(next.every(r=>r.referee===successor&&r.game===start[0].game))
  assert.equal((await state(again)).owns,false)
  await again.close()
  await wait(b,()=>window.peerStatus().players[0][5]>0)
  const heldAt=Date.now()
  await all(p=>p.waitForFunction(()=>!window.peerStatus().players[0][5],null,{timeout:68000,polling:120}))
  const elapsedHold=Date.now()-heldAt
  assert.ok(elapsedHold>57500&&elapsedHold<63000)
  assert.ok((await state(c)).players[0][1]>first.players[0][1])
  assert.ok((await state(b)).records===null)
  console.log('AI seat released at',elapsedHold,'ms. No active-round writes.')
})
