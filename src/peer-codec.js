import {encode,decode} from '@msgpack/msgpack'

// The ordered RTCDataChannel supplies delivery and ordering. Fragment
// independently of SCTP limits, with one byte for kind and continuation.
export const FULL=1,DELTA=2,CONTROL=3,PING=4,RESYNC=5
const more=128,chunk=12000,limit=1024*1024
const unpackOptions={maxArrayLength:65536,maxMapLength:4096,maxStrLength:limit,maxBinLength:0,maxExtLength:0}
const isObject=v=>v!==null&&typeof v==='object'
const error=()=>{throw Error('无效的对战数据')}

// The base is a plain, immutable snapshot. A delta lists changed field
// indices and values. Replace containers whose shape (including key order)
// changed. Numeric values retain their original precision.
function diff(prev,next){
  if(prev===next)return undefined
  if(!isObject(next))return next
  const array=Array.isArray(next)
  if(!isObject(prev)||array!==Array.isArray(prev))return [-1,next]
  const keys=array?null:Object.keys(next),before=array?null:Object.keys(prev)
  const n=array?next.length:keys.length
  if(n!==(array?prev.length:before.length))return [-1,next]
  let changes
  for(let i=0;i<n;i++){
    const key=array?i:keys[i]
    if(!array&&key!==before[i])return [-1,next]
    const change=diff(prev[key],next[key])
    if(change!==undefined)(changes??=[]).push(i,change)
  }
  return changes
}
function apply(prev,patch,depth=0){
  if(!isObject(patch))return patch
  if(depth>48||!Array.isArray(patch)||!patch.length||patch.length%2)return error()
  if(patch[0]===-1&&patch.length===2)return patch[1]
  if(!isObject(prev))return error()
  const array=Array.isArray(prev),keys=array?null:Object.keys(prev)
  const out=array?prev.slice():{...prev}
  for(let i=0;i<patch.length;i+=2){
    const index=patch[i]
    if(!Number.isSafeInteger(index)||index<0||index>=(array?prev.length:keys.length)||i&&index<=patch[i-2])return error()
    const key=array?index:keys[index]
    if(key==='__proto__')return error()
    out[key]=apply(prev[key],patch[i+1],depth+1)
  }
  return out
}
function pack(kind,value){
  const data=encode(value,{ignoreUndefined:true,maxDepth:64})
  if(data.byteLength>limit)return error()
  const parts=[]
  for(let i=0;i<data.length;i+=chunk){
    const slice=data.subarray(i,i+chunk)
    const packet=new Uint8Array(1+slice.length)
    packet[0]=kind|(i+slice.length<data.length?more:0)
    packet.set(slice,1)
    parts.push(packet)
  }
  return parts
}

// Cache only the current broadcast. Each peer keeps its own last sent
// base, so congestion on one path cannot corrupt another player's delta.
function follows(previous,next){
  const gap=next?.frame-previous.frame
  return gap===1||gap>1&&gap<=15&&!!previous.intermission&&!!next.intermission&&
    previous.round===next.round&&next.tick-previous.tick===gap*2
}
export class FrameEncoder{
  packets(link,value){
    if(value==='.')return [Uint8Array.of(PING)]
    if(typeof value!=='string')return pack(CONTROL,value)
    if(value!==this.raw){
      const frame=JSON.parse(value)
      if(!frame.handover||!frame.players)return pack(CONTROL,frame)
      this.raw=value
      this.frame=frame
      this.full=this.delta=this.previous=null
    }
    const frame=this.frame,prev=link.sent
    const incremental=prev&&follows(prev,frame)&&frame.round===prev.round&&
      frame.mapId===prev.mapId&&!frame.finished&&!frame.handover.books
    let parts
    if(incremental){
      if(prev!==this.previous){
        this.delta=pack(DELTA,[prev.frame,diff(prev,frame)])
        this.previous=prev
      }
      parts=this.delta
    }else parts=this.full??=pack(FULL,frame)
    link.sent=frame
    return parts
  }
}

export class FrameDecoder{
  fragments=[]
  size=0
  receive(buffer){
    if(!(buffer instanceof ArrayBuffer||buffer instanceof Uint8Array))return error()
    const part=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer)
    if(!part.length||part.length>chunk+1)return error()
    const kind=part[0]&127
    if(this.size&&kind!==this.kind)return error()
    if(kind===PING||kind===RESYNC){
      if(part[0]!==kind||part.length!==1)return error()
      return {kind}
    }
    if(kind<FULL||kind>CONTROL||part.length===1)return error()
    this.kind=kind
    this.size+=part.length-1
    if(this.size>limit||this.fragments.length>Math.ceil(limit/chunk))return error()
    if(part[0]&more){
      if(part.length!==chunk+1)return error()
      this.fragments.push(part.subarray(1))
      return
    }
    let bytes=part.subarray(1)
    if(this.fragments.length){
      bytes=new Uint8Array(this.size)
      let i=0
      for(const fragment of this.fragments){bytes.set(fragment,i);i+=fragment.length}
      bytes.set(part.subarray(1),i)
      this.fragments.length=0
    }
    this.size=0
    let value=decode(bytes,unpackOptions)
    if(kind===CONTROL){
      if(!isObject(value)||typeof value.type!=='string')return error()
      return {kind,value}
    }
    if(kind===DELTA){
      if(!Array.isArray(value)||value.length!==2)return error()
      if(!this.base||value[0]!==this.base.frame){
        this.base=null
        if(this.waiting)return
        this.waiting=true
        return {needFull:true}
      }
      value=apply(this.base,value[1])
      if(!follows(this.base,value))return error()
    }
    if(!Number.isSafeInteger(value?.frame)||!Array.isArray(value.players)||!value.handover)return error()
    this.base=value
    this.waiting=false
    // RoomLink enriches handovers and the renderer mutates its own view.
    // Neither must change the immutable base for the next delta.
    return {kind,value:structuredClone(value)}
  }
}
