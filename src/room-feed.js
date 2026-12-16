import {STEP} from './match.js'

// A normal peer receives one shared serialized frame. A congested one
// catches up with the latest complete state and its missed events, never a
// queue of obsolete positions. Keep only one bounded history per room.
const HISTORY_TICKS=Math.ceil(3.2/STEP)
const MAX_EVENTS=1024
export const BACKLOG_BYTES=200000

export class RoomFeed{
  frame=0
  history=[]
  subscribe(sim){
    return {after:sim.eventSeq,frame:0,round:sim.round}
  }
  capture(sim){
    const state=sim.snapshot()
    state.frame=++this.frame
    if(state.round!==this.round){
      this.round=state.round
      this.history.length=0
    }
    this.history.push(...state.events)
    let trim=Math.max(0,this.history.length-MAX_EVENTS)
    while(trim<this.history.length&&this.history[trim].tick<state.tick-HISTORY_TICKS)trim++
    if(trim)this.history.splice(0,trim)
    this.state=state
    this.transition=state.events.some(e=>e.type==='throw'||e.type==='effect'||e.type==='streak'||
      (e.type==='shot'&&e.weapon==='orb'))
    this.payload=null
    this.lastEvent=sim.eventSeq
  }
  packet(peer,bufferedAmount){
    const s=this.state
    const boundary=s.finished||peer.round!==s.round||peer.between!==!!s.intermission
    // Reserve limited headroom for short-lived effects. A stalled socket
    // must not build an unlimited queue or slow down other connections.
    const limit=this.transition?BACKLOG_BYTES*2:BACKLOG_BYTES
    if(bufferedAmount>=limit&&!boundary)return null
    let result
    if(!peer.frame||peer.frame!==s.frame-1){
      // Before joining, only still-visible tracers and marks matter. Old
      // sounds, hits and notifications must never play for a new occupant.
      const events=this.history.filter(e=>e.seq>peer.after)
      const traces=peer.frame?[]:this.history.filter(e=>e.seq<=peer.after&&e.type==='shot'&&e.paths)
      result=JSON.stringify({...s,events,traces})
    }else{
      result=this.payload??=JSON.stringify(s)
    }
    peer.frame=s.frame
    peer.after=this.lastEvent
    peer.round=s.round
    peer.between=!!s.intermission
    return result
  }
}
