// Check individual reports before allowing neighbours to confirm a flick.
// A pair of screen-sized cursor jumps must never confirm each other.
const LARGE=96,MAX_REPORT=256,NEIGHBOR_MS=45
const JUMP=64,REPEAT_TOLERANCE=1.5,RECOVERY=24
// Bound bursts of smaller reports by input time, independent of render FPS.
// Excess movement is discarded immediately, never replayed on later frames.
const BURST=768,PIXELS_PER_MS=24

function continuous(a,b){
  if(!a||b.time<a.time||b.time-a.time>NEIGHBOR_MS)return false
  return Math.max(a.size,b.size)<=Math.min(a.size,b.size)*2.75&&
    a.x*b.x+a.y*b.y>.62*a.size*b.size
}

export class MouseLook {
  constructor(apply){
    this.apply=apply
    this.reset()
  }
  reset(since=-Infinity){
    this.previous=this.pending=this.drag=this.packet=null
    this.time=since
    this.travel=0
    this.overloaded=false
  }
  discardBurst(time){
    this.previous=this.pending=null
    this.time=time
    this.travel=0
    this.overloaded=true
  }
  sample(x,y,time){
    if(!Number.isFinite(time)||time<this.time)return
    const elapsed=time-this.time
    this.time=time
    this.travel=Math.max(0,this.travel-elapsed*PIXELS_PER_MS)
    const size=Number.isFinite(x)&&Number.isFinite(y)?Math.hypot(x,y):Infinity
    if(!size||size>MAX_REPORT){
      this.previous=this.pending=null
      return
    }
    if(this.overloaded){
      if(elapsed<NEIGHBOR_MS&&size>RECOVERY)return
      this.overloaded=false
    }
    const current={x,y,size,time}
    const pending=this.pending
    this.pending=null
    // A repeating cursor warp is not independent evidence of acceleration.
    // This check only applies to a discontinuity, not to an established turn.
    if(pending&&elapsed<=NEIGHBOR_MS&&Math.hypot(pending.x-x,pending.y-y)<=REPEAT_TOLERANCE){
      current.repeated=true
      this.pending=current
      return
    }
    const confirmed=!pending?.repeated&&continuous(pending,current)
    const abrupt=size>=JUMP&&this.previous&&size>6*this.previous.size&&elapsed<=NEIGHBOR_MS
    if(!confirmed&&(size>=LARGE||abrupt)&&!continuous(this.previous,current)){
      this.pending=current
      return
    }
    const distance=size+(confirmed?pending.size:0)
    if(this.travel+distance>BURST)return this.discardBurst(time)
    this.travel+=distance
    if(confirmed)this.apply(pending.x,pending.y)
    this.apply(x,y)
    this.previous=current
  }
  // Some browsers combine many small reports into a single mousemove.
  // Keep its real samples for fast turns, but never apply both streams.
  collect(e){
    this.packet=null
    if(e.pointerType!=='mouse'||e.timeStamp<this.time||typeof e.getCoalescedEvents!=='function')return
    const samples=e.getCoalescedEvents()
    if(samples?.length>1)this.packet={time:e.timeStamp,samples}
  }
  lockedMove(e){
    const packet=this.packet
    this.packet=null
    if(e.timeStamp<this.time)return
    if(packet&&Math.abs(packet.time-e.timeStamp)<=1){
      let dx=0,dy=0,distance=0
      for(const s of packet.samples){
        dx+=s.movementX;dy+=s.movementY
        const size=Math.hypot(s.movementX,s.movementY)
        if(size<=MAX_REPORT&&s.timeStamp>=this.time)distance+=size
      }
      if(dx===e.movementX&&dy===e.movementY){
        // Reject an impossible batch before even its first part can move
        // the camera. Exclude hard outliers to preserve good neighbours.
        const span=Math.max(0,packet.time-packet.samples[0].timeStamp)
        if(distance>BURST+span*PIXELS_PER_MS)return this.discardBurst(e.timeStamp)
        for(const s of packet.samples)this.sample(s.movementX,s.movementY,s.timeStamp)
        return
      }
    }
    this.sample(e.movementX,e.movementY,e.timeStamp)
  }
  beginDrag(e){
    this.reset(e.timeStamp)
    this.drag={x:e.clientX,y:e.clientY}
  }
  dragMove(e){
    if(!this.drag||e.timeStamp<this.time)return
    if(!(e.buttons&3)){this.reset(e.timeStamp);return}
    if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return
    const {x,y}=this.drag
    this.drag={x:e.clientX,y:e.clientY}
    this.sample(e.clientX-x,e.clientY-y,e.timeStamp)
  }
}
