// Only the current referee ranks candidates. Peers submit a short,
// bounded summary; raw frame times and hardware details stay local.
const clamp=(x,limit=1)=>Math.max(0,Math.min(limit,x))
const mean=values=>values.reduce((a,b)=>a+b,0)/values.length
const period=1000,expiry=4500,observation=12000
const valid=(n,max)=>Number.isInteger(n)&&n>=0&&n<=max

export function validHealth(m){
  return m&&valid(m.power,100)&&valid(m.fps,240)&&valid(m.rtt,2000)&&
    valid(m.stability,100)&&valid(m.links,9)&&typeof m.visible==='boolean'
}
export function scoreHealth(m){
  // Diminishing returns beyond a smooth 120 fps. Missing links and
  // background tabs are handled separately, before comparing scores.
  return .25*m.power+20*clamp(m.fps/120)+25/(1+m.rtt/110)+.30*m.stability
}

// A short sliding window captures sustained frame rate and CPU cost of
// drawing the actual game. Probes include ordered-channel queueing delay.
export class PeerHealth{
  frames=[]
  links=new Map()
  serial=0
  next=0
  rendered(time,cost){
    this.frames.push([time,cost])
    if(this.frames.length>1600)this.frames.splice(0,400)
  }
  lost(id,time){
    const link=this.links.get(id)
    if(link){
      link.pending=null
      link.dropped=time
      link.samples.push(null)
    }
  }
  pong(id,seq,time){
    const l=this.links.get(id)
    if(!l?.pending||l.pending.seq!==seq)return
    l.samples.push(Math.round(clamp(time-l.pending.time,2000)))
    l.pending=null
  }
  measure(time,mesh,ids,cores,visible){
    if(time<this.next)return
    this.next=time+period
    for(const id of this.links.keys())if(!ids.includes(id))this.links.delete(id)
    const latency=[],variation=[]
    let sent=0,received=0,live=0,drops=0
    for(const id of ids){
      const l=this.links.get(id)??{samples:[],dropped:-Infinity}
      this.links.set(id,l)
      const open=mesh.has(id)
      if(l.pending||!open)l.samples.push(null)
      l.pending=null
      if(open){
        const seq=++this.serial
        if(mesh.send(id,{type:'probe',seq}))l.pending={time,seq}
        else l.samples.push(null)
      }
      if(l.samples.length>6)l.samples.splice(0,l.samples.length-6)
      const successes=l.samples.filter(n=>n!==null)
      sent+=l.samples.length
      received+=successes.length
      if(time-l.dropped<6000)drops++
      // One delayed probe affects the stability score, but a single
      // missed echo should not throw out an otherwise connected standby.
      if(open&&l.samples.slice(-2).some(n=>n!==null))live++
      if(successes.length){
        latency.push(mean(successes))
        if(successes.length>1)variation.push(mean(successes.slice(1).map((n,i)=>Math.abs(n-successes[i]))))
      }
    }
    const frames=this.frames=this.frames.filter(([at])=>at>=time-3000)
    if(!sent||frames.length<2||time-frames[0][0]<750)return
    const sorted=frames.map(f=>f[1]).sort((a,b)=>a-b)
    const p90=sorted[Math.floor(.9*sorted.length)]
    const power=Math.round(30*clamp((cores||4)/8)+70*clamp(1-p90/20))
    const jitter=variation.length?mean(variation):0
    const stability=Math.round(100*clamp(received/sent-.35*clamp(jitter/100)-.25*clamp(drops/2)))
    return {power,fps:Math.round(clamp((frames.length-1)*1000/(time-frames[0][0]),240)),
      rtt:latency.length?Math.round(mean(latency)):2000,stability,links:live,visible}
  }
}

export function validPlan(plan,frame=Number.MAX_SAFE_INTEGER,members){
  return !!plan&&Number.isSafeInteger(plan.version)&&plan.version>0&&plan.version<=frame&&Array.isArray(plan.ids)&&
    plan.ids.length<=2&&new Set(plan.ids).size===plan.ids.length&&plan.ids.every(k=>
      typeof k==='string'&&k.length>0&&k.length<=32&&(!members||members.some(m=>m[0]===k&&!m[2])))
}

export function priorities(members,plan){
  const active=members.filter(m=>!m[2]).map(m=>m[0])
  const first=validPlan(plan)?plan.ids.filter(k=>active.includes(k)):[]
  return [...first,...active.filter(k=>!first.includes(k))]
}

export class BackupPlan{
  reports=new Map()
  recovering=new Map()
  next=0
  interrupted(id,time){
    // This observation is made by other browsers. A disconnect clears
    // the returning player's own samples, including its loss history.
    this.reports.delete(id)
    for(const [key,until] of this.recovering)if(until<=time)this.recovering.delete(key)
    this.recovering.set(id,time+observation)
    this.next=0
  }
  update(id,m,time){
    if(!validHealth(m))return
    const previous=this.reports.get(id)
    if(previous&&time-previous.time<400)return
    const score=scoreHealth(m)
    const smooth=previous&&time-previous.time<expiry ? .6*previous.score+.4*score : score
    this.reports.set(id,{time,score:smooth,links:m.links,visible:m.visible,fps:m.fps,
      power:m.power,rtt:m.rtt,stability:m.stability})
  }
  choose(time,frame,ids){
    if(this.plan&&time<this.next&&this.ids.length===ids.length&&this.ids.every((id,i)=>id===ids[i]))return this.plan
    this.next=time+2000
    this.ids=ids
    for(const id of this.reports.keys())if(!ids.includes(id))this.reports.delete(id)
    const incumbents=this.plan?.ids.filter(id=>ids.includes(id))??[]
    const candidates=ids.map((id,i)=>{
      const report=this.reports.get(id)
      const fresh=report&&time-report.time<expiry
      const current=incumbents.indexOf(id)
      // Prefer peers with direct contact to the whole room. A four-point
      // margin protects each incumbent from small changes in load.
      // Everyone's last measurement can expire during a long handover.
      // Do not promote the reconnecting peers over the survivors simply
      // because their measurements are missing. Keep them as fallbacks.
      const returning=this.recovering.get(id)>time
      const stalled=report&&(!report.visible||!report.fps||time-report.time>=observation)
      const tier=stalled?0:returning?1:!fresh?2:report.links>=ids.length?4:3
      return {id,i,tier,score:fresh?report.score:0,current}
    })
    const order=[]
    while(candidates.length&&order.length<2){
      const adjusted=c=>c.score+(c.current===order.length?4:0)
      candidates.sort((a,b)=>b.tier-a.tier||adjusted(b)-adjusted(a)||a.i-b.i)
      order.push(candidates.shift().id)
    }
    if(!this.plan||order.length!==this.plan.ids.length||order.some((id,i)=>id!==this.plan.ids[i]))
      this.plan={version:frame,ids:order}
    return this.plan
  }
}
