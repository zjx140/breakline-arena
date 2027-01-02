import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Scene,Vector3} from 'three'
import {ShotView} from '../src/shot-view.js'
import {Match,STEP,inputFor} from '../src/match.js'
import {RoomFeed,BACKLOG_BYTES} from '../src/room-feed.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {maps} from '../src/maps.js'
import {current} from '../src/gear.js'
import {launch,flightPosition,pulsePosition,EXPLOSION_SECONDS} from '../src/utility.js'
import {INTERMISSION} from '../src/rounds.js'
import {LOOT_DELAY,DROP_LIFE,REFILL_DELAY} from '../src/supplies.js'

function room(map='harbor',count=2){
  const m=new Match(1,map,undefined,()=>.34,count)
  for(let i=0;i<10;i++)m.join({name:'Player '+i})
  const feed=new RoomFeed()
  const clients=Array.from({length:3},()=>feed.subscribe(m))
  const read=peer=>JSON.parse(feed.packet(peer,0))
  const advance=(n=2)=>{for(let i=0;i<n;i++)m.tick()}
  const capture=()=>{
    feed.capture(m)
    const frames=clients.map(read)
    for(const f of frames.slice(1))assert.deepEqual(f,frames[0])
    return frames[0]
  }
  return {m,feed,clients,read,advance,capture}
}
const pos=p=>[p.x,p.y,p.z]
const xyz=p=>({x:p.x,y:p.y,z:p.z})
const near=(x,y,epsilon=1e-6)=>assert.ok(Math.abs(x-y)<epsilon,x+' != '+y)
const request=(m,p,action,target)=>m.interact(p.id,{action,target,life:p.life,slot:p.slot,version:p.inventoryVersion})

test('host emission position, time and every path survive motion, a missed frame, a late join and seat reuse',()=>{
  const {m,feed,clients,read,advance,capture}=room()
  const [a,b,c]=clients,p=m.players[0]
  capture()
  p.shield=0
  p.pitch=-.4
  p.x=7.16
  p.primary='nova'
  const w=current(p)
  assert.ok(w.pellets>1)
  const start=[p.x,p.y+1.58,p.z]
  m.shoot(p,w)
  const shot=m.events[0]
  assert.deepEqual(shot.origin,start)
  assert.equal(shot.paths.length,w.pellets)
  assert.ok(shot.paths.some(path=>path.length===2))
  m.inputs[0]=inputFor(p,{x:1})
  advance()
  assert.notEqual(p.x,start[0])
  feed.capture(m)
  const first=read(a)
  assert.equal(first.events[0].tick,first.tick-2)
  assert.equal(feed.packet(b,BACKLOG_BYTES),null)
  assert.equal(feed.packet(c,BACKLOG_BYTES+1),null)
  m.leave(0)
  const newOwner=m.join({name:'Later'})
  const late=feed.subscribe(m)
  assert.equal(newOwner.id,shot.id)
  assert.notEqual(newOwner.seat,shot.seat)
  advance()
  feed.capture(m)
  const upToDate=read(a),caughtUp=read(b),joined=read(late)
  assert.deepEqual(upToDate.events,[])
  assert.deepEqual(caughtUp.events,first.events)
  assert.deepEqual(joined.events,[])
  assert.deepEqual(joined.traces,first.events)
  assert.deepEqual(caughtUp.players,joined.players)
  assert.deepEqual(caughtUp.events[0].origin,start)
  assert.deepEqual(caughtUp.events[0].paths,shot.paths)
  advance(205)
  feed.capture(m)
  const expired=read(c)
  assert.deepEqual(expired.events,[])
  assert.deepEqual(expired.traces,[])
  assert.deepEqual(expired.players,read(a).players)
  assert.equal(feed.history.length,0)
})

test('three observers agree on every moving actor, station, item, restock, transfer, drop expiry and refill across every map',()=>{
  for(const level of maps){
    const {m,advance,capture}=room(level.id)
    const [a,b,,,,enemy]=m.players
    const initial=capture()
    assert.equal(initial.loot.length,level.floors?12+4*level.floors.length:18)
    for(const p of [a,b,enemy])m.inputs[p.id]=inputFor(p,{x:p.team?-.7:.4,z:p.team?.7:-.5,jump:p===b,yaw:p.id*.2,pitch:-.3})
    advance(4)
    const moving=capture()
    for(const p of [a,b,enemy]){
      assert.notDeepEqual(pos(moving.players[p.id]),pos(initial.players[p.id]))
      assert.deepEqual(pos(moving.players[p.id]),pos(p))
      assert.equal(moving.players[p.id].yaw,p.yaw)
    }
    m.inputs={}
    const gear=m.loot.find(item=>item.source==='map')
    Object.assign(a,xyz(gear))
    Object.assign(enemy,xyz(gear))
    assert.match(request(m,a,'take',gear.id),/已拾取/)
    assert.match(request(m,enemy,'take',gear.id),/被取走/)
    const got=capture()
    assert.ok(!got.loot.some(item=>item.id===gear.id))
    assert.equal(got.restocks.length,1)
    assert.equal(got.restocks[0].remaining,LOOT_DELAY)
    const dropped=got.loot.find(item=>item.source==='drop')
    assert.equal(dropped.remaining,DROP_LIFE)
    assert.equal(dropped.droppedBy,a.id)
    for(const mod of ['focus','quiet','steady']){
      const item=m.loot.find(d=>d.mod===mod)
      Object.assign(b,xyz(item))
      assert.match(request(m,b,'take',item.id),/已装配/)
      const f=capture()
      assert.ok(f.players[b.id].mods[b.primary].includes(mod))
      assert.ok(f.restocks.some(j=>j.id===item.id))
    }
    const station=m.stations[0]
    Object.assign(enemy,xyz(station))
    enemy.ammo[0]=1
    assert.match(request(m,enemy,'refill',station.id),/已补满/)
    const refilled=capture()
    assert.equal(refilled.players[enemy.id].refillDelay,REFILL_DELAY)
    assert.equal(refilled.players[a.id].refillDelay,0)
    assert.deepEqual(refilled.stations,initial.stations)
    m.supplies.advance(LOOT_DELAY)
    const next=capture()
    assert.equal(next.restocks.length,0)
    assert.ok(next.loot.some(d=>d.zone===gear.zone&&d.source==='map'&&d.id!==gear.id))
    assert.equal(next.loot.filter(d=>d.source==='mod').length,6)
    m.supplies.advance(DROP_LIFE-LOOT_DELAY)
    assert.ok(!capture().loot.some(d=>d.id===dropped.id))
  }
})

test('flash, smoke and pulse keep their ID through flight, contact and one shared explosion; visibility effects expire independently',()=>{
  for(const kind of ['flash','smoke','orb']){
    const {m,feed,read,advance,capture}=room()
    const owner=m.players[0]
    Object.assign(owner,{x:2.1,y:0,z:5.7,yaw:0,pitch:0})
    capture()
    if(kind==='orb'){
      owner.slot=3
      m.step(owner,inputFor(owner,{slot:3,fire:true,press:1}),STEP)
    }else launch(m,owner,kind)
    const key=kind==='orb'?'pulses':'projectiles'
    const first=capture(),item=first[key][0]
    const id=item.id
    assert.equal(first.events[0].projectile,id)
    assert.deepEqual(first.events[0].origin,pos(item))
    assert.equal(first.explosions.length,0)
    const late=feed.subscribe(m)
    const events=[]
    let last=item,frame
    for(let n=0;n<110;n++){
      advance(1)
      frame=capture()
      events.push(...frame.events)
      if(frame.explosions.length)break
      const obj=frame[key][0]
      assert.equal(obj.id,id)
      assert.ok(obj.age>last.age)
      if(kind==='orb')assert.deepEqual(pos(obj),pos(pulsePosition(obj,obj.age)))
      else{
        const tip=flightPosition(obj.trail,obj.age)
        for(const k of ['x','y','z'])near(tip[k],obj[k])
        near(Math.hypot(...obj.rotation),1)
        assert.ok(obj.trail.length<=13)
      }
      last=obj
    }
    assert.equal(frame[key].length,0)
    assert.equal(frame.explosions.length,1)
    const blast=frame.explosions[0]
    assert.deepEqual([blast.kind,blast.id,blast.age,blast.owner],[kind,id,0,owner.id])
    assert.equal(blast.tick,frame.tick)
    if(kind==='orb')assert.deepEqual(pos(blast),item.end)
    else{
      assert.ok(events.filter(e=>e.type==='bounce').length>=2)
      assert.ok(events.every(e=>e.projectile===id))
      assert.equal(events.filter(e=>e.type==='effect').length,1)
      if(kind==='smoke')assert.equal(frame.clouds[0].id,id)
      if(kind==='flash')assert.equal(frame.bursts[0].id,id)
    }
    assert.deepEqual(read(late).explosions,[blast])
    const during=feed.subscribe(m)
    advance(6)
    const live=capture(),joined=read(during)
    assert.deepEqual(joined.explosions,live.explosions)
    assert.deepEqual(joined.events,[])
    near(joined.explosions[0].age,.1)
    advance(Math.ceil(EXPLOSION_SECONDS[kind]/STEP))
    const ended=capture()
    assert.deepEqual(ended.explosions,[])
    assert.equal(ended.clouds.length,kind==='smoke'?1:0)
  }
})

test('sampling different frame rates and network gaps stays bounded by the two confirmed host poses',()=>{
  const {m,capture,advance}=room(),p=m.players[0]
  const fast=new RoomTimeline(),slow=new RoomTimeline()
  const receive=(s,t)=>{
    for(const view of [fast,slow])assert.ok(view.accept(structuredClone(s),t))
  }
  const start=capture()
  receive(start,0)
  m.inputs[0]=inputFor(p,{x:1,yaw:.23})
  advance()
  const end=capture()
  receive(end,100/3)
  const unchanged=structuredClone(end)
  for(const ms of [34,37,42,45])fast.sample(ms)
  const a=fast.sample(50),b=slow.sample(50)
  assert.deepEqual(a,b)
  near(a.tick,1)
  near(a.players[0].x,(end.players[0].x+start.players[0].x)/2)
  assert.deepEqual(end,unchanged)
  assert.deepEqual(fast.sample(300).players,end.players,'no extrapolation through walls on late frames')
  assert.ok(!fast.accept(end,302))
  assert.ok(!fast.accept(start,303))
  advance(18)
  const resume=capture()
  receive(resume,365)
  assert.deepEqual(fast.sample(366),resume)
  m.leave(0)
  const replacement=m.join({name:'New seat'})
  replacement.x=p.x-.35
  advance()
  const swapped=capture()
  receive(swapped,400)
  assert.deepEqual(fast.sample(405).players[0],swapped.players[0])
  replacement.life++
  replacement.x+=.48
  advance()
  const revived=capture()
  receive(revived,433)
  assert.deepEqual(fast.sample(436).players[0],revived.players[0])
})

test('event sequence numbers reject duplicates and a slow peer cannot drag old paths into the next round',()=>{
  const {m,feed,clients,advance,read}=room()
  const view=new RoomTimeline()
  const [p]=m.players
  feed.capture(m)
  const peer=clients[0]
  view.accept(read(peer),0)
  m.shoot(p,current(p))
  advance()
  feed.capture(m)
  const shot=read(peer)
  assert.ok(view.accept(shot,33))
  assert.ok(shot.events.length)
  const repeated=structuredClone(shot)
  repeated.frame++
  assert.ok(view.accept(repeated,66))
  assert.deepEqual(repeated.events,[])
  m.score[1]=0
  advance(1)
  feed.capture(m)
  assert.equal(JSON.parse(feed.packet(peer,999999)).intermission,INTERMISSION)
  advance(INTERMISSION/STEP)
  assert.equal(m.round,1)
  assert.equal(m.breakSeconds,0)
  for(const p of m.players)assert.ok(m.setReady(p.id,{round:m.round,ready:true}))
  advance(1)
  feed.capture(m)
  const round=JSON.parse(feed.packet(peer,999999))
  assert.equal(round.round,2)
  assert.deepEqual(round.explosions,[])
  assert.deepEqual(round.events,[])
  assert.deepEqual(read(feed.subscribe(m)).traces,[])
  assert.equal(feed.history.length,0)
  m.score[0]=0
  advance(1)
  feed.capture(m)
  assert.ok(JSON.parse(feed.packet(peer,999999)).finished)
})

test('a render between the last flight frame and detonation cannot display a premature flash, smoke or pulse blast',()=>{
  for(const kind of ['flash','smoke','orb']){
    const {m,capture,advance}=room()
    const p=m.players[0]
    Object.assign(p,{x:2.1,z:5.7,slot:kind==='orb'?3:0})
    if(kind==='orb')m.shoot(p,current(p))
    else launch(m,p,kind)
    let previous=capture(),frame
    for(let n=0;n<60;n++){
      advance()
      frame=capture()
      if(frame.explosions.length)break
      previous=frame
    }
    const e=frame.explosions[0],timeline=new RoomTimeline()
    timeline.accept(previous,0)
    timeline.accept(frame,100/3)
    const at=tick=>timeline.sample(100/3+(tick-previous.tick)*STEP*1000)
    const before=at(e.tick-.25)
    assert.equal(before.explosions.length,0)
    assert.equal(before.clouds.length,0)
    assert.equal(before.players[0].blind,0)
    const object=before[kind==='orb'?'pulses':'projectiles'][0]
    assert.equal(object.id,e.id)
    assert.ok(Math.hypot(object.x-e.x,object.y-e.y,object.z-e.z)<.9)
    const after=at(e.tick+.25)
    assert.equal(after.explosions.length,1)
    assert.equal(after.explosions[0].id,e.id)
    assert.equal(after.pulses.length+after.projectiles.length,0)
    assert.equal(after.clouds.length,kind==='smoke'?1:0)
    if(kind==='flash')assert.ok(after.players[0].blind>0)
  }
})

test('a turn between two broadcasts is sampled at the host contact and never cuts through it',()=>{
  const {m,capture,advance}=room()
  const p=Object.assign(m.players[0],{x:2.1,z:5.7})
  launch(m,p,'flash')
  let a=capture(),b
  for(let i=0;i<25;i++){
    advance()
    b=capture()
    if(b.projectiles[0].lastBounce)break
    a=b
  }
  const hit=b.projectiles[0].lastBounce
  const timeline=new RoomTimeline()
  timeline.accept(a,0)
  timeline.accept(b,100/3)
  const contactMs=100/3+(hit.age-a.projectiles[0].age)*1000
  const before=timeline.sample(contactMs-.1).projectiles[0]
  const contact=timeline.sample(contactMs).projectiles[0]
  const after=timeline.sample(contactMs+.1).projectiles[0]
  assert.equal(before.bounces,0)
  assert.equal(after.bounces,1)
  assert.ok(before.z>hit.z&&after.z>hit.z)
  for(const k of ['x','y','z'])near(contact[k],hit[k])
})

test('ten simultaneous volleys retain all 180 paths and a late renderer reconstructs identical marks and particles',()=>{
  const {m,feed,capture,read,advance}=room()
  capture()
  for(const p of m.players){
    p.primary='nova'
    p.pitch=-1
    m.shoot(p,current(p))
  }
  advance(2)
  const {events}=capture()
  assert.equal(events.length,10)
  const late=feed.subscribe(m)
  advance(1)
  capture()
  const {traces}=read(late)
  const draw=events=>{
    const view=new ShotView(new Scene())
    for(const e of events)view.shot(new Vector3(...e.origin),e.paths,e.team,e.tick*STEP,e.seq)
    view.update(.15,m.tickNumber*STEP)
    return view
  }
  const a=draw(events),b=draw(traces)
  assert.equal(a.marks.mesh.geometry.instanceCount,90)
  assert.equal(a.beams.mesh.geometry.instanceCount,180)
  for(const layer of ['marks','beams','particles'])assert.deepEqual(a[layer].data.array,b[layer].data.array)
  a.update(.01,4)
  for(const layer of ['marks','beams','particles'])assert.equal(a[layer].mesh.visible,false)
  a.dispose();b.dispose()
})

test('a replacement never inherits a throw, while existing observers still see the shared effect',()=>{
  const {m,feed,capture,advance,read}=room()
  const actor=Object.assign(m.players[0],{x:2.1,z:5.7})
  capture()
  launch(m,actor,'flash')
  const id=m.projectiles[0].id
  advance()
  capture()
  m.leave(0)
  const replacement=m.join({name:'Replacement'}),peer=feed.subscribe(m)
  assert.equal(actor.id,replacement.id)
  assert.notEqual(actor.seat,replacement.seat)
  advance(8)
  capture()
  const incoming=read(peer)
  assert.equal(incoming.projectiles[0].id,id)
  assert.equal(incoming.projectiles[0].seat,actor.seat)
  assert.deepEqual(incoming.events,[])
  advance(54)
  const end=capture()
  assert.equal(end.explosions[0].seat,actor.seat)
  assert.equal(end.explosions[0].id,id)
  for(const e of end.events)assert.equal(e.seat,actor.seat)
  assert.deepEqual(read(peer).explosions,end.explosions)
})

test('a fallen pose stays fixed across late joins, resets on respawn and is not applied to a reused seat',()=>{
  const {m,feed,read,capture,advance}=room()
  const a=Object.assign(m.players[0],{x:8.4,z:4})
  const target=Object.assign(m.players[5],{x:8.4,z:-4,shield:0,hp:1,armor:0})
  capture()
  m.shoot(a,{...current(a),spread:0})
  const pose=capture().players[5].fall
  assert.equal(pose.life,target.life)
  const peer=feed.subscribe(m)
  advance(85)
  assert.deepEqual(capture().players[5].fall,pose)
  assert.deepEqual(read(peer).players[5].fall,pose)
  advance(100)
  assert.equal(capture().players[5].fall,null)
  m.leave(5)
  assert.equal(capture().players[5].fall,null)
})

test('all maps keep six utility flights and four simultaneous pulses separate through every transition',()=>{
  for(const {id} of maps){
    const {m,advance,capture,clients,feed,read}=room(id)
    const charges=m.loot.filter(item=>item.source==='limited').slice(0,6)
    const kinds=new Map(),seen=new Set()
    for(const [i,p] of m.players.entries()){
      if(i<charges.length){
        Object.assign(p,xyz(charges[i]))
        assert.match(request(m,p,'take',charges[i].id),/已拾取/)
      }else p.slot=3
      Object.assign(p,m.level.spawns[p.team][p.id%5],{y:0,swap:0,pitch:-.28})
      m.inputs[p.id]=inputFor(p,{slot:p.slot,fire:true,press:1,pitch:p.pitch})
    }
    const ready=capture()
    assert.equal(ready.loot.filter(d=>d.source==='limited').length,m.level.floors?4*m.level.floors.length-6:0)
    advance(1)
    const start=capture()
    assert.equal(start.projectiles.length,6)
    assert.equal(start.pulses.length,4)
    for(const p of [...start.projectiles,...start.pulses])kinds.set(p.id,p.kind)
    assert.equal(kinds.size,10)
    const delayed=clients.pop()
    for(let n=1;n<=70;n++){
      advance()
      const wire=capture()
      const active=[...wire.projectiles,...wire.pulses,...wire.explosions]
      assert.equal(new Set(active.map(e=>e.id)).size,active.length)
      for(const e of active)assert.equal(e.kind,kinds.get(e.id))
      for(const e of wire.events.filter(e=>e.type==='effect')){
        assert.ok(!seen.has(e.projectile))
        assert.ok(wire.explosions.some(b=>b.id===e.projectile&&b.kind===e.weapon))
        seen.add(e.projectile)
      }
      if(n%4!==0){
        feed.packet(delayed,BACKLOG_BYTES)
      }else{
        const recovered=read(delayed)
        for(const key of ['projectiles','pulses','explosions','clouds','loot','players'])assert.deepEqual(recovered[key],wire[key])
      }
    }
    assert.equal(seen.size,10)
    assert.equal(m.clouds.length,3)
    assert.equal(m.explosions.length+m.pulses.length+m.projectiles.length,0)
    advance(480)
    assert.equal(capture().clouds.length,0)
  }
})
