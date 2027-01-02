import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Match,DURATION,STEP} from '../src/match.js'
import {MAX_ROUNDS,INTERMISSION,roundCount,outcomeFor,tally} from '../src/rounds.js'
import {MAX_HP,TEAM_POINTS,armorFor} from '../src/rules.js'

function match(count=3){
  let seed=112
  const random=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  return new Match(2,'garden',{base:7,step:3},random,count)
}

function finishRound(m,score,timeout=false){
  m.score=score.slice()
  if(timeout)m.time=STEP
  m.tick()
}

test('only 1–10 whole rounds are accepted and existing single-round games keep their flow',()=>{
  for(const n of [undefined,null,false,'2',{},[3],0,-1,2.4,11,Infinity,NaN]){
    assert.equal(roundCount(n),1)
  }
  for(let n=1;n<=MAX_ROUNDS;n++)assert.equal(match(n).roundCount,n)
  const m=new Match()
  assert.equal(m.roundCount,1)
  finishRound(m,[99,0])
  assert.equal(m.finished,true)
  assert.equal(m.intermission,0)
  assert.deepEqual(m.rounds.map(r=>r.score),[[99,0]])
  const final=JSON.stringify(m.snapshot())
  m.tick()
  assert.equal(JSON.stringify(m.snapshot()),final)
})

test('rounds can end by points or the timer, draws add no wins and both team perspectives agree',()=>{
  const m=match()
  finishRound(m,[302,0])
  assert.equal(m.round,1)
  assert.equal(m.finished,false)
  assert.equal(m.intermission,INTERMISSION)
  const frame=JSON.parse(JSON.stringify(m.snapshot()))
  assert.equal(frame.roundCount,3)
  assert.deepEqual(frame.rounds[0].score,[302,0])
  m.tick(INTERMISSION)
  finishRound(m,[415,415],true)
  m.tick(INTERMISSION)
  finishRound(m,[7,777],true)
  assert.equal(frame.rounds.length,1)
  assert.equal(m.finished,true)
  assert.equal(m.round,3)
  assert.equal(m.intermission,0)
  assert.deepEqual(m.rounds.map(r=>r.score),[[302,0],[415,415],[7,777]])
  const totals=tally(m.rounds)
  assert.deepEqual(totals,{wins:[1,1],draws:1,elapsed:600.017})
  assert.equal(outcomeFor(m.score,0),'loss')
  assert.equal(outcomeFor(m.score,1),'win')
  assert.equal(outcomeFor(totals.wins,0),'draw')
  assert.equal(outcomeFor(totals.wins,1),'draw')
})

test('a ten-round series plays all ten even when decided and ignores the last round margin',()=>{
  const m=match(10)
  for(let n=1;n<=10;n++){
    assert.equal(m.round,n)
    assert.equal(m.rounds.length,n-1)
    assert.equal(m.time,DURATION)
    assert.deepEqual(m.score,[TEAM_POINTS,TEAM_POINTS])
    finishRound(m,n<=6?[1,0]:[0,3000])
    assert.equal(m.finished,n===10)
    if(n<10)m.tick(INTERMISSION)
  }
  for(let i=0;i<120;i++)m.tick()
  assert.equal(m.rounds.length,10)
  const {wins,draws}=tally(m.rounds)
  assert.deepEqual(wins,[6,4])
  assert.equal(draws,0)
  assert.equal(outcomeFor(wins,0),'win')
  assert.equal(outcomeFor(wins,1),'loss')
})

test('intermission freezes gameplay, resets the world and respawns the original seats with cumulative stats',()=>{
  const m=match(2)
  const p=m.join({name:'蓝',armorTier:2}),q=m.join({name:'赤',armorTier:4})
  const original=m.loot.map(item=>({...item}))
  const stats={damage:99,kills:4,deaths:1,critical:2,bestStreak:3,bonusPoints:7}
  Object.assign(p,{...stats,hp:0,spawnIn:2,armor:1,streak:2,reload:.5,refillDelay:8,blind:.8})
  q.ammo[0]=1
  m.inputs[q.id]={yaw:0,pitch:0,x:1,z:0,slot:0}
  const oldLife=q.life
  finishRound(m,[1,0])
  assert.deepEqual(m.inputs,{})
  const locked=JSON.stringify(m.players)
  assert.equal(m.interact(q.id,{action:'drop',life:oldLife,version:q.inventoryVersion,slot:0}),'')
  m.snapshot()
  for(let step=0;step<INTERMISSION/STEP-1;step++)m.tick()
  assert.equal(JSON.stringify(m.players),locked)
  assert.deepEqual(m.events,[])
  assert.equal(m.round,1)
  assert.equal(m.rounds.length,1)
  assert.ok(Math.abs(m.intermission-STEP)<1e-9)
  const late=m.join({name:'替补'})
  assert.equal(late.team,0)
  p.next={armorTier:5}
  m.clouds.push({id:12})
  m.projectiles.push({id:13})
  m.explosions.push({id:14,kind:'flash',age:0})
  m.pulses.push({id:15})
  m.loot.splice(0,2)
  for(const seat of [p,q])assert.ok(m.setReady(seat.id,{round:m.round,ready:true}))
  m.tick()
  assert.equal(m.round,1)
  assert.equal(m.breakSeconds,0)
  assert.ok(m.setReady(late.id,{round:m.round,ready:true}))
  m.tick()
  assert.equal(m.round,2)
  assert.equal(m.intermission,0)
  assert.deepEqual(m.bonusRule,{base:7,step:3})
  assert.equal(m.difficulty,2)
  assert.equal(m.mapId,'garden')
  assert.equal(m.rounds.length,1)
  assert.equal(m.time,DURATION)
  assert.deepEqual(m.score,[TEAM_POINTS,TEAM_POINTS])
  assert.deepEqual([m.projectiles,m.clouds,m.bursts,m.events],[[],[],[],[]])
  assert.deepEqual([m.explosions,m.pulses],[[],[]])
  assert.equal(m.loot.length,original.length)
  assert.notDeepEqual(m.loot,original)
  assert.equal(m.loot.filter(item=>item.source==='mod').length,6)
  assert.equal(m.loot.filter(item=>item.source==='limited').length,6)
  for(const seat of [p,q,late])assert.equal(m.players[seat.id],seat)
  for(const seat of m.players){
    const place=m.level.spawns[seat.team][seat.id%5]
    assert.equal(seat.life,2)
    assert.equal(seat.hp,MAX_HP)
    assert.equal(seat.armor,armorFor(seat.armorTier).capacity)
    assert.deepEqual([seat.streak,seat.reload,seat.refillDelay,seat.blind,seat.spawnIn],[0,0,0,0,0])
    assert.deepEqual([seat.x,seat.y,seat.z],[place.x,0,place.z])
  }
  for(const [key,value] of Object.entries(stats))assert.equal(p[key],value)
  assert.equal(p.armorTier,5)
  assert.equal(q.armorTier,4)
  assert.ok(q.ammo[0]>1)
  assert.equal(m.interact(q.id,{action:'drop',life:oldLife,version:0,slot:0}),'')
  m.leave(late.id)
  assert.equal(m.players[late.id].bot,true)
  assert.equal(m.round,2)
  assert.equal(m.rounds.length,1)
})

test('an entirely tied series finishes at the scheduled length without an extra round',()=>{
  const m=match(2)
  finishRound(m,[250,250],true)
  m.tick(INTERMISSION)
  finishRound(m,[250,250],true)
  assert.deepEqual(tally(m.rounds),{wins:[0,0],draws:2,elapsed:DURATION*2})
  assert.ok(m.finished)
})
