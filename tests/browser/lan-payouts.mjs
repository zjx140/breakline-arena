import assert from 'node:assert/strict'
import {runPeers} from './p2p-harness.mjs'

// All ten participants keep their own ledger. Exercise the round-end
// barrier with ten actual browsers, then reopen every profile from disk.
await runPeers(10,async({pages,all,summary,wait,forbidden,stop,boot,origin})=>{
  const start=await summary('ten direct players')
  assert.ok(start.every(p=>p.wallet===13000&&p.records===null))
  const game=start[0].game
  const [first]=pages
  await first.evaluate(()=>window.endRound([600,600]))
  await all(p=>wait(p,()=>window.peerStatus().stage>0))
  const settled=await summary('first settlement')
  for(const p of settled){
    assert.deepEqual(p.battlefield,[0,0,0,0,0,0])
    assert.equal(p.records.balance,16000)
    assert.equal(p.records.results[0].rounds[0].money.earned,3000)
    assert.equal(p.records.results[0].total,undefined)
    assert.deepEqual(p.records.entries.map(e=>e.kind),['income','entry','welcome'])
  }
  await first.screenshot({path:'.qa/payout-round.jpg',quality:90})
  await all(p=>wait(p,()=>window.peerStatus().round===2))
  await all(async(p,i)=>{
    assert.deepEqual(await p.evaluate(()=>window.peerStatus().records),settled[i].records)
  })
  await first.evaluate(()=>window.endRound([910,0]))
  await all(p=>p.waitForSelector('#moneyReport'))
  const results=await all(async(p,i)=>{
    const data=await p.evaluate(()=>JSON.parse(localStorage.getItem('breakline-room-coins-v1')))
    const team=Number(start[i].id>=5)
    const amount=team?2690:3600
    const balance=16000+amount
    assert.equal(data.balance,balance)
    assert.deepEqual(data.entries.map(e=>e.kind),['income','income','entry','welcome'])
    assert.equal(data.entries[0].amount,amount)
    assert.equal(data.entries[0].receipt.spent,0)
    const s=data.results[0]
    assert.equal(s.id,game)
    assert.equal(s.rounds.length,2)
    assert.deepEqual(s.total.wins,[1,0])
    assert.equal(s.total.money.balance,balance)
    assert.equal(s.total.money.spent,3000)
    assert.equal(s.total.money.earned,amount+3000)
    assert.ok(!forbidden.test(JSON.stringify(data)))
    assert.equal(await p.textContent('#moneyReport .cash'),balance.toLocaleString('zh-CN'))
    const writes=await p.evaluate(()=>window.writes.filter(e=>e.key==='breakline-room-coins-v1'))
    assert.equal(writes.length,2)
    await p.click('[data-action=home]')
    assert.equal(await p.textContent('#coins'),balance.toLocaleString('zh-CN'))
    return data
  })
  await stop()
  await boot()
  await all(async(p,i)=>{
    await p.goto(origin())
    await p.waitForSelector('#wallet:visible')
    assert.equal(await p.textContent('#coins'),results[i].balance.toLocaleString('zh-CN'))
    const value=await p.evaluate(()=>localStorage.getItem('breakline-room-coins-v1'))
    assert.deepEqual(JSON.parse(value),results[i])
    await p.click('[data-page=career]')
    await p.click('[data-action=report0]')
    assert.equal(await p.locator('.boards tbody tr').count(),10)
    assert.equal(await p.locator('[data-action^=result]').count(),2)
  })
  console.log('Ten local accounts, 20 one-time round settlements, ten totals and no writes during play.')
})
