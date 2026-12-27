// Each pair opens exactly one ordered data channel. Signalling can restart
// or vanish without closing established channels. No Internet STUN/TURN.
export function randomId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}
const maxMessage=1024*1024,chunk=12000
const time=()=>performance.now()
export class PeerMesh{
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
  connect(){
    if(this.closed||this.ws||this.suspended)return
    clearTimeout(this.retry)
    let ws
    try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/signal')}
    catch{return this.events.error('无法连接房间服务')}
    this.ws=ws
    ws.onopen=()=>{
      if(this.ws!==ws)return
      const {room,playerKey,returning}=this.config
      const {account,primary,secondary,armorTier,mods,mapId,roundCount,difficulty,bonusRule}=this.config
      const identity=account?{account,kit:{primary,secondary,armorTier,mods},rules:{mapId,roundCount,difficulty,bonusRule}}:{key:playerKey}
      this.signal({type:'hello',room,...identity,instance:this.instance,game:this.game,returning,watch:true,...this.events.role()})
    }
    ws.onmessage=e=>{
      if(this.ws!==ws)return
      const m=JSON.parse(e.data)
      if(m.type==='welcome'){
        if(this.id&&(this.id!==m.id||this.game!==m.game))return this.events.error('房间已经更换')
        this.id=m.id
        this.game=m.game
        this.events.welcome(m)
      }else if(m.type==='peers'){
        if(m.names)this.names=m.names
        this.roster=new Set(m.ids)
        for(const id of m.ids)if(this.id<id&&!this.links.has(id))this.dial(id)
        this.events.peers(m)
      }else if(this.roster.has(m.from)){
        this.negotiate(m).catch(()=>this.remove(m.from,m.link))
      }
    }
    ws.onclose=e=>{
      if(this.closed||this.ws!==ws)return
      this.ws=null
      if(this.events.live()&&e.code>=4000)return
      if(e.code>=4000)return this.events.error(e.reason||'房间不可用')
      if(e.reason==='done')return
      this.retry=setTimeout(()=>this.connect(),1300)
    }
  }
  signal(msg){
    if(this.ws?.readyState===1)this.ws.send(JSON.stringify(msg))
  }
  declare(term){this.signal({type:'lead',term})}
  create(id,key){
    const pc=new RTCPeerConnection({iceServers:[]})
    const dc=pc.createDataChannel('breakline',{ordered:true,negotiated:true,id:0})
    const link={id,key,pc,dc,ice:[],local:[],last:time(),text:'',open:false}
    this.links.set(id,link)
    pc.onicecandidate=({candidate})=>{
      if(!candidate||this.links.get(id)!==link)return
      const msg={type:'ice',to:id,link:key,candidate:candidate.candidate}
      if(link.local)link.local.push(msg)
      else this.signal(msg)
    }
    pc.onconnectionstatechange=()=>{
      if(pc.connectionState==='failed'||pc.connectionState==='closed')this.remove(id,key)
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
      const part=e.data
      if(typeof part!=='string'||link.text.length+part.length>maxMessage)return this.remove(id,key)
      if(part==='.')return
      if(part[0]==='+'){link.text+=part.slice(1);return}
      let value
      try{value=JSON.parse(link.text+part)}catch{return this.remove(id,key)}
      link.text=''
      if(value&&typeof value==='object')this.events.message(id,value)
    }
    dc.onerror=dc.onclose=()=>this.remove(id,key)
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
    if(this.closed||this.links.has(id)||!this.roster.has(id)||this.ws?.readyState!==1)return
    if(this.id>id)return this.signal({type:'dial',to:id})
    if(this.id===id)return
    const link=this.create(id,randomId())
    link.pc.createOffer().then(s=>this.description(link,s)).catch(()=>this.remove(id,link.key))
  }
  async negotiate(m){
    const id=m.from
    let link=this.links.get(id)
    if(m.type==='dial'){
      if(this.id<id)this.dial(id)
      return
    }
    if(m.type==='offer'&&id<this.id){
      if(link)this.remove(id,link.key)
      link=this.create(id,m.link)
    }
    if(!link||m.link!==link.key)return
    const pc=link.pc
    if(m.type==='ice'){
      const candidate={candidate:m.candidate,sdpMLineIndex:0}
      if(pc.remoteDescription)await pc.addIceCandidate(candidate)
      else if(link.ice.length<64)link.ice.push(candidate)
      return
    }
    await pc.setRemoteDescription({type:m.type,sdp:m.sdp})
    for(const candidate of link.ice)await pc.addIceCandidate(candidate)
    link.ice.length=0
    if(m.type==='offer')await this.description(link,await pc.createAnswer())
  }
  has(id){return this.links.get(id)?.dc.readyState==='open'}
  buffered(id){return this.links.get(id)?.dc.bufferedAmount??0}
  send(id,value){
    const link=this.links.get(id)
    if(link?.dc.readyState!=='open')return false
    const raw=typeof value==='string'?value:JSON.stringify(value)
    if(raw.length>maxMessage)return false
    try{
      // Bound each SCTP message independently of browser-specific limits.
      for(let i=0;i<raw.length;){
        let end=Math.min(i+chunk,raw.length)
        if(end<raw.length&&/[\ud800-\udbff]/.test(raw[end-1]))end--
        link.dc.send((end<raw.length?'+':'')+raw.slice(i,end))
        i=end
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
    link.pc.close()
    if(this.closed||this.suspended)return
    if(link.open)this.events.lost(id)
    if(this.roster.has(id))setTimeout(()=>this.dial(id),500)
  }
  check(){
    // An operating system may still answer socket pings after the game
    // has frozen. Let the directory expire a silent browser independently.
    const now=time()
    if(this.ws?.readyState===1&&(!this.aliveAt||now-this.aliveAt>=1500)){
      this.aliveAt=now
      this.signal({type:'alive'})
    }
    for(const link of this.links.values()){
      const gone=this.ws?.readyState===1&&!this.roster.has(link.id)
      if(now-link.last>(link.open?(gone?1400:4600):9000))this.remove(link.id,link.key)
      else if(link.open&&link.dc.bufferedAmount<65536)this.send(link.id,'.')
    }
  }
  suspend(){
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
  close(reason){
    if(this.closed)return
    this.closed=true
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
    this.roster.clear()
  }
}
