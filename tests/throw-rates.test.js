import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP} from '../src/match.js'
import {flightPosition,FLIGHT_SECONDS} from '../src/utility.js'
import {RoomFeed} from '../src/room-feed.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {maps} from '../src/maps.js'
import {trials,testRates,key,prepare,release,record,emptyTrace,simulate,compare,distance,metrics} from './throw-rate-fixture.mjs'

test('all six throws retain distance, full path, bounces and endpoint through fixed and variable frame pacing',()=>{
  let count=0
  for(const trial of trials){
    const ref=simulate(trial,60)
    assert.ok(ref.hits.some(h=>h.ny>.99))
    if(trial.scene==='wall')assert.ok(Math.abs(ref.hits[0].nz)>.99)
    else assert.ok(ref.hits.every(h=>h.ny>.99))
    assert.ok(metrics(ref).length>metrics(ref).range)
    for(const hz of [...testRates,0])for(const phase of [0,.37,.88]){
      // The zero sentinel selects a repeatable sequence of fast frames and stalls.
      const diff=compare(trial,ref,simulate(trial,hz,phase))
      assert.ok(Object.values(diff).every(v=>v===0),key(trial)+' at '+hz+' Hz')
      count++
    }
  }
  assert.equal(count,576)
})

test('all five maps, soft ground, crates, hard surfaces, tunnel ceilings and both ramp axes stay frame independent',()=>{
  const locations=[
    ...maps.map(m=>({map:m.id,x:m.spawns[0][0].x,z:m.spawns[0][0].z})),
    {map:'harbor',x:10,z:19},
    {map:'harbor',x:-4.8,z:10},
    {map:'glacier',x:14,z:19,pitch:-1.25},
    {map:'canyon',x:0,y:-3.3,z:5,pitch:1.4},
    {map:'canyon',x:0,z:12,pitch:-1.48},
    {map:'garden',x:15,z:0,pitch:-1.48}
  ]
  const surfaces=new Set()
  let ceiling=false,rampX=false,rampZ=false
  for(const location of locations)for(const base of trials.filter(t=>t.scene==='flat')){
    const trial={...base,...location}
    const reference=simulate(trial,60)
    for(const h of reference.hits){
      surfaces.add(h.surface)
      ceiling||=h.ny<-.99
      rampX||=h.ny>.8&&Math.abs(h.nx)>.4
      rampZ||=h.ny>.8&&Math.abs(h.nz)>.4
    }
    for(const hz of testRates)compare(trial,reference,simulate(trial,hz,.25))
  }
  assert.deepEqual([...surfaces].sort(),['metal','snow','stone','wood'])
  assert.ok(ceiling&&rampX&&rampZ)
})

test('LAN flight samples agree with the room time and bounce count on both sides of every broadcast boundary',()=>{
  for(const trial of trials)for(const start of [1,2]){
    const m=new Match(),p=m.join({})
    m.players=[p]
    prepare(m,p,trial)
    const feed=new RoomFeed(),peer=feed.subscribe(m)
    const trace=emptyTrace(),packets=[]
    const end=start+Math.ceil(FLIGHT_SECONDS[trial.kind]/STEP-1e-8)
    // Include a full 5 Hz display interval after the 30 Hz presentation lag.
    for(let tick=0;tick<=end+16;tick++){
      if(tick===start)release(m,p,trial)
      if(tick){m.tick();record(m,trace)}
      if(!(tick%2)){
        feed.capture(m)
        packets.push(JSON.parse(feed.packet(peer,0)))
      }
    }
    compare(trial,simulate(trial,60),trace)
    for(const hz of testRates){
      const timeline=new RoomTimeline()
      let next=0,drawn=0,burst=false
      for(let frame=0;frame/hz<=(end+16)*STEP;frame++){
        const now=frame*1000/hz
        while(next<packets.length&&packets[next].tick*STEP*1000<=now+1e-8){
          const packet=packets[next++]
          timeline.accept(packet,packet.tick*STEP*1000)
        }
        const shown=timeline.sample(now)
        const b=shown.projectiles[0],e=shown.explosions[0]
        const hint=key(trial)+' '+hz+' Hz tick '+shown.tick
        if(shown.tick<start){
          assert.ok(!b&&!e,hint)
        }else if(shown.tick<end){
          const age=Math.min(FLIGHT_SECONDS[trial.kind],(shown.tick-start)*STEP)
          assert.ok(b&&!e,hint)
          assert.ok(Math.abs(b.age-age)<1e-8,hint)
          assert.ok(distance(b,flightPosition(trace.path,age))<1e-7,hint)
          assert.equal(b.bounces,trace.hits.filter(hit=>hit.age<=age+1e-10).length,hint)
          drawn++
        }else{
          assert.ok(!b&&e,hint)
          assert.ok(distance(e,trace.end)<1e-7,hint)
          burst=true
        }
      }
      assert.ok(drawn>0, key(trial)+' missing flight')
      assert.ok(burst,key(trial)+' '+hz+' Hz missing burst')
    }
  }
})
