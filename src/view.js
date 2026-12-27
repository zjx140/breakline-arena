import * as T from 'three'
import {buildArena} from './arena.js'
import {buildLandscape} from './landscape.js'
import {buildTravel} from './travel.js'
import {getMap} from './maps.js'
import {movingLevel,syncLifts,FLOOR,displayFloor} from './lifts.js'
import {chart,drawSupplies} from './chart.js'
import {PickupView} from './pickup-view.js'
import {UtilityView,DazePass,flashFrame} from './utility-view.js'
import {ShotView} from './shot-view.js'
import {smokeBetween,flashAim} from './utility.js'
import {planFall} from './fall.js'
import {KillCamera,sameFighter,KILL_SHOT_SECONDS} from './kill-camera.js'
export {planFall}
import {createActor, createViewModel} from './models.js'
import {current,modsOf} from './gear.js'
import {clearView,aimedPitch,STEP} from './match.js'
import {RESPAWN} from './rules.js'
const $=id=>document.getElementById(id)
const v=new T.Vector3()
const {smoothstep,lerp,clamp}=T.MathUtils

export function fallCamera(camera,p,plan,age) {
  const move=1-Math.pow(1-clamp(age/.83,0,1),2.5)
  const turn=smoothstep(age,0,.51)
  const dx=p.x+plan.dx-plan.x-.64*Math.sin(plan.yaw+plan.turn)
  const dz=p.z+plan.dz-plan.z-.64*Math.cos(plan.yaw+plan.turn)
  const heading=Math.atan2(dx,dz)-camera.rotation.y
  const endPitch=-Math.atan2(2.1,Math.hypot(dx,dz))
  const yaw=camera.rotation.y+turn*Math.atan2(Math.sin(heading),Math.cos(heading))
  camera.position.set(p.x+plan.dx*move,lerp(camera.position.y,plan.floor+2.28,move),p.z+plan.dz*move)
  camera.rotation.set(lerp(camera.rotation.x,endPitch,turn),yaw,0,'YXZ')
}
export class View {
  constructor(settings) {
    const renderer=this.renderer=new T.WebGLRenderer({canvas:$('world'),antialias:true,powerPreference:'high-performance'})
    renderer.autoClear=false
    renderer.localClippingEnabled=true
    renderer.shadowMap.type=T.PCFShadowMap
    this.scene=new T.Scene()
    // The held item has its own camera. Reserve world depth precision for
    // far walls and their trim, with room to walk right up to a facade.
    this.camera=new T.PerspectiveCamera(70,1,.12,210)
    this.viewCamera=new T.PerspectiveCamera(60,1,.01,5)
    this.view=new T.Scene()
    const light=new T.DirectionalLight(0xfff3de,2.25)
    light.position.set(-3,6,2)
    this.view.add(new T.HemisphereLight(0xffffff,0x8ca4c9,1.8),light)
    this.models={}
    this.effects=new UtilityView()
    this.motion=window.matchMedia('(prefers-reduced-motion: reduce)')
    this.actors=Array.from({length:10},(_,i)=>{
      const a=createActor(+(i>=5))
      this.scene.add(a)
      const label=document.createElement('span')
      $('names').append(label)
      return {a,label,flash:0}
    })
    this.aim=0
    this.kick=0
    this.elapsed=0
    this.resize(settings)
    addEventListener('resize',()=>this.resize(settings))
  }
  setMap(id){
    const def=getMap(id)
    if(this.level?.id===def.id)return
    const next=movingLevel(def)
    this.effects.detach()
    this.trails?.dispose()
    this.pickups?.dispose()
    for(const {a} of this.actors)a.removeFromParent()
    // Keep renderer, actors and viewmodels. Dispose only the old environment.
    const resources=new Set()
    this.scene.traverse(o=>{
      if(o.geometry)resources.add(o.geometry)
      if(o.shadow)resources.add(o.shadow)
      if(o.material)for(const m of [o.material].flat()){
        resources.add(m)
        for(const value of Object.values(m))if(value?.isTexture)resources.add(value)
        for(const u of Object.values(m.uniforms||{}))if(u.value?.isTexture)resources.add(u.value)
      }
    })
    if(this.scene.background?.isTexture)resources.add(this.scene.background)
    for(const r of resources)r.dispose()
    this.level=null
    this.scene=new T.Scene()
    this.animate=next.id==='harbor'?buildArena(this.scene,next):buildLandscape(this.scene,next)
    buildTravel(this.scene,next)
    this.pickups=new PickupView(this.scene)
    this.trails=new ShotView(this.scene)
    for(const {a} of this.actors)this.scene.add(a)
    // These materials are normally invisible until the very first shot.
    // Compile both the fogged world and the first-person muzzle in advance.
    const muzzle=this.actors[0].a.userData.muzzle
    this.renderer.compile(muzzle,this.viewCamera,this.view)
    this.renderer.compile(muzzle,this.camera,this.scene)
    this.renderer.compile(this.trails.root,this.camera,this.scene)
    this.effects.blasts.warm(this.renderer,this.scene)
    this.level=next
  }
  resize(settings){
    const aspect=innerWidth/innerHeight
    this.renderer.shadowMap.enabled=settings.quality!==0
    this.renderer.setPixelRatio(Math.min([.8,1.25,2][settings.quality],devicePixelRatio))
    this.renderer.setSize(innerWidth,innerHeight,false)
    for(const camera of [this.camera,this.viewCamera]) {
      camera.aspect=aspect
      camera.updateProjectionMatrix()
    }
    this.viewCamera.fov=aspect<1?78:60
    this.viewCamera.updateProjectionMatrix()
  }
  reset(){
    this.effects.detach()
    this.killCamera=this.lastKiller=this.closingShot=null
    this.trails?.clear()
    this.pickups?.clear()
    this.aim=this.kick=0
    for(const obj of this.actors){
      obj.life=obj.flash=0
      obj.flashTime=undefined
      obj.fall=null
      obj.a.visible=false
      obj.label.hidden=true
    }
  }
  rememberKiller(me,from){
    this.lastKiller={victim:{id:me.id,seat:me.seat,life:me.life},
      killer:{id:from.id,seat:from.seat,life:from.life,x:from.x,y:from.y,z:from.z}}
  }
  // On a non-final round the simulation clears the battlefield immediately.
  // Keep only the renderer's last poses while the shared break clock runs.
  beginClosingShot(me,events){
    const camera=this.camera
    let shot=this.killCamera
    const elapsed=shot?.age??0
    if(!shot){
      const hit=events.find(e=>e.type==='hit'&&e.kill&&e.to===me.id&&e.toSeat===me.seat&&e.toLife===me.life)
      const actor=hit&&this.actors[hit.id]
      if(!actor?.a.visible||actor.seat!==hit.seat||actor.life!==hit.life)return
      const {x,y,z}=camera.position
      const victim={id:me.id,seat:me.seat,life:me.life,x,y:y-1.58,z}
      const killer={id:hit.id,seat:hit.seat,life:hit.life,...actor.a.position}
      shot=new KillCamera(victim,killer,camera)
    }
    if(!sameFighter(me,shot.victim)||elapsed>=KILL_SHOT_SECONDS)return
    this.closingShot={shot,elapsed,fov:camera.fov}
  }
  drawClosingShot(seconds){
    const {shot,elapsed,fov}=this.closingShot
    const {camera,renderer}=this
    camera.fov=fov
    shot.draw(camera,null,null,this.level,seconds+elapsed)
    camera.updateProjectionMatrix()
    renderer.setRenderTarget(null)
    renderer.clear()
    renderer.render(this.scene,camera)
  }
  shot(p,event,self,stamp,restore=false){
    // A pulse has its own in-flight mesh. Its slot is already empty in
    // the firing snapshot, so it must never light up the next gun.
    if(event.weapon==='orb')return
    if(!restore){
      const actor=this.actors[p.id]
      actor.flash=1
      actor.flashTime=stamp
      actor.flashSeat=p.seat
      actor.flashLife=p.life
      actor.flashWeapon=event.weapon
      if(self)this.kick=event.kick
    }
    if(!event.paths)return
    const origin=event.origin?new T.Vector3().fromArray(event.origin):new T.Vector3(p.x,p.y+1.58,p.z)
    this.trails.shot(origin,event.paths,event.team??p.team,stamp,event.seq)
  }
  draw(state,me,dt,yaw,pitch,throwMode=null) {
    const roomTime=state.frame?state.tick*STEP:undefined
    const t=this.elapsed=roomTime??this.elapsed+dt
    const camera=this.camera, w=current(me)
    const mods=modsOf(me,w)
    syncLifts(this.level,state.lifts)
    this.animate?.(t,state)
    this.trails.update(dt,roomTime)
    this.pickups.update(state,me,t)
    const targetAim=me.aim&&me.hp>0?1:0
    this.aim+=(targetAim-this.aim)*(1-Math.exp(-23*dt))
    if(Math.abs(targetAim-this.aim)<1e-6)this.aim=targetAim
    camera.fov=(innerWidth<innerHeight?84:70)/(1+(w.zoom-1)*this.aim)
    camera.rotation.set(aimedPitch(me,pitch),yaw+me.recoilX,0,'YXZ')
    const bob=me.climbing ? .04*Math.sin(me.y*6) : .022*Math.sin(t*16)*me.moving
    camera.position.set(me.x,me.y+1.58+bob,me.z)
    const own=this.actors[me.id]
    if(me.hp<=0){
      // A network frame replaces the fall plan as the cabin moves. Cache
      // only the fallback for snapshots without an authoritative plan.
      if(me.fall||own.fall?.life!==me.life)own.fall=me.fall??planFall(me,true,state.players,this.level)
      const killer=me.fall?.killer??(this.lastKiller&&sameFighter(me,this.lastKiller.victim)?this.lastKiller.killer:null)
      const age=RESPAWN-me.spawnIn
      if(killer){
        if(!this.killCamera?.matches(me,killer))this.killCamera=new KillCamera(me,killer,camera)
        this.killCamera.draw(camera,me,state.players[killer.id],this.level,age)
      }else{
        this.killCamera=null
        fallCamera(camera,me,own.fall,age)
      }
    }else this.killCamera=this.lastKiller=null
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    const labels=[]
    for(const p of state.players) {
      const obj=this.actors[p.id],{a,label}=obj
      const held=current(p)
      label.hidden=true
      if(obj.seat!==p.seat){obj.fall=null;obj.seat=p.seat}
      if(obj.flashSeat!==p.seat||obj.flashLife!==p.life||obj.flashWeapon!==held.id)obj.flash=0
      else if(obj.flashTime!==undefined)obj.flash=t<obj.flashTime?0:Math.max(0,1-15*(t-obj.flashTime))
      const dead=p.hp<=0, age=dead?RESPAWN-p.spawnIn:-1
      if(!dead)obj.fall=null
      a.visible=dead?age<2.89&&(p.id!==me.id||age>.07&&(!this.killCamera||camera.position.distanceTo(p)>2.1)):p.id!==me.id
      if(!a.visible)continue
      const pos=a.position
      let airborne=!p.grounded
      if(dead){
        if(p.fall||obj.fall?.life!==p.life)obj.fall=p.fall??planFall(p,false,state.players,this.level)
        const plan=obj.fall
        const k=smoothstep(age,.01,.46)
        const y=Math.max(plan.floor,p.y+p.vy*age-11*age*age)
        pos.set(lerp(p.x,plan.x,k),y,lerp(p.z,plan.z,k))
        a.rotation.y=plan.yaw+plan.turn*k
        airborne=y>plan.floor+.01
      }else{
        // The network timeline already sampled this pose. A second local
        // smoothing pass would put the avatar behind its name and radar dot.
        pos.set(p.x,p.y,p.z)
        a.rotation.y=p.yaw+p.recoilX
      }
      obj.life=p.life
      const sight=flashAim(p,0,aimedPitch(p))
      a.userData.update({time:t+p.id,moving:p.moving,pitch:sight.pitch,aimYaw:sight.yaw,aim:p.aim,
        kind:held.kind,itemId:held.id,mods:modsOf(p),
        reload:!dead&&p.reload?1-p.reload/held.load:0,
        armorTier:p.armorTier,climbing:!dead&&p.climbing?p.y:0,
        flash:obj.flash,airborne,fall:age,side:obj.fall?.side})
      obj.flash=Math.max(0,obj.flash-15*dt)
      if(dead)continue
      const enemy=p.team!==me.team
      const visible=!me.blind&&!smokeBetween(state.clouds,me.x,me.y+1.58,me.z,p.x,p.y+1.5,p.z)&&
        clearView(me.x,me.y+1.58,me.z,p.x,p.y+1.5,p.z,this.level)
      obj.seen=visible
      const focus=this.killCamera
      if(focus){
        if(!sameFighter(p,focus.killer)||!clearView(camera.position.x,camera.position.y,camera.position.z,p.x,p.y+1.5,p.z,this.level)||
          smokeBetween(state.clouds,camera.position.x,camera.position.y,camera.position.z,p.x,p.y+1.5,p.z))continue
      }else if(!visible||camera.position.distanceTo(pos)<1.3)continue
      const screen=v.set(pos.x,pos.y+2.02,pos.z).project(camera)
      if(screen.z>=1||screen.z<0||Math.abs(screen.x)>1||Math.abs(screen.y)>1)continue
      label.hidden=false
      label.className=focus?'enemy killer':enemy?'enemy':''
      const text=(focus?'击杀者  ':p.shield>0?'◇ ':enemy?'▼ ':'◆ ')+p.name+(p.takeover?' · AI':'')
      if(label.textContent!==text)label.textContent=text
      const x=(screen.x+1)*innerWidth/2
      let y=(1-screen.y)*innerHeight/2
      while(labels.some(l=>Math.abs(l.x-x)<88&&Math.abs(l.y-y)<21))y-=22
      labels.push({x,y})
      label.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-100%)'
    }
    const r=this.renderer
    const vision=flashFrame(me,this.motion.matches,camera,innerHeight)
    vision.heading=camera.rotation.y
    vision.level=this.level
    const preview=throwMode&&w.limited&&me.hp>0?{mode:throwMode,yaw,pitch}:null
    vision.throwRange=this.effects.aim(this.level,me,w.id,preview,camera)
    this.effects.render(r,this.scene,camera,state,this.level)
    const zoom=me.hp>0&&w.kind==='sniper'&&this.aim>.82
    $('zoom').hidden=!zoom
    if(!zoom&&me.hp>0&&w.kind!=='empty'){
      const key=w.id+'/'+mods.join('/')
      const model=this.models[key]??=createViewModel(w.kind,w.id,mods)
      if(this.held!==model){
        if(this.held)this.view.remove(this.held)
        this.held=model
        this.view.add(model)
      }
      model.userData.update({time:t,moving:me.moving,ammoFraction:me.ammo[me.slot]/w.clip,flash:this.actors[me.id].flash,kick:this.kick,
        reload:me.reload?1-me.reload/w.load:0,swap:Math.sin(Math.PI*Math.min(1,me.swap/.22)),aim:this.aim})
      model.position.x=Math.min(0,(camera.aspect-1.15)*.16)
      r.clearDepth()
      r.render(this.view,this.viewCamera)
    }
    if(vision.daze>0){
      this.daze??=new DazePass()
      this.daze.draw(r,vision)
    }
    this.kick=Math.max(0,this.kick-dt*9)
    this.actors[me.id].flash=Math.max(0,this.actors[me.id].flash-dt*15)
    this.radar(state,me,yaw+me.recoilX)
    return vision
  }
  radar(state,me,yaw) {
    const c=$('mini').getContext('2d')
    const y=this.level.floors?displayFloor(this.level,me)*FLOOR:me.y
    chart(c,this.level,false,me.y<-.25,y,state.lifts)
    const sameLayer=a=>this.level.floors?a.filter(q=>Math.abs(q.y-y)<FLOOR*.55):a
    drawSupplies(c,sameLayer(state.stations),sameLayer(state.loot),y,state.clouds)
    for(const p of state.players){
      if(p.hp<=0||p===me||(p.team!==me.team&&!this.actors[p.id].seen))continue
      c.beginPath()
      c.fillStyle=p.team===me.team?'#6cdeff':'#ff6843'
      c.arc(p.x,p.z,.96,0,Math.PI*2);c.fill()
      if(Math.abs(p.y-me.y)>2){
        c.font='bold 2.4px Arial';c.fillText(p.y>me.y?'▲':'▼',p.x+1.1,p.z+.75)
      }
    }
    c.translate(me.x,me.z);c.rotate(-yaw)
    c.fillStyle='#a8dbff4c';c.beginPath();c.moveTo(0,0);c.arc(0,0,10,-2.3,-.85);c.fill()
    c.fillStyle='#fff';c.beginPath();c.moveTo(0,-2);c.lineTo(1.5,1.5);c.lineTo(0,.75);c.lineTo(-1.5,1.5);c.fill()
  }
}
