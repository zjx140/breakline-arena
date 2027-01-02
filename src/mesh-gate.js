import {ROOM_SIZE} from './rules.js'

// The same random route key identifies the two ends of one RTC channel.
// Only matching, current, independently received rows confirm a pair.
// Rows travel to the referee by RTC and are never stored at the center.
const validKey=k=>typeof k==='string'&&/^[0-9a-f]{32}$/.test(k)
const rowLifetime=3500

export function sameRoster(ids,roster){
  return Array.isArray(ids)&&ids.length>0&&ids.length<=ROOM_SIZE&&
    ids.length===roster.size&&new Set(ids).size===ids.length&&ids.every(id=>roster.has(id))
}

export function pairCount(size){return size*(size-1)/2}

export function validGate(gate,id){
  const ids=gate?.ids
  return Array.isArray(ids)&&ids.length>0&&ids.length<=ROOM_SIZE&&ids.includes(id)&&
    new Set(ids).size===ids.length&&ids.every(v=>typeof v==='string'&&v.length<=32)&&
    validKey(gate.round)&&Array.isArray(gate.counts)&&gate.counts.length===ids.length&&
    gate.counts.every(v=>Number.isInteger(v)&&v>=0&&v<ids.length)&&
    gate.total===pairCount(ids.length)&&Number.isInteger(gate.done)&&gate.done>=0&&gate.done<=gate.total&&
    (!gate.ticket||gate.final&&gate.ready&&gate.done===gate.total&&validKey(gate.ticket))&&
    (gate.start===undefined||!!gate.ticket&&Number.isSafeInteger(gate.start?.serial)&&gate.start.serial>0&&
      typeof gate.start.committed==='boolean'&&typeof gate.start.confirmed==='boolean'&&
      (!gate.start.confirmed||gate.start.committed)&&Array.isArray(gate.start.targets)&&
      gate.start.targets.length===ids.length&&gate.start.targets.every(Number.isSafeInteger))
}

export class MeshGate{
  rows=new Map()
  constructor(ids,round,final=false){
    this.ids=ids
    this.round=round
    this.final=final
  }
  record(sender,round,paths,time,ticket){
    const i=this.ids.indexOf(sender)
    if(round!==this.round||i<0||!Array.isArray(paths)||paths.length!==this.ids.length||
      paths[i]!==null||!paths.every(k=>k===null||validKey(k)))return false
    const prior=this.rows.get(sender)
    if(this.ticket&&(!prior||time-prior.time>=rowLifetime||paths.some((key,i)=>key!==prior.paths[i])))
      this.ticket=null
    this.rows.set(sender,{paths,time,ticket:ticket===this.ticket?ticket:null})
    return true
  }
  acknowledged(owner){
    return !!this.ticket&&this.ids.every(id=>id===owner||this.rows.get(id)?.ticket===this.ticket)
  }
  progress(time){
    const {ids,round,final}=this
    const rows=ids.map(id=>{
      const row=this.rows.get(id)
      return row&&time-row.time<rowLifetime?row.paths:null
    })
    const counts=ids.map(()=>0)
    let done=0
    for(let i=0;i<ids.length;i++)for(let j=0;j<i;j++){
      if(!rows[i]?.[j]||rows[i][j]!==rows[j]?.[i])continue
      done++
      counts[i]++
      counts[j]++
    }
    return {ids,round,final,counts,done,total:pairCount(ids.length)}
  }
}
