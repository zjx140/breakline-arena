import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {resolve,join} from 'node:path'
import {Accounts,token,sessionSeconds} from '../server/accounts.mjs'
import {grants,settle,approveGear} from '../server/settlement.mjs'
import {PeerRoom} from '../src/peer-room.js'
import {STEP} from '../src/rules.js'
import {quote} from '../src/economy.js'
import {validateGear} from '../src/gear.js'

const password='a test phrase '+token()
const config=validateGear({})
async function register(store,name='Player'){
  const session=await store.register({username:name,nickname:name,password})
  return {user:store.user(session.id),...session}
}
function room(store,users,count=1){
  const game=token(16),admit=grants(store)
  const players=users.map(({user})=>{
    const route=token(16)
    const grant=admit.register({account:user},{game,code:'PLAY',peers:new Map()},route,{kit:config,rules:{mapId:'mall',roundCount:count}})
    return {route,grant,user}
  })
  let packet
  const link={buffered:()=>0,deliver:(_key,raw)=>{packet=JSON.parse(raw)}}
  const peer=PeerRoom.create({mapId:'mall',difficulty:1,roundCount:count},link)
  for(const p of players){
    p.id=peer.join(p.route,{...config,name:p.user.nickname},0).id
  }
  function finish(score){
    const m=peer.sim
    m.score=score
    m.time=STEP
    for(const p of m.players)p.shield=5
    m.tick();peer.broadcast(2)
    const {mapId,roundCount,difficulty,bonusRule}=packet
    return {game,mapId,roundCount,difficulty,bonusRule,report:packet.handover.reports.at(-1)}
  }
  return {game,players,peer,finish}
}
const open=t=>{
  const store=new Accounts(':memory:')
  t.after(()=>store.close())
  return store
}

test('a normalized login owns one welcome payment, hashed credentials and expiring sessions',async t=>{
  const store=open(t)
  const first=await register(store,'Test名字')
  const user=store.session(first.secret)
  assert.equal(user.id,first.id)
  assert.equal(user.balance,16000)
  assert.equal(store.entries(user.id).entries.length,1)
  assert.equal(store.get('SELECT length(verifier) AS n FROM accounts').n,32)
  assert.notEqual(store.get('SELECT hash FROM sessions').hash,first.secret)
  assert.ok(!JSON.stringify(store.profile(user.id)).includes('verifier'))
  await assert.rejects(()=>register(store,'TEST名字'),{status:409})
  await assert.rejects(()=>store.register({username:'aa',password}),{status:400})
  await assert.rejects(()=>store.register({username:'Test123',password:'short'}),{status:400})
  await assert.rejects(()=>store.login({username:'Test名字',password:'invalid'}),{status:401})
  const login=await store.login({username:'test名字',password})
  assert.equal(login.id,first.id)
  const pass=password+' changed'
  const second=await store.changePassword(user,{current:password,password:pass},login.secret)
  assert.equal(store.session(login.secret),null)
  assert.equal(store.session(first.secret),null)
  assert.equal(store.session(second.secret).id,first.id)
  await assert.rejects(()=>store.login({username:'test名字',password}),{status:401})
  store.logout(second.secret)
  assert.equal(store.session(second.secret),null)
  const third=await store.login({username:'test名字',password:pass})
  store.cleanup(Date.now()+(sessionSeconds+1)*1000)
  assert.equal(store.session(third.secret),null)
  assert.equal(store.entries(user.id).entries.length,1)
})

test('actual P2P result credits all ten accounts once, even when submitted by several peers',async t=>{
  const db=open(t),all=[]
  for(let i=0;i<10;i++)all.push(await register(db,'acct'+i))
  const {finish,peer,players}=room(db,all)
  peer.leave(players[3].route,false,1)
  const data=finish([2700,1250])
  data.balance=99999999;data.report.income=[99999999,99999999]
  assert.equal(data.report.payees.length,10)
  assert.equal(settle(db,all[1].user,data).pending,true)
  assert.equal(db.user(all[1].id).balance,16000)
  assert.equal(settle(db,all[0].user,data).duplicate,false)
  for(const [i,p] of all.entries()){
    const wallet=db.profile(p.id).wallet
    const reward=i%2?900:2350
    assert.equal(wallet.balance,13000+reward)
    assert.deepEqual(wallet.entries.map(e=>e.amount),[reward,-3000,16000])
    assert.equal(wallet.results[0].rounds[0].me,players[i].id)
    assert.equal(wallet.results[0].total.money.balance,wallet.balance)
    assert.equal(wallet.career.completed,1)
    assert.equal(wallet.career.won,Number(i%2===0))
    assert.ok(settle(db,p.user,data).duplicate)
    assert.equal(db.user(p.id).revision,1)
  }
  assert.equal(db.get('SELECT COUNT(*) n FROM participants').n,0)
  assert.equal(db.get('SELECT COUNT(*) n FROM ledger').n,30)
  assert.equal(db.get('SELECT COUNT(*) n FROM results').n,10)
  const stats=JSON.stringify(db.profile(all[0].id))
  assert.ok(!/"(x|y|z|yaw|pitch|clouds|projectiles|playerKey|route|approval|approval_key|password|verifier)"/.test(stats))
  data.report.score[1]--
  assert.throws(()=>settle(db,all[0].user,data),{status:409})
})

test('the centre reprices real orders, rejects forged charges and rolls back the whole party',async t=>{
  const db=open(t),owner=await register(db),mate=await register(db,'other'),outsider=await register(db,'unrelated')
  const {game,players,peer,finish}=room(db,[owner,mate])
  const {route,id,grant}=players[1],p=peer.sim.players[id]
  Object.assign(p,{hp:0,spawnIn:STEP})
  const kit={...config,armorTier:5},cost=quote(kit,peer.books.get(route).owned,true).total
  assert.equal(grant.approvalKey,undefined)
  const dataToSign={game,gear:kit,round:1,cost,discount:true}
  await assert.rejects(approveGear(db,outsider.user,dataToSign,()=>true),{status:403})
  await assert.rejects(approveGear(db,mate.user,dataToSign,()=>false),{status:409})
  const approval=await approveGear(db,mate.user,dataToSign,(g,r)=>g===game&&r===route)
  const request={...kit,type:'gear',cost,round:1,life:p.life,order:1,approval}
  assert.equal(peer.command(route,request,1).cost,880)
  peer.tick(2)
  const data=finish([1200,600])
  const original=structuredClone(data)
  const orders=data.report.payees[1].orders
  assert.throws(()=>settle(db,owner.user,{...data,roundCount:10}),{status:409})
  assert.equal(orders[1].kind,'discount')
  assert.throws(()=>settle(db,outsider.user,data),{status:403})
  orders[1].approval.mac=token()
  assert.throws(()=>settle(db,owner.user,data),{status:403})
  assert.equal(db.user(owner.id).balance,16000)
  assert.equal(db.get('SELECT COUNT(*) n FROM ledger').n,3)
  assert.equal(db.get('SELECT COUNT(*) n FROM results').n,0)
  orders.splice(1)
  orders[0].gear.armorTier=5
  assert.throws(()=>settle(db,owner.user,data),{status:403})
  original.report.payees[1].orders[1].cost=1
  assert.equal(settle(db,owner.user,original).duplicate,false)
  assert.equal(db.user(owner.id).balance,16000)
  assert.equal(db.user(mate.id).balance,14520)
  assert.deepEqual(db.entries(mate.id).entries[1].items,[{id:'armor5',cost:880}])
  assert.deepEqual(db.entries(mate.id).entries.map(e=>e.amount),[2400,-880,-3000,16000])
  assert.equal(db.history(mate.id).results[0].total.money.saved,220)
})

test('several rounds, changed referee, recovery and replay preserve balances and ownership',async t=>{
  const db=open(t),all=await Promise.all(['alpha','beta','gamma'].map(n=>register(db,n)))
  const {players,peer,finish,game}=room(db,all,3)
  function advance(){
    for(const {route} of players)peer.command(route,{type:'roundReady',round:peer.sim.round,ready:true},3)
    peer.tick(4)
  }
  const first=finish([3100,2900])
  advance()
  const next=finish([3050,2700])
  assert.equal(settle(db,all[0].user,next).pending,true)
  assert.equal(settle(db,all[0].user,first).duplicate,false)
  const mid=db.summaries(all[0].id).results[0]
  assert.equal(mid.played,1)
  assert.equal(mid.result,null)
  assert.equal(mid.players,undefined)
  const back=grants(db).register({account:all[0].user},{game,code:'PLAY',peers:new Map()},players[0].route,{})
  assert.deepEqual(back.paid,[{round:1,money:db.report(all[0].id,game).rounds[0].money}])
  assert.equal(settle(db,all[2].user,next).pending,true)
  assert.equal(settle(db,all[1].user,next).duplicate,false)
  advance()
  grants(db).lead({game,leader:players[2].route})
  const last=finish([3550,3500])
  assert.equal(settle(db,all[2].user,last).duplicate,false)
  for(const account of all){
    assert.equal(settle(db,account.user,first).duplicate,true)
    const wallet=db.profile(account.id).wallet
    assert.equal(wallet.results.length,1)
    assert.equal(wallet.results[0].rounds.length,3)
    assert.deepEqual(db.report(account.id,game),wallet.results[0])
    const [card]=db.summaries(account.id).results
    assert.equal(card.played,3)
    assert.equal(card.result,wallet.results[0].total.result)
    assert.equal(card.kills,wallet.results[0].total.players[wallet.results[0].total.me].kills)
    assert.equal(wallet.entries.filter(e=>e.kind==='entry').length,1)
    assert.equal(wallet.entries.filter(e=>e.kind==='income').length,3)
    assert.equal(wallet.results[0].total.money.spent,3000)
    assert.equal(wallet.balance,account===all[1]?14100:14700)
  }
})

test('fresh server and a second device retain more than 30 entries and 20 games',async t=>{
  await mkdir('.qa',{recursive:true})
  const file=join(await mkdtemp(resolve('.qa/accounts-db-')),'accounts.sqlite')
  let db=new Accounts(file)
  t.after(()=>db.close())
  const p=await register(db,'Persistent')
  db.rename(p.id,'落日')
  p.user=db.user(p.id)
  for(let i=0;i<23;i++){
    const {finish}=room(db,[p])
    settle(db,p.user,finish([500,0]))
  }
  db.close()
  db=new Accounts(file)
  const login=await db.login({username:'Persistent',password})
  assert.equal(db.session(p.secret).nickname,'落日')
  const {wallet}=db.profile(login.id)
  assert.equal(wallet.balance,16000+23*600)
  assert.equal(wallet.career.completed,23)
  const older=db.entries(login.id,wallet.before)
  assert.equal(wallet.entries.length,30)
  assert.equal(older.entries.length,17)
  assert.equal(older.entries.at(-1).kind,'welcome')
  assert.equal(new Set([...wallet.entries,...older.entries].map(e=>e.seq)).size,47)
  assert.equal(wallet.results.length,20)
  const cards=db.summaries(login.id)
  assert.deepEqual(cards.results.map(r=>r.id),wallet.results.map(r=>r.id))
  assert.equal(cards.older,wallet.older)
  assert.equal(db.summaries(login.id,cards.older).results.length,3)
  assert.throws(()=>db.report(token(16),cards.results[0].id),{status:404})
  assert.throws(()=>db.report(login.id,'invalid'),{status:400})
  assert.equal(db.history(login.id,wallet.older).results.length,3)
  // Copy the running WAL database. Recovery must not re-enable a session.
  room(db,[p])
  const directory=resolve(file,'..'),folder=join(directory,'backups')
  execFileSync(process.execPath,['scripts/backup-accounts.mjs'],{windowsHide:true,
    env:{...process.env,BREAKLINE_DATA_DIR:directory}})
  const [saved]=await readdir(folder)
  const restored=new Accounts(join(folder,saved))
  try{
    assert.equal(restored.session(login.secret),null)
    assert.equal(restored.get('SELECT COUNT(*) n FROM matches').n,0)
    assert.equal(db.get('SELECT COUNT(*) n FROM matches').n,1)
    assert.ok(db.session(login.secret))
    const loginAgain=await restored.login({username:'Persistent',password})
    assert.deepEqual(restored.profile(loginAgain.id).wallet,wallet)
  }finally{restored.close()}
})

test('a small settled balance receives relief from the centre with a matching ledger',async t=>{
  const db=open(t),p=await register(db)
  const {finish}=room(db,[p])
  db.run('UPDATE accounts SET balance=? WHERE id=?',3200,p.id)
  settle(db,p.user,finish([0,3550]))
  const wallet=db.profile(p.id).wallet
  assert.equal(wallet.balance,2400)
  assert.deepEqual(wallet.entries.slice(0,3).map(e=>[e.kind,e.amount]),[['aid',2150],['income',50],['entry',-3000]])
  assert.equal(wallet.results[0].rounds[0].money.aid,2150)
})

test('a single remaining player can reconnect the accounts service after an offline handover',async t=>{
  const db=open(t),both=await Promise.all(['left','right'].map(n=>register(db,n)))
  const {players,peer,finish}=room(db,both)
  peer.leave(players[0].route,false,0)
  const data=finish([1000,500])
  assert.equal(settle(db,both[1].user,data).pending,true)
  assert.equal(settle(db,both[1].user,data,Date.now(),()=>false).duplicate,false)
  assert.equal(db.user(both[0].id).balance,16100)
  assert.equal(db.user(both[1].id).balance,15600)
})
