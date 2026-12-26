// Probe for the authenticated ten-browser test. No scores or preferred
// candidates are fed to the election code. Only frame pacing and transport
// conditions differ. Set up a combat fixture and cut two links on one clock.
export function electionProbe(){
  const date=()=>performance.timeOrigin+performance.now()
  const copy=o=>JSON.parse(JSON.stringify(o))
  let active=false,armed,disconnected=false,started,draws=0,firstDraw,lastDraw
  const blocked=id=>armed&&date()>=armed.at&&(armed.out.includes(myId)||armed.out.includes(id))
  const log={wire:[],events:[],terms:[],problems:[],rendered:new Set(),samples:0}
  const digests=new Set()
  const proto=RoomLink.prototype,accept=proto.frame,start=proto.startClock
  proto.startClock=function(){
    if(active){
      const {feed,sim,books}=this.room
      log.resume=copy({...sim.checkpoint(),frame:feed.frame,
        books:[...books].map(([route,b])=>[route,{...b.snapshot(),pending:b.pending}])})
    }
    return start.call(this)
  }
  proto.frame=function(packet){
    const term=this.term
    accept.call(this,packet)
    if(!active||disconnected||this.latest!==packet&&!packet.finished)return
    const {handover:{books,reports,opening,...handover},events,traces,motionSamples,liftSamples,...world}=packet
    if(term===1)log.before=copy(packet)
    else if(!log.first)log.first={at:date(),tick:packet.tick}
    if(log.terms.at(-1)!==term)log.terms.push(term)
    const row={term,frame:packet.frame,tick:packet.tick}
    log.wire.push(row)
    // RoomFeed may append two older interpolation steps to a catch-up
    // packet. Compare the current world and the overlapping history,
    // then validate extra samples separately by their original tick.
    const motion=motionSamples?.map(frames=>frames?.slice(0,1))
    const bytes=new TextEncoder().encode(JSON.stringify([world,handover,books,reports,opening,motion,liftSamples?.slice(0,1)]))
    if(term>1){
      row.history=[]
      for(let i=0;i<3;i++){
        if(!liftSamples?.[i]&&!motionSamples?.some(samples=>samples?.length>i))continue
        const poses=motionSamples?.map((samples,j)=>{
          if(!samples||i>=samples.length)return null
          const {x,y,z,vy,grounded,moving}=samples[i]??packet.players[j]
          return [x,y,z,vy,grounded,moving]
        })
        row.history.push([packet.tick-1-i,liftSamples?.[i],poses])
      }
    }
    const job=crypto.subtle.digest('SHA-256',bytes).then(buffer=>{
      row.hash=Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('')
      digests.delete(job)
    })
    digests.add(job)
    if(term>1)log.events.push(...events.filter(e=>e.type==='effect'||e.type==='hit'))
    if(packet.finished)log.end=copy(packet)
  }
  window.electionLog=async()=>{
    await Promise.all([...digests])
    return {...log,rendered:[...log.rendered],fps:(draws-1)*1000/(lastDraw-firstDraw)}
  }
  window.electionState=()=>{
    const h=roomLink?.latest?.handover
    const seat=key=>h?.members.find(m=>m[0]===key)?.[1]
    return {...window.peerStatus(),sync:cloud.pending,cloudError:cloud.error,plan:h?.plan?.version,
      hint:roomLink?.hint?.version,role:$('peerRole').textContent,
      signal:roomLink?.mesh.ws?.readyState,
      candidates:roomLink?.room?[...roomLink.backups.reports].map(([key,r])=>({id:seat(key),...r})):[]}
  }
  window.paceAndDelay=profile=>{
    const {hz,up,down,jitter,loss}=profile
    window.paceGame(hz)
    const mesh=roomLink.mesh,receive=mesh.events.message
    const seats=new Map(roomLink.latest.handover.members.map(([id,seat])=>[id,seat]))
    const send=mesh.send.bind(mesh)
    mesh.send=(id,value)=>blocked(seats.get(id))?false:send(id,value)
    const queues=new Map()
    let n=0,acks=0
    mesh.events.message=(id,msg)=>{
      if(disconnected)return
      const from=seats.get(id)
      if(blocked(from))return
      if(armed&&msg.players&&from===0&&myId===armed.second&&date()>armed.at-armed.tail)return
      if(!jitter&&!up[from]&&!down[myId])return receive(id,msg)
      if(msg.type==='echo'&&loss&&++acks%loss===0)return
      const q=queues.get(id)??[]
      queues.set(id,q)
      const at=performance.now()+up[from]+down[myId]+jitter*(++n*7%13)/12
      q.push({at,msg,channel:mesh.links.get(id)})
      function flush(){
        while(q.length&&!mesh.closed&&!disconnected){
          const first=q[0],left=first.at-performance.now()
          if(left>.5)return setTimeout(flush,left)
          q.shift()
          if(!blocked(from)&&(first.channel===mesh.links.get(id)||first.msg.finished))receive(id,first.msg)
        }
      }
      if(q.length===1)flush()
    }
    const draw=view.draw
    view.draw=function(w,p,...args){
      const out=draw.call(this,w,p,...args)
      const t=date()
      if(!disconnected&&roomLink?.term===1){
        firstDraw??=t;lastDraw=t;draws++
      }
      if(roomLink?.term>=2&&!w.finished&&!w.intermission){
        log.samples++
        const car=this.scene.getObjectByName('cabin-A')
        if(Math.abs(car.position.y-w.lifts[0].y)>1e-6)log.problems.push('lift')
        for(const q of w.players){
          if(q.id===p.id||q.hp<=0)continue
          const pos=this.actors[q.id].a.position
          if(Math.hypot(pos.x-q.x,pos.y-q.y,pos.z-q.z)>1e-6)log.problems.push('actor '+q.id)
        }
        for(const e of w.explosions)log.rendered.add(e.id)
        queueMicrotask(()=>{
          for(const [key,n] of [['hp',p.hp],['armor',p.armor],['blue',w.score[0]],['red',w.score[1]]])
            if(Number($(key).textContent)!==n)log.problems.push('HUD '+key)
        })
      }
      return out
    }
    started=date()
  }
  function battle(m,at){
    const car=m.lifts[0],s=m.level.shafts[0]
    m.inputs={}
    for(const p of m.players){
      Object.assign(p,{life:p.life+1,y:0,shield:0,vy:0,grounded:true,moving:0,
        hp:100,armor:50,spawnIn:0,fall:null,blind:0,slot:0,held:false,press:0,
        aim:false,climbing:0,swap:0,cooldown:0,heat:0,recoilY:0,recoilX:0,reload:0})
      p.ammo[0]=30;p.ammo[3]=1
    }
    const place=(i,x,z,yaw=-Math.PI/2)=>Object.assign(m.players[i],{x,z,yaw,pitch:0})
    place(0,-10,19);place(7,8,19)
    place(1,-6,-18);place(5,0,-18);place(4,12,18)
    place(6,0,16,0);place(8,8,-16,Math.PI);place(9,5,-18)
    place(3,s.x,s.z)
    Object.assign(car,{at:0,to:0,door:0,time:0,y:0,queue:[],phase:'idle'})
    const use=(p,action,target,other={})=>m.interact(p.id,{life:p.life,slot:p.slot,version:p.inventoryVersion,action,target,...other})
    if(!use(m.players[3],'lift',0,{floor:3}))throw Error('Fixture: lift not moving')
    use(m.players[2],'drop')
    const tick=m.tick
    let shot=false,orb=false
    m.tick=function(...args){
      const left=at-date()
      const input=(id,props)=>{
        const p=this.players[id]
        this.inputs[id]={x:0,z:0,yaw:p.yaw,pitch:p.pitch,slot:p.slot,...props}
      }
      if(left<700&&!shot){
        shot=true
        for(const [id,key] of [[6,'flash'],[8,'smoke']]){
          const p=this.players[id],item=this.loot.find(item=>item.weapon===key)
          if(!item)throw Error('Fixture: no '+key)
          Object.assign(item,{x:p.x,y:p.y,z:p.z})
          use(p,'take',item.id)
          p.slot=key==='smoke'?4:5
          p.swap=0
          input(id,{fire:true,press:1,pitch:.2})
        }
        input(1,{fire:true,press:1,pitch:-.04})
        input(4,{jump:true,x:.8})
      }else if(shot&&left<570&&!this.players[1].reload)input(1,{reload:true})
      if(left<165&&!orb){
        orb=true
        this.players[0].slot=3
        input(0,{fire:true,press:1})
      }
      tick.apply(this,args)
      if(shot&&this.players[9].hp>0)this.applyHits(this.players[1],'ak',new Map([[this.players[9],{head:300}]]))
    }
  }
  window.armFailure=opts=>{
    armed=opts
    active=true
    const link=roomLink,fail=opts.out.includes(myId)
    if(link.room)battle(link.room.sim,opts.at)
    if(!fail)return
    const onFrame=link.frame.bind(link)
    // The two machine clocks stop at the same deadline, even when
    // a renderer's JS timer callback runs late under ten-tab load.
    link.frame=packet=>{if(date()<opts.at)onFrame(packet)}
    const signal=link.mesh.signal.bind(link.mesh)
    link.mesh.signal=msg=>{if(date()<opts.at)signal(msg)}
    window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),{capture:true})
    return new Promise(resolve=>{
      function cut(){
        const left=opts.at-date()
        if(left>2)return setTimeout(cut,left-1)
        if(left>0)return setTimeout(cut,0)
        const at=date(),before=window.electionState()
        disconnected=true
        // No left/dropped hints or final frame. Both timers are stopped
        // before tearing down the underlying RTC channels and socket.
        clearInterval(link.running)
        clearInterval(link.timer)
        if(opts.silent)clearInterval(link.mesh.watch)
        else link.mesh.suspend()
        resolve({at,standbys:before.standbys,tick:before.tick,elapsed:at-started})
      }
      cut()
    })
  }
  window.finishEarly=()=>{
    const m=roomLink.room.sim
    for(const p of m.players)p.shield=30
    m.time=STEP
  }
}
