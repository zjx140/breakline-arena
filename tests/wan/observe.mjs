// Install before any game code. Count data channel traffic and query
// negotiated pair types, never record addresses, tokens or player inputs.
export function observeChannels(testNat=false){
  const pcs=[]
  const channels=new Set()
  window.openChannelCount=()=>channels.size
  const count=window.directStats={bytes:0,keyframes:0,deltas:0,controls:0,resync:0,text:0,channels:0,stun:0,turn:0}
  count.early=0
  count.videoFrames=0
  const stamp=()=>performance.timeOrigin+performance.now()
  // Capture the first transition, even if the test driver is still
  // waiting for connections and would otherwise miss an early start.
  window.addEventListener('DOMContentLoaded',()=>{
    const game=document.getElementById('game')
    if(!game)return
    const loading=document.getElementById('battleLoading')
    const film=document.getElementById('battleFilm')
    if(film){
      const videoFrame=()=>{
        if(!loading.hidden)count.videoFrames++
        if(!count.entry)film.requestVideoFrameCallback(videoFrame)
      }
      film.requestVideoFrameCallback?.(videoFrame)
    }
    if(loading)new MutationObserver(()=>{
      if(!loading.hidden&&!count.loadingAt)count.loadingAt=stamp()
    }).observe(loading,{attributes:true,attributeFilter:['hidden']})
    new MutationObserver(()=>{
      if(game.hidden||count.entry)return
      count.entryAt=stamp()
      requestAnimationFrame(t=>{
        count.frameAt=performance.timeOrigin+t
        count.drawnAt=stamp()
      })
      const progress=document.getElementById('meshProgress')
      count.entry={links:channels.size,done:progress?.value,total:progress?.max}
    }).observe(game,{attributes:true,attributeFilter:['hidden']})
  })
  const open=RTCPeerConnection.prototype.createDataChannel
  RTCPeerConnection.prototype.createDataChannel=function(...args){
    if(!count.entry&&document.getElementById('battleLoading')?.hidden)count.early++
    // For the private NAT lab only, use the binding service on its own
    // simulated WAN. ICE checks, candidates, DTLS and SCTP are all real.
    if(testNat===true||testNat==='full')this.setConfiguration({iceServers:[
      {urls:testNat==='full'?'stun:198.51.100.53:3478':'stun:192.0.2.53:3478'}]})
    const dc=open.apply(this,args)
    pcs.push(this)
    for(const server of this.getConfiguration().iceServers)
      for(const url of [server.urls].flat())/^stun:/.test(url)?count.stun++:count.turn++
    dc.addEventListener('open',()=>{count.channels++;channels.add(dc)})
    dc.addEventListener('close',()=>channels.delete(dc))
    const send=dc.send.bind(dc)
    dc.send=data=>{
      if(typeof data==='string')count.text++
      else if(new Uint8Array(data.buffer??data,data.byteOffset??0,1)[0]===5)count.resync++
      send(data)
    }
    dc.addEventListener('message',e=>{
      if(!(e.data instanceof ArrayBuffer)){count.text++;return}
      count.bytes+=e.data.byteLength
      const kind=new Uint8Array(e.data,0,1)[0]
      if(kind===1){
        count.keyframes++
        if(window.skipDeltaAfterFull){
          window.skipDeltaAfterFull=false
          window.skipDelta=true
        }
      }
      if(kind===2){
        count.deltas++
        if(window.skipDelta){
          window.skipDelta=false
          count.dropped=(count.dropped??0)+1
          e.stopImmediatePropagation()
        }
      }
      if(kind===3)count.controls++
    })
    return dc
  }
  window.directPairs=async()=>Promise.all(pcs.filter(pc=>pc.connectionState==='connected').map(async pc=>{
    const stats=await pc.getStats()
    const transport=[...stats.values()].find(s=>s.type==='transport'&&s.selectedCandidatePairId)
    const pair=stats.get(transport?.selectedCandidatePairId)
    const local=stats.get(pair?.localCandidateId),remote=stats.get(pair?.remoteCandidateId)
    return {local:local?.candidateType,remote:remote?.candidateType,protocol:local?.protocol}
  }))
}
