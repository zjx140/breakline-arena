import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,MatchClock,STEP,inputFor,move} from '../src/match.js'
import {current,weapons,cores} from '../src/gear.js'
import {armorTypes,RESPAWN} from '../src/rules.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {RoomFeed} from '../src/room-feed.js'

const rates=[5,15,24,30,50,59.94,60,75,90,100,120,144,165,240,360]
const guns=Object.values(weapons).filter(w=>w.mode)
const near=(a,b,hint)=>assert.ok(Math.abs(a-b)<1e-7,hint+' expected '+b+' got '+a)
function drive(hz,ticks,step){
  const clock=new MatchClock()
  let n=0
  for(let frame=1;n<ticks;frame++){
    const count=clock.advance(frame/hz-(frame-1)/hz)
    for(let k=0;k<count&&n<ticks;k++)step(++n)
  }
}
function setup(w,fullRoom=false){
  const slot=Number(w.kind==='pistol')
  const m=new Match(),p=m.join({[slot?'secondary':'primary']:w.id})
  if(fullRoom){
    for(let i=1;i<10;i++)m.join({})
  }else m.players=[p]
  Object.assign(p,{x:8.4,y:0,z:7,slot})
  return {m,p,slot}
}

test('all 34 guns keep their firing pattern, magazine and reload durations across 15 frame rates',()=>{
  assert.equal(guns.length,34)
  for(const w of guns)for(const hz of rates){
    const {m,p,slot}=setup(w),hint=w.id+' '+hz+' Hz'
    const single=w.mode==='single',period=Math.ceil(w.delay/STEP-1e-8)
    const schedule=Array.from({length:w.clip},(_,i)=>1+(single?i*period:Math.ceil(i*w.delay/STEP-1e-8)))
    const last=schedule.at(-1),load=Math.round(w.load/STEP)
    let loaded=0
    drive(hz,last+1+load,tick=>{
      // A fresh press at each legal opportunity for click-only weapons.
      m.inputs[p.id]=inputFor(p,{fire:tick<=last&&(!single||(tick-1)%period===0),slot})
      m.tick()
      if(p.reload>0)assert.equal(p.ammo[slot],0,hint)
      if(tick>last&&p.ammo[slot]&&!loaded)loaded=tick
    })
    const events=m.events
    assert.deepEqual(events.filter(e=>e.type==='shot').map(e=>e.tick),schedule,hint)
    assert.deepEqual(events.filter(e=>e.type==='load').map(e=>e.tick),[last+1],hint)
    assert.equal(loaded-last-1,load,hint)
    assert.equal(p.ammo[slot],w.clip,hint)
    assert.equal(p.reserve[slot],w.reserve-w.clip,hint)
    p.ammo[slot]--
    p.reserve[slot]=w.reserve
    drive(hz,load+1,tick=>{
      m.inputs[p.id]=inputFor(p,{slot,reload:tick===1})
      m.tick()
      assert.equal(p.ammo[slot],tick<=load?w.clip-1:w.clip,hint)
    })
    assert.equal(p.reload,0)
    assert.equal(p.reserve[slot],w.reserve-1)
  }
})

test('no unused time shortens a fresh burst, reload or click-only shot',()=>{
  for(const w of guns){
    const {m,p,slot}=setup(w)
    const tick=fields=>m.step(p,inputFor(p,{slot,...fields}),STEP)
    const wait=Math.ceil(w.delay/STEP-1e-8)
    tick({fire:true})
    for(let i=0;i<wait-1;i++)tick({})
    tick({fire:true})
    near(p.cooldown,w.delay,w.id+' resumed')
    for(let i=0;i<wait;i++)tick({})
    for(let i=0;i<wait*3;i++)tick({single:true,fire:true})
    assert.equal(m.events.filter(e=>e.type==='shot').length,3,w.id)
    tick({reload:true})
    for(let i=0;i<Math.round(w.load/STEP);i++)tick({fire:true})
    tick({fire:true})
    if(w.mode==='auto')near(p.cooldown,w.delay,w.id+' after reload')
    else assert.equal(p.ammo[slot],w.clip)
  }
})

test('a new press between broadcasts resets the fractional delay even if the release was batched',()=>{
  const {m,p}=setup(weapons.p90)
  const hold=press=>m.step(p,inputFor(p,{press,fire:true}),STEP)
  hold(1)
  for(let n=1;n<5;n++)hold(1)
  hold(2)
  assert.equal(p.ammo[0],48)
  near(p.cooldown,weapons.p90.delay,'new press')
})

test('all 34 guns deliver the same sequence to shooter, ally and opponent at different render rates',()=>{
  for(const w of guns){
    const {m,p,slot}=setup(w,true)
    const feed=new RoomFeed()
    const views=[30,144,240].map((hz,index)=>({hz,cursor:feed.subscribe(m),clock:new RoomTimeline(),
      next:0,events:[],seat:[0,1,5][index]}))
    const single=w.mode==='single',period=Math.ceil(w.delay/STEP-1e-8)
    const events=[],duration=Math.round(w.load/STEP)
    let load,complete
    for(let n=0;n<=1500;n++){
      if(n){
        m.inputs[0]=inputFor(p,{slot,fire:!load&&(!single||(n-1)%period===0),pitch:1.24})
        m.tick()
        if(!load&&p.reload)load=n
        if(load&&!complete&&!p.reload)complete=n
        for(const e of m.events)if(e.type==='shot'&&e.tick===n)events.push([e.seq,e.tick])
      }
      if(n%2)continue
      feed.capture(m)
      for(const v of views){
        const packet=JSON.parse(feed.packet(v.cursor,0))
        const now=n*STEP*1000
        assert.ok(v.clock.accept(packet,now))
        assert.equal(packet.players[v.seat].team,v.seat===5?1:0)
        for(const e of packet.events)if(e.type==='shot')v.events.push([e.seq,e.tick])
        // Render at this observer's cadence between the two broadcasts.
        while(v.next*1000/v.hz<now+2*STEP*1000-1e-7){
          const state=v.clock.sample(v.next++*1000/v.hz),actor=state.players[0]
          if(load&&state.tick>=load-1e-8){
            near(actor.reload,Math.max(0,(load+duration-state.tick)*STEP),w.id+' '+v.hz)
            assert.equal(actor.ammo[slot],state.tick<load+duration-1e-8?0:w.clip,w.id)
          }
        }
      }
      if(complete&&n>=complete+2)break
    }
    assert.equal(events.length,w.clip,w.id)
    assert.equal(complete-load,duration,w.id)
    for(const v of views)assert.deepEqual(v.events,events,w.id+' '+v.hz+' Hz')
  }
})

test('walking, aiming and running account for weapon, armor and core without refresh-rate drift',()=>{
  const base={rifle:5.8,smg:6.35,heavy:4.7,sniper:5.15,pistol:6.5,shotgun:5.8}
  for(const [kind,speed] of Object.entries(base)){
    const w=guns.find(g=>g.kind===kind)
    const {m,p}=setup(w)
    for(const armor of armorTypes)for(const [id,core] of Object.entries(cores)){
      p.armorTier=armor.tier
      p.mods={[w.id]:id==='standard'?[]:[id]}
      for(const [flags,scale] of [[{},1],[{walk:true},.47],[{aim:true},.72]])for(const hz of rates){
        Object.assign(p,{x:8.4,y:0,z:7,vy:0,grounded:true})
        const input=inputFor(p,{...flags,z:-1})
        drive(hz,60,()=>move(p,input,STEP,m.level))
        near(7-p.z,speed*armor.speed/100*core.speed*scale,kind+' '+hz)
      }
    }
  }
})

function room(){
  const m=new Match()
  for(let i=0;i<10;i++)m.join({primary:'p90'})
  return m
}
test('both seat orders wait exactly 180 ticks after the lethal hit, including a death late in the step',()=>{
  for(const hz of rates)for(const id of [0,5]){
    const m=room(),p=m.players[id],q=m.players[5-id]
    Object.assign(p,{x:8.4,y:0,z:5,yaw:0,pitch:0})
    Object.assign(q,{x:8.4,y:0,z:3,hp:1,armor:0,shield:0})
    m.inputs[p.id]=inputFor(p,{fire:true})
    m.tick()
    m.inputs={}
    const hit=m.events.find(e=>e.type==='hit'&&e.kill)
    assert.equal(hit.to,q.id)
    assert.equal(q.spawnIn,RESPAWN)
    const life=q.life
    drive(hz,180,n=>{
      m.tick()
      if(n<180){
        assert.equal(q.hp,0)
        assert.equal(q.life,life)
        near(q.spawnIn,(180-n)/60,'respawn '+hz)
      }
    })
    assert.equal(q.spawnTick-hit.tick,180)
    assert.equal(q.life,life+1)
    assert.equal(q.hp,100)
    assert.equal(q.spawnIn,0)
  }
})

test('three room views agree on fire, movement, reload and life boundaries between broadcasts',()=>{
  for(const phase of [0,1]){
    const m=room(),p=m.players[0],opponent=m.players[5]
    Object.assign(p,{x:8.4,y:0,z:7,yaw:0,pitch:1.2})
    Object.assign(opponent,{x:8.4,y:0,z:9,yaw:0,pitch:0})
    const feed=new RoomFeed(),clients=[0,1,5].map(()=>feed.subscribe(m))
    const packets=[],start=61+phase,end=start+Math.round(current(p).load/STEP)
    const death=195+phase,spawn=death+180,life=p.life
    const capture=()=>{
      feed.capture(m)
      const views=clients.map(c=>feed.packet(c,0))
      assert.equal(views[0],views[1])
      assert.equal(views[0],views[2])
      packets.push(JSON.parse(views[0]))
    }
    capture()
    for(let n=1;n<=384;n++){
      if(p.hp>0)m.inputs[0]=inputFor(p,{z:n<=60?-1:0,fire:n<=60,reload:n===start})
      if(n===death)Object.assign(p,{hp:1,armor:0,shield:0})
      m.inputs[5]=inputFor(opponent,{fire:n===death})
      m.tick()
      if(!(n%2))capture()
    }
    const shots=packets.flatMap(s=>s.events).filter(e=>e.id===0&&e.type==='shot')
    assert.deepEqual(shots.map(s=>s.tick),Array.from({length:15},(_,i)=>1+Math.ceil(i*weapons.p90.delay/STEP-1e-9)))
    assert.equal(p.spawnTick,spawn)
    for(const hz of rates){
      const timeline=new RoomTimeline()
      let next=0
      for(let frame=0;frame<=6.4*hz;frame++){
        const now=frame*1000/hz
        while(next<packets.length&&packets[next].tick*STEP*1000<=now+1e-8){
          const packet=packets[next++]
          timeline.accept(packet,packet.tick*STEP*1000)
        }
        const {tick,players}=timeline.sample(now),shown=players[0]
        const hint=hz+' Hz, sample '+tick
        if(tick<death)near(shown.z,7-6.35*Math.min(1,tick*STEP),hint)
        const loading=tick>=start-1e-8&&tick<end-1e-8
        if(tick<death){
          near(shown.reload,loading?(end-tick)*STEP:0,hint)
          if(loading)assert.equal(shown.ammo[0],35,hint)
          if(tick>=end)assert.equal(shown.ammo[0],50,hint)
        }
        if(tick>=death&&tick<spawn){
          assert.equal(shown.hp,0,hint)
          near(shown.spawnIn,(spawn-tick)*STEP,hint)
        }else assert.ok(shown.hp>0,hint)
        assert.equal(shown.life,tick>=spawn?life+1:life,hint)
      }
    }
  }
})
