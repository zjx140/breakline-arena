import {STEP} from './match.js'

// A normal peer receives one shared serialized frame. A congested one
// catches up with the latest complete state and its missed events, never a
// queue of obsolete positions. Keep only one bounded history per room.
const HISTORY_TICKS=Math.ceil(3.2/STEP)
const MAX_EVENTS=1024
// Limit reliable-channel backlog to a few world snapshots. Large queues
// preserve old positions at the expense of timely landings and respawns.
export const BACKLOG_BYTES=48*1024

export class RoomFeed{
  frame=0
  history=[]
  // During equipment selection only the visible clock and roster change.
  // Advance the logical frame counter even when there is nothing to send:
  // handover verification still expects two simulation ticks per frame.
  skipUnchangedBreak(sim){
    const prev=this.state
    if(!sim.intermission||!prev?.intermission||sim.round!==prev.round||sim.finished||
      sim.breakIntro||prev.breakIntro||sim.events.length||sim.tickNumber<=prev.tick||
      Math.ceil(sim.breakSeconds-1e-8)!==Math.ceil(prev.breakSeconds-1e-8)||
      sim.readyIds.length!==prev.readyIds.length||sim.readyIds.some((id,i)=>id!==prev.readyIds[i])||
      this.frame+1-prev.frame>=15)return false
    this.frame++
    return true
  }
  subscribe(sim){
    return {after:sim.eventSeq,frame:0,round:sim.round}
  }
  capture(sim){
    const state=sim.snapshot()
    this.previousFrame=this.state?.frame
    const prior=this.state?.tick??state.tick
    this.span=state.tick-prior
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
      (e.type==='shot'&&e.weapon==='orb')||(e.type==='hit'&&e.kill))||
      state.players.some(p=>p.spawnTick>prior&&p.life>1)
    this.payload=null
    this.lastEvent=sim.eventSeq
  }
  packet(peer,bufferedAmount){
    const s=this.state
    const boundary=s.finished||peer.round!==s.round||peer.between!==!!s.intermission
    // Reserve limited headroom for life changes and short-lived effects. A stalled socket
    // must not build an unlimited queue or slow down other connections.
    const limit=this.transition?BACKLOG_BYTES*2:BACKLOG_BYTES
    if(bufferedAmount>=limit&&!boundary)return null
    let result
    if(!peer.frame||peer.frame!==this.previousFrame){
      // Before joining, only still-visible tracers and marks matter. Old
      // sounds, hits and notifications must never play for a new occupant.
      const events=this.history.filter(e=>e.seq>peer.after)
      const traces=peer.frame?[]:this.history.filter(e=>e.seq<=peer.after&&e.type==='shot'&&e.paths)
      result=JSON.stringify({...s,events,traces})
    }else{
      if(!this.payload){
        // Ordered peers with consecutive broadcasts need only the one
        // intermediate step. Keep the full history for catch-up above.
        const current=s.lifts&&this.span===2?{...s,
          motionSamples:s.motionSamples?.map(samples=>samples?.slice(0,1)),
          liftSamples:s.liftSamples?.slice(0,1)}:s
        this.payload=JSON.stringify(current)
      }
      result=this.payload
    }
    peer.frame=s.frame
    peer.after=this.lastEvent
    peer.round=s.round
    peer.between=!!s.intermission
    return result
  }
}
