import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,MatchClock,STEP} from '../src/match.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {FLIGHT_SECONDS,flashVision,launch,inSmoke} from '../src/utility.js'

const rates=[5,15,24,30,50,59.94,60,75,90,100,120,144,165,240,360]
const near=(a,b,where)=>assert.ok(Math.abs(a-b)<1e-7,where+' expected '+b+', got '+a)
function setup(delay){
  const m=new Match()
  const p=m.join({})
  m.players=[p]
  Object.assign(p,{x:8.4,y:0,z:5,yaw:0,pitch:0})
  // Both bursts happen on the same tick. Flash reaches the eye before
  // smoke envelops it. Run both possible phases of the 30 Hz host feed.
  for(const kind of ['smoke','flash']){
    launch(m,p,kind)
    Object.assign(m.projectiles.at(-1),{x:p.x,y:1.58,z:kind==='flash'?2:p.z,
      dx:0,dy:0,dz:0,age:FLIGHT_SECONDS[kind]-delay*STEP})
  }
  return m
}

test('the match clock follows elapsed time at low, high, fractional and changing frame rates',()=>{
  for(const hz of [...rates,0]){
    const clock=new MatchClock()
    let previous=0,ticks=0
    for(let frame=1;previous<30;frame++){
      const now=hz?frame/hz:previous+[1/30,1/240,.21,1/75,.34,1/60,1/144][frame%7]
      ticks+=clock.advance(now-previous)
      assert.equal(ticks,Math.floor(now*60+1e-8),hz+' Hz frame '+frame)
      previous=now
    }
  }
})

test('flash and smoke last 2 + 4 and 8 seconds at every rendering cadence',()=>{
  for(const hz of rates){
    const m=setup(1),clock=new MatchClock()
    m.tick()
    const p=m.players[0]
    assert.equal(p.blind,6)
    let previous=0,white,clear,smoke
    for(let i=1;previous<8.2;i++){
      const now=i/hz
      for(let n=clock.advance(now-previous);n>0;n--)m.tick()
      previous=now
      const sight=flashVision(p)
      if(sight.time<=4+1e-9)white??=i
      if(!sight.time)clear??=i
      if(!m.clouds.length)smoke??=i
      assert.equal(inSmoke(m.clouds,p.x,p.y+1.58,p.z),!!m.clouds.length)
    }
    assert.deepEqual([white,clear,smoke],[2,6,8].map(s=>Math.ceil(s*hz)),hz+' Hz')
  }
})

test('LAN interpolation preserves burst time and both effect tails at all refresh rates',()=>{
  for(const delay of [1,2]){
    const m=setup(delay),packets=[]
    for(let tick=0;tick<=492;tick+=2){
      packets.push({...structuredClone(m.snapshot()),frame:packets.length+1})
      m.tick();m.tick()
    }
    for(const hz of rates){
      const timeline=new RoomTimeline()
      let next=0
      for(let i=0;i<=Math.floor(hz*8.15);i++){
        const ms=i*1000/hz
        while(next<packets.length&&packets[next].tick*STEP*1000<=ms+1e-8){
          const frame=packets[next++]
          timeline.accept(frame,frame.tick*STEP*1000)
        }
        const state=timeline.sample(ms)
        const elapsed=(state.tick-delay)*STEP
        const where=hz+' Hz, burst tick '+delay+', displayed tick '+state.tick
        const blind=elapsed<0?0:Math.max(0,6-elapsed)
        near(state.players[0].blind,blind,where)
        const smoke=elapsed>=0&&elapsed<8-1e-8
        assert.equal(!!state.clouds.length,smoke,where)
        if(smoke)near(state.clouds[0].age,elapsed,where)
      }
    }
  }
})
