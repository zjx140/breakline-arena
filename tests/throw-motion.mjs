import {trials,distance,point} from './throw-rate-fixture.mjs'
import {previewThrow,FLIGHT_SECONDS} from '../src/utility.js'
import {getMap} from '../src/maps.js'
import {STEP} from '../src/rules.js'

// Release after 8, 20 and 32 simulation steps of a jump. The actor is
// ascending, at the top of the arc or descending, respectively.
export const motions=[
  {id:'run',code:'KeyW',steps:18},
  {id:'strafe',code:'KeyD',steps:13,wall:true},
  ...['up','apex','down'].map((id,i)=>({id,steps:[8,20,32][i],jump:true})),
  ...['run-up','run-apex','run-down'].map((id,i)=>({id,steps:[8,20,32][i],jump:true,code:'KeyW',lead:12}))
]
export const motionTrials=motions.flatMap(motion=>trials.filter(t=>t.scene==='flat').map(t=>({
  ...t,motion,scene:motion.id,...(motion.wall?{x:1.2,z:4.2,yaw:-.21,pitch:.02}:{x:8.4,z:9})
})))

// Read the actual line buffer and contact/endpoint meshes, not just a
// second invocation of the predictor. Positions in the GPU buffer are f32.
export function captureGuide(guide,player,at){
  const count=guide.line.geometry.drawRange.count
  return {
    player:{...point(player),blind:player.blind,hp:player.hp,vy:player.vy,grounded:player.grounded},
    at,vertices:Array.from(guide.positions.array.slice(0,3*count)),
    contacts:guide.dots.filter(d=>d.visible).map(d=>point(d.position)),end:point(guide.marker.position)
  }
}

export function predicted(trial,guide){
  const p=guide.player
  if(trial.motion.code&&Math.hypot(p.x-trial.x,p.z-trial.z)<.3)throw Error('Release without movement')
  if(trial.motion.jump&&(p.grounded||p.y<.05))throw Error('Release outside jump')
  const {points,contacts,end}=previewThrow(getMap('harbor'),p,trial.kind,trial)
  return {path:points,hits:contacts,end,elapsed:Math.ceil(FLIGHT_SECONDS[trial.kind]/STEP-1e-8)*STEP}
}
export function checkGuide(guide,trace,expected){
  const vertexCount=guide.vertices.length/3
  const geometryMatches=path=>path.length===vertexCount&&path.every((q,i)=>
    Math.fround(q.x)===guide.vertices[i*3]&&Math.fround(q.y)===guide.vertices[i*3+1]&&Math.fround(q.z)===guide.vertices[i*3+2])
  if(!geometryMatches(expected.path)||distance(guide.end,expected.end)>1e-8)throw Error('Incorrect guide geometry')
  const origin=distance(expected.path[0],trace.path[0])
  const end=distance(guide.end,trace.end)
  const hits=guide.contacts.length===trace.hits.length?Math.max(0,...guide.contacts.map((q,i)=>distance(q,trace.hits[i]))):Infinity
  const arc=trace.path.length===expected.path.length?Math.max(...trace.path.map((q,i)=>distance(q,expected.path[i]))):Infinity
  const time=trace.path.length===expected.path.length?Math.max(...trace.path.map((q,i)=>Math.abs(q.age-expected.path[i].age))):Infinity
  const exact=geometryMatches(trace.path)
  return {origin,end,hits,arc,time,exact,vertexCount,contacts:trace.hits.length}
}
