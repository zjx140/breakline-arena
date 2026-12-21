import test from 'node:test'
import assert from 'node:assert/strict'
import { Match, STEP } from '../src/match.js'
import { botInput } from '../src/bots.js'
import { maps } from '../src/maps.js'
import { along, overlaps, tunnelAt } from '../src/terrain.js'
import { navigation } from '../src/navigation.js'

function seed(t){
  let s=49342
  t.mock.method(Math,'random',()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296))
}

test('orbital · both corners of the hub let bots continue around the west wall',()=>{
  const nav=navigation(maps.find(m=>m.id==='orbital'))
  for(const s of [-1,1]){
    const p={x:-3.67,z:3.67*s},goal={x:-12,z:-8*s}
    const next=nav.waypoint(p,goal)
    assert.ok(Math.hypot(next.x-p.x,next.z-p.z)>.17)
    assert.ok(nav.clear(p,next,.35))
  }
})

for(const level of maps.filter(level=>!level.floors)){
  test(level.id+': both squads use ramps, isolated roofs and linked bridges without teleporting',t=>{
    seed(t)
    const m=new Match(1,level.id)
    // Remove combat distractions but run the same AI and movement controller.
    for(const team of [0,1]){
      const squad=m.players.filter(p=>p.team===team)
      const visited=new Set()
      const passages=new Set()
      for(const p of squad){
        const start=p.z
        let crossed=false,entry,still=0
        for(let n=0;n<60/STEP;n++){
          const input=botInput(p,squad,STEP,1,level)
          assert.ok(Math.hypot(input.x,input.z)<=1.00001)
          const {x,y,z}=p
          m.step(p,input,STEP)
          const d=Math.hypot(p.x-x,p.y-y,p.z-z)
          assert.ok(d<.31,'non-continuous motion')
          still=d<.001?still+STEP:0
          assert.ok(still<1.5,'agent stationary for too long')
          crossed ||= p.z*start<=0
          if(!p.grounded)continue
          const tunnel=tunnelAt(level,p.x,p.z)
          if(tunnel&&p.y<0){
            const sign=Math.sign(along(tunnel,p.x,p.z))
            if(!entry)entry=sign
            if(entry*sign<0&&p.y>-1)passages.add(tunnel)
          }else entry=0
          for(const b of level.boxes){
            if(!overlaps(b,p.x,p.z))continue
            if(p.y===b.h)visited.add(b.kind)
            assert.ok(p.y>=b.h||p.y+1.86<=b.bottom)
          }
        }
        assert.ok(crossed,'spawn '+p.id+' must leave its starting half')
      }
      assert.equal(passages.size,level.tunnels.length)
      assert.ok(visited.has('deck'))
      if(level.boxes.some(b=>b.kind==='walk'))assert.ok(visited.has('walk'))
    }
  })
}

test('new maps use solid 3D visibility, including directly beneath the sky bridge',t=>{
  seed(t)
  const match=new Match(1,'canyon')
  const [p,,,,,q]=match.players
  Object.assign(p,{x:0,y:0,z:1,shield:0})
  Object.assign(q,{x:0,y:-3.3,z:-1,shield:0})
  const fires=()=>{
    const input=botInput(p,[p,q],STEP,1,match.level)
    p.yaw=input.yaw
    p.pitch=input.pitch
    return input.fire
  }
  const burst=()=>Array.from({length:130},fires).some(Boolean)
  assert.equal(burst(),false,'below ground')
  q.y=0
  assert.equal(burst(),true,'same ground layer')
  q.y=4.6
  assert.equal(burst(),false,'above the bridge')
  p.y=4.6
  assert.equal(burst(),true,'same bridge layer')
})
