import {inputFor,STEP} from '../src/match.js'
import {armorFor,TEAM_POINTS} from '../src/rules.js'
import {previewThrow} from '../src/utility.js'
import {equipment} from '../src/gear.js'

export function placeBlast(m,kind,variant='open'){
  const wall=variant==='cover',pulse=kind==='orb'
  const x=wall?3.7:8.4,z=wall?1.35:4
  const owner=m.players[0]
  m.inputs={}
  m.score=[TEAM_POINTS,TEAM_POINTS]
  m.time=300
  m.pulses=[];m.projectiles=[];m.clouds=[];m.explosions=[];m.events=[]
  for(const p of m.players){
    const armorTier=p.id===7?5:p.id===9?1:3
    Object.assign(p,{hp:100,armorTier,armor:p.id===6?0:p.id===8?3:armorFor(armorTier).capacity,shield:0,
      blind:0,life:p.life+1,moving:0,grounded:true,vy:0,swap:0,heat:0,recoilX:0,recoilY:0,
      slot:0,aim:false,held:false,press:0,cooldown:0,reload:0,queuedThrow:false,fall:null,spawnIn:0,
      x,y:0,z:z+3,yaw:0,pitch:0,streak:0,bonusPoints:0})
    p.ammo[0]=30
    p.ammo[3]=p.ammo[4]=p.ammo[5]=0
  }
  owner.slot=pulse?3:equipment[kind].slot
  owner.ammo[owner.slot]=1
  let center={x,y:1,z}
  if(pulse)owner.pitch=Math.atan2(1-1.58,3)
  else{
    owner.z=7
    const range=owner.z-previewThrow(m.level,owner,kind,{mode:'near'}).end.z
    if(wall)owner.z=z+range
    center=previewThrow(m.level,owner,kind,{mode:'near'}).end
  }
  for(const p of m.players.slice(1)){
    const a=p.id*Math.PI/5
    p.x=x+2.2*Math.sin(a);p.z=center.z+2.2*Math.cos(a)
    if(wall){
      const positions=[[0,0],[4.3,4],[5.2,3.5],[4.5,0],[5.5,-.6],[x,z-.36],[5.9,1.35],
        [10,1.35],[5.2,2.8],pulse?[1.6,3.05]:[-4.05,0]]
      ;[p.x,p.z]=positions[p.id]
      if(p.id===8)p.shield=2
    }
    if(pulse&&p.id===5){p.x=x;p.z=z-.36}
    if(variant==='move'&&[6,7].includes(p.id)){
      // Move across the boundary on the explosion tick itself.
      const stride=5.8*armorFor(p.armorTier).speed/100*STEP
      const side=p.id===6?1:-1
      p.x=x+1.15*side
      p.z=z-Math.sqrt(5**2-1.15**2)+side*6.5*stride
    }
    p.yaw=Math.atan2(p.x-center.x,p.z-center.z)
    p.pitch=Math.atan2(center.y-1.58,Math.hypot(p.x-center.x,p.z-center.z))
  }
  return center
}

export function launchInput(m){
  const p=m.players[0],slot=p.slot
  m.inputs[0]=inputFor(p,{slot,press:1,fire:slot===3,
    toss:slot===3?undefined:{mode:'near',slot,yaw:p.yaw,pitch:p.pitch}})
}
export function movers(m){
  for(const id of [6,7])m.inputs[id]=inputFor(m.players[id],{z:id===6?-1:1})
}
