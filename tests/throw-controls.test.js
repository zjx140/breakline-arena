import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Match,MatchClock,inputFor,STEP} from '../src/match.js'
import {equipment} from '../src/gear.js'
import {maps} from '../src/maps.js'
import {FLIGHT_SECONDS,throwModes,previewThrow,launch,advanceEffects,flightPosition} from '../src/utility.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {RoomFeed} from '../src/room-feed.js'

const kinds=['flash','smoke'],modes=['near','mid','far']
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b)
const coord=b=>[b.x,b.y,b.z]
function room(kind){
  const m=new Match()
  for(let n=0;n<10;n++)m.join({})
  const p=m.players[0],slot=equipment[kind].slot
  Object.assign(p,{x:8.4,y:0,z:7,yaw:0,pitch:0,slot})
  p.ammo[slot]=1
  return {m,p,slot}
}
function release(m,p,mode,yaw=0,pitch=0){
  m.inputs[p.id]=inputFor(p,{press:p.press+1,slot:p.slot,toss:{slot:p.slot,mode,yaw,pitch}})
  m.tick()
}
test('flat throws give three distinct ranges and arcs without changing either fuse',()=>{
  for(const kind of kinds){
    let distance=0,apex=0
    for(const mode of modes){
      const {m,p,slot}=room(kind)
      const before=JSON.stringify(m.snapshot()),id=m.nextEffect
      const path=previewThrow(m.level,p,kind,{mode})
      assert.equal(m.nextEffect,id)
      assert.equal(m.events.length,0)
      assert.equal(JSON.stringify(m.snapshot()),before)
      release(m,p,mode)
      const ball=m.projectiles[0]
      assert.equal(ball.mode,mode)
      assert.equal(p.ammo[slot],0)
      assert.equal(p.slot,0)
      const profile=throwModes[mode]
      near(-ball.dz,profile.speed)
      near(ball.dy,profile.lift)
      assert.ok(path.contacts.length)
      const height=Math.max(...path.points.map(q=>q.y))
      assert.ok(height>apex&&p.z-path.end.z>distance+1)
      apex=height
      distance=p.z-path.end.z
      while(m.projectiles.length)m.tick()
      assert.deepEqual(coord(m.explosions[0]),coord(path.end))
      near(ball.age,FLIGHT_SECONDS[kind])
      assert.equal(m.events.filter(e=>e.type==='throw').length,1)
      assert.equal(m.events.filter(e=>e.type==='effect').length,1)
      assert.ok(!m.events.some(e=>e.type==='shot'))
    }
  }
})

test('the release locks yaw, pitch and mode while equipping and ignores untrusted physics values',()=>{
  for(const kind of kinds)for(const mode of modes){
    const {m,p,slot}=room(kind)
    p.swap=.22
    const toss={mode,slot,yaw:.36,pitch:.42,speed:9999,lift:9999,x:200,fuse:0}
    m.inputs[0]=inputFor(p,{press:1,toss,slot,yaw:-1,pitch:-.2})
    m.tick()
    assert.ok(!m.projectiles.length)
    for(let n=0;n<20;n++){
      m.inputs[0]=inputFor(p,{press:1,slot,yaw:1.2,pitch:-.45})
      m.tick()
      if(m.projectiles.length)break
    }
    const ball=m.projectiles[0],profile=throwModes[mode]
    assert.equal(ball.mode,mode)
    near(ball.dx,-Math.sin(.36)*Math.cos(.42)*profile.speed)
    near(ball.dz,-Math.cos(.36)*Math.cos(.42)*profile.speed)
    near(ball.dy,profile.lift+Math.sin(.42)*profile.speed)
    assert.equal(ball.x,p.x)
    assert.equal(p.yaw,1.2)
    assert.equal(p.pitch,-.45)
    // A replay cannot spend a replacement item or turn into gunfire.
    p.ammo[slot]=1
    m.inputs[0]=inputFor(p,{slot,press:1,toss})
    for(let n=0;n<45;n++)m.tick()
    assert.equal(p.ammo[slot],1)
    assert.equal(m.events.filter(e=>e.type==='throw').length,1)
    assert.ok(!m.events.some(e=>e.type==='shot'))
  }
})
test('wrong slots, switching away, death and malicious modes never bypass inventory checks',()=>{
  const {m,p,slot}=room('smoke')
  m.inputs[0]=inputFor(p,{press:1,toss:{slot:5,mode:'near'}})
  m.tick()
  assert.equal(m.projectiles.length,0)
  p.swap=.22
  release(m,p,'mid')
  m.inputs[0]=inputFor(p,{slot:0,press:p.press})
  for(let i=0;i<50;i++)m.tick()
  assert.equal(m.projectiles.length,0)
  assert.equal(p.ammo[slot],1)
  assert.equal(p.ammo[0],30)
  p.slot=slot
  p.swap=.22
  release(m,p,'near')
  p.hp=0;p.spawnIn=STEP
  m.tick()
  assert.equal(p.queuedThrow,false)
  assert.equal(p.ammo[slot],0)
  assert.equal(m.projectiles.length,0)
  for(const mode of ['__proto__','constructor',-1,{},null]){
    const {toss}=inputFor(p,{toss:{slot,mode,pitch:99,yaw:Infinity}})
    assert.equal(toss.mode,'far')
    assert.equal(toss.pitch,1.48)
    assert.ok(Number.isFinite(toss.yaw))
  }
})
test('predictions match actual contacts and bursts across five maps, including steep, sideways and dazed throws',()=>{
  for(const map of maps){
    const m=new Match(1,map.id),p=m.join({})
    for(const kind of kinds)for(const mode of modes)for(const [yaw,pitch] of [[0,0],[-1.12,.55],[.75,-.39],[Math.PI,1.45],[1.54,-1.4]]){
      p.blind=pitch<0?2.73:0
      const request={mode,yaw,pitch}
      const path=previewThrow(m.level,p,kind,request)
      launch(m,p,kind,request)
      while(m.projectiles.length)advanceEffects(m,STEP)
      assert.deepEqual(coord(m.explosions.at(-1)),coord(path.end))
      assert.deepEqual(m.events.filter(e=>e.type==='bounce').map(coord),path.contacts.map(coord))
      assert.ok(path.points.length<=128)
      m.events=[];m.clouds=[]
    }
  }
})
test('different presentation rates share the same trajectory, including turns and expiry, at all ten seats',()=>{
  const rates=[30,60,75,90,120,144,165,240,50,100]
  for(const kind of kinds)for(const mode of modes){
    const {m,p,slot}=room(kind)
    Object.assign(p,{x:2.25,z:4.2})
    const feed=new RoomFeed()
    const peers=rates.map(rate=>({rate,timeline:new RoomTimeline(),cursor:feed.subscribe(m),frame:0,frames:0,turns:0}))
    const clock=new MatchClock(),request={slot,mode,yaw:.015,pitch:-.03}
    const path=previewThrow(m.level,p,kind,request)
    let id
    for(let packet=0;packet<=Math.ceil(FLIGHT_SECONDS[kind]*30)+2;packet++){
      if(packet){
        if(packet===1)m.inputs[0]=inputFor(p,{press:1,toss:request,slot})
        for(let steps=clock.advance(1/30);steps>0;steps--)m.tick()
      }
      feed.capture(m)
      const now=m.tickNumber*STEP*1000
      let reference
      for(const peer of peers){
        const raw=feed.packet(peer.cursor,0)
        reference??=raw
        assert.equal(raw,reference)
        const state=JSON.parse(raw),ball=state.projectiles[0]
        if(ball){id??=ball.id;assert.equal(ball.id,id);assert.equal(ball.mode,mode)}
        assert.ok(peer.timeline.accept(state,now))
        while(peer.frame*1000/peer.rate<now+1000/30-1e-7){
          const shown=peer.timeline.sample(peer.frame++*1000/peer.rate)
          const b=shown.projectiles[0]
          if(!b)continue
          assert.equal(shown.explosions.length,0)
          assert.equal(b.id,id)
          const expected=flightPosition(path.points,b.age)
          coord(b).forEach((v,i)=>near(v,coord(expected)[i]))
          if(b.bounces)peer.turns++
          peer.frames++
        }
      }
    }
    for(const peer of peers){
      assert.ok(peer.frames>20&&peer.turns>0)
      const s=peer.timeline.latest
      assert.equal(s.projectiles.length,0)
      assert.equal(s.explosions[0].id,id)
      assert.deepEqual(coord(s.explosions[0]),coord(path.end))
    }
  }
})

test('a rolling near throw sticks to the host path until the exact smoke release even across a missing packet',()=>{
  const {m,p}=room('smoke')
  const {points}=previewThrow(m.level,p,'smoke',{mode:'near'})
  launch(m,p,'smoke',{mode:'near'})
  const frames=[]
  while(m.projectiles.length){
    frames.push({...structuredClone(m.snapshot()),frame:frames.length+1})
    m.tick()
  }
  const last={...structuredClone(m.snapshot()),frame:frames.length+1}
  for(const span of [2,3,4]){
    const timeline=new RoomTimeline()
    timeline.accept(frames.at(-span),0)
    timeline.accept(last,span*1000*STEP)
    for(let n=0;n<40;n++){
      const s=timeline.sample((span+n/20)*1000*STEP)
      const b=s.projectiles[0]
      const q=flightPosition(points,b.age)
      near(b.x,q.x);near(b.y,q.y);near(b.z,q.z)
      assert.equal(s.clouds.length,0)
    }
    const end=timeline.sample((span+2)*1000*STEP+.001)
    assert.equal(end.projectiles.length,0)
    assert.equal(end.clouds.length,1)
  }
})
