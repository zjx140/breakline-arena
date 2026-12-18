// Inserted into the browser test bundle only. The game, WebRTC channels,
// wallet storage, physics, input sampling and rendering use their normal code.
export function combatProbe(){
  const clock=()=>performance.now()
  const abs=()=>performance.timeOrigin+clock()
  const trace=window.audit={frames:[],last:{},first:{},events:[],views:{},timings:{},lag:[],problems:[]}
  const proto=RoomLink.prototype,frameFn=proto.frame,start=proto.startClock
  let active=false,split,drawn,profile
  const hashes=new Set()
  const copy=value=>JSON.parse(JSON.stringify(value))
  function record(packet,term){
    const {events,traces,handover:{books,reports,opening,...h},...world}=packet
    const row={term,n:world.frame,t:world.tick,at:abs(),round:world.round}
    trace.frames.push(row)
    const canonical=JSON.stringify([world,h,books,reports,opening])
    const work=crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)).then(bytes=>{
      row.hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
      hashes.delete(work)
    })
    hashes.add(work)
    if(!trace.first[term])trace.first[term]=copy(packet)
    if(term===1)trace.last[term]=copy(packet)
    for(const event of events)trace.events.push({term,...event})
    if(packet.finished)trace.end=copy(packet)
  }
  proto.frame=function(packet){
    const term=this.term
    frameFn.call(this,packet)
    if(!active||this.latest!==packet&&!packet.finished)return
    record(packet,term)
    if(this.room&&term===1&&split?.match(packet)&&!profile.asymmetric)split.cut(packet)
  }
  proto.startClock=function(){
    if(active&&this.term>1){
      const {sim,feed,books}=this.room
      trace.resume=copy({...sim.checkpoint(),frame:feed.frame,
        books:[...books].map(([k,b])=>[k,{...b.snapshot(),pending:b.pending}])})
    }
    start.call(this)
  }
  window.result=async()=>{
    await Promise.all([...hashes])
    return trace
  }
  // Pace only the game's animation callback, using real elapsed browser
  // time. Control messages and the authoritative 60 Hz timer are independent.
  function pace(hz){
    const raf=requestAnimationFrame.bind(window),cancel=cancelAnimationFrame.bind(window)
    const channel=new MessageChannel(),period=1000/hz
    let ticket=0,pending,when=clock()
    function next(n){
      if(pending!==n)return
      const ms=clock(),left=when-ms
      if(left>4)return setTimeout(()=>next(n),left-2)
      if(left>0)return channel.port2.postMessage(n)
      when=(ms-when>period?ms:when)+period
      pending=null
      run(ms)
    }
    channel.port1.onmessage=e=>next(e.data)
    window.requestAnimationFrame=fn=>{
      if(fn!==run)return raf(fn)
      pending=--ticket
      channel.port2.postMessage(pending)
      return pending
    }
    window.cancelAnimationFrame=n=>{
      if(n>0)return cancel(n)
      if(n===pending)pending=null
    }
    cancel(frame)
    frame=requestAnimationFrame(run)
    const render=view.draw
    view.draw=function(world,p,...args){
      const t=roomLink?.term,ms=clock()
      const vision=render.call(this,world,p,...args)
      if(!t||world.finished||!active||world.intermission)return vision
      const r=trace.views[t]??={frames:0,hud:0,actors:0,blasts:[],blind:0,smoke:0,flight:0,pulse:0}
      const timing=trace.timings[t]??={ms:0,intervals:0,max:0}
      if(drawn?.term===t&&drawn?.round===world.round){
        const dt=ms-drawn.ms
        timing.ms+=dt
        timing.intervals++
        timing.max=Math.max(timing.max,dt)
      }
      drawn={ms,term:t,round:world.round}
      r.frames++
      if(p.blind>0)r.blind++
      if(world.clouds.length)r.smoke++
      if(world.pulses.length)r.pulse++
      if(world.projectiles.length)r.flight++
      for(const e of world.explosions)if(!r.blasts.includes(e.id))r.blasts.push(e.id)
      for(const q of world.players){
        if(q.id===p.id||!q.hp)continue
        const a=view.actors[q.id].a,b=a.position
        if(!a.visible||b.x!==q.x||b.z!==q.z||b.y!==q.y||a.rotation.y!==q.yaw+q.recoilX)
          trace.problems.push(['actor',q.id,world.tick])
        r.actors++
      }
      queueMicrotask(()=>{
        const vals=[p.hp,p.armor,...world.score,p.slot===EMPTY_SLOT?'—':p.slot===2?'∞':p.ammo[p.slot]]
        const visible=['hp','armor','blue','red','ammo'].map(id=>$(id).textContent)
        if(vals.some((v,i)=>String(v)!==visible[i]))trace.problems.push(['hud',world.tick,vals,visible])
        r.hud++
      })
      return vision
    }
  }
  // Queue each peer's ordered messages once, including election messages.
  // On the failed referee only, queue its broadcasts BEFORE sending them:
  // data still waiting there at the instant of loss must never reach anyone.
  function delay(link){
    const mesh=link.mesh,receive=mesh.events.message,send=mesh.send.bind(mesh)
    const slots=link.latest.handover.members,firstLeader=link.leader
    const seat=id=>slots.find(m=>m[0]===id)?.[1]??link.latest?.handover.members.find(m=>m[0]===id)?.[1]
    const queues=new Map()
    let serial=0
    function schedule(key,from,to,callback){
      const lag=profile.up[from]+profile.down[to]+profile.jitter*((++serial*7)%13)/12
      const q=queues.get(key)??[]
      queues.set(key,q)
      const begin=clock()
      q.push({begin,at:Math.max(q.at(-1)?.at??0,begin+lag),callback})
      function flush(){
        while(q.length){
          const next=q[0],left=next.at-clock()
          if(left>.25)return setTimeout(flush,left)
          q.shift()
          if(link.closed||split?.done)return
          const elapsed=clock()-next.begin
          if(trace.lag.length<5000)trace.lag.push(Math.round(elapsed*10)/10)
          next.callback()
        }
      }
      if(q.length===1)flush()
    }
    mesh.events.message=(id,msg)=>{
      if(split?.done)return
      const from=seat(id),to=seat(link.id)
      if(from===undefined||to===undefined||id===firstLeader&&link.term===1&&msg.players)return receive(id,msg)
      const channel=mesh.links.get(id)
      schedule('in'+id,from,to,()=>{
        if(channel!==mesh.links.get(id)&&!msg.finished)return
        receive(id,msg)
      })
    }
    if(link.term===1&&link.room){
      mesh.send=(id,value)=>{
        if(split?.done)return true
        if(typeof value!=='string'||value[0]!=='{'||!profile.asymmetric)return send(id,value)
        const target=seat(id)
        schedule('out'+id,0,target,()=>{
          if(split&&target===1){
            const packet=JSON.parse(value)
            if(split.match(packet)){
              if(!profile.unseen)send(id,value)
              return split.cut(packet)
            }
          }
          send(id,value)
        })
        return true
      }
    }
  }
  window.profile=opts=>{
    profile=opts
    delay(roomLink)
    pace(opts.hz)
    active=true
  }
  // Stage a reproducible close fight. Only the initial positions, inventory
  // and remaining round time are arranged. Inputs, damage and money are live.
  window.arrange=change=>{
    const m=roomLink.room.sim
    m.inputs={}
    for(const p of m.players){
      if(p.bot){p.hp=0;p.spawnIn=RESPAWN;continue}
      Object.assign(p,{life:p.life+1,shield:0,hp:100,armor:50,y:0,vy:0,grounded:true,fall:null,
        spawnIn:0,blind:0,held:false,press:0,swap:0,slot:0,cooldown:0,heat:0,reload:0,
        aim:false,queuedThrow:false,recoilX:0,recoilY:0,climbing:0,detach:0,moving:0})
      p.ammo[0]=30
      p.ammo[3]=1
    }
    const a=m.players[0],b=m.players[5],c=m.players[1],d=m.players[6]
    Object.assign(a,{x:8.4,z:7,yaw:0,pitch:Math.atan2(-.58,3),slot:1})
    Object.assign(b,{x:8.4,z:3.64,yaw:Math.PI,pitch:0})
    Object.assign(c,{x:9.55,z:7,yaw:0,pitch:Math.atan2(-.35,3.36)})
    Object.assign(d,{x:9.55,z:3.64,yaw:Math.PI,pitch:0,hp:change?15:100})
    const action=(p,action,target)=>m.interact(p.id,{action,target,slot:p.slot,life:p.life,version:p.inventoryVersion})
    action(a,'drop')
    a.slot=3
    for(const [p,what] of [[b,'mod'],[b,'smoke'],[d,'flash']]){
      const item=m.loot.find(q=>q.weapon===what||q.source===what)
      Object.assign(item,{x:p.x,y:p.y,z:p.z})
      const message=action(p,'take',item.id)
      if(m.loot.includes(item))throw Error('Fixture pickup failed '+message)
    }
    return {lives:m.players.map(p=>p.life),score:m.score.slice(),start:m.tickNumber}
  }
  window.trigger=(button=1)=>{
    pressButton(button)
    sendInput()
    releaseButton(button,true)
    sendInput()
  }
  window.orderArmor=()=>send({type:'gear',round:state.round,life:me.life,order:77,
    primary:me.primary,secondary:me.secondary,armorTier:5,cost:880})
  window.arm=phase=>{
    window.addEventListener('pagehide',e=>e.stopImmediatePropagation(),{capture:true})
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('No matching broadcast for '+phase)),6000)
      split={
        match:p=>phase==='edge'?p.intermission>0:phase==='impact'?
          p.explosions.some(e=>e.kind==='orb'):p.pulses.length>0,
        cut:p=>{
          if(split.done)return
          clearTimeout(timer)
          split.done=true
          resolve({at:abs(),tick:p.tick,score:p.score,views:trace.views,timings:trace.timings,lag:trace.lag,
            problems:trace.problems,round:p.round,flight:p.projectiles.length,orb:p.pulses.length})
        }
      }
      if(phase==='edge')roomLink.room.sim.time=.19
      window.trigger()
    })
  }
  window.expire=()=>{roomLink.room.sim.time=STEP}
  window.combatState=()=>roomLink?.latest
}
