import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {RoomFeed} from '../src/room-feed.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {TEAM_POINTS} from '../src/rules.js'
import {EXPLOSION_SECONDS} from '../src/utility.js'
import {placeBlast,launchInput,movers} from './blast-fixture.mjs'

function setup(variant='open'){
  const m=new Match()
  for(let id=0;id<10;id++)m.join({name:'P'+id})
  placeBlast(m,'orb',variant)
  launchInput(m)
  return m
}
function launch(m){
  m.tick()
  m.inputs={}
  const [item]=m.pulses
  assert.ok(item&&item.age===0)
  assert.equal(m.explosions.length,0)
  assert.deepEqual(m.score,[TEAM_POINTS,TEAM_POINTS])
  return item
}
const charge=m=>m.players.map(p=>[p.hp,p.armor])
function tick(m,count){
  for(let i=0;i<count;i++)m.tick()
}
test('no health, armor, points or hit feedback changes until a single pulse blast',()=>{
  const m=setup(),initial=charge(m),p=m.players[0],item=launch(m)
  const steps=Math.ceil(item.travel/STEP)
  tick(m,steps-1)
  assert.deepEqual(charge(m),initial)
  assert.equal(m.events.filter(e=>e.type==='hit').length,0)
  assert.equal(p.damage,0)
  m.tick()
  const hits=m.events.filter(e=>e.type==='hit')
  assert.deepEqual(hits.map(e=>e.to),[5,6,7,8,9])
  assert.ok(hits.every(e=>e.tick===m.tickNumber&&e.projectile===item.id))
  assert.deepEqual(charge(m).slice(0,5),initial.slice(0,5))
  assert.deepEqual(charge(m).slice(5),[[67,17],[52,0],[85,47],[55,0],[66,6]])
  assert.deepEqual(m.score,[TEAM_POINTS,TEAM_POINTS-175])
  assert.equal(p.damage,175)
  assert.equal(m.explosions[0].tick,m.tickNumber)
  const settled=charge(m)
  tick(m,60)
  assert.equal(m.explosions.length,0)
  assert.deepEqual(charge(m),settled)
  assert.equal(p.damage,175)
})
test('crossing the five-unit edge on the impact tick changes who takes damage',()=>{
  const m=setup('move'),item=launch(m)
  const range=id=>Math.hypot(m.players[id].x-item.end[0],m.players[id].z-item.end[2])
  movers(m)
  tick(m,Math.ceil(item.travel/STEP)-1)
  assert.ok(range(6)<5&&range(7)>5)
  assert.equal(m.players[6].hp,100)
  assert.equal(m.players[7].armor,80)
  m.tick()
  assert.ok(range(6)>5&&range(7)<5)
  assert.deepEqual(charge(m).slice(6,8),[[100,0],[94,66]])
  assert.deepEqual(m.events.filter(e=>e.type==='hit').map(e=>e.to),[5,7,8,9])
})
test('simultaneous pulses have separate IDs and each damages a player only once',()=>{
  const m=setup(),[owner,other]=m.players
  Object.assign(other,{x:owner.x,y:owner.y,z:owner.z,yaw:owner.yaw,pitch:owner.pitch,slot:3})
  other.ammo[3]=1
  m.inputs[1]=inputFor(other,{slot:3,press:1,fire:true})
  const before=charge(m),item=launch(m)
  const ids=m.pulses.map(p=>p.id)
  assert.equal(new Set(ids).size,2)
  tick(m,Math.ceil(item.travel/STEP)-1)
  assert.deepEqual(charge(m),before)
  m.tick()
  assert.deepEqual(m.explosions.map(e=>e.id),ids)
  const hits=m.events.filter(e=>e.type==='hit')
  for(const [i,id] of ids.entries()){
    const wave=hits.filter(e=>e.projectile===id)
    assert.deepEqual(wave.map(e=>e.to),[5,6,7,8,9])
    assert.ok(wave.every(e=>e.id===i&&e.tick===m.tickNumber))
    assert.equal(wave.reduce((n,e)=>n+e.amount,0),m.players[i].damage)
  }
  assert.deepEqual(charge(m).slice(5,7),[[18,0],[4,0]])
  assert.equal(TEAM_POINTS-m.score[1],owner.damage+other.damage)
  const after=charge(m)
  tick(m,60)
  assert.deepEqual(charge(m),after)
  assert.equal(m.events.filter(e=>e.type==='hit').length,10)
})
test('cover, spawn protection, team and distance are checked again at detonation',()=>{
  const m=setup('cover'),item=launch(m)
  tick(m,Math.ceil(item.travel/STEP))
  assert.deepEqual(m.events.filter(e=>e.type==='hit').map(e=>e.to),[5,6])
  const next=setup('cover'),ball=launch(next)
  next.players[6].shield=1
  next.players[8].shield=STEP*2
  Object.assign(next.players[5],{x:1.6,z:3.05})
  tick(next,Math.ceil(ball.travel/STEP))
  assert.deepEqual(next.events.filter(e=>e.type==='hit').map(e=>e.to),[8])
})
test('protection expiring exactly on the impact tick no longer blocks a pulse',()=>{
  const m=setup(),item=launch(m),steps=Math.ceil(item.travel/STEP)
  m.players[6].shield=steps*STEP
  m.players[7].shield=(steps+1)*STEP
  tick(m,steps)
  assert.equal(m.players[6].shield,0)
  assert.ok(m.players[7].shield>0)
  assert.deepEqual(charge(m).slice(6,8),[[52,0],[100,80]])
})
test('an in-flight pulse survives its owner leaving without crediting a replacement',()=>{
  const m=setup(),shooter=m.players[0],item=launch(m)
  m.players[5].hp=1
  m.leave(0)
  const replacement=m.join({name:'replacement'})
  tick(m,Math.ceil(item.travel/STEP))
  const hit=m.events.find(e=>e.type==='hit'&&e.to===5)
  assert.ok(hit.kill)
  assert.equal(hit.seat,shooter.seat)
  assert.equal(hit.fromName,shooter.name)
  assert.equal(replacement.kills,0)
  assert.equal(replacement.damage,0)
  assert.equal(replacement.streak,0)
  assert.equal(m.players[5].spawnIn,3)
})
test('a round cannot force a pulse to explode early or apply damage after settlement',()=>{
  const m=setup(),initial=charge(m)
  launch(m)
  m.time=STEP
  m.tick()
  assert.ok(m.finished)
  assert.equal(m.pulses.length,0)
  assert.equal(m.explosions.length,0)
  tick(m,30)
  assert.deepEqual(charge(m),initial)
  assert.deepEqual(m.rounds[0].income,[0,0])
  const final=setup()
  final.score[1]=1
  final.tick()
  assert.ok(!final.finished)
  tick(final,Math.ceil(final.pulses[0].travel/STEP))
  assert.ok(final.finished&&final.explosions.length===1)
  assert.equal(final.score[1],0)
  assert.equal(final.rounds[0].income[0],TEAM_POINTS)
})
test('an interpolated frame cannot display pulse damage before the visible shock wave',()=>{
  for(const lethal of [false,true]){
    const m=setup(),feed=new RoomFeed(),peer=feed.subscribe(m),clock=new RoomTimeline()
    if(lethal)m.players[5].hp=5
    const before=charge(m)
    const capture=()=>{
      feed.capture(m)
      const packet=JSON.parse(feed.packet(peer,0))
      clock.accept(packet,packet.tick*STEP*1000)
      packet.events.length=0
    }
    capture()
    const item=launch(m)
    tick(m,Math.ceil(item.travel/STEP)-1)
    capture()
    tick(m,2)
    capture()
    const now=m.tickNumber*STEP*1000
    const prior=clock.sample(now+.4*STEP*1000)
    assert.equal(prior.explosions.length,0)
    assert.deepEqual(charge(prior),before)
    assert.deepEqual(prior.score,[TEAM_POINTS,TEAM_POINTS])
    const after=clock.sample(now+1.1*STEP*1000)
    assert.equal(after.explosions.length,1)
    assert.deepEqual(charge(after),charge(m))
    assert.deepEqual(after.score,m.score)
  }
})

for(const kind of ['flash','smoke','orb']){
  test(kind+' burst missed between renders is presented once without replaying gameplay or affecting a late join',()=>{
    const m=setup(),feed=new RoomFeed(),clock=new RoomTimeline()
    placeBlast(m,kind)
    const peer=feed.subscribe(m)
    let released,now,delivered=0
    function receive(){
      feed.capture(m)
      const packet=JSON.parse(feed.packet(peer,0))
      now=m.tickNumber*STEP*1000
      clock.accept(packet,now)
      delivered+=packet.events.filter(e=>e.type==='effect').length
      packet.events.length=0
    }
    receive()
    launchInput(m)
    m.tick()
    m.inputs={}
    receive()
    clock.sample(now)
    for(let i=0;i<160;i++){
      m.tick()
      if(m.explosions.length&&!released)released={...m.explosions[0]}
      if(!(i%2))receive()
      if(released&&(m.tickNumber-released.tick)*STEP>=EXPLOSION_SECONDS[kind]+.06)break
    }
    receive()
    assert.equal(m.explosions.length,0)
    assert.equal(delivered,1)
    const saved=structuredClone(charge(m)),points=m.score.slice()
    const present=clock.sample(now)
    assert.equal(present.explosions.length,1)
    const e=present.explosions[0]
    assert.deepEqual([e.id,e.kind,e.x,e.y,e.z],[released.id,kind,released.x,released.y,released.z])
    assert.deepEqual(present.events,[])
    assert.equal(clock.sample(now+80).explosions.length,1)
    assert.equal(clock.sample(now+181).explosions.length,0)
    assert.deepEqual(charge(m),saved)
    assert.deepEqual(m.score,points)
    assert.equal(clock.latest.explosions.length,0)
    const late=new RoomTimeline()
    late.accept(JSON.parse(feed.packet(feed.subscribe(m),0)),now)
    assert.equal(late.sample(now).explosions.length,0)
    assert.deepEqual(late.latest.events,[])
  })
}
test('a long pause discards old effects without replaying shock waves after resume',()=>{
  const m=setup(),clock=new RoomTimeline(),feed=new RoomFeed(),peer=feed.subscribe(m)
  const push=()=>{
    feed.capture(m)
    const packet=JSON.parse(feed.packet(peer,0))
    clock.accept(packet,m.tickNumber*STEP*1000)
  }
  push()
  const pulse=launch(m)
  tick(m,Math.ceil(pulse.travel/STEP))
  push()
  assert.equal(clock.unseen.size,1)
  for(let n=0;n<60;n++){tick(m,2);push()}
  assert.equal(clock.unseen.size,0)
  const shown=clock.sample(m.tickNumber*STEP*1000+50)
  assert.equal(shown.explosions.length,0)
  assert.deepEqual(charge(shown),charge(m))
})
