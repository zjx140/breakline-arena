// Movement is relative to the pointer-lock target, not to a frame. Apply
// ordinary reports immediately. Only a large, isolated discontinuity needs
// a second sample in the same direction before it can turn the camera.
const LARGE=96,NEIGHBOR_MS=45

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
  reset(){
    this.previous=this.pending=this.drag=this.packet=null
  }
  sample(x,y,time){
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(time))return
    const size=Math.hypot(x,y)
    if(!size||!Number.isFinite(size))return
    const current={x,y,size,time}
    if(continuous(this.pending,current)){
      this.apply(this.pending.x,this.pending.y)
    }else if(size>LARGE&&!continuous(this.previous,current)){
      this.pending=current
      return
    }
    this.pending=null
    this.apply(x,y)
    this.previous=current
  }
  // Some browsers combine many small reports into a single mousemove.
  // Keep its real samples for fast turns, but never apply both streams.
  collect(e){
    this.packet=null
    if(e.pointerType!=='mouse'||!e.getCoalescedEvents)return
    const samples=e.getCoalescedEvents()
    if(samples.length>1)this.packet={time:e.timeStamp,samples}
  }
  lockedMove(e){
    const packet=this.packet
    this.packet=null
    if(packet&&packet.time===e.timeStamp){
      let dx=0,dy=0
      for(const s of packet.samples){dx+=s.movementX;dy+=s.movementY}
      if(dx===e.movementX&&dy===e.movementY){
        for(const s of packet.samples)this.sample(s.movementX,s.movementY,s.timeStamp)
        return
      }
    }
    this.sample(e.movementX,e.movementY,e.timeStamp)
  }
  beginDrag(e){
    this.reset()
    this.drag={x:e.clientX,y:e.clientY}
  }
  dragMove(e){
    if(!this.drag)return
    if(!(e.buttons&3)){this.reset();return}
    const {x,y}=this.drag
    this.drag={x:e.clientX,y:e.clientY}
    this.sample(e.clientX-x,e.clientY-y,e.timeStamp)
  }
}
