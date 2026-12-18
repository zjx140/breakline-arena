import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {Match,STEP} from '../../src/match.js'
import {roomHarness} from './room-harness.mjs'
import {actions,profiles,rates,dodgers,prepare,checkHost,hp,pos,point,radius} from '../pulse-dodge-fixture.mjs'

if(process.argv.includes('--host')){
  const tick=Match.prototype.tick
  let order,trial,previous
  process.on('message',m=>{order=m})
  Match.prototype.tick=function(){
    if(order?.finish){
      process.send(trial)
      order=trial=previous=null
    }
    if(order){
      prepare(this,order.plans)
      const start=this.players.map(p=>({id:p.id,team:p.team,hp:p.hp,armor:p.armor,tier:p.armorTier,x:p.x,z:p.z,yaw:p.yaw}))
      trial={start,events:[],history:[],actions:{}}
      process.send({life:this.players[0].life})
      order=null
    }
    if(!trial)return
    // Keep the empty seats idle. All other movement, jumps, input latching,
    // and firing use the real WebSocket server and uninterrupted game clock.
    const flags=this.players.map(p=>p.bot)
    for(const p of this.players)p.bot=false
    tick.call(this,STEP)
    this.players.forEach((p,i)=>p.bot=flags[i])
    const n=this.tickNumber
    for(const id of dodgers){
      const q=this.players[id]
      if(q.moving||q.y>0)trial.actions[id]??=n
    }
    const frame={tick:n,locations:this.players.map(pos),charges:this.players.map(hp),score:this.score.slice()}
    if(!trial.blast||n<=trial.blast.tick+7)trial.history.push(frame)
    if(!trial.launch&&trial.history.length>50)trial.history.shift()
    for(const e of this.events){
      if(e.tick!==n||e.weapon!=='orb')continue
      trial.events.push(e)
      if(e.type==='shot')trial.launch=structuredClone(this.pulses[0])
      if(e.type==='effect'){
        trial.blast={id:e.projectile,tick:n,center:point(e)}
        trial.at=frame
        trial.previous=previous
      }
    }
    previous=frame
  }
  await import('../fixture-host.mjs')
}else await main()

// Queue ordered messages on both sides of the live browser socket. Each
// action and broadcast crosses the actual server connection exactly once.
function installLink(){
  const ws=socket,send=ws.send.bind(ws),receive=ws.onmessage
  let previous
  const absolute=()=>performance.timeOrigin+performance.now()
  const channel=(key,forward)=>{
    const queue=[]
    let n=0
    function flush(){
      while(queue.length){
        const first=queue[0],left=first.time-performance.now()
        if(left>.2){setTimeout(flush,left);return}
        queue.shift()
        forward(first.message,first.when)
      }
    }
    return message=>{
      const {params}=window,lag=params[key],jitter=params.jitter*((++n*7)%11)/10
      const now=performance.now()
      const time=Math.max(queue.at(-1)?.time??0,now+lag+jitter)
      queue.push({message,time,when:absolute()})
      if(queue.length===1)flush()
    }
  }
  ws.send=channel('up',(message,when)=>{
    const log=window.trial
    if(log&&!log.keyAt){
      const m=JSON.parse(message)
      if(m.type==='input'&&(m.jump||m.x||m.z||m.press)){
        log.keyAt=when
        log.keyDelay=absolute()-when
      }
    }
    send(message)
  })
  ws.onmessage=channel('down',(event,when)=>{
    const log=window.trial
    if(log){
      const packet=JSON.parse(event.data)
      if(packet.events)for(const e of packet.events){
        if(e.weapon!=='orb')continue
        log.events.push(e)
        if(e.type==='effect'){
          window.impactPackets={previous,packet,tick:e.tick}
          log.receiveAt=absolute()
          log.packetDelay=log.receiveAt-when
          log.packetTick=packet.tick
          // Recover the precise detonation pose independently of which
          // display frame was available when this packet arrived.
          const age=packet.tick-e.tick
          log.contact=packet.players.map((q,i)=>{
            const loc=age?(packet.motionSamples?.[i]?.[age-1]??q):q
            return [loc.x,loc.y,loc.z,loc.vy,loc.grounded,loc.moving]
          })
          log.packetCharges=packet.players.map(q=>[q.hp,q.armor])
          log.packetScore=packet.score
        }
      }
      if(packet.players)previous=packet
    }
    receive.call(ws,event)
  })
}

// Independent of frame pacing, draw the instant of impact from the two
// unmodified broadcasts on this page. Do not feed it back to the live game.
function replayImpact(){
  const {previous,packet,tick}=window.impactPackets
  const clock=new RoomTimeline()
  clock.accept(previous,0)
  clock.accept(packet,1000/30)
  const world=clock.sample(1000/30+(2+tick-packet.tick)*STEP*1000)
  if(world.tick!==tick||world.explosions.length!==1)throw Error('Missing exact impact pose')
  const viewer=world.players[myId],gl=view.renderer.getContext()
  const draw=data=>{
    view.draw(data,viewer,0,viewer.yaw,viewer.pitch)
    const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight
    const bytes=new Uint8Array(width*height*4)
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
    if(gl.getError()!==gl.NO_ERROR)throw Error('Failed to read the WebGL impact frame')
    return bytes
  }
  const diff=(a,b)=>{
    let count=0
    for(let i=0;i<a.length;i+=4){
      if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>12)count++
    }
    return count
  }
  const off={...world,explosions:[]}
  const a=draw(off),b=draw(off),withBurst=draw(world)
  const positions=world.players.map(p=>{
    if(p.id!==myId)return view.actors[p.id].a.position.toArray()
    const camera=view.camera.position
    return [camera.x,camera.y-1.58-.022*Math.sin(view.elapsed*16)*p.moving,camera.z]
  })
  return {tick,positions,charges:world.players.map(p=>[p.hp,p.armor]),score:world.score,
    control:diff(a,b),pixels:diff(b,withBurst),damage:world.players[0].damage}
}
async function sample({hz,fireAt,plan,photo,timed,board}){
  if(!playing||paused||!socket)throw Error('Inactive room')
  cancelAnimationFrame(frame)
  const log=window.trial={id:myId,hz,events:[],frames:0,poses:[],maxGap:0,maxModelError:0}
  const interval=1000/hz,begin=fireAt-performance.timeOrigin,channel=new MessageChannel()
  const draw=view.draw
  let shown,pressed=false,now,prior,first,active=false,timer
  view.draw=function(world,...args){shown=world;return draw.call(this,world,...args)}
  const key=(code,down)=>document.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code}))
  const pair=p=>[p.hp,p.armor]
  const health=world=>world.players.map(pair)
  function action(){
    if(myId===0){
      canvas.dispatchEvent(new MouseEvent('mousedown',{button:0,buttons:1,bubbles:true}))
      canvas.dispatchEvent(new MouseEvent('mouseup',{button:0,buttons:0,bubbles:true}))
    }else if(plan){
      if(plan.key)key(plan.key,true)
      if(plan.jump){key('Space',true);key('Space',false)}
    }
  }
  try{
    if(board)key('Tab',true)
    // The expanded matrix schedules DOM input independently of rendering.
    // The short run intentionally tests input on frame boundaries too.
    if(timed)timer=setTimeout(action,Math.max(0,begin+(plan?.start??0)-performance.now()))
    let due=performance.now()
    while(true){
      const wait=due-performance.now()
      if(wait>5)await new Promise(done=>setTimeout(done,wait-2))
      while(performance.now()<due)await new Promise(done=>{
        channel.port1.onmessage=done
        channel.port2.postMessage(0)
      })
      now=performance.now()
      if(!timed&&!pressed&&now-begin>=(plan?.start??0)){
        pressed=true
        action()
      }
      run(now)
      cancelAnimationFrame(frame)
      if(paused||!playing||!shown||now>begin+5000)throw Error('Lost blast in seat '+myId+' '+JSON.stringify([shown?.tick,log.events,log.first,log.frames]))
      first??=now
      if(prior)log.maxGap=Math.max(log.maxGap,now-prior)
      prior=now
      log.frames++
      const e=shown.explosions.find(b=>b.kind==='orb')
      const p=shown.players[myId],clock=shown.tick
      const hud=[+$('hp').textContent,+$('armor').textContent]
      if(hud[0]!==p.hp||hud[1]!==p.armor||+$('blue').textContent!==shown.score[0]||+$('red').textContent!==shown.score[1])
        throw Error('HUD diverged at seat '+myId+' tick '+clock)
      const changed=shown.players.some(q=>q.hp!==100)||shown.score[1]!==3600
      if(changed)log.firstDamage??=clock
      // The shooter is the only damage dealer. No one has enough kills
      // for a bonus in this fixture, so team loss equals personal damage.
      const total=shown.players[0].damage
      if(total!==3600-shown.score[1])throw Error('Personal damage ahead of team score at '+clock)
      if(total)log.firstStats??=clock
      if(board){
        const value=$('board').querySelector('tbody tr td:nth-child(2)')
        if($('scores').hidden||!value||Number(value.textContent)!==total)throw Error('Tab damage diverged at '+clock)
        if(total)log.firstTab??=clock
      }
      if(p.hp!==100)log.hurt??=clock
      if($('damage').classList.contains('hurt'))log.alert??=clock
      if(e&&!active){
        if(log.first!==undefined)throw Error('Replayed shockwave')
        const mesh=view.effects.blasts.items.get(e.id)
        if(!mesh?.visible||!mesh.wave||shown.pulses.some(v=>v.id===e.id))throw Error('Unseen or duplicate pulse in seat '+myId)
        active=true
        log.first=clock
        log.seenAt=performance.timeOrigin+performance.now()
        log.idSeen=e.id
        log.center=mesh.position.toArray()
        log.impactedAt=e.tick
        log.charges=health(shown)
        log.score=shown.score.slice()
      }
      if(!e&&log.first===undefined){
        log.before=health(shown)
        log.beforeScore=shown.score.slice()
      }
      if(e&&photo&&!log.image&&e.age>.035)log.image=canvas.toDataURL('image/jpeg',.83)
      const coords=[]
      for(const id of [5,6,7,8]){
        const q=shown.players[id]
        const local=id===myId
        const displayed=local?view.camera.position:view.actors[id].a.position
        const bob=q.climbing?.04*Math.sin(q.y*6):.022*Math.sin(view.elapsed*16)*q.moving
        const delta=Math.hypot(displayed.x-q.x,displayed.z-q.z,displayed.y-q.y-(local?1.58+bob:0))
        log.maxModelError=Math.max(log.maxModelError,delta)
        coords.push([q.x,q.y,q.z,q.vy,q.grounded,q.moving])
      }
      log.poses.push([clock,coords])
      if(!e&&active){
        active=false
        log.final=health(shown)
        log.finalScore=shown.score.slice()
        break
      }
      due+=interval
      if(due<now)due+=Math.floor((now-due)/interval)*interval
    }
    log.actual=(log.frames-1)*1000/(now-first)
    return log
  }finally{
    clearTimeout(timer)
    window.trial=null
    if(board)key('Tab',false)
    if(plan?.key)key(plan.key,false)
    view.draw=draw
    channel.port1.close();channel.port2.close()
    last=performance.now()
    frame=requestAnimationFrame(run)
  }
}
function verify(c,host){
  const {at,previous,blast,events,history}=host
  const label='seat '+c.id+' shockwave '+blast.id
  assert.deepEqual(c.events,events,label+' event stream')
  assert.equal(c.idSeen,blast.id,label)
  assert.deepEqual(c.center,blast.center)
  assert.equal(c.impactedAt,blast.tick)
  assert.deepEqual(c.contact,at.locations,label+' contact positions')
  assert.ok(c.first>=blast.tick&&c.before,label)
  assert.equal(c.firstDamage,c.first,label+' hit points or score too early')
  assert.equal(c.firstStats,c.first,label+' personal stats')
  assert.deepEqual(c.before,previous.charges)
  assert.deepEqual(c.beforeScore,previous.score)
  for(const charges of [c.packetCharges,c.charges,c.final])assert.deepEqual(charges,at.charges,label+' charges')
  for(const score of [c.packetScore,c.score,c.finalScore])assert.deepEqual(score,at.score,label+' score')
  const hurt=at.charges[c.id][0]<100
  assert.equal(c.hurt,hurt?c.first:undefined,label+' health on impact')
  assert.equal(c.alert,hurt?c.first:undefined,label+' damage alert')
  assert.ok(c.maxModelError<1e-7,label+' avatar mesh or camera deviated '+c.maxModelError)
  let poses=0,peak=0
  for(const [tick,positions] of c.poses){
    if(tick<blast.tick-4||tick>blast.tick+1)continue
    const left=history.find(f=>f.tick===Math.floor(tick)),right=history.find(f=>f.tick===Math.ceil(tick))
    for(const [i,id] of dodgers.entries()){
      const p=positions[i],a=left.locations[id],b=right.locations[id]
      for(let k=0;k<4;k++)peak=Math.max(peak,Math.abs(p[k]-(a[k]+(b[k]-a[k])*(tick-left.tick))))
      assert.equal(p[4],a[4],label+' grounded '+id+' at '+tick)
      assert.equal(p[5],a[5],label+' moving '+id+' at '+tick)
      poses++
    }
  }
  assert.ok(peak<1e-7,label+' displayed motion error '+peak)
  return {poses,peak}
}

function trials(full,quick,matrix){
  const cases=[]
  for(let i=0;i<rates.length;i++){
    for(let j=0;j<(full?1:profiles.length);j++){
      const plans={}
      const kinds=full?dodgers:[5]
      for(const [k,id] of kinds.entries())plans[id]=actions[(i+k*2)%actions.length]
      const settings=Array.from({length:10},(_,id)=>{
        const u=full?(id>=5&&id<=8?(id-5+Math.floor(i/2))%4:id%4):id===5?j:id===0?0:(j+1)%4
        const hz=full?[60,30,75,144,120,30,60,120,165,240][id]:rates[(i+(id===5?0:id===0?3:5))%rates.length]
        const links={...profiles[u]}
        if(id===0)links.up=links.jitter=0
        return {...links,hz}
      })
      if(quick&&!(i===0&&j===0||i===3&&j===0||i===6&&j===(full?0:3)))continue
      if(matrix){
        for(const preset of actions)cases.push({plans:{5:preset},settings})
      }else cases.push({plans,settings})
    }
  }
  return cases
}

async function main(){
  const full=process.argv.includes('--full'),quick=process.argv.includes('--quick')
  const matrix=!full&&process.argv.includes('--matrix')
  const photo=process.argv.includes('--frames')
  const replay=process.argv.includes('--replay')
  const results=[]
  const hooks='window.currentSeat=()=>myId;window.readyLife=()=>state?.players[0]?.life;window.installLink='+installLink.toString()+';window.runDodge='+sample.toString()+';window.replayImpact='+replayImpact.toString()
  const prefix='.qa/pulse-dodge'+(matrix?'-matrix':full?'-full':'')+(quick?'-quick':'')+(photo?'-photos':'')+(replay?'-replay':'')
  try{
    await roomHarness(import.meta.url,hooks,full,async({command,all,seats,errors})=>{
      await all(p=>p.evaluate(()=>{
        window.params={up:0,down:0,jitter:0}
        window.installLink()
      }))
      for(const {plans,settings} of trials(full,quick,matrix)){
        const trial=results.length
        await all((p,i)=>p.evaluate(v=>{window.params=v},settings[seats[i]]))
        const {life}=await command({plans})
        await all(p=>p.waitForFunction(n=>window.readyLife()===n,life))
        const fireAt=Date.now()+(full?1250:900)
        const spectator=full?seats[trial%seats.length]:1
        const rows=await all((p,i)=>p.evaluate(o=>window.runDodge(o),{
          hz:settings[seats[i]].hz,fireAt,plan:plans[seats[i]],photo,timed:matrix,board:seats[i]===spectator}))
        const host=await command({finish:true})
        const check=checkHost(host)
        const {at,previous,blast,launch,start}=host
        if(replay)await all(async(p,i)=>{
          const shot=await p.evaluate(()=>window.replayImpact())
          assert.equal(shot.tick,blast.tick)
          assert.deepEqual(shot.charges,at.charges)
          assert.deepEqual(shot.score,at.score)
          assert.equal(shot.damage,3600-at.score[1])
          assert.equal(shot.control,0)
          assert.ok(shot.pixels>12,'Missing rendered burst at '+seats[i])
          const error=Math.max(...shot.positions.map((xyz,id)=>Math.hypot(...xyz.map((x,k)=>x-at.locations[id][k]))))
          assert.ok(error<1e-7,'Incorrect visible actor at impact')
          rows[i].replay={error,pixels:shot.pixels,control:shot.control}
        })
        const first=Math.min(...rows.map(c=>c.seenAt))
        const probes=[]
        for(const c of rows){
          const {poses,peak}=verify(c,host)
          if(c.id===spectator)assert.equal(c.firstTab,c.first,'First Tab damage and blast must coincide')
          if(c.image)await writeFile(prefix+'-'+trial+'-'+c.id+'.jpg',Buffer.from(c.image.split(',')[1],'base64'))
          probes.push({seat:c.id,...settings[c.id],fps:c.actual,frames:c.frames,gap:c.maxGap,
            keyOffset:c.keyAt===undefined?undefined:c.keyAt-rows[0].keyAt,
            keyDelay:c.keyDelay,packetDelay:c.packetDelay,packetTick:c.packetTick,
            first:c.first,hurt:c.hurt,alert:c.alert,stats:c.firstStats,tab:c.firstTab,seen:c.seenAt-first,
            poses,peak,meshError:c.maxModelError,charges:c.charges,score:c.score,replay:c.replay})
        }
        assert.deepEqual(errors,[])
        const subjects=Object.keys(plans).map(k=>{
          const id=Number(k),q=plans[id],startTick=host.actions[id]
          assert.ok(startTick,'No input reached host, seat '+id)
          const [x,y,z,vy,grounded]=at.locations[id]
          return {id,action:q.name,start:q.start,startTick,relative:startTick-blast.tick,
            before:radius(previous.locations[id],blast.center),distance:radius(at.locations[id],blast.center),
            position:[x,y,z],y,vy,grounded,initial:hp(start[id]),after:at.charges[id]}
        })
        results.push({trial,launch:launch.tick,tick:blast.tick,center:blast.center,hits:check.hits,score:at.score,
          subjects,probes,frames:host.history.filter(f=>f.tick>=blast.tick-9&&f.tick<=blast.tick+3)
            .map(f=>[f.tick,...subjects.map(q=>f.locations[q.id].slice(0,3))])})
        console.log('Pass',trial,seats.length,'views',subjects.map(q=>[q.id,q.action,q.distance.toFixed(3),q.after.join('/')].join(':')).join(' '),
          'ms',Math.round(Math.max(...probes.map(c=>c.seen))))
      }
    })
  }finally{
    await writeFile(prefix+'.json',JSON.stringify(results,null,2))
  }
}
