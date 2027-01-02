import {MathUtils,Vector3} from 'three'
import {cover,ray,clearView} from './terrain.js'
import {RESPAWN} from './rules.js'
import {KILL_SHOT_SECONDS} from './rounds.js'

const {smoothstep,lerp,clamp}=MathUtils
const eye=1.58
export {KILL_SHOT_SECONDS}
const clearance=.17
const shortest=a=>Math.atan2(Math.sin(a),Math.cos(a))

// Keep the near plane in free space, including at glancing angles.
// cover handles slopes and tunnels. The padded sweep also catches thin
// corners, slabs, cabin doors and walls next to the camera's centre ray.
function sweep(start,goal,level){
  const x=start.x,y=start.y,z=start.z
  const length=goal.distanceTo(start)
  if(length<1e-6)return true
  const dx=(goal.x-x)/length,dy=(goal.y-y)/length,dz=(goal.z-z)/length
  let limit=cover(x,y,z,dx,dy,dz,length+clearance,level)-clearance
  for(const b of level.solids){
    const hit=ray(x,y,z,dx||1e-10,dy||1e-10,dz||1e-10,b.x,b.z,
      b.w/2+clearance,b.d/2+clearance,(b.bottom??0)-clearance,b.h+clearance)
    if(hit>0&&hit<limit)limit=hit-.001
  }
  if(limit>=length-1e-6)return true
  goal.lerp(start,1-Math.max(0,limit)/length)
  return false
}

// A bullet can pass a railing that would clip the camera's near plane.
// Pick one open angle before the move, never switch sides mid-flight.
function approach(level,origin,subject,focus,offset,goal){
  const {x,y,z}=offset
  const visible=()=>clearView(goal.x,goal.y,goal.z,focus.x,focus.y,focus.z,level)&&
    clearView(goal.x,goal.y,goal.z,subject.x,subject.y,subject.z,level)
  for(const rise of [0,-.52,.52])for(const angle of [0,.18,-.18,.38,-.38,.65,-.65,.95,-.95]){
    const c=Math.cos(angle),s=Math.sin(angle)
    goal.set(x*c-z*s,clamp(y+rise,-.85,1),x*s+z*c).add(subject)
    if(!sweep(origin,goal,level)||!sweep(subject,goal,level)||!visible())continue
    offset.subVectors(goal,subject)
    return false
  }
  // Narrow stair openings can admit a shot but not a whole near plane.
  // Stay on the victim's side and use the lens for the remaining distance.
  for(const fraction of [.85,.65,.45,.3,.18,.08,0])for(const drop of [0,.2,.4,.6,.8]){
    goal.copy(subject).add(offset).lerp(origin,1-fraction)
    goal.y-=drop
    if(!sweep(origin,goal,level)||!visible())continue
    offset.subVectors(goal,subject)
    return true
  }
  return false
}

export function sameFighter(player,key){
  return !!player&&player.id===key.id&&player.seat===key.seat&&player.life===key.life
}

// The shot is private to the defeated viewer. No spectator input, position
// or orientation is ever written back to the player or the shared snapshot.
export class KillCamera{
  constructor(victim,killer,camera){
    this.victim={id:victim.id,seat:victim.seat,life:victim.life}
    this.killer=killer
    this.startYaw=this.lookYaw=camera.rotation.y
    this.startPitch=camera.rotation.x
    this.origin=new Vector3(victim.x,victim.y+eye,victim.z)
    this.position=camera.position.clone()
    this.focus=new Vector3(killer.x,killer.y+1.1,killer.z)
    this.subject=new Vector3(killer.x,killer.y+eye,killer.z)
    this.goal=new Vector3()
    // Approach from the victim's side. Keep this offset even if a moving
    // killer crosses the victim, so the shot cannot flip by 180 degrees.
    const offset=this.offset=new Vector3().subVectors(this.origin,this.subject)
    // Both riders can have moved between the fatal tick and its first
    // rendered frame. Use the height separation at the same instant.
    offset.y=(victim.fall?.startY??victim.y)-killer.y
    const distance=offset.length()
    if(Math.hypot(offset.x,offset.z)<.02){
      offset.x=Math.sin(this.startYaw)
      offset.z=Math.cos(this.startYaw)
    }
    offset.setLength(clamp(distance*.76,1.2,3.35))
    offset.y=clamp(offset.y,-.8,1)
  }
  matches(me,killer){
    return sameFighter(me,this.victim)&&sameFighter(killer,this.killer)
  }
  draw(camera,me,actor,level,age){
    this.age=age
    const {origin,subject,position,goal,focus}=this
    // Keep the last valid location for a disconnected or respawned killer.
    // Never follow the next life or a different person sharing that seat.
    if(sameFighter(actor,this.killer)){
      const fall=actor.hp<=0&&actor.fall
      const down=fall?smoothstep(RESPAWN-actor.spawnIn,0,.58):0
      const heading=fall?fall.yaw+fall.turn:0
      const x=lerp(actor.x,fall?fall.x+.64*Math.sin(heading):actor.x,down)
      const z=lerp(actor.z,fall?fall.z+.64*Math.cos(heading):actor.z,down)
      const y=lerp(actor.y,fall?fall.floor:actor.y,down)
      focus.set(x,y+1.1-.84*down,z)
      subject.set(x,y+eye,z)
    }
    // The original eye can be riding a lift. Carry the current camera
    // with it before sweeping to this frame's desired position.
    const move=smoothstep(age,.14,1.32)
    if(me){
      position.y+=(me.y+eye-origin.y)*(1-move)
      origin.y=me.y+eye
    }
    if(this.standoff===undefined){
      this.standoff=approach(level,origin,subject,focus,this.offset,goal)
    }
    goal.copy(subject).add(this.offset)
    if(!this.standoff)sweep(subject,goal,level)
    const range=goal.distanceTo(focus)
    goal.lerp(origin,1-move)
    sweep(position,goal,level)
    position.copy(goal)
    camera.position.copy(position)
    const x=position.x-focus.x,z=position.z-focus.z
    const horizontal=Math.hypot(x,z)
    if(horizontal>.001)this.lookYaw+=shortest(Math.atan2(x,z)-this.lookYaw)
    const turn=smoothstep(age,0,.63)
    camera.rotation.set(lerp(this.startPitch,Math.atan2(focus.y-position.y,horizontal),turn),
      lerp(this.startYaw,this.lookYaw,turn),0,'YXZ')
    const fov=clamp(2*Math.atan2(1.62,Math.max(.1,range))*180/Math.PI,this.standoff?9:50,85)
    camera.fov=lerp(camera.fov,fov,smoothstep(age,.20,1.32))
  }
}
