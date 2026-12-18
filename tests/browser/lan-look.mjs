import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {Match} from '../../src/match.js'
import {weapons} from '../../src/gear.js'
import {roomHarness} from './room-harness.mjs'

const places=[[8.4,1],[7,6],[4.3,2.5],[4,.2],[8,-6],[9.7,-5.5],[10.4,2.4],[10.3,5.9],[7.7,8.3],[5.9,-3.6]]
const pose=p=>[p.yaw,p.pitch,p.recoilX,p.recoilY,p.aim]
const shot=e=>[e.seq,e.tick,e.weapon,e.origin,e.end,e.paths]
const degrees=v=>2*Math.asin(Math.min(1,v/2))*180/Math.PI
const axis=(y,x)=>[-Math.sin(y)*Math.cos(x),Math.sin(x),-Math.cos(y)*Math.cos(x)]
const gap=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]))
if(process.argv.includes('--host')){
  const step=Match.prototype.tick
  let order,record
  process.on('message',message=>{order=message})
  Match.prototype.tick=function(){
    if(order?.end){
      process.send(record)
      record=order=null
    }
    if(order?.gun){
      this.inputs={}
      const w=weapons[order.gun]
      for(const p of this.players){
        const [x,z]=places[p.id]
        Object.assign(p,{life:p.life+1,x,z,y:0,vy:0,grounded:true,shield:p.id?999:0,
          yaw:p.id?Math.atan2(x-8.4,z-1):0,pitch:0,primary:w.id,slot:0,aim:false,
          recoilX:0,recoilY:0,moving:0,press:0,held:false,reload:0,heat:0,swap:0,cooldown:0})
        p.ammo[0]=w.clip
        p.reserve[0]=w.reserve
      }
      record={first:this.tickNumber+1,poses:[],shots:[]}
      process.send({life:this.players[0].life})
      order=null
    }
    const flags=this.players.map(p=>p.bot)
    for(const p of this.players)p.bot=false
    step.call(this)
    this.players.forEach((p,i)=>p.bot=flags[i])
    if(!record)return
    const actor=this.players[0]
    record.poses.push(pose(actor))
    for(const e of this.events)if(e.type==='shot'&&e.tick===this.tickNumber&&e.id===0)record.shots.push(shot(e))
  }
  await import('../fixture-host.mjs')
}else await main()

// Probe points on the rendered geometry. Do not use the replicated angles
// themselves as proof that a model actually points in the right direction.
async function sample({hz,start,sensitivity}){
  cancelAnimationFrame(frame)
  if(!playing||paused||!socket)throw Error('Inactive room')
  if(!myId&&!locked)throw Error('Shooter needs pointer lock')
  const draw=view.draw,fireShot=view.shot
  const data={id:myId,hz,frames:[],shots:[],scope:0,ads:0,kicks:0,flash:0,peak:0,axis:0,maxGap:0,moving:0}
  let shown
  view.draw=function(world,...args){
    shown=world
    const now=performance.now()
    const result=draw.call(this,world,...args)
    if(data.shots.length){
      const duration=performance.now()-now
      data.maxShotDraw=Math.max(data.maxShotDraw||0,duration)
      if(this.actors[0].flash>.01&&data.firstFire===undefined){
        data.firstFire=performance.timeOrigin+performance.now()
        data.firstDraw=duration
      }
    }
    return result
  }
  view.shot=function(p,e,self,stamp,restore){
    if(!restore&&p.id===0)data.shots.push([e.seq,e.tick,e.weapon,e.origin,e.end,e.paths])
    return fireShot.call(this,p,e,self,stamp,restore)
  }
  s.sensitivity=sensitivity
  const zoom=current(me).zoom
  let expectedX=0,expectedY=0,zooming=false
  const agenda=[]
  function turn(at,duration,dx,dy){
    let x=0,y=0
    for(let i=1;i<=duration;i++){
      const f=.5-.5*Math.cos(i*Math.PI/duration)
      const a=Math.round(dx*f),b=Math.round(dy*f)
      if(a!==x||b!==y)agenda.push({t:at+i,x:a-x,y:b-y})
      x=a;y=b
    }
  }
  const button=(t,button,down)=>agenda.push({t,button,down})
  const fault=t=>agenda.push({t,fault:true})
  // Flick, reverse, repeated scope entry, sustained fire, then both.
  turn(45,170,1500,-228)
  fault(240)
  turn(300,175,-1500,228)
  button(550,2,true)
  turn(625,155,640,-195)
  button(850,2,false)
  button(925,2,true)
  turn(970,150,-640,195)
  button(1180,2,false)
  button(1300,0,true)
  turn(1475,160,-1130,219)
  fault(1700)
  turn(1780,168,1130,-219)
  button(2000,2,true)
  turn(2040,160,1200,-510)
  fault(2260)
  turn(2320,170,-1200,510)
  button(2580,2,false)
  button(2720,0,false)
  turn(2820,140,241,89)
  fault(3020)
  const begin=start-performance.timeOrigin
  const dispatch=(type,x,y,t,samples)=>{
    const args={bubbles:true,pointerType:'mouse',movementX:x,movementY:y}
    const e=type==='pointermove'?new PointerEvent(type,args):new MouseEvent(type,args)
    Object.defineProperty(e,'timeStamp',{value:begin+t})
    if(samples)Object.defineProperty(e,'getCoalescedEvents',{value:()=>samples})
    canvas.dispatchEvent(e)
  }
  function sendMove(reports){
    if(!reports.length)return
    const samples=reports.map(r=>({timeStamp:begin+r.t,movementX:r.x,movementY:r.y}))
    const dx=reports.reduce((v,r)=>v+r.x,0),dy=reports.reduce((v,r)=>v+r.y,0),t=reports.at(-1).t
    dispatch('pointermove',dx,dy,t,samples)
    dispatch('mousemove',dx,dy,t)
    const k=.0021*sensitivity/100/(zooming?zoom:1)
    expectedX-=dx*k
    expectedY=clamp(expectedY-dy*k,-1.48,1.48)
  }
  let index=0,strafing=false
  function control(time){
    const moving=time>=1950&&time<2420
    if(moving!==strafing){
      strafing=moving
      document.dispatchEvent(new KeyboardEvent(moving?'keydown':'keyup',{code:'KeyD'}))
    }
    let raw=[]
    while(index<agenda.length&&agenda[index].t<=time){
      const a=agenda[index++]
      if(a.x!==undefined){raw.push(a);continue}
      sendMove(raw);raw=[]
      if(a.fault){
        const x=yaw,y=pitch
        for(let j=0;j<12;j++)dispatch('mousemove',960,-540,a.t)
        if(yaw!==x||pitch!==y)throw Error('Warp turned the camera')
      }else{
        if(a.button===2)zooming=a.down
        canvas.dispatchEvent(new MouseEvent(a.down?'mousedown':'mouseup',
          {button:a.button,buttons:a.down?(a.button===0?1:2):0,bubbles:true}))
      }
    }
    sendMove(raw)
  }
  const interval=1000/hz,queue=new MessageChannel()
  let prior,due=performance.now()
  const axis=o=>{const a=o.matrixWorld.elements;const s=Math.hypot(a[8],a[9],a[10]);return [-a[8]/s,-a[9]/s,-a[10]/s]}
  const offset=(q,x,y)=>Math.hypot(q[0]+Math.sin(x)*Math.cos(y),q[1]-Math.sin(y),q[2]+Math.cos(x)*Math.cos(y))
  try{
    while(true){
      if(due-performance.now()>5)await new Promise(done=>setTimeout(done,due-performance.now()-2))
      while(performance.now()<due)await new Promise(done=>{queue.port1.onmessage=done;queue.port2.postMessage(0)})
      const now=performance.now(),ms=now-begin
      if(!myId)control(ms)
      run(now)
      cancelAnimationFrame(frame)
      if(!playing||paused||!shown)throw Error('Lost game view')
      if(ms>=0){
        if(prior!==undefined)data.maxGap=Math.max(data.maxGap,now-prior)
        prior=now
        const p=shown.players[0]
        if(p.aim)data.ads++
        if(p.aim&&p.moving)data.moving++
        if(p.recoilY>0)data.kicks++
        const values=[shown.tick,p.yaw,p.pitch,p.recoilX,p.recoilY,p.aim]
        if(myId===0){
          data.peak=Math.max(data.peak,Math.abs(yaw-expectedX),Math.abs(pitch-expectedY))
          data.axis=Math.max(data.axis,offset(axis(view.camera),expectedX+p.recoilX,clamp(expectedY+p.recoilY,-1.54,1.54)))
          if(!$('zoom').hidden)data.scope++
          if(ms>3100&&(fire||aim||Math.abs(yaw-expectedX)>1e-7||Math.abs(pitch-expectedY)>1e-7))throw Error('Idle drift')
        }else{
          const a=view.actors[0].a,muzzle=a.userData.muzzle,barrel=muzzle.parent
          if(!a.visible||!barrel||!barrel.name.startsWith('held-'))throw Error('Missing rendered shooter or weapon')
          const tip=muzzle.matrixWorld.elements,grip=barrel.matrixWorld.elements
          const head=axis(a.getObjectByName('helmet'+p.team))
          data.axis=Math.max(data.axis,offset(head,p.yaw+p.recoilX,clamp(p.pitch+p.recoilY,-.72,.72)))
          const line=[tip[12]-grip[12],tip[13]-grip[13],tip[14]-grip[14]]
          const len=Math.hypot(...line)
          const direction=line.map(n=>n/len)
          const spark=muzzle.children[0]
          if(spark.visible){
            data.flash++
            data.axis=Math.max(data.axis,offset(axis(spark),p.yaw+p.recoilX,clamp(p.pitch+p.recoilY,-1.54,1.54)))
          }
          values.push(...axis(a),...direction)
        }
        data.frames.push(values)
      }
      if(ms>=3520)break
      due=Math.max(due+interval,due+interval*Math.floor((now-due)/interval))
    }
    data.actual=(data.frames.length-1)*1000/(prior-begin)
    data.expected=[expectedX,expectedY]
    return data
  }finally{
    view.draw=draw
    view.shot=fireShot
    queue.port1.close();queue.port2.close()
    last=performance.now()
    frame=requestAnimationFrame(run)
  }
}

function check(c,truth){
  let body=0,muzzle=0,sync=0
  assert.deepEqual(c.shots,truth.shots)
  assert.ok(c.frames.length>25&&c.ads>0&&c.kicks>0&&c.moving>0)
  if(c.id)assert.ok(c.flash>0,'No visible flash at seat '+c.id)
  for(const [tick,y,p,rx,ry,aim,...xyz] of c.frames){
    const n=Math.floor(tick+1e-9)
    const a=truth.poses[n-truth.first],b=truth.poses[n+1-truth.first]??a
    assert.ok(a,'Missing host tick '+tick)
    const [Y,P,RX,RY]=a.slice(0,4).map((v,i)=>v+(b[i]-v)*(tick-n))
    sync=Math.max(sync,gap([y,p,rx,ry],[Y,P,RX,RY]))
    assert.equal(aim,a[4],'Scope in seat '+c.id+' at '+tick)
    if(c.id){
      body=Math.max(body,gap(xyz.slice(0,3),axis(Y+RX,0)))
      muzzle=Math.max(muzzle,gap(xyz.slice(3),axis(Y+RX,Math.min(1.54,Math.max(-1.54,P+RY)))))
    }
  }
  const result={seat:c.id,target:c.hz,fps:c.actual,frames:c.frames.length,ads:c.ads,scope:c.scope,moving:c.moving,
    firstFire:c.firstFire,firstDraw:c.firstDraw,maxShotDraw:c.maxShotDraw,maxGap:c.maxGap,
    flash:c.flash,shots:c.shots.length,input:c.peak*180/Math.PI,axis:degrees(c.axis),
    body:degrees(body),muzzle:degrees(muzzle),sync:sync*180/Math.PI}
  assert.ok(Math.max(sync,body,muzzle,c.peak,c.axis)<1e-7,JSON.stringify(result))
  return result
}

async function main(){
  const full=process.argv.includes('--full'),quick=process.argv.includes('--quick')
  const rates=[30,60,75,90,120,144,165,240],results=[]
  const hooks='window.currentSeat=()=>myId;window.readyLife=()=>state?.players[0]?.life;window.testView='+sample.toString()
  try{
    await roomHarness(import.meta.url,hooks,full,async({command,seats,all,errors})=>{
      for(let i=0;i<(quick||full?1:rates.length);i++)for(const gun of ['p90','scar']){
        const sensitivity=gun==='scar'?220:100
        const targets=full?[60,30,75,90,120,144,165,240,50,100]:[0,3,5].map(k=>rates[(i+k)%rates.length])
        const {life}=await command({gun})
        await all(p=>p.waitForFunction(n=>window.readyLife()===n,life))
        const start=Date.now()+(full?650:350)
        const views=await all((p,j)=>p.evaluate(c=>window.testView(c),{start,hz:targets[j],sensitivity}))
        const truth=await command({end:true})
        assert.deepEqual(views.map(v=>v.id),seats)
        assert.ok(truth.shots.length>3&&truth.shots.length<weapons[gun].clip)
        const end=truth.poses.at(-1)
        assert.ok(gap(end.slice(0,2),views[0].expected)<1e-7,'Final input did not reach the room')
        if(gun==='scar')assert.ok(views[0].scope>0)
        const rows=views.map(c=>check(c,truth))
        results.push({gun,sensitivity,rows})
        console.log(gun,targets,'shots',truth.shots.length,'frames',rows.map(v=>v.frames),
          'max angle error',Math.max(...rows.flatMap(r=>[r.input,r.axis,r.body,r.muzzle,r.sync])))
        assert.deepEqual(errors,[])
      }
    })
  }finally{
    await writeFile('.qa/lan-look'+(full?'-full':'')+(quick?'-quick':'')+'.json',JSON.stringify(results,null,2))
  }
}
