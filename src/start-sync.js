// All timestamps here are performance.now() values in the sending browser's
// own clock. A wall clock or a packet arrival time is never the start signal.
const sampleLife=10000
export function clockSample(sent,received,replied,arrived){
  if(![sent,received,replied,arrived].every(Number.isFinite)||replied<received||arrived<sent)return
  const rtt=arrived-sent-(replied-received)
  if(rtt < -2||rtt>3500||replied-received>1000)return
  return {rtt:Math.max(0,rtt),offset:((received-sent)+(replied-arrived))/2,at:arrived}
}

export class StartSync{
  clocks=new Map()
  serial=0
  constructor(owner,ids,round){
    this.owner=owner
    this.ids=ids
    this.round=round
    for(const id of ids)if(id!==owner)this.clocks.set(id,{next:0,samples:[]})
  }
  probe(time,send){
    for(const [id,clock] of this.clocks){
      if(time<clock.next||clock.pending&&time-clock.pending.sent<3800)continue
      const seq=++this.serial
      const sent=send(id,{type:'syncPing',round:this.round,seq})
      if(!Number.isFinite(sent))continue
      clock.pending={sent,seq}
      clock.next=time+(clock.samples.length<5?140:1200)
    }
  }
  echo(id,m,time){
    const clock=this.clocks.get(id)
    if(!clock?.pending||m.round!==this.round||m.seq!==clock.pending.seq)return
    const sample=clockSample(clock.pending.sent,m.received,m.replied,time)
    clock.pending=null
    if(!sample)return
    clock.samples.push(sample)
    if(clock.samples.length>9)clock.samples.shift()
  }
  estimate(time){
    const offsets=new Map([[this.owner,0]])
    let worst=0
    for(const [id,clock] of this.clocks){
      const samples=clock.samples.filter(s=>time-s.at<sampleLife).sort((a,b)=>a.rtt-b.rtt)
      if(samples.length<3)return
      // Give an isolated stall two chances to be replaced before it can
      // inflate the countdown. Consistently slow paths keep their margin.
      if(samples.length<5&&samples[2].rtt>samples[0].rtt*2+120)return
      // Minimize scheduling jitter and discard a single outlier.
      const fast=samples.slice(0,3).sort((a,b)=>a.offset-b.offset)
      offsets.set(id,fast[1].offset)
      worst=Math.max(worst,...fast.map(s=>s.rtt))
    }
    return {offsets,worst}
  }
  confirm(id,round,ticket,serial,committed){
    const p=this.plan
    if(!p||round!==this.round||ticket!==p.ticket||serial!==p.serial||!this.clocks.has(id))return
    if(committed===true){
      if(p.committed&&p.receipts.has(id))p.armed.add(id)
    }else p.receipts.add(id)
  }
  cancel(){this.plan=null}
  lost(id){
    if(!this.clocks.has(id))return
    // A replacement browser may have a new performance.timeOrigin even
    // when it reclaims the same route before the roster changes.
    this.clocks.set(id,{next:0,samples:[]})
    this.cancel()
  }
  update(time,ticket){
    if(!ticket){this.cancel();return}
    let p=this.plan
    if(p?.ticket!==ticket)p=null
    if(p&&!p.confirmed&&p.at-time<(p.committed?p.margin/2:p.margin)){
      // A late proposal must never turn into an immediate start.
      p=null
    }
    if(!p){
      this.cancel()
      const sample=this.estimate(time)
      if(!sample)return
      const margin=Math.max(1000,Math.ceil(sample.worst*2+550))
      const at=time+Math.max(2500,margin*2+300)
      p=this.plan={ticket,serial:++this.serial,at,margin,committed:false,confirmed:false,
        receipts:new Set(),armed:new Set(),targets:this.ids.map(id=>Math.round(at+sample.offsets.get(id)))}
    }
    if(p.receipts.size===this.clocks.size)p.committed=true
    // Followers may set timers on commit, but cannot release until the
    // referee confirms that every participant actually armed this plan.
    if(p.committed&&p.armed.size===this.clocks.size)p.confirmed=true
    return {serial:p.serial,targets:p.targets,committed:p.committed,confirmed:p.confirmed}
  }
  ready(serial){
    const p=this.plan
    return p?.serial===serial&&p.confirmed
  }
}

// Long timers can be coalesced by the OS. Leave room for two short
// checks near the deadline, without a busy loop or a frame-rate dependency.
export function scheduleAt(target,callback){
  let timer
  function check(){
    const left=target-performance.now()
    if(left>0)timer=setTimeout(check,Math.max(1,Math.floor(left-(left>8?5:0))))
    else callback()
  }
  timer=setTimeout(check,Math.max(0,Math.floor(target-performance.now()-30)))
  return ()=>clearTimeout(timer)
}
