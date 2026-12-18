import {inputFor,STEP} from '../../src/match.js'
import {weapons} from '../../src/gear.js'

// All peers look down the same clear lane on the quay. The shooter really
// presses fire and moves. Keep bots idle so they cannot end the trial early.
export function arrange(m){
  const gun=weapons.p90,p=m.players[0]
  const poses=[[8.4,7],[7.2,-6],[9.6,-6]]
  m.inputs={}
  for(const [i,id] of [0,1,5].entries()){
    const [x,z]=poses[i],q=m.players[id]
    Object.assign(q,{life:q.life+1,x,z,y:0,vy:0,grounded:true,yaw:i?Math.atan2(x-8.4,z-2):0,pitch:0,
      shield:0,hp:100,armor:50,armorTier:3,recoilX:0,recoilY:0,primary:gun.id,slot:0,reload:0,
      single:false,held:false,press:0,swap:0,heat:0,cooldown:0,moving:0,spawnIn:0,fall:null,aim:false})
    q.ammo[0]=gun.clip
    q.reserve[0]=gun.reserve
  }
  return {life:p.life,shots:[],moved:0,distance:0}
}

export function trialStep(m,tick,dt,trial){
  const p=m.players[0],opponent=m.players[5],before=p.z
  const flags=m.players.map(q=>q.bot)
  for(const q of m.players)q.bot=false
  if(trial?.loaded&&m.tickNumber===trial.loaded+18){
    // A real lethal hit ends the run after the magazine is full.
    p.shield=p.armor=0
    p.hp=1
    m.inputs[5]=inputFor(opponent,{fire:true,press:opponent.press+1,
      yaw:Math.atan2(opponent.x-p.x,opponent.z-p.z),pitch:0,slot:0})
  }
  tick.call(m,dt)
  m.players.forEach((q,i)=>q.bot=flags[i])
  if(!trial||trial.spawn)return
  if(p.hp>0&&p.life===trial.life&&before!==p.z){
    trial.distance+=before-p.z
    trial.moved++
  }
  for(const e of m.events){
    if(e.tick!==m.tickNumber)continue
    if(e.id===0&&e.type==='shot')trial.shots.push([e.seq,e.tick])
    if(e.id===0&&e.type==='load')trial.reload=e.tick
    if(e.to===0&&e.type==='hit'&&e.kill)trial.death=e.tick
  }
  if(trial.reload&&!p.reload&&p.ammo[0]===weapons.p90.clip)trial.loaded??=m.tickNumber
  if(trial.death&&p.life!==trial.life){
    trial.spawn=m.tickNumber
    trial.speed=trial.distance/(trial.moved*STEP)
    trial.loadMs=(trial.loaded-trial.reload)*STEP*1000
    trial.respawnMs=(trial.spawn-trial.death)*STEP*1000
    trial.burstMs=(trial.shots.at(-1)[1]-trial.shots[0][1])*STEP*1000
  }
}
