import pg from 'pg'
import {deflateRawSync,inflateRawSync} from 'node:zlib'
import {token} from './accounts.mjs'

// A dedicated LISTEN connection per active function instance. Postgres
// delivers NOTIFY only on commit. A packet's fragments are emitted by one
// statement in order, each below Postgres's 8,000-byte payload limit.
const chunk=7400
export class InstanceBus{
  id=token(12)
  fragments=new Map()
  buffered=0
  queue=[]
  constructor(db,receive,reset){
    this.db=db
    this.receive=receive
    this.reset=reset
  }
  async start(){
    if(this.opening)return this.opening
    const client=this.client=new pg.Client(this.db.options)
    const lost=()=>{
      if(client!==this.client)return
      this.stop()
      this.reset()
    }
    client.on('error',lost)
    client.on('end',lost)
    client.on('notification',({payload})=>{
      try{this.unpack(payload)}catch{lost()}
    })
    this.opening=(async()=>{
      await client.connect()
      await client.query('LISTEN arena_'+this.id)
    })().catch(e=>{lost();throw e})
    return this.opening
  }
  stop(){
    const client=this.client
    this.client=this.opening=null
    this.fragments.clear()
    this.queue=[]
    this.buffered=0
    client?.end().catch(()=>{})
  }
  unpack(payload){
    const key=payload.slice(0,16)
    const data=(this.fragments.get(key)??'')+payload.slice(17)
    if(data.length>4000000||this.fragments.size>128)throw Error('Message overflow')
    if(payload[16]==='+'){this.fragments.set(key,data);return}
    this.fragments.delete(key)
    const bytes=Buffer.from(data,'base64')
    const text=bytes[0]===1?inflateRawSync(bytes.subarray(1),{maxOutputLength:4*1024*1024}):bytes.subarray(1)
    this.receive(JSON.parse(text))
  }
  async publish(node,message,transactional=false){
    if(!/^[a-f0-9]{24}$/.test(node))throw Error('Invalid recipient')
    const bytes=Buffer.from(JSON.stringify(message))
    const compress=bytes.length>=700
    const data=Buffer.concat([Buffer.of(+compress),compress?deflateRawSync(bytes,{level:2}):bytes]).toString('base64')
    const key=token(8),parts=[]
    for(let i=0;i<data.length;i+=chunk)
      parts.push(key+(i+chunk<data.length?'+':'.')+data.slice(i,i+chunk))
    const channel='arena_'+node
    if(transactional)return this.db.run('SELECT pg_notify($1,part) FROM unnest($2::text[]) AS parts(part)',channel,parts)
    // One FIFO for cross-instance peer traffic. A busy 5v5 room can
    // generate several messages per database round trip. Batch them in
    // order rather than issuing concurrent queries on a LISTEN connection.
    if(!this.client||this.buffered>4*1024*1024)throw Error('Bus unavailable')
    this.buffered+=data.length
    this.queue.push({channel,parts,size:data.length})
    if(!this.sending)this.sending=this.flush(this.client)
  }
  async flush(client){
    try{
      while(this.queue.length&&client===this.client){
        const channels=[],payloads=[]
        let size=0
        for(const item of this.queue.splice(0,128)){
          for(const part of item.parts){channels.push(item.channel);payloads.push(part)}
          size+=item.size
        }
        await client.query('SELECT pg_notify(dest,part) FROM unnest($1::text[],$2::text[]) AS batch(dest,part)',[channels,payloads])
        if(client===this.client)this.buffered-=size
      }
    }catch{
      if(client===this.client){this.stop();this.reset()}
    }finally{
      this.sending=null
      if(this.client&&this.queue.length)this.sending=this.flush(this.client)
    }
  }
}
