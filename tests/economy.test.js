import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP} from '../src/match.js'
import {armorTypes,TEAM_POINTS} from '../src/rules.js'
import {INTERMISSION} from '../src/rounds.js'
import {modules,weapons,validateGear} from '../src/gear.js'
import {account,RoundBook,relieve,prices,quote,weaponPrice,teamIncome,budgetGear,
  STARTING_GOLD,RELIEF_TARGET,MIN_KIT,chargeFor} from '../src/economy.js'
import {totalMoney,walletPage} from '../src/economy-ui.js'

function setup(rounds=1,balance=STARTING_GOLD,gear={}){
  const m=Match.fromSettings({roundCount:rounds})
  const wallet=account({balance}),book=new RoundBook(wallet)
  const p=m.join(gear,book)
  for(let i=1;i<10;i++)m.join({name:'其他'+i})
  return {m,wallet,book,p}
}
const dead=p=>Object.assign(p,{hp:0,spawnIn:3})

test('an old ledger can show the last earned and net amounts without replaying any credits',()=>{
  const wallet={balance:12500,entries:[
    {kind:'entry',amount:-3000,balance:12500,round:2},
    {kind:'income',amount:3000,balance:15500,round:1},
    {kind:'discount',amount:-500,balance:12500,round:1},
    {kind:'entry',amount:-3000,balance:13000,round:1},
    {kind:'welcome',amount:16000,balance:16000}
  ]}
  const before=structuredClone(wallet)
  const html=walletPage(wallet,true)
  assert.match(html,/开局前 16,000 → 结算后 15,500/)
  assert.match(html,/净变化 <b class="expense">−500/)
  assert.deepEqual(wallet,before)
  const truncated=walletPage({...wallet,entries:wallet.entries.slice(0,2)},true)
  assert.match(truncated,/入账后 15,500/)
  assert.ok(!truncated.includes('净变化'))
})
function revive(m,p){
  p.spawnIn=STEP
  m.tick()
  assert.equal(p.hp,100)
}
function finish(m,score){
  m.time=STEP
  m.score=score.slice()
  m.tick()
}
function nextRound(m){
  for(const p of m.players)if(!p.bot)assert.ok(m.setReady(p.id,{round:m.round,ready:true}))
  m.tick(INTERMISSION)
}

test('all 34 game items, five armors, three modules and cores are priced consistently',()=>{
  const guns=Object.values(weapons).filter(w=>w.mode)
  assert.equal(guns.length,34)
  for(const w of guns){
    assert.ok(Number.isInteger(prices[w.id])&&prices[w.id]>0)
    assert.equal(prices[w.id],weaponPrice(w))
    assert.ok(weaponPrice({...w,damage:w.damage+20})>prices[w.id])
    assert.ok(weaponPrice({...w,mode:'auto'})>weaponPrice({...w,mode:'single'}))
  }
  for(const id of [...Object.keys(modules),'flare','drift'])assert.ok(prices[id]>0)
  for(const id of ['standard','blade','orb'])assert.equal(prices[id],0)
  for(const a of armorTypes)assert.ok(prices['armor'+a.tier]>(prices['armor'+(a.tier-1)]||0))
  const lowest=kind=>Math.min(...guns.filter(w=>(w.kind==='pistol')===kind).map(w=>prices[w.id]))
  assert.equal(lowest(false)+lowest(true)+prices.armor1,MIN_KIT)
  assert.equal(MIN_KIT,1900)
  assert.equal(quote({}).total,3000)
  assert.ok(quote({}).total<TEAM_POINTS)
  assert.ok(RELIEF_TARGET>=MIN_KIT)
})

test('only validated equipped items are charged, sharing a module across slots costs once',()=>{
  const gear={primary:'mp9',secondary:'usp',armorTier:4,mods:{
    mp9:['steady','quiet','flare','quiet','invalid'],usp:['quiet','steady','drift'],ak:['focus']}}
  const full=quote(gear)
  assert.equal(full.total,prices.mp9+prices.usp+prices.armor4+prices.steady+prices.quiet+prices.flare+prices.drift)
  assert.equal(quote(gear,full.items.map(i=>i.id),true).total,0)
  assert.equal(quote(gear,[],true).total,full.total*.8)
  assert.equal(quote({primary:'invalid',secondary:'orb',armorTier:100,coins:999999,owned:['ak']}).total,3000)
  assert.equal(chargeFor('quiet',['quiet'],true),0)
})

test('first visit is a single grant, zero is a valid balance and relief is an idempotent top-up',()=>{
  const wallet=account()
  assert.equal(wallet.balance,16000)
  assert.equal(wallet.entries.length,1)
  assert.equal(wallet.entries[0].kind,'welcome')
  wallet.balance=0
  const saved=account(JSON.parse(JSON.stringify(wallet)))
  assert.equal(saved.balance,0)
  assert.equal(relieve(saved),2400)
  assert.equal(relieve(saved),0)
  assert.deepEqual(saved.entries.map(e=>e.kind),['aid','welcome'])
  assert.equal(relieve(account({balance:MIN_KIT})),0)
  assert.equal(relieve(account({balance:MIN_KIT-1})),501)
})

test('each side receives full enemy power loss individually regardless of score, kills or join time',()=>{
  const m=Match.fromSettings({roundCount:2})
  const accounts=[]
  for(let n=0;n<10;n++){
    if(n===6)m.score=[3100,1400]
    const book=new RoundBook(),p=m.join({name:'玩家'+n},book)
    p.damage=n*212;p.kills=n
    accounts.push({p,book,before:book.wallet.balance})
  }
  finish(m,[2700,600])
  assert.deepEqual(m.rounds[0].income,[3000,900])
  for(const {p,book,before} of accounts){
    const earned=p.team?900:3000
    assert.equal(p.earned,earned)
    assert.equal(book.wallet.balance,before+earned)
    assert.equal(book.receipts[0].earned,earned)
    book.settle(1,3600)
    m.snapshot()
    assert.equal(book.wallet.balance,before+earned)
  }
  nextRound(m)
  for(const {book} of accounts){
    assert.equal(book.current.spent,0)
    assert.equal(book.current.round,2)
    assert.equal(book.wallet.entries.filter(e=>e.kind==='entry').length,1)
  }
  finish(m,[0,1587])
  for(const {p,book,before} of accounts){
    const earned=p.team?4500:5013
    assert.equal(p.earned,earned)
    assert.equal(book.wallet.balance,before+earned)
    assert.deepEqual(totalMoney(book.snapshot()),{earned,spent:3000,saved:0,aid:0,balance:before+earned})
  }
  assert.deepEqual(teamIncome([0,0]),[3600,3600])
  assert.deepEqual(teamIncome([3600,3600]),[0,0])
  assert.deepEqual(teamIncome([200,200]),[3400,3400])
})

test('a player entering at intermission pays and earns starting with the next round',()=>{
  const {m}=setup(2)
  finish(m,[200,0])
  m.leave(1)
  const book=new RoundBook()
  const p=m.join({},book)
  assert.equal(book.wallet.balance,STARTING_GOLD)
  assert.deepEqual(book.receipts,[])
  nextRound(m)
  assert.equal(book.wallet.balance,STARTING_GOLD-3000)
  finish(m,[300,400])
  assert.equal(book.receipts.length,1)
  assert.equal(book.receipts[0].earned,p.team?3300:3200)
})

test('respawn, round changes and returning to a previous loadout preserve all purchases in the match',()=>{
  const {m,p,book,wallet}=setup(2)
  assert.equal(wallet.balance,13000)
  dead(p);revive(m,p)
  assert.equal(wallet.balance,13000)
  dead(p)
  const load={primary:'m4',secondary:'usp',armorTier:4,mods:{m4:['steady','quiet','flare']}}
  const full=prices.m4+prices.armor4+prices.steady+prices.quiet+prices.flare
  assert.equal(m.planGear(p.id,{...load,cost:full*.8}).cost,full*.8)
  assert.equal(wallet.balance,13000)
  assert.equal(book.current.saved,0)
  revive(m,p)
  assert.equal(p.primary,'m4')
  assert.equal(wallet.balance,13000-full*.8)
  assert.equal(book.current.saved,full*.2)
  assert.equal(m.planGear(p.id,{}).cost,0)
  dead(p);revive(m,p)
  assert.equal(p.primary,'ak')
  assert.equal(m.planGear(p.id,load).cost,0)
  dead(p);revive(m,p)
  assert.equal(p.primary,'m4')
  assert.equal(wallet.balance,13000-full*.8)
  finish(m,[300,0]);nextRound(m)
  assert.equal(book.current.spent,0)
  assert.equal(wallet.balance,13000-full*.8+3600)
  assert.ok(book.owned.includes('ak'))
  assert.equal(quote(load,book.owned).total,0)
  assert.deepEqual(validateGear(p),validateGear(load))
  assert.equal(m.planGear(p.id,{}).cost,0)
  dead(p);revive(m,p)
  assert.equal(p.primary,'ak')
  assert.equal(wallet.balance,13000-full*.8+3600)
  assert.equal(book.current.saved,0)
  assert.deepEqual(wallet.entries.map(e=>e.kind),['income','discount','entry'])
})

test('intermission changes buy only new items and are charged once when applied',()=>{
  const {m,p,book,wallet}=setup(3)
  finish(m,[0,600])
  const swap={primary:'m4',mods:{m4:['steady']}}
  assert.ok(m.planGear(p.id,{...swap,cost:0}).error)
  assert.equal(m.planGear(p.id,swap).cost,prices.m4+prices.steady)
  assert.equal(wallet.balance,16000)
  nextRound(m)
  assert.equal(book.current.spent,prices.m4+prices.steady)
  assert.equal(wallet.balance,13650)
  assert.equal(p.primary,'m4')
  finish(m,[300,600])
  assert.equal(m.planGear(p.id,{mods:{ak:['steady']},cost:0}).cost,0)
  nextRound(m)
  assert.equal(book.current.spent,0)
  assert.equal(wallet.balance,16650)
  assert.equal(p.primary,'ak')
  assert.deepEqual(p.mods.ak,['steady'])
  assert.deepEqual(wallet.entries.map(e=>e.kind),['income','change','income','entry'])
})

test('a confirmed change awaiting spawn keeps its discount when the round ends first',()=>{
  const {m,p,book,wallet}=setup(2)
  dead(p)
  const cost=prices.armor5*.8
  assert.equal(m.planGear(p.id,{armorTier:5,cost}).cost,cost)
  finish(m,[200,0])
  assert.equal(wallet.balance,16600)
  nextRound(m)
  assert.equal(p.armorTier,5)
  assert.equal(wallet.balance,16600-cost)
  assert.equal(book.current.saved,prices.armor5-cost)
  dead(p);revive(m,p)
  assert.deepEqual(wallet.entries.map(e=>e.kind),['discount','income','entry'])
})

test('rejoining a later round restores the paid kit, while a separate match charges a fresh entry',()=>{
  const {m,p,book,wallet}=setup(3)
  m.leave(p.id)
  finish(m,[200,0]);nextRound(m)
  const rejoined=m.join({primary:'awp'},book)
  assert.equal(rejoined.primary,'ak')
  assert.equal(wallet.balance,13000)
  assert.equal(book.current.spent,0)
  finish(m,[600,600]);nextRound(m)
  assert.equal(wallet.balance,16000)
  finish(m,[0,0])
  assert.deepEqual(totalMoney(book.snapshot()),{earned:6600,spent:3000,saved:0,aid:0,balance:19600})
  const replay=new Match(),fresh=new RoundBook(wallet)
  replay.join({},fresh)
  assert.equal(wallet.balance,16600)
  assert.equal(wallet.entries.filter(e=>e.kind==='entry').length,2)
})

test('live edits are full price, replacements supersede pending changes, and an unused order never debits',()=>{
  const {m,p,wallet}=setup()
  assert.equal(m.planGear(p.id,{primary:'awp'}).cost,prices.awp)
  assert.equal(m.planGear(p.id,{primary:'mp9'}).cost,prices.mp9)
  assert.equal(wallet.balance,13000)
  dead(p);revive(m,p)
  assert.equal(wallet.balance,13000-prices.mp9)
  dead(p)
  assert.equal(m.planGear(p.id,{primary:'awp'}).cost,prices.awp*.8)
  finish(m,[3600,3600])
  assert.equal(wallet.balance,13000-prices.mp9)
  assert.equal(wallet.entries.filter(i=>i.kind==='discount').length,0)
})

test('server rejects forged prices, stale orders and overspending without changing the saved kit',()=>{
  const {m,p,wallet}=setup(1,3100)
  const attempt={primary:'awp',discount:true,balance:1000000,owned:['awp']}
  for(const invalid of [{cost:0},{life:0},{round:2},{cost:prices.awp*.8},{}]){
    assert.ok(m.planGear(p.id,{...attempt,...invalid}).error)
    assert.equal(p.next,null)
    assert.equal(wallet.balance,100)
  }
  dead(p)
  assert.ok(m.planGear(p.id,attempt).error)
  revive(m,p)
  assert.equal(p.primary,'ak')
  assert.equal(wallet.balance,100)
})

test('relief never triggers a new purchase or an automatic downgrade within a match',()=>{
  const {m,p,wallet,book}=setup(3,3000)
  assert.equal(wallet.balance,0)
  finish(m,[200,3300])
  assert.equal(book.receipts[0].earned,300)
  assert.equal(book.receipts[0].aid,2100)
  assert.equal(wallet.balance,2400)
  nextRound(m)
  assert.equal(wallet.balance,2400)
  assert.equal(book.current.budget,false)
  assert.deepEqual(validateGear(p),validateGear({}))
  finish(m,[555,0])
  assert.equal(book.receipts[1].aid,0)
  nextRound(m)
  assert.deepEqual(validateGear(p),validateGear({}))
  assert.equal(wallet.balance,6000)
  assert.deepEqual(wallet.entries.map(e=>e.kind),['income','aid','income','entry'])
  assert.equal(book.current.budget,false)
})

test('ground pickups, disposal and resupply do not transfer paid ownership or debit gold',()=>{
  const {m,p,book,wallet}=setup()
  const item=m.loot.find(d=>d.source==='mod')
  Object.assign(p,{x:item.x,y:item.y,z:item.z})
  const act=(action,target)=>m.interact(p.id,{action,target,life:p.life,version:p.inventoryVersion,slot:p.slot})
  assert.match(act('take',item.id),/已装配/)
  assert.ok(!book.owned.includes(item.mod))
  assert.match(act('drop'),/已丢弃/)
  const d=m.loot.find(d=>d.source==='drop')
  Object.assign(p,{x:d.x,y:d.y,z:d.z})
  assert.match(act('take',d.id),/已拾取/)
  Object.assign(p,m.stations[0])
  p.ammo[0]=1
  assert.match(act('refill',m.stations[0].id),/已补满/)
  assert.equal(wallet.balance,13000)
  dead(p);revive(m,p)
  assert.equal(wallet.balance,13000)
  assert.equal(p.mods,undefined)
})

test('the host can hold one respawn during editing, ignores repeated extensions and expires the discount',()=>{
  const {m,p}=setup()
  const request={life:p.life,round:1,open:true}
  m.shop(p.id,request)
  assert.equal(p.shopping,false)
  dead(p)
  m.shop(p.id,request)
  for(let i=0;i<240;i++)m.tick()
  assert.ok(p.hp===0&&p.spawnIn>0&&p.shopping)
  const left=p.shopTime
  m.shop(p.id,request)
  assert.equal(p.shopTime,left)
  for(let i=0;i<1300;i++)m.tick()
  assert.ok(p.hp>0&&!p.shopping)
  assert.ok(m.planGear(p.id,{...request,primary:'awp',cost:prices.awp*.8}).error)
  assert.equal(m.planGear(p.id,{primary:'awp'}).cost,prices.awp)
})

test('each match length has one opening fee and one full payout per round for every unchanged player',()=>{
  for(let count=1;count<=10;count++){
    const {m}=setup(count)
    for(let round=1;round<=count;round++){
      finish(m,[600,600])
      if(round<count)nextRound(m)
    }
    assert.equal(m.finished,true)
    assert.equal(m.books.size,10)
    for(const book of m.books.values()){
      const {balance}=book.wallet
      const entries=book.wallet.entries.filter(e=>e.kind!=='welcome')
      assert.equal(balance,STARTING_GOLD-3000+count*3000)
      assert.equal(entries.length,count+1)
      assert.deepEqual(entries.at(-1),{kind:'entry',amount:-3000,balance:13000,round:1})
      for(const [i,e] of entries.slice(0,count).reverse().entries()){
        assert.equal(e.kind,'income')
        assert.equal(e.round,i+1)
        assert.equal(e.amount,3000)
        assert.equal(e.receipt.spent,i===0?3000:0)
        assert.equal(e.balance,STARTING_GOLD+i*3000)
      }
    }
  }
})

test('ten rounds with zero income and ten respawns have only one debit, even for the costliest kit',()=>{
  const costly={primary:'awp',secondary:'r8',armorTier:5,
    mods:{awp:['focus','steady','quiet','flare'],r8:['focus','steady','quiet','drift']}}
  const {m,p,wallet,book}=setup(10,STARTING_GOLD,costly)
  assert.equal(quote(costly).total,7000)
  for(let n=1;n<=10;n++){
    assert.equal(book.current.spent,n===1?7000:0)
    assert.equal(wallet.balance,STARTING_GOLD-7000)
    assert.deepEqual(validateGear(p),validateGear(costly))
    assert.equal(m.planGear(p.id,book.selected).cost,0)
    dead(p);revive(m,p)
    finish(m,[0,TEAM_POINTS])
    assert.equal(book.receipts.length,n)
    assert.ok(wallet.balance>=MIN_KIT)
    assert.equal(book.current.earned,0)
    if(!m.finished)nextRound(m)
  }
  assert.equal(wallet.balance,STARTING_GOLD-7000)
  const {spent,aid}=totalMoney(book.snapshot())
  assert.equal(spent,7000)
  assert.equal(aid,0)
  assert.equal(wallet.entries.filter(e=>e.amount<0).length,1)
  assert.equal(wallet.entries.filter(e=>e.kind==='income').length,10)
  assert.equal(STARTING_GOLD+aid-spent,wallet.balance)
  assert.ok(wallet.entries.every(e=>e.balance>=0))
})
