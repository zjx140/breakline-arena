import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Match,inputFor} from '../src/match.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {RoomFeed,BACKLOG_BYTES} from '../src/room-feed.js'
import {STEP,RESPAWN} from '../src/rules.js'
import {maps} from '../src/maps.js'
import {pointOn,runAt} from '../src/ascents.js'
import {displayFloor,liftPoint,syncLifts,FLOOR} from '../src/lifts.js'

const rates=[15,24,30,45,60,75,90,120,144,165,240]
const delays=[0,40,100,200,300]
const lerp=(a,b,t)=>a+(b-a)*t
function near(a,b,what,tick){
  if(!(Math.abs(a-b)<1e-7))assert.fail(what+' at tick '+tick+': '+a+' vs '+b)
}

// Save the actual 60 Hz simulation as an independent reference. The
// viewers below receive only serialized 30 Hz RoomFeed packets.
function session(level,id){
  const m=new Match(1,level.id,undefined,()=>.41)
  const car=m.lifts[0],shaft=level.shafts[0],last=level.floors.length-1
  const from=id%2?0:last,to=last-from
  Object.assign(car,{at:from,to:from,y:from*FLOOR})
  syncLifts(m.level,m.lifts)
  for(const p of m.players){p.bot=false;p.shield=0}
  const [owner,walker]=m.players,victim=m.players[5]
  Object.assign(owner,liftPoint(shaft,1,0),{y:car.y})
  Object.assign(victim,liftPoint(shaft,0,.45),{y:car.y,hp:15,armor:0})
  for(const floor of [from,to])assert.ok(m.interact(0,{action:'lift',target:0,floor,life:owner.life,version:0}))
  const flight=level.ascents[id%level.ascents.length]
  Object.assign(walker,pointOn(flight,-1),{y:flight.bottom})
  const walk=k=>inputFor(walker,{x:k*flight.dx,z:k*flight.dz})
  m.inputs[1]=walk(1)
  const feed=new RoomFeed(),normal=feed.subscribe(m),slow=feed.subscribe(m)
  const frames=[],skipped=[],truth=[]
  let returned=false,death,revival
  const pose=p=>({x:p.x,y:p.y,z:p.z,grounded:p.grounded,moving:p.moving})
  function record(){
    const n=m.tickNumber
    truth.push({car:{...car,queue:car.queue.slice()},walker:pose(walker),rider:pose(victim),life:victim.life,
      fall:victim.fall?.floor,shield:victim.shield,spawnIn:victim.spawnIn,hp:victim.hp,armor:victim.armor,
      ammo:victim.ammo[0],kills:owner.kills,damage:owner.damage,score:m.score[1]})
    if(n%2)return
    feed.capture(m)
    frames.push(JSON.parse(feed.packet(normal,0)))
    const gap=n%22===8||n===death||n===revival
    const raw=feed.packet(slow,gap?BACKLOG_BYTES*2:0)
    if(raw)skipped.push(JSON.parse(raw))
  }
  record()
  for(let n=1;n<=630;n++){
    m.tick()
    if(!returned&&runAt(flight,walker.x,walker.z)>flight.length+.8){
      returned=true
      m.inputs[1]=walk(-1)
    }
    if(returned&&runAt(flight,walker.x,walker.z)<-.9)delete m.inputs[1]
    if(!death&&car.phase==='moving'&&car.time>.3&&n%2===id%2){
      m.applyHits(owner,'ak',new Map([[victim,{chest:40}]]))
      death=n
    }
    if(death&&!revival&&victim.hp){
      revival=n
      // Bots and fast clients can already move in the first packet that
      // contains the new life. Never interpolate across the entire map.
      m.inputs[5]=inputFor(victim,{x:1,yaw:victim.yaw+.3})
    }
    if(n===revival+4)delete m.inputs[5]
    record()
  }
  assert.ok(returned&&walker.y===flight.bottom)
  assert.equal(car.at,to)
  assert.equal(revival-death,RESPAWN/STEP)
  assert.ok(skipped.length<frames.length-10)
  return {frames,skipped,truth,death,revival}
}

function replay({frames,skipped,truth,death,revival},hz,ms){
  const view=new RoomTimeline()
  const packets=ms>=200?skipped:frames
  const due=p=>p.tick*STEP*1000+ms+(ms?(p.frame*7)%23:0)
  let i=0,prior=-1,falls=0,lives=0
  for(let time=0;time<=ms+10400;time+=1000/hz){
    while(i<packets.length&&due(packets[i])<=time){
      const p=packets[i++]
      assert.ok(view.accept({...p},due(p)))
    }
    const shown=view.sample(time)
    if(!shown)continue
    const t=shown.tick,n=Math.floor(t),f=t-n,l=truth[n],r=truth[n+1]
    assert.ok(t>=prior)
    prior=t
    const c=shown.lifts[0],p=shown.players[5],walker=shown.players[1]
    assert.equal(c.phase,l.car.phase)
    assert.equal(c.at,l.car.at)
    assert.equal(c.to,l.car.to)
    assert.deepEqual(c.queue,l.car.queue)
    for(const key of ['y','door'])near(c[key],lerp(l.car[key],r.car[key],f),'car '+key,t)
    near(shown.players[0].y,c.y,'live passenger',t)
    for(const key of ['x','y','z']){
      near(walker[key],lerp(l.walker[key],r.walker[key],f),'stairs '+key,t)
      near(p[key],t<revival?(key==='y'?c.y:l.rider[key]):lerp(l.rider[key],r.rider[key],f),'rider '+key,t)
    }
    assert.equal(walker.grounded,l.walker.grounded)
    assert.equal(walker.moving,l.walker.moving)
    assert.equal(p.life,l.life);assert.equal(p.hp,l.hp);assert.equal(p.armor,l.armor)
    assert.equal(p.ammo[0],l.ammo)
    assert.equal(shown.score[1],l.score)
    assert.equal(shown.players[0].kills,l.kills)
    assert.equal(shown.players[0].damage,l.damage)
    if(t>=death&&t<revival){
      near(p.fall.floor,c.y,'body',t)
      near(p.spawnIn,(revival-t)*STEP,'countdown',t)
      falls++
    }else{
      assert.equal(p.fall,null)
      near(p.shield,lerp(l.shield,r.shield,f),'shield',t)
      if(t>=revival)lives++
    }
  }
  assert.ok(falls>20&&lives>20)
}

for(const [id,level] of maps.filter(m=>m.floors).entries()){
  test(level.id+' · elevator, stairs and respawn match the same ticks at 15–240 Hz and 0–300 ms',()=>{
    const data=session(level,id)
    for(const hz of rates)for(const ms of delays)replay(data,hz,ms)
  })
}

test('the floor on the cabin display and map agrees during travel, including between stops',()=>{
  const m=new Match(1,'mall')
  const s=m.level.shafts[0],c=m.lifts[0],p=m.players[0]
  Object.assign(p,liftPoint(s,0,0))
  for(const fraction of [.1,.49,.51,.95,1.6,2.99]){
    p.y=c.y=fraction*FLOOR
    assert.equal(displayFloor(m.level,p),Math.round(fraction))
  }
})

test('a stair landing, two shots and a fall in one broadcast keep HP, armor and score on the impact tick',()=>{
  const m=new Match(1,'mall'),feed=new RoomFeed(),peer=feed.subscribe(m),scene=new RoomTimeline()
  for(const p of m.players){p.bot=false;p.shield=0}
  const source=m.players[0],target=m.players[5],flight=m.level.ascents[0]
  Object.assign(target,pointOn(flight,flight.length-.38),{y:flight.h-.02,armor:5,hp:30})
  m.inputs[5]=inputFor(target,{x:flight.dx,z:flight.dz})
  const capture=()=>{
    feed.capture(m)
    return JSON.parse(feed.packet(peer,0))
  }
  const start=capture()
  m.tick()
  m.applyHits(source,'ak',new Map([[target,{chest:16}]]))
  const mid={hp:target.hp,armor:target.armor,damage:source.damage,score:m.score[1]}
  assert.ok(mid.hp>0&&mid.hp<30&&mid.armor<5)
  m.tick()
  m.applyHits(source,'ak',new Map([[target,{head:100}]]))
  const end=capture()
  scene.accept(start,0)
  scene.accept(end,30)
  const at=t=>scene.sample(30+t*STEP*1000)
  for(const t of [0,.95,1,1.8,2]){
    const shown=at(t),p=shown.players[5],q=shown.players[0]
    assert.equal(shown.score[1],t<1?start.score[1]:t<2?mid.score:end.score[1])
    assert.equal(p.hp,t<1?30:t<2?mid.hp:0)
    assert.equal(p.armor,t<1?5:mid.armor)
    assert.equal(q.damage,t<1?0:t<2?mid.damage:30)
    assert.equal(q.critical,Number(t>=2))
    assert.equal(q.kills,Number(t>=2))
    assert.equal(p.deaths,Number(t>=2))
    assert.equal(!!p.fall,t>=2)
    if(t>=1)near(p.y,flight.h,'landing',t)
  }
})

test('only clients missing an indoor broadcast need the extra movement history',()=>{
  const m=new Match(1,'library'),feed=new RoomFeed(),a=feed.subscribe(m),b=feed.subscribe(m)
  for(const p of m.players)p.bot=false
  Object.assign(m.players[0],liftPoint(m.level.shafts[0],0,0))
  m.interact(0,{action:'lift',target:0,floor:2,life:m.players[0].life,version:0})
  for(let i=1;i<=3;i++){
    m.tick();m.tick();feed.capture(m)
    const current=JSON.parse(feed.packet(a,0))
    const raw=feed.packet(b,i===2?BACKLOG_BYTES:0)
    if(i===2)assert.equal(raw,null)
    if(i!==3)continue
    const caught=JSON.parse(raw)
    assert.deepEqual(caught.players,current.players)
    assert.deepEqual(caught.lifts,current.lifts)
    assert.equal(current.liftSamples.length,1)
    assert.equal(current.motionSamples[0].length,1)
    assert.equal(caught.liftSamples.length,3)
    assert.equal(caught.motionSamples[0].length,3)
    near(caught.motionSamples[0][2].y,caught.liftSamples[2][0].y,'catch up',3)
  }
})

test('congested peers prioritize death and spawn, then recover missed hits once',()=>{
  const m=new Match(1,'hotel'),feed=new RoomFeed(),a=feed.subscribe(m),b=feed.subscribe(m)
  for(const p of m.players){p.bot=false;p.shield=0}
  const victim=m.players[5],life=victim.life
  feed.capture(m)
  for(const peer of [a,b])feed.packet(peer,0)
  m.tick()
  m.applyHits(m.players[0],'ak',new Map([[victim,{head:200}]]))
  m.tick()
  feed.capture(m)
  assert.equal(JSON.parse(feed.packet(a,BACKLOG_BYTES)).players[5].hp,0)
  assert.equal(feed.packet(b,2*BACKLOG_BYTES),null)
  m.tick();m.tick();feed.capture(m)
  assert.equal(feed.packet(a,BACKLOG_BYTES),null)
  const catchup=JSON.parse(feed.packet(b,0))
  assert.equal(catchup.events.filter(e=>e.type==='hit'&&e.kill).length,1)
  for(let i=0;i<RESPAWN/STEP;i+=2){
    m.tick();m.tick();feed.capture(m)
    const slow=feed.packet(a,BACKLOG_BYTES)
    const fast=JSON.parse(feed.packet(b,0))
    assert.equal(fast.events.filter(e=>e.type==='hit').length,0)
    if(victim.life===life){assert.equal(slow,null);continue}
    assert.equal(victim.life,life+1)
    assert.deepEqual(JSON.parse(slow).players[5],fast.players[5])
    return
  }
  assert.fail('Missing respawn')
})
