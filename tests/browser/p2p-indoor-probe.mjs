// Injected only into runPeers' test build. Keep the real game loop, WebRTC
// data channels and HUD. Delay messages after transport, in per-link order.
export function indoorProbe(){
  const now=()=>performance.timeOrigin+performance.now()
  const trace={wire:[],draw:[],steps:[],delays:[],problems:[],hud:0,buffered:{}}
  const lifts=c=>[c.y,c.door,c.at,c.to,c.phase,c.queue.join('/')]
  const pose=p=>[p.x,p.y,p.z,p.life,p.hp,p.armor,p.grounded,p.spawnIn,p.shield,p.fall?.floor,p.ammo[0],p.spawnTick,p.moving]
  const row=w=>[w.tickNumber??w.tick,now(),lifts(w.lifts[0]),...[0,5,1,6].map(i=>pose(w.players[i])),w.score[1]]
  const original=RoomLink.prototype.frame
  let enabled=false,carModel,level,watch
  const arrivals=new WeakMap(),work=new Set(),bad=(...err)=>{if(trace.problems.length<12)trace.problems.push(err)}
  RoomLink.prototype.frame=function(packet){
    const received=arrivals.get(packet)??now()
    original.call(this,packet)
    if(!enabled||this.latest!==packet)return
    const record=[packet.frame,packet.tick,now(),null,received]
    trace.wire.push(record)
    // Compare all ten seats, including inventories, aim, health, protection,
    // falls and spawn origins. Never read the live sim as a peer's answer.
    const data=new TextEncoder().encode(JSON.stringify([packet.players,packet.lifts,packet.score,packet.round,packet.mapId]))
    const job=crypto.subtle.digest('SHA-256',data).then(buffer=>{
      record[3]=Array.from(new Uint8Array(buffer),v=>v.toString(16).padStart(2,'0')).join('')
      work.delete(job)
    })
    work.add(job)
  }
  function delay({up,down,jitter}){
    const link=roomLink,mesh=link.mesh,receive=mesh.events.message
    const seats=new Map(link.latest.handover.members.map(([key,id])=>[key,id]))
    const buffered=mesh.buffered.bind(mesh)
    mesh.buffered=id=>{
      const bytes=buffered(id),seat=seats.get(id)
      trace.buffered[seat]=Math.max(trace.buffered[seat]??0,bytes)
      return bytes
    }
    const queues=new Map()
    let sequence=0
    mesh.events.message=(id,msg)=>{
      const incoming=msg.players&&id===link.leader
      const action=link.room&&msg.type==='action'
      if(!incoming&&!action)return receive(id,msg)
      if(incoming)arrivals.set(msg,now())
      const base=incoming?down[myId]:up[seats.get(id)]
      if(!base&&!jitter)return receive(id,msg)
      const q=queues.get(id)??[]
      queues.set(id,q)
      const start=performance.now()
      const target=start+base+jitter*((++sequence*7)%17)/16
      q.push({start,target,msg})
      function flush(){
        while(q.length&&!link.closed){
          const current=performance.now(),entry=q[0]
          if(entry.target>current+.3)return setTimeout(flush,entry.target-current)
          q.shift()
          trace.delays.push([seats.get(id),current-entry.start])
          receive(id,entry.msg)
        }
      }
      if(q.length===1)flush()
    }
  }
  function render(){
    const draw=view.draw
    view.draw=function(world,p,...args){
      const out=draw.call(this,world,p,...args)
      if(!enabled||!watch||world.players[5].life<watch)return out
      const c=world.lifts[0],tick=world.tick
      carModel??=this.scene.getObjectByName('cabin-A')
      const r=row(world)
      trace.draw.push(r)
      const near=(x,y,field)=>{if(!Number.isFinite(x)||Math.abs(x-y)>.00001)bad(field,tick,x,y)}
      near(carModel.position.y,c.y,'cabin')
      near(level.rigs[0].floor.h,c.y,'collision floor')
      for(const q of world.players){
        if(q.hp<=0||q.id===myId)continue
        const a=this.actors[q.id].a
        if(!a.visible)bad('hidden live player',tick,q.id)
        near(a.position.x,q.x,'model x');near(a.position.y,q.y,'model y');near(a.position.z,q.z,'model z')
        near(a.rotation.y,q.yaw+q.recoilX,'model yaw')
      }
      const cam=this.camera.position
      if(p.hp>0){
        near(cam.x,p.x,'camera x');near(cam.z,p.z,'camera z')
        near(cam.y,p.y+1.58+.022*Math.sin(tick*STEP*16)*p.moving,'camera y')
        if(myId===5&&p.life>watch)near(this.camera.rotation.y,p.yaw+p.recoilX,'respawn yaw')
      }
      const victim=world.players[5],body=this.actors[5].a
      // Both players ride the cabin. The camera now pushes along the
      // eye-level line between them instead of retreating above the body.
      if(!p.hp&&myId===5&&RESPAWN-p.spawnIn>1.4){
        const shooter=world.players[0]
        if(this.killCamera?.killer.id!==shooter.id)bad('wrong killer',tick)
        const center=this.camera.position.clone().set(shooter.x,shooter.y+1.1,shooter.z).project(this.camera)
        near(center.x,0,'killer camera x');near(center.y,0,'killer camera y')
      }
      r.push(!victim.hp&&body.visible?body.position.y-c.y:null,
        !p.hp&&myId===5&&RESPAWN-p.spawnIn>.84?cam.y-c.y-1.58:null)
      queueMicrotask(()=>{
        const vals=[p.hp,p.armor,p.ammo[p.slot],...world.score]
        const actual=['hp','armor','ammo','blue','red'].map(id=>$(id).textContent)
        if(vals.some((v,i)=>String(v)!==actual[i]))bad('HUD',tick,vals,actual)
        if($('respawn').hidden!==(p.hp>0))bad('respawn display',tick)
        if(!p.hp&&!$('respawn').textContent.includes(Math.max(1,Math.ceil(p.spawnIn-1e-9))+' 秒后复活'))bad('countdown',tick)
        const access=liftAccess(level,world.lifts,p)
        if($('liftPanel').hidden===!!access)bad('lift controls',tick)
        if(p.hp>0){
          const floor=access?.inside?Math.round(access.car.y/4.6):Math.floor((p.y+.45)/4.6)
          if(!$('routeHint').textContent.startsWith((floor+1)+'F'))bad('floor',tick,p.y,$('routeHint').textContent)
          if(access?.inside&&access.car.phase==='moving'){
            const status=access.car.to>access.car.at?'上行':'下行'
            if(!$('liftText').textContent.includes(status+' → '+(access.car.to+1)+'F'))bad('panel direction',tick)
          }
        }
        trace.hud++
      })
      return out
    }
  }
  window.instrument=profile=>{
    level=view.level
    enabled=true
    delay(profile)
    render()
    window.paceGame(profile.hz[myId])
  }
  window.collect=async()=>{
    enabled=false
    await Promise.all([...work])
    return trace
  }
  window.watch=life=>{watch=life}
  window.prepare=(flight)=>{
    const game=roomLink.room.sim,s=game.level.shafts[0]
    game.inputs={}
    // AI may already have called a car while the other clients were loading.
    for(const c of game.lifts)Object.assign(c,{at:0,to:0,y:0,time:0,phase:'idle',door:0,queue:[]})
    for(const key of ['projectiles','pulses','explosions','clouds','events'])game[key].length=0
    for(const p of game.players){
      if(p.bot){p.hp=0;p.spawnIn=48;continue}
      Object.assign(p,{life:p.life+1,hp:100,armor:50,shield:45,spawnIn:0,fall:null,
        grounded:true,vy:0,climbing:0,moving:0,heat:0,reload:0,slot:0,swap:0,blind:0,held:false,
        cooldown:0,press:0,recoilX:0,recoilY:0,pitch:0,aim:false})
      p.ammo[0]=30
    }
    const passenger=(id,u,v)=>{
      const p=game.players[id]
      Object.assign(p,{x:s.x+s.dx*v+s.dz*u,z:s.z+s.dz*v-s.dx*u,y:0,yaw:Math.atan2(s.dx,s.dz)})
    }
    passenger(0,.81,-.28)
    passenger(5,0,3.5)
    const v=game.players[5]
    Object.assign(v,{shield:0,hp:1,armor:0})
    v.ammo[0]=8
    const stairs=[1,6].map((id,i)=>{
      const a=game.level.ascents.find(a=>a.floor===flight&&a.stairwell===i)
      const d=i?a.length/2+1:-a.length/2-1
      Object.assign(game.players[id],{x:a.x+a.dx*d,z:a.z+a.dz*d,y:a.bottom+(i?a.h:0),
        yaw:Math.atan2(-a.dx,-a.dz)})
      return a
    })
    const tick=game.tick
    game.tick=function(...args){
      tick.apply(this,args)
      if(enabled)trace.steps.push(row(this))
    }
    return {tick:game.tickNumber,life:v.life,stairs,origins:game.players.map(p=>p.spawnOrigin)}
  }
  window.faceExit=()=>{
    const s=level.shafts[0]
    yaw=Math.atan2(-s.dx,-s.dz);pitch=0
  }
  window.shootRider=()=>{
    const q=state.players[5]
    yaw=Math.atan2(me.x-q.x,me.z-q.z)
    pitch=Math.atan2(-.28,Math.hypot(me.x-q.x,me.z-q.z))
    pressButton(1);sendInput();releaseButton(1,true);sendInput()
  }
  window.read=()=>{
    const q=state.players[5],s=level.shafts[0]
    return {c:state.lifts[0],tick:state.tick,life:q.life,hp:q.hp,fall:q.fall?.tick,spawnTick:q.spawnTick,
      origin:q.spawnOrigin,ammo:q.ammo[0],shield:q.shield,me:myId,y:me.y,
      v:(me.x-s.x)*s.dx+(me.z-s.z)*s.dz,stairs:[state.players[1].y,state.players[6].y],
      inCar:liftAccess(level,state.lifts,me)?.inside,paused,playing}
  }
}
