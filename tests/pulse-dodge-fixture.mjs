import assert from 'node:assert/strict'
import {placeBlast} from './blast-fixture.mjs'

// In the open part of Harbor, a stationary opponent stops the ball at
// chest height. The other four opponents are off the shot's line.
export const dodgers=[5,6,7,8]
export const rates=[30,60,75,90,120,144,165,240]
export const profiles=[
  {up:0,down:0,jitter:0},
  {up:35,down:25,jitter:0},
  {up:75,down:55,jitter:20},
  {up:150,down:110,jitter:28}
]
export const actions=[
  {name:'strafe-out',radius:4.78,key:'KeyD',start:10},
  {name:'strafe-in',radius:5.20,key:'KeyA',start:10},
  {name:'rise',radius:4.956,jump:true,start:10},
  {name:'apex',radius:4.90,jump:true,start:-205},
  {name:'descent',radius:4.95,jump:true,start:-420},
  {name:'landing',radius:4.9995,jump:true,start:-535},
  {name:'run-jump-out',radius:4.70,key:'KeyD',jump:true,start:0},
  {name:'run-jump-in',radius:5.24,key:'KeyA',jump:true,start:-45}
]
export const point=p=>[p.x,p.y,p.z]
export const hp=p=>[p.hp,p.armor]
export const pos=p=>[p.x,p.y,p.z,p.vy,p.grounded,p.moving]
export const radius=(location,center)=>Math.hypot(location[0]-center[0],location[1]+1-center[1],location[2]-center[2])
export function prepare(m,plans){
  placeBlast(m,'orb')
  m.loot.length=m.stations.length=0
  for(const p of m.players)Object.assign(p,{climbing:0,detach:0,damage:0,kills:0,deaths:0,bestStreak:0})
  const stop=m.players[9]
  Object.assign(stop,{x:8.4,y:0,z:3.64,yaw:Math.PI,pitch:Math.atan2(-.58,.36)})
  for(const [i,id] of dodgers.entries()){
    const p=m.players[id],action=plans[id]
    const bearing=[Math.PI/2,-Math.PI/2,Math.PI-.25,.34][i]
    // Turn 30 degrees toward the lane so a real A/D strafe crosses the
    // edge while the explosion stays in the player's field of view.
    const r=action?.radius??5.28
    Object.assign(p,{x:8.4+r*Math.sin(bearing),z:4+r*Math.cos(bearing),
      yaw:bearing-(action?.key?Math.PI/6:0),pitch:-.22})
  }
}

// This oracle never calls the game's hit or armor routines. These test
// lanes are unobstructed and all subjects have spawn protection off.
export function expected(start,locations,center){
  const hits=[]
  const charges=start.map(({id,team,hp,armor,tier})=>{
    const d=radius(locations[id],center)
    if(team===0||d>=5)return [hp,armor]
    const raw=Math.round(70-d*10)
    const absorbed=Math.min(armor,Math.floor(raw*[0,30,40,50,60,70][tier]/100))
    const amount=Math.min(hp,raw-absorbed)
    hits.push([id,amount,absorbed])
    return [hp-amount,armor-absorbed]
  })
  return {charges,hits,score:[3600,3600-hits.reduce((sum,h)=>sum+h[1],0)]}
}
export function checkHost(proof){
  const {start,at,previous,launch,blast,events}=proof
  assert.equal(blast.tick-launch.tick,7)
  assert.equal(blast.id,launch.id)
  assert.deepEqual(blast.center,launch.end)
  assert.ok(Math.hypot(blast.center[0]-8.4,blast.center[1]-1,blast.center[2]-4)<1e-7)
  const result=expected(start,at.locations,blast.center)
  assert.deepEqual(previous.charges,start.map(hp))
  assert.deepEqual(previous.score,[3600,3600])
  assert.deepEqual(at.charges,result.charges)
  assert.deepEqual(at.score,result.score)
  assert.equal(events.filter(e=>e.type==='effect').length,1)
  assert.ok(events.every(e=>e.projectile===launch.id&&e.tick===(e.type==='shot'?launch.tick:blast.tick)))
  assert.deepEqual(events.filter(e=>e.type==='hit').map(e=>[e.to,e.amount,e.absorbed]),result.hits)
  return result
}
