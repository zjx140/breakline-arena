import {FrameEncoder,FrameDecoder,RESYNC} from './peer-codec.js'
import {protocol,stunUrl,directDescription,directCandidate} from './direct.js'
import {api} from './account-client.js'

// The center negotiates connections only. All combat traffic travels
// exclusively over ordered, binary WebRTC data channels.
export function randomId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}
const time=()=>performance.now()
export class PeerMesh{
  encoder=new FrameEncoder()
  bytes={up:0,down:0}
  links=new Map()
  roster=new Set()
  instance=randomId()
  constructor(config,events){
    this.config=config
    this.events=events
  }
  start(){
    if(typeof RTCPeerConnection!=='function')return this.events.error('浏览器不支持 WebRTC，请换用新版 Chrome 或 Edge')
    this.watch=setInterval(()=>this.check(),500)
    this.connect()
  }
  connect(renew=false){
    if(this.closed||this.suspended||this.parked||this.next||this.ws&&!renew)return
    clearTimeout(this.retry)
    clearTimeout(this.renew)
    let ws
    try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/signal')}
    catch{return this.events.error('无法连接房间服务')}
    // Open the successor before the function's duration limit. Keep using
    // the original socket until the shared directory confirms replacement.
    if(renew&&this.ws?.readyState===1){
      this.next=ws
      this.guard=setTimeout(()=>{if(this.next===ws)ws.close()},12000)
    }else this.ws=ws
    ws.onopen=()=>{
      if(this.ws!==ws&&this.next!==ws)return
      const {room,playerKey,returning}=this.config
      const {account,primary,secondary,armorTier,mods}=this.config
      const {mapId,roundCount,difficulty,bonusRule}=this.rules??this.config
      const {listed,intent,listing,friend}=this.config
      const identity=account?{account,listed,intent,listing,friend,kit:{primary,secondary,armorTier,mods}}:
        {key:playerKey,nickname:this.config.name}
      ws.send(JSON.stringify({type:'hello',room,...identity,protocol,rules:{mapId,roundCount,difficulty,bonusRule},
        instance:this.instance,game:this.game,returning,watch:true,...this.events.role()}))
    }
    ws.onmessage=e=>{
      if(this.ws!==ws&&this.next!==ws)return
      const m=JSON.parse(e.data)
      if(m.type==='welcome'){
        if(this.id&&(this.id!==m.id||this.game!==m.game))return this.events.error('房间已经更换')
        if(this.next===ws){
          const old=this.ws
          clearTimeout(this.guard)
          this.next=null
          this.ws=ws
          old?.close()
        }
        if(m.renewAfter)this.renew=setTimeout(()=>this.connect(true),m.renewAfter)
        this.parkAfter=m.parkAfter
        this.pendingLaunch=null
        this.inGame=!!m.live
        this.stableSince=0
        this.id=m.id
        this.game=m.game
        if(this.config.account&&m.protocol!==protocol)return this.events.error('联机版本不一致，请刷新游戏')
        try{
          const url=stunUrl(m.stun)
          this.iceServers=url?[{urls:url}]:[]
        }catch{return this.events.error('直连地址配置有误')}
        this.events.welcome(m)
      }else if(m.type==='parked'){
        // Only the signaling socket goes away. Keep the direct channels
        // and the simulation alive, including when there are empty seats.
        this.ws=null
        this.cancelRenewal()
        this.notified=null
        this.parked={lease:m.lease,interval:m.interval,epoch:m.epoch}
        if(m.epoch!==this.epoch||!this.stable())return this.wake()
        // The socket can retire while a manual launch is in flight.
        // Confirm the idempotent transition using the new seat lease.
        if(this.pendingLaunch)this.launch(this.pendingLaunch.term,this.pendingLaunch.ids)
        this.keepSeat(time()+(m.delay??m.interval))
      }else if(m.type==='peers'){
        const opening=m.started&&!this.started
        this.started=!!m.started
        this.inGame=!!m.live
        if(m.started||m.leader!==this.id)this.pendingLaunch=null
        if(m.epoch!==this.epoch){
          this.notifySleeping()
          this.epoch=m.epoch
          this.stableSince=0
        }
        if(m.names)this.names=m.names
        if(m.rules)this.rules=m.rules
        this.slots=m.slots
        this.roster=new Set(m.ids)
        this.events.peers(m)
        if(!this.started||this.closed)return
        if(opening){
          // All existing lobby members enter negotiation together. Only
          // the lower route creates the offer for each pair.
          for(const id of m.ids)if(this.id<id)this.dial(id)
          this.retryMissing=time()+3000
        }else if(m.epoch){
          // Only peers that already have an awake socket initiate the
          // handshake with the newly attached socket. When a sleeper
          // returns its own attachment starts the missing handshakes.
          if(m.attached&&m.attached!==this.id){
            // An offer sent before the other endpoint woke may be lost.
            const pending=this.links.get(m.attached)
            if(pending&&!pending.open&&!pending.pc.remoteDescription)this.remove(m.attached,pending.key)
            this.dial(m.attached)
          }
          if(m.attached===this.id)this.retryMissing=time()+6000
        }else{
          for(const id of m.ids)if(this.id<id&&!this.links.has(id))this.dial(id)
        }
      }else if(this.started&&this.roster.has(m.from)){
        if(['offer','answer','ice','dial'].includes(m.type))
          this.negotiate(m).catch(()=>this.remove(m.from,m.link))
      }
    }
    ws.onclose=e=>{
      if(this.closed||this.suspended)return
      if(this.next===ws){
        clearTimeout(this.guard)
        this.next=null
        if(this.ws?.readyState===1){
          this.renew=setTimeout(()=>this.connect(true),5000)
          return
        }
      }else if(this.ws!==ws)return
      this.ws=null
      if(this.next)return
      clearTimeout(this.renew)
      if(this.events.live()&&e.code===4003)return
      if(e.code>=4000)return this.events.error(e.reason||'房间不可用')
      if(e.reason==='done')return
      this.retry=setTimeout(()=>this.connect(),1300)
    }
  }
  cancelRenewal(){
    clearTimeout(this.renew)
    clearTimeout(this.guard)
    this.next?.close()
    this.next=null
  }
  stable(){
    if(this.started===false)return !!this.epoch&&this.roster.has(this.id)&&!this.pendingLaunch
    return !!this.epoch&&this.roster.has(this.id)&&this.events.stable?.()&&
      [...this.roster].every(id=>id===this.id||this.has(id))
  }
  keepSeat(due){
    const seat=this.parked
    this.leaseTimer=setTimeout(async()=>{
      if(seat!==this.parked)return
      try{
        const status=await api('seat',{lease:seat.lease,epoch:seat.epoch,action:'keep'},this.config.account)
        if(seat!==this.parked)return
        if(!status.live)return this.wake(true)
        // Keep the original offset even when request times vary.
        this.keepSeat(Math.max(due+seat.interval,time()+1000))
      }catch(e){
        if(seat!==this.parked)return
        if(e.status===401)return this.events.error(e.message)
        this.wake()
      }
    },Math.max(0,due-time()))
  }
  releaseSeat(action){
    const seat=this.parked
    if(!seat)return
    this.parked=null
    clearTimeout(this.leaseTimer)
    if(action)void api('seat',{lease:seat.lease,action},this.config.account).catch(()=>{})
  }
  notifySleeping(){
    if(!this.epoch||this.notified===this.epoch)return
    this.notified=this.epoch
    for(const id of this.roster)if(id!==this.id)this.send(id,{type:'signalWake',epoch:this.epoch})
  }
  wake(notify=false){
    if(!this.parked||this.closed||this.suspended)return
    this.releaseSeat()
    this.stableSince=0
    if(notify)this.notifySleeping()
    this.connect()
  }
  signal(msg){
    if(this.ws?.readyState===1)this.ws.send(JSON.stringify(msg))
  }
  declare(term){this.signal({type:'lead',term})}
  launch(term,ids){
    const seat=this.parked
    if(!seat){
      this.pendingLaunch={term,ids}
      return this.signal({type:'launch',term,ids})
    }
    this.pendingLaunch=null
    // Reopen signaling for actual RTC negotiation after sealing the roster.
    void api('seat',{lease:seat.lease,action:'launch',term,ids},this.config.account).then(status=>{
      if(this.parked!==seat)return
      this.wake(!status.ok)
    }).catch(()=>{
      if(this.parked===seat)this.wake()
    })
  }
  create(id,key){
    const pc=new RTCPeerConnection({iceServers:this.iceServers})
    const dc=pc.createDataChannel(protocol,{ordered:true,negotiated:true,id:0})
    dc.binaryType='arraybuffer'
    const link={id,key,pc,dc,ice:[],local:[],last:time(),decoder:new FrameDecoder(),open:false}
    this.links.set(id,link)
    pc.onicecandidate=({candidate})=>{
      if(!candidate||!directCandidate(candidate.candidate)||this.links.get(id)!==link)return
      const msg={type:'ice',to:id,link:key,candidate:candidate.candidate}
      if(link.local)link.local.push(msg)
      else this.signal(msg)
    }
    pc.onconnectionstatechange=()=>{
      if(pc.connectionState!=='connected')link.proof=link.challenge=null
      if(pc.connectionState==='failed')this.remove(id,key)
      if(pc.connectionState==='closed')this.remove(id,key)
    }
    dc.onopen=()=>{
      if(this.links.get(id)!==link)return
      link.open=true
      link.last=time()
      this.events.open(id)
    }
    dc.onmessage=e=>{
      if(this.links.get(id)!==link)return
      link.last=time()
      try{
        const msg=link.decoder.receive(e.data)
        this.bytes.down+=e.data.byteLength
        if(msg?.needFull){dc.send(Uint8Array.of(RESYNC));this.bytes.up++}
        else if(msg?.kind===RESYNC){
          if(!link.resynced||link.last-link.resynced>500){
            link.resynced=link.last
            link.sent=null
            this.events.resync?.(id)
          }
        }else if(msg?.value?.type==='pathCheck'){
          const {nonce}=msg.value
          if(typeof nonce==='string'&&/^[0-9a-f]{32}$/.test(nonce))this.send(id,{type:'pathReply',nonce})
        }else if(msg?.value?.type==='pathReply'){
          const ping=link.challenge
          if(ping&&ping.nonce===msg.value.nonce&&link.last-ping.time<3000){
            link.proof={round:ping.round,time:link.last}
            link.challenge=null
          }
        }else if(msg?.value?.type==='signalWake'){
          // A hint can only resume our own signaling. The center checks
          // admission, membership, session and the seat independently.
          if(this.parked&&this.roster.has(id)&&msg.value.epoch===this.parked.epoch){
            this.notified=this.epoch
            this.wake()
          }
        }else if(msg?.value)this.events.message(id,msg.value)
      }catch{this.remove(id,key)}
    }
    dc.onerror=dc.onclose=()=>{if(this.links.get(id)===link)this.remove(id,key)}
    return link
  }
  async description(link,value){
    await link.pc.setLocalDescription(value)
    if(this.links.get(link.id)!==link)return
    this.signal({type:value.type,to:link.id,link:link.key,sdp:value.sdp})
    for(const m of link.local)this.signal(m)
    link.local=null
  }
  dial(id){
    if(!this.started||this.closed||this.links.has(id)||!this.roster.has(id)||this.ws?.readyState!==1)return
    if(this.id>id)return this.signal({type:'dial',to:id})
    if(this.id===id)return
    const key=randomId()
    try{
      const link=this.create(id,key)
      link.pc.createOffer().then(s=>this.description(link,s)).catch(()=>this.remove(id,key))
    }catch(e){
      this.remove(id,key)
      console.warn('WebRTC initialization',e.name,e.message)
      this.events.error('浏览器无法建立 WebRTC 数据通道，请检查浏览器设置')
    }
  }
  async negotiate(m){
    const id=m.from
    let link=this.links.get(id)
    if(m.type==='dial'){
      if(this.id<id)this.dial(id)
      return
    }
    if(m.type==='ice'?!directCandidate(m.candidate):!directDescription(m.sdp))return
    if(m.type==='offer'&&id<this.id){
      if(link)this.remove(id,link.key)
      link=this.create(id,m.link)
    }
    if(!link||m.link!==link.key)return
    const pc=link.pc
    if(m.type==='ice'){
      const candidate={candidate:m.candidate,sdpMLineIndex:0}
      if(pc.remoteDescription)await pc.addIceCandidate(candidate).catch(()=>{})
      else if(link.ice.length<64)link.ice.push(candidate)
      return
    }
    await pc.setRemoteDescription({type:m.type,sdp:m.sdp})
    for(const candidate of link.ice)await pc.addIceCandidate(candidate).catch(()=>{})
    link.ice.length=0
    if(m.type==='offer')await this.description(link,await pc.createAnswer())
  }
  has(id){return this.links.get(id)?.dc.readyState==='open'}
  // Check that the remote game actually reads and answers on this channel.
  // A stale echo or one from a replaced channel cannot validate a new round.
  path(id,round,now=time()){
    const link=this.links.get(id)
    if(!link?.open||!this.has(id)||link.pc.connectionState!=='connected'||now-link.last>2500)return null
    const valid=link.proof?.round===round&&now-link.proof.time<4000
    if((!valid||now-link.proof.time>=2000)&&
       (link.challenge?.round!==round||now-link.challenge.time>=3000)){
      const nonce=randomId()
      link.challenge={nonce,round,time:now}
      if(!this.send(id,{type:'pathCheck',nonce}))return null
    }
    return valid?link.key:null
  }
  buffered(id){return this.links.get(id)?.dc.bufferedAmount??0}
  get transport(){
    return [...this.links.values()].some(l=>l.open)?'P2P 直连':'等待玩家'
  }
  send(id,value){
    const link=this.links.get(id)
    if(link?.dc.readyState!=='open')return false
    try{
      for(const part of this.encoder.packets(link,value)){
        link.dc.send(part)
        this.bytes.up+=part.byteLength
      }
      return true
    }catch{
      this.remove(id,link.key)
      return false
    }
  }
  remove(id,key){
    const link=this.links.get(id)
    if(!link||link.key!==key)return
    this.links.delete(id)
    link.pc?.close()
    if(this.closed||this.suspended)return
    this.stableSince=0
    if(link.open)this.wake(true)
    if(link.open)this.events.lost(id)
    if(this.roster.has(id))setTimeout(()=>this.dial(id),500)
  }
  check(){
    // An operating system may still answer socket pings after the game
    // has frozen. Let the directory expire a silent browser independently.
    const now=time()
    if(this.parkAfter){
      if(!this.stable()){
        this.stableSince=0
        if(this.parked)this.wake()
      }else if(!this.parked&&!this.next&&this.ws?.readyState===1){
        this.stableSince||=now
        if(now-this.stableSince>=this.parkAfter){
          this.signal({type:'park',epoch:this.epoch})
          this.stableSince=now
        }
      }
      // Fallback for mixed client versions or a lost attachment notice.
      if(this.ws?.readyState===1&&now>=this.retryMissing){
        this.retryMissing=now+6000
        for(const id of this.roster)if(id!==this.id&&!this.links.has(id))this.dial(id)
      }
    }
    if(this.ws?.readyState===1&&(!this.aliveAt||now-this.aliveAt>=1500)){
      this.aliveAt=now
      this.signal({type:'alive'})
    }
    for(const link of this.links.values()){
      const gone=this.ws?.readyState===1&&!this.roster.has(link.id)
      if(now-link.last>(link.open?(gone?1400:4600):9000))this.remove(link.id,link.key)
      else if(link.open&&this.buffered(link.id)<65536)this.send(link.id,'.')
    }
  }
  suspend(){
    this.releaseSeat('away')
    this.cancelRenewal()
    this.signal({type:'away'})
    this.suspended=true
    clearTimeout(this.retry)
    const ws=this.ws
    this.ws=null
    ws?.close()
    this.roster.clear()
    for(const l of this.links.values())this.remove(l.id,l.key)
  }
  resume(){
    this.suspended=false
    this.connect()
  }
  close(reason,finished=false){
    if(this.closed)return
    this.closed=true
    this.releaseSeat(reason??(finished?null:'away'))
    this.cancelRenewal()
    clearInterval(this.watch)
    clearTimeout(this.retry)
    if(reason)this.signal({type:reason})
    this.ws?.close()
    this.ws=null
    for(const {pc,dc} of this.links.values()){
      pc.onicecandidate=pc.onconnectionstatechange=null
      dc.onopen=dc.onmessage=dc.onclose=dc.onerror=null
      // Let the last reliable result or leave message drain before closing.
      dc.close()
      setTimeout(()=>pc.close(),1000)
    }
    this.links.clear()
    this.encoder=new FrameEncoder()
    this.roster.clear()
  }
}
