import {Match,MatchClock,STEP,inputFor} from '../src/match.js'
import {FLIGHT_SECONDS,flightPosition} from '../src/utility.js'

export const browserRates=[30,60,75,90,120,144,165,240]
export const testRates=[5,15,24,30,50,59.94,60,75,90,100,120,144,165,240,360]
export const trials=['flat','wall'].flatMap(scene=>['flash','smoke'].flatMap(kind=>
  ['near','mid','far'].map(mode=>({scene,kind,mode,slot:kind==='flash'?5:4,
    ...(scene==='flat'?{x:8.4,z:7,yaw:0,pitch:0}:{x:2.25,z:4.2,yaw:-.21,pitch:.02})}))))
export const key=t=>[t.scene,t.kind,t.mode].join('-')
export const point=p=>({x:p.x,y:p.y,z:p.z})
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)
export function prepare(m,p,trial){
  const {x,z,slot,yaw,pitch}=trial
  m.time=300
  m.projectiles=[];m.explosions=[];m.clouds=[];m.inputs={};m.events=[]
  Object.assign(p,{x,y:trial.y??0,z,yaw,pitch,slot,life:p.life+1,vy:0,grounded:true,shield:0,blind:0,
    press:0,held:false,aim:false,moving:0,swap:0,cooldown:0,queuedThrow:false,recoilX:0,recoilY:0})
  p.ammo[4]=p.ammo[5]=0
  p.ammo[slot]=1
}

// Capture the actual simulation before the client drains its events.
// Include exact contact vertices between the ordinary 60 Hz positions.
export function record(m,trace){
  if(trace.end)return
  for(const e of m.events){
    if(e.tick!==m.tickNumber)continue
    if(e.type==='throw'){
      if(trace.start)throw Error('Duplicate launch')
      trace.start=e.tick
      trace.mode=e.mode
      trace.kind=e.weapon
    }
    if(e.type==='bounce'){
      const hit={age:e.age,...point(e),surface:e.surface,nx:e.nx,ny:e.ny,nz:e.nz}
      trace.hits.push(hit)
      trace.path.push(hit)
    }
    if(e.type==='effect'){
      const burst=m.explosions.find(b=>b.id===e.projectile)
      trace.end={age:burst.endAge,rolling:burst.endRolling,...point(e)}
      trace.elapsed=(m.tickNumber-trace.start)*STEP
      trace.path.push(trace.end)
    }
  }
  const ball=m.projectiles[0]
  if(ball)trace.path.push({age:ball.age,rolling:!!ball.rolling,...point(ball)})
}
export const emptyTrace=()=>({path:[],hits:[]})
export function release(m,p,trial){
  const {yaw,pitch,mode,slot}=trial
  m.inputs[p.id]=inputFor(p,{slot,yaw,pitch,press:1,toss:{slot,mode,yaw,pitch}})
}
export function simulate(trial,hz,offset=0){
  const m=new Match(1,trial.map),p=m.join({}),clock=new MatchClock(),trace=emptyTrace()
  m.players=[p]
  prepare(m,p,trial)
  release(m,p,trial)
  for(let i=0;!trace.end&&i<1500;i++){
    const dt=hz?1/hz:[.033,.004,.15,.011,.083,.26,.014,.009][i%8]
    const steps=clock.advance(i===0?dt*(1-offset):dt)
    for(let k=0;k<steps;k++){
      m.tick()
      record(m,trace)
      m.events=[]
    }
  }
  if(!trace.end||p.ammo[trial.slot])throw Error('Missing throw '+key(trial))
  return trace
}
export function metrics(t){
  const a=t.path[0],b=t.end
  return {range:Math.hypot(a.x-b.x,a.z-b.z),length:t.path.reduce((s,p,i)=>i?s+distance(t.path[i-1],p):s,0)}
}
export function compare(trial,base,actual){
  const error=msg=>{throw Error(key(trial)+' '+msg)}
  if(!actual.end||trial.kind!==actual.kind||trial.mode!==actual.mode)error('wrong throw')
  if(actual.hits.length!==base.hits.length||actual.path.length!==base.path.length)error('trajectory sample count')
  if(Math.abs(actual.end.age-FLIGHT_SECONDS[trial.kind])>1e-9||actual.elapsed!==base.elapsed)error('fuse time')
  let path=0,bounce=0,age=0,render=0
  for(let i=0;i<base.path.length;i++){
    path=Math.max(path,distance(actual.path[i],base.path[i]))
    age=Math.max(age,Math.abs(actual.path[i].age-base.path[i].age))
  }
  for(let i=0;i<base.hits.length;i++){
    const a=actual.hits[i],b=base.hits[i]
    if(a.surface!==b.surface||Math.hypot(a.nx-b.nx,a.ny-b.ny,a.nz-b.nz)>1e-7)error('contact normal or surface')
    bounce=Math.max(bounce,distance(a,b))
  }
  for(const sample of actual.rendered??[]){
    render=Math.max(render,distance(sample,flightPosition(base.path,sample.age)))
  }
  const a=metrics(actual),b=metrics(base)
  const diff={path,bounce,age,render,range:Math.abs(a.range-b.range),length:Math.abs(a.length-b.length),
    burst:distance(base.end,actual.end),preview:actual.preview?distance(base.end,actual.preview):0}
  for(const [k,v] of Object.entries(diff))if(!(v<1e-7))error(k+' drift '+v)
  return diff
}
