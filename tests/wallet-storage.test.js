import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP} from '../src/match.js'
import {RoundBook,account,prices} from '../src/economy.js'
import {INTERMISSION} from '../src/rounds.js'

function storage(){
  const values=new Map()
  return {values,getItem:key=>values.get(key)??null,removeItem:key=>values.delete(key),
    setItem(key,value){values.set(key,value)}}
}
const key='breakline-room-coins-v1'
const forbidden=/"(x|y|z|yaw|pitch|inputs|loadouts|supplies|loot|ammo|projectiles|playerKey|ticket|waiting|pending|members|session|pulses|clouds|inventoryVersion)":/
async function device(t,name){
  const local=storage(),session=storage()
  const originals=['localStorage','sessionStorage'].map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
  for(const [i,k] of ['localStorage','sessionStorage'].entries())
    Object.defineProperty(globalThis,k,{configurable:true,value:i?session:local})
  t.after(()=>['localStorage','sessionStorage'].forEach((k,i)=>{
    if(originals[i])Object.defineProperty(globalThis,k,originals[i])
    else delete globalThis[k]
  }))
  const mod=await import('../src/wallet.js?device='+name)
  const state=new Match(1,'harbor',null,Math.random,2),book=new RoundBook(null)
  const me=state.join({name:'Test'},book)
  const sample=()=>mod.settleFrame(true,'game',state,me,book.snapshot())
  const end=score=>{state.score=score;state.time=STEP;state.tick();return sample()}
  return {local,session,state,sample,mod,book,end,me}
}

test('provisional entry, purchases and movement do not write any local or session state',async t=>{
  const {sample,state,local,session,me,book}=await device(t,1)
  assert.equal(sample().balance,13000)
  Object.assign(me,{hp:0,spawnIn:STEP})
  const cost=prices.armor5*.8
  state.planGear(0,{armorTier:5,cost})
  state.tick()
  assert.equal(book.selected.armorTier,5)
  assert.equal(sample().balance,13000-cost)
  assert.equal(local.values.size,0)
  assert.equal(session.values.size,0)
})
test('each round commits once, survives reload and records the final ten-player table with no world data',async t=>{
  const {sample,state,local,session,me,book,end}=await device(t,2)
  Object.assign(me,{kills:2,damage:85,critical:1,deaths:1})
  const one=end([3000,2400])
  assert.equal(one.balance,14200)
  const saved=JSON.parse(local.getItem(key)),series=saved.results[0]
  assert.equal(series.rounds.length,1)
  assert.equal(series.total,undefined)
  assert.equal(series.rounds[0].players[0].damage,85)
  assert.equal(series.rounds[0].players.length,10)
  assert.deepEqual(series.rounds[0].score,[3000,2400])
  assert.deepEqual(saved.entries.map(e=>e.kind),['income','entry','welcome'])
  const first=local.getItem(key)
  sample()
  assert.equal(state.setReady(me.id,{round:1,ready:true}),true)
  state.tick(INTERMISSION)
  sample()
  assert.equal(first,local.getItem(key))
  const afterReload=await import('../src/wallet.js?reload=2')
  const again=()=>afterReload.settleFrame(true,'game',state,me,book.snapshot())
  assert.equal(again().balance,14200)
  me.kills++;me.damage+=50
  state.score=[500,3000];state.time=STEP;state.tick()
  const report=again()
  assert.equal(report.balance,14800)
  assert.equal(again().balance,14800)
  const final=JSON.parse(local.getItem(key))
  assert.equal(final.results.length,1)
  assert.equal(final.results[0].rounds.length,2)
  assert.equal(final.results[0].rounds[1].players[0].damage,50)
  assert.equal(final.results[0].total.players[0].damage,135)
  assert.equal(final.results[0].total.players[0].kills,3)
  assert.equal(final.results[0].total.result,'draw')
  assert.equal(final.results[0].total.money.spent,3000)
  assert.equal(final.results[0].total.money.earned,1800)
  assert.deepEqual(final.entries.map(e=>e.kind),['income','income','entry','welcome'])
  assert.ok(!forbidden.test(local.getItem(key)))
  assert.equal(session.values.size,0)
})
test('a failed final write retries the completed settlement only and never doubles an award',async t=>{
  const {end,mod,local,session}=await device(t,3)
  const set=local.setItem
  local.setItem=()=>{throw Error('full')}
  const settled=end([1300,1600])
  assert.equal(settled.balance,15000)
  assert.equal(local.getItem(key),null)
  assert.ok(mod.walletPending(true))
  assert.ok(!forbidden.test(session.getItem(key+'-pending')))
  const reload=await import('../src/wallet.js?reload=3')
  assert.equal(reload.lobbyWallet(true).balance,15000)
  local.setItem=set
  reload.refreshWallets()
  assert.equal(session.values.size,0)
  assert.equal(reload.walletPending(true),false)
  assert.equal(JSON.parse(local.getItem(key)).entries.filter(r=>r.kind==='income').length,1)
  assert.equal(account(JSON.parse(local.getItem(key))).balance,15000)
})
