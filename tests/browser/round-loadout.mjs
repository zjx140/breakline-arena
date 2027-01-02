import {runPeers} from './p2p-harness.mjs'
import {mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {prices} from '../../src/economy.js'
import {ARMOR_GAIN,HEALTH_GAIN} from '../../src/supplies.js'

const timed=process.argv.includes('--timeout')
const root='.qa/output/playwright/loadout'
await mkdir(root,{recursive:true})
function inspect(){
  window.packs=()=>state.loot.filter(p=>p.source==='health'||p.source==='armor')
    .map(({id,x,y,z,source})=>({id,x,y,z,source}))
  window.walkTo=source=>{
    const game=roomLink.room.sim
    const item=game.loot.find(p=>p.source===source)
    const p=game.players[5]
    Object.assign(p,{x:item.x,y:item.y,z:item.z,vy:0,shield:30,hp:40,armor:10})
    return item.id
  }
  window.shortenBreak=()=>{roomLink.room.sim.intermission=.25}
  window.currentKit=()=>({active:me.primary,planned:me.next?.primary,remaining:state.breakSeconds})
}

await runPeers(2,async({pages,wait,state,all,pause})=>{
  const [owner,guest]=pages
  await all(p=>wait(p,()=>window.packs().length>=2))
  const packs=await owner.evaluate(()=>window.packs())
  assert.deepEqual(await guest.evaluate(()=>window.packs()),packs)
  for(const [source,field,amount] of [['health',6,40+HEALTH_GAIN],['armor',7,10+ARMOR_GAIN]]){
    const id=await owner.evaluate(type=>window.walkTo(type),source)
    await guest.waitForSelector('#lootAction[data-recovery="'+source+'"]:visible')
    await guest.keyboard.press('e')
    await all(p=>wait(p,({field,amount,id})=>!window.packs().some(d=>d.id===id)&&
      window.peerStatus().players[5][field]===amount,{field,amount,id}))
  }
  console.log('Same random drops, both authoritative pickups synchronized')
  await owner.evaluate(()=>window.endRound([1900,2000]))
  await all(p=>p.waitForSelector('#roundReady:visible'))
  const start=Date.now(),wallet=(await state(guest)).wallet
  await owner.click('#roundReady')
  await guest.waitForFunction(()=>document.getElementById('roundReadyCount').textContent==='已确认 1 / 2')
  await guest.click('#roundGear')
  await guest.click('[data-action=idm4]')
  assert.equal(await guest.locator('.purchase').getAttribute('data-cost'),String(prices.m4))
  await guest.waitForFunction(()=>document.getElementById('shopTimer').textContent.includes('换装剩余'))
  await guest.screenshot({path:root+'/armory.png'})
  if(!timed)await owner.evaluate(()=>window.shortenBreak())
  await owner.waitForFunction(()=>document.getElementById('roundSeconds')?.textContent==='00:00',null,{timeout:200000})
  if(timed)assert.ok(Date.now()-start>=178000)
  await pause(2200)
  for(const p of pages){
    const s=await state(p)
    assert.equal(s.round,1)
    assert.deepEqual(s.ready,[0])
    assert.equal(s.remaining,0)
    assert.equal(await p.textContent('#roundSeconds'),'00:00')
  }
  assert.equal(await guest.textContent('#shopTimer'),'等待全员确认')
  await owner.screenshot({path:root+'/overtime.png'})
  console.log('No automatic release after',Date.now()-start,'ms, still 1/2')
  await guest.click('[data-action=equip]')
  await guest.waitForSelector('#overlay',{state:'hidden'})
  await guest.waitForFunction(()=>window.currentKit().planned==='m4')
  assert.match(await guest.textContent('#roundKit'),/M4A4/)
  assert.equal((await state(guest)).wallet,wallet)
  await guest.click('#roundReady')
  await all(p=>wait(p,()=>window.peerStatus().round===2&&document.getElementById('roundBreak').hidden))
  assert.equal((await guest.evaluate(()=>window.currentKit())).active,'m4')
  assert.equal((await state(guest)).wallet,wallet-prices.m4)
  await owner.evaluate(()=>window.endRound([3600,0]))
  await all(p=>p.waitForSelector('#moneyReport'))
  const stats=await state(guest)
  assert.equal(stats.records.entries.filter(e=>e.kind==='change').length,1)
  assert.equal(stats.records.entries.filter(e=>e.kind==='entry').length,1)
  console.log('PASS upgraded loadout only billed once on the next spawn')
},{probe:inspect,viewport:{width:1120,height:720}})
