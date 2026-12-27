// Only included by fixture-page.mjs. Controlled-time rendering tests
// inject frames and sample pixels without opening browser peer connections.
import {PeerHealth} from '../src/referee.js'

export class RoomLink{
  health=new PeerHealth()
  constructor(config,events){this.config=config;this.events=events}
  connect(){
    const ws=this.ws=new WebSocket('ws://'+location.host+'/play')
    this.events.socket(ws)
    ws.onopen=()=>ws.send(JSON.stringify({type:'join',...this.config}))
    ws.onclose=e=>this.events.closed(e.reason)
    ws.onmessage=e=>{
      const m=JSON.parse(e.data)
      if(m.type==='ready'){this.id=m.id;this.game=m.game}
      if(m.handover){
        m.gameId=this.game
        const h=m.handover
        const key=h.members.find(q=>q[1]===this.id)[0]
        if(h.books){
          this.journal=h.books.find(row=>row[0]===key)?.[1]
          this.reports=h.reports
        }
        m.journal=this.journal
        m.reports=this.reports
        delete m.handover
      }
      this.events.receive(m)
    }
  }
  stop(){
    const ws=this.ws
    ws.onclose=ws.onmessage=null
    ws.close()
    this.events.socket(null)
  }
}
