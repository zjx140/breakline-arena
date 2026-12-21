import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {current} from '../src/gear.js'
import {RESPAWN,TEAM_POINTS} from '../src/rules.js'

function fixture(t,rule){
  t.mock.method(Math,'random',()=>0)
  const match=new Match(1,'harbor',rule)
  // Fill all slots so the only actions in each simulation step are our inputs.
  for(let i=0;i<10;i++)match.join({name:'Player '+i})
  const [blue,ally,,,,red,second,third]=match.players
  function place(p,z,hp=1){
    // A random respawn may have been on a platform or facing a side lane.
    // Stage both opponents on the same firing line for each streak test.
    Object.assign(p,{x:8.4,y:0,z,yaw:p.team?Math.PI:0,pitch:0,grounded:true,vy:0,shield:0,hp,armor:0})
  }
  function fire(p){
    match.inputs[p.id]=inputFor(p,{fire:true})
    match.tick()
    delete match.inputs[p.id]
    while(match.pulses.length)match.tick()
    const {events}=match.snapshot()
    return {
      hits:events.filter(e=>e.type==='hit'),
      awards:events.filter(e=>e.type==='streak')
    }
  }
  function respawn(){
    for(let i=0;i<Math.ceil(RESPAWN/STEP)+2;i++)match.tick()
  }
  place(blue,4,100)
  return {match,blue,ally,red,second,third,place,fire,respawn}
}

test('one life: first two defeats are ordinary, 3–10 escalate and 11–12 stay capped',t=>{
  const {match,blue,red,place,fire,respawn}=fixture(t)
  const schedule=[0,0,10,15,20,25,30,35,40,45,45,45]
  let total=0
  for(const [i,bonus] of schedule.entries()){
    if(i)respawn()
    assert.equal(red.life,i+1)
    place(red,-4,7)
    const {hits,awards}=fire(blue)
    const count=i+1,streak=Math.min(10,count)
    total+=bonus
    assert.equal(hits.length,1)
    const [hit]=hits
    assert.equal(hit.kill,true)
    assert.equal(hit.amount,7)
    assert.equal(hit.streak,streak)
    assert.equal(hit.bonus,bonus)
    assert.equal(hit.points,7+bonus)
    assert.equal(blue.kills,count)
    assert.equal(blue.streak,streak)
    assert.equal(blue.bestStreak,streak)
    assert.equal(blue.damage,7*count)
    assert.equal(blue.bonusPoints,total)
    assert.deepEqual(match.score,[TEAM_POINTS,TEAM_POINTS-7*count-total])
    assert.equal(awards.length,bonus?1:0)
    if(bonus){
      const [award]=awards
      assert.equal(award.id,blue.id)
      assert.equal(award.name,blue.name)
      assert.equal(award.team,blue.team)
      assert.equal(award.streak,streak)
      assert.equal(award.bonus,bonus)
    }
    assert.deepEqual(match.snapshot().events,[],'snapshots must not replay announcements')
  }
})

test('an active streak resets on death, preserves personal records, and starts again on respawn',t=>{
  const {blue,red,place,fire,respawn}=fixture(t)
  for(let i=0;i<3;i++){
    place(red,-4)
    fire(blue)
    respawn()
  }
  assert.equal(blue.streak,3)
  place(blue,4)
  place(red,-4,100)
  const result=fire(red)
  assert.equal(result.hits[0].kill,true)
  assert.equal(red.streak,1)
  assert.equal(result.awards.length,0)
  assert.equal(blue.hp,0)
  assert.equal(blue.streak,0,'reset during countdown, before respawn')
  respawn()
  assert.equal(blue.life,2)
  assert.equal(blue.streak,0)
  assert.equal(blue.bestStreak,3)
  assert.equal(blue.bonusPoints,10)
  place(blue,4,100)
  for(const expected of [0,0,10]){
    place(red,-4)
    const {hits,awards}=fire(blue)
    assert.equal(hits[0].bonus,expected)
    assert.equal(awards.length,expected?1:0)
    respawn()
  }
  assert.equal(blue.kills,6)
  assert.equal(blue.streak,3)
  assert.equal(blue.bonusPoints,20)
})

test('red team streak survives a long lull, but a replacement bot starts with its own record',t=>{
  const {match,blue,red,place,fire,respawn}=fixture(t)
  place(red,-4,100)
  for(let i=0;i<2;i++){
    place(blue,4)
    fire(red)
    respawn()
  }
  for(let i=0;i<60/STEP;i++)match.tick()
  place(blue,4)
  const {awards}=fire(red)
  assert.equal(awards[0].team,1)
  assert.equal(awards[0].streak,3)
  assert.deepEqual(match.score,[TEAM_POINTS-13,TEAM_POINTS])
  match.leave(red.id)
  const replacement=match.players[red.id]
  assert.ok(replacement.bot)
  assert.equal(replacement.streak,0)
  assert.equal(replacement.bestStreak,0)
  assert.equal(replacement.bonusPoints,0)
  place(replacement,-4,100)
  for(const q of match.players.slice(1,4)){
    place(q,4)
    replacement.recoilX=replacement.recoilY=0
    match.shoot(replacement,current(replacement))
  }
  const [award]=match.snapshot().events.filter(e=>e.type==='streak')
  assert.equal(award.name,replacement.name)
  assert.equal(award.team,1)
  assert.equal(award.bonus,10)
})

test('allies, immunity, nonlethal hits and other players do not contribute to the streak',t=>{
  const {match,blue,ally,red,place,fire,respawn}=fixture(t)
  blue.streak=3
  place(ally,2)
  place(red,-4)
  red.shield=1
  assert.deepEqual(fire(blue),{hits:[],awards:[]})
  assert.equal(ally.hp,1)
  assert.equal(red.hp,1)
  assert.equal(blue.streak,3)
  assert.deepEqual(match.score,[TEAM_POINTS,TEAM_POINTS])
  respawn()
  place(red,-4,100)
  const {hits,awards}=fire(blue)
  assert.ok(hits[0].amount>0&&!hits[0].kill)
  assert.equal(hits[0].bonus,0)
  assert.equal(hits[0].points,hits[0].amount)
  assert.equal(awards.length,0)
  assert.equal(fire(ally).hits[0].kill,true)
  assert.equal(ally.streak,1)
  assert.equal(blue.streak,3)
  assert.equal(blue.bonusPoints,0)
})

test('one multi-defeat frame preserves each intermediate tier and independent custom bonuses',t=>{
  const {match,blue,red,second,third,place,fire}=fixture(t,{base:17,step:3})
  blue.streak=1
  blue.slot=3
  place(red,-4)
  place(second,-4)
  place(third,-4)
  second.x-=1
  third.x+=1
  const {hits,awards}=fire(blue)
  assert.deepEqual(hits.map(h=>[h.streak,h.bonus]),[[2,0],[3,17],[4,20]])
  assert.deepEqual(awards.map(a=>[a.streak,a.bonus]),[[3,17],[4,20]])
  assert.equal(blue.damage,3)
  assert.equal(blue.bonusPoints,37)
  assert.equal(match.score[1],TEAM_POINTS-40)
})

test('base damage consumes team points first and a final streak never overdraws',t=>{
  for(const [remaining,extra] of [[2,0],[5,0],[8,3],[15,10]]){
    const {match,blue,red,place,fire}=fixture(t)
    blue.streak=2
    match.score[1]=remaining
    place(red,-4,5)
    const {hits,awards}=fire(blue)
    assert.equal(hits[0].points,remaining)
    assert.equal(hits[0].bonus,extra)
    assert.equal(awards[0].bonus,extra)
    assert.equal(blue.damage,5)
    assert.equal(blue.bonusPoints,extra)
    assert.equal(match.score[1],0)
    assert.ok(match.finished)
    assert.deepEqual(fire(blue),{hits:[],awards:[]})
  }
})

test('host bonus options are bounded independently and ignored in movement input',()=>{
  for(const [base,step,b,s] of [[1,1,1,1],[100,50,100,50],[101,3,10,3],[7,51,7,5],[0,-3,10,5],['12',2.5,10,5]]){
    const m=new Match(1,'harbor',{base,step})
    assert.deepEqual(m.bonusRule,{base:b,step:s})
  }
  const m=new Match()
  const p=m.join({streak:10,bonusPoints:99})
  m.inputs[p.id]=inputFor(p,{streak:6,bonusPoints:55,bonusRule:{base:50,step:20}})
  m.tick()
  assert.deepEqual(m.bonusRule,{base:10,step:5})
  assert.equal(p.streak,0)
  assert.equal(p.bonusPoints,0)
})
