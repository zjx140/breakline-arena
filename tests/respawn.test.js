import {test} from 'node:test'
import assert from 'node:assert/strict'
import {maps} from '../src/maps.js'
import {Match,STEP,move} from '../src/match.js'
import {respawnAreas,chooseRespawn} from '../src/respawn.js'
import {FLOOR,liftPoint,liftAccess} from '../src/lifts.js'
import {clearView,overlaps,floorAt} from '../src/terrain.js'
import {navigation,followRoute} from '../src/navigation.js'
import {launch} from '../src/utility.js'
import {PeerRoom} from '../src/peer-room.js'

function rng(seed){
  return ()=>((seed=Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
}
const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)
const key=p=>[p.x,p.y,p.z].join('/')
function arena(level){
  const m=new Match(1,level.id,undefined,rng(79),2)
  for(const p of m.players)p.bot=false
  return m
}

for(const l of maps){
  test(l.id+' · all respawn areas are supported, reachable, clear of shafts and exits',()=>{
    const m=arena(l),nav=navigation(l),zones=respawnAreas(m.level)
    assert.equal(zones.length,l.floors?.length??1)
    for(const [n,group] of zones.entries()){
      assert.ok(group.length>=100)
      const layer=nav.floors?.[n]
      const entrance=l.shafts&&liftPoint(l.shafts[0],0,3.75)
      for(const q of group){
        assert.ok(!m.level.boxes.some(b=>b.h>q.y+.001&&b.bottom<q.y+1.86&&overlaps(b,q.x,q.z,.35)))
        assert.ok(!liftAccess(m.level,m.lifts,{...q,hp:100}))
        for(const x of [q.x-.86,q.x,q.x+.86])for(const z of [q.z-.86,q.z,q.z+.86])
          assert.equal(floorAt(l,x,z,q.y,0),q.y)
        if(layer){
          assert.equal(q.y,n*FLOOR)
          assert.ok(layer.clear(q,1)&&layer.route(q,entrance).length)
        }else if(q.y===0){
          assert.ok(nav.clear(q,q,1))
        }else{
          const p=Object.assign({...m.players[0]},q,{life:2})
          const brain={nav,level:l,turn:0}
          for(let t=0;t<900&&(p.y!==0||!p.grounded);t++)move(p,followRoute(p,brain,STEP),STEP,l)
          assert.ok(p.y===0&&p.grounded,'cannot leave elevated or underground point '+key(q))
        }
      }
    }
  })
  test(l.id+' · both teams respawn throughout the arena with cover, prior spawn avoidance and no change to round starts',()=>{
    const m=arena(l)
    for(const p of [m.players[0],m.players[5]]){
      const sites=new Set(),levels=new Set(),halves=new Set()
      for(let i=0;i<80;i++){
        const prev=p.spawnOrigin,life=p.life,dead={x:p.x,y:p.y,z:p.z}
        p.hp=0;p.spawnIn=STEP
        m.tick()
        assert.equal(p.life,life+1)
        assert.ok(p.hp===100&&p.shield===2&&p.grounded&&Number.isFinite(p.yaw))
        assert.ok(distance(p,prev)>=4&&distance(p,dead)>=4)
        for(const q of m.players){
          if(q===p)continue
          assert.ok(distance(p,q)>=2.25)
          if(p.team===q.team)continue
          assert.ok(Math.abs(p.y-q.y)>=3||distance(p,q)>=8)
          assert.ok(!clearView(q.x,q.y+1.58,q.z,p.x,p.y+1.58,p.z,l))
        }
        assert.equal(key(p),key(p.spawnOrigin))
        halves.add(Math.sign(p.z))
        levels.add(p.y)
        sites.add(key(p))
      }
      assert.ok(halves.has(-1)&&halves.has(1))
      assert.ok(sites.size>=25)
      if(l.floors)assert.equal(levels.size,l.floors.length)
    }
    m.time=STEP;m.tick()
    for(const p of m.players)assert.ok(m.setReady(p.id,{round:m.round,ready:true}))
    m.intermission=STEP;m.tick()
    assert.equal(m.round,2)
    for(const p of m.players){
      const start=l.spawns[p.team][p.id%5]
      assert.deepEqual([p.x,p.y,p.z],[start.x,0,start.z])
    }
  })
  test(l.id+' · ten deaths on one tick cannot stack the next lives',()=>{
    const m=arena(l)
    for(const p of m.players){p.hp=0;p.spawnIn=STEP}
    m.tick()
    assert.ok(m.players.every(p=>p.life===2&&p.spawnTick===m.tickNumber))
    for(const [i,p] of m.players.entries())for(const q of m.players.slice(i+1))
      assert.ok(distance(p,q)>=2.25)
  })
}

test('visible threats, smoke, incoming pulses and live flash fuses exclude a would-be spawn without mutating the fight',()=>{
  const m=arena(maps[0]),p=m.players[0]
  for(const q of m.players)if(q!==p)q.hp=0
  m.supplies.loot=[];m.supplies.stations=[]
  m.supplies.random=()=>.5
  const same=()=>chooseRespawn(m,p)
  const q=same(),elsewhere=()=>assert.notEqual(key(q),key(same()))
  m.clouds=[{...q,y:q.y+1.12,age:1}]
  elsewhere()
  m.clouds=[]
  m.pulses=[{end:[q.x,q.y+1,q.z]}]
  elsewhere()
  m.pulses=[]
  for(const kind of ['smoke','flash']){
    launch(m,{...p,...q,pitch:-1.44},kind,{mode:'near'})
    const before=JSON.stringify([m.projectiles,m.events,m.nextEffect])
    elsewhere()
    assert.equal(JSON.stringify([m.projectiles,m.events,m.nextEffect]),before)
    m.projectiles=[]
  }
  const enemy=m.players[5]
  Object.assign(enemy,q,{hp:100})
  elsewhere()
  enemy.hp=0
  assert.equal(key(same()),key(q))
})

test('outdoor deck, underground and street sites are all in the draw for either team',()=>{
  for(const level of maps.filter(l=>!l.floors)){
    const m=arena(level)
    const [points]=respawnAreas(level)
    for(const p of m.players)p.hp=0
    m.supplies.loot=[];m.supplies.stations=[]
    for(const p of [m.players[0],m.players[5]])for(const sign of [-1,0,1]){
      const index=points.findIndex(q=>Math.sign(q.y)===sign&&distance(q,p)>5)
      assert.ok(index>=0)
      m.supplies.random=()=>(index+.5)/points.length
      const actual=chooseRespawn(m,p)
      assert.equal(key(actual),key(points[index]))
    }
  }
})

test('when the whole map is threatened the safest group is still random and occupied positions stay blocked',()=>{
  const m=arena(maps[0]),p=m.players[0],other=m.players[1]
  for(const q of m.players.slice(2))q.hp=0
  m.supplies.loot=[];m.supplies.stations=[]
  const [group]=respawnAreas(m.level)
  const candidates=group.filter(q=>distance(q,p)>5)
  const [occupied,a,b]=candidates.filter(q=>q.x===-24&&q.z%6===0)
  Object.assign(other,occupied)
  const blanket=group.flatMap(q=>{
    const hazard={x:q.x,y:q.y+1.45,z:q.z,r:.45}
    return q===a||q===b||q===occupied?[hazard]:[hazard,hazard]
  })
  const selected=new Set()
  for(let i=0;i<12;i++)selected.add(key(chooseRespawn(m,p,blanket)))
  assert.deepEqual(selected,new Set([key(a),key(b)]))
})

test('a transfer after moving away preserves the earlier spawn and the remaining time of a death',()=>{
  let packet
  const net={buffered:()=>0,deliver:(key,raw)=>{packet=JSON.parse(raw)}}
  const room=PeerRoom.create({mapId:'mall'},net)
  room.join('owner',{},0);room.join('guest',{},0)
  const m=room.sim,p=m.players[5]
  for(const q of m.players)q.bot=false
  m.supplies.random=()=>.37
  p.hp=0;p.spawnIn=STEP
  m.tick()
  const previous={...p.spawnOrigin}
  Object.assign(p,{x:0,y:0,z:0,hp:0,spawnIn:STEP*2})
  room.broadcast(25)
  const copy=PeerRoom.resume(packet,net,710,685)
  copy.join('guest',{returning:true},710)
  const restored=copy.sim.players[5]
  assert.deepEqual(restored.spawnOrigin,previous)
  copy.sim.supplies.random=()=>.37
  copy.tick(727)
  assert.equal(restored.hp,0)
  copy.tick(744)
  assert.equal(restored.hp,100)
  assert.ok(distance(restored,previous)>=4)
  assert.equal(restored.shield,2)
})
