import {REJOIN_SECONDS} from './rules.js'

// Keep a reconnect bound to the original running match. The retry message
// deliberately has no loadout or matchmaking options.
export class RoomLink{
  constructor(config,events){
    this.config=config
    this.events=events
    this.url=(location.protocol==='https:'?'wss://':'ws://')+location.host+'/play'
    this.watch=setInterval(()=>this.check(),250)
    this.online=()=>{if(this.deadline&&!this.ws)this.connect()}
    window.addEventListener('online',this.online)
  }
  connect(){
    if(this.closed||this.ws)return
    clearTimeout(this.retry)
    let ws
    try{ws=new WebSocket(this.url)}
    catch{return this.lost('无法连接，请检查局域网地址')}
    this.ws=ws
    this.events.socket(ws)
    this.joinTimer=setTimeout(()=>this.lost('连接超时，请检查房主服务是否开启'),this.deadline?3500:7000)
    ws.onopen=()=>{
      if(this.ws!==ws)return
      const {room,playerKey}=this.config
      ws.send(JSON.stringify(this.ticket?
        {type:'resume',room,playerKey,resume:this.ticket}:{type:'join',...this.config}))
    }
    ws.onmessage=event=>{
      if(this.ws!==ws)return
      const data=JSON.parse(event.data)
      if(data.type==='ready')this.ticket=data.ticket
      if(data.players){
        clearTimeout(this.joinTimer)
        this.lastFrame=performance.now()
        this.deadline=this.attempt=0
      }
      this.events.receive(data)
    }
    ws.onclose=e=>{
      if(this.ws!==ws)return
      if(e.code>=4000)this.fail(e.reason||'无法返回原房间')
      else this.lost(e.reason||'与房主的连接已断开')
    }
  }
  check(){
    const now=performance.now()
    if(this.deadline){
      const seconds=Math.ceil((this.deadline-now)/1000)
      if(seconds<=0)return this.fail('未能连上房主，已返回大厅。请检查网络和开服窗口。')
      if(seconds!==this.seconds){
        this.seconds=seconds
        this.events.countdown(seconds)
      }
    }else if(this.ticket&&!document.hidden&&now-this.lastFrame>5500){
      // A silent TCP connection may not dispatch a close event for minutes.
      this.lost()
    }
  }
  drop(quit=false){
    const ws=this.ws
    this.ws=null
    this.events.socket(null)
    clearTimeout(this.joinTimer)
    if(!ws)return
    ws.onmessage=ws.onclose=ws.onopen=null
    if(quit&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:'leave'}))
    ws.close(1000,quit?'leave':'')
  }
  lost(reason){
    if(this.closed)return
    if(!this.ticket)return this.fail(reason)
    this.drop()
    if(!this.deadline){
      this.deadline=performance.now()+REJOIN_SECONDS*1000
      this.attempt=0
      this.seconds=REJOIN_SECONDS
      this.events.interrupted()
    }
    const delay=this.deadline-performance.now()<5500?500:Math.min(2500,450*2**this.attempt++)
    this.retry=setTimeout(()=>this.connect(),delay)
  }
  fail(message){
    this.stop()
    this.events.closed(message)
  }
  stop(quit=false){
    if(this.closed)return
    this.closed=true
    clearInterval(this.watch)
    clearTimeout(this.retry)
    window.removeEventListener('online',this.online)
    if(quit&&this.deadline&&this.ws?.readyState!==WebSocket.OPEN){
      // An explicit exit while waiting for the next attempt can release
      // the hold immediately if the network has already come back.
      try{
        const ws=new WebSocket(this.url)
        const timeout=setTimeout(()=>ws.close(),2500)
        ws.onopen=()=>{
          ws.send(JSON.stringify({type:'leave',playerKey:this.config.playerKey,ticket:this.ticket}))
          ws.close()
        }
        ws.onclose=()=>clearTimeout(timeout)
      }catch{}
    }
    this.drop(quit)
  }
}
