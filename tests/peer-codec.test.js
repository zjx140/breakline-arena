import test from 'node:test'
import assert from 'node:assert/strict'
import {encode} from '@msgpack/msgpack'
import {FrameEncoder,FrameDecoder,FULL,DELTA,CONTROL,RESYNC} from '../src/peer-codec.js'
import {directCandidate,directDescription,stunUrl,defaultStun} from '../src/direct.js'
import {PeerRoom} from '../src/peer-room.js'
import {botInput} from '../src/bots.js'
import {STEP} from '../src/rules.js'

function read(decoder,parts){
  let out
  for(const part of parts){
    assert.ok(part instanceof Uint8Array&&part.length<=12001)
    out=decoder.receive(part.buffer)
  }
  return out
}
const bytes=parts=>parts.reduce((a,b)=>a+b.length,0)
const frame=(n,more={})=>JSON.stringify({frame:n,round:1,mapId:'harbor',
  players:[{hp:99,x:n/3,name:'乘风🎮',mesh:[3,2]}],handover:{members:[]},...more})

test('direct ICE permits binding discovery but never relay URLs or relayed SDP',()=>{
  assert.equal(stunUrl(defaultStun),defaultStun)
  assert.equal(stunUrl('off'),undefined)
  for(const uri of ['turn:host:3478','turns:example.org','stun:host:70000','stun:host\r\nturn:host'])
    assert.throws(()=>stunUrl(uri))
  const prefix='v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'
  for(const type of ['host','srflx','prflx','relay']){
    const c='candidate:1 1 udp 4 192.0.2.3 5545 typ '+type
    assert.equal(directCandidate(c),type!=='relay')
    assert.equal(directDescription(prefix+'a='+c+'\r\n'),type!=='relay')
  }
  assert.equal(directDescription(prefix+'m=audio 9'),false)
})

test('delta bases are independent from the renderer, skips, other peers and reconnects',()=>{
  const enc=new FrameEncoder(),a={},b={},rx=new FrameDecoder(),other=new FrameDecoder()
  const first=frame(1)
  read(rx,enc.packets(a,first)).value.players[0].hp=1
  read(other,enc.packets(b,first))
  const second=frame(2)
  const p=enc.packets(a,second)
  assert.equal(p[0][0],DELTA)
  assert.deepEqual(read(rx,p).value,JSON.parse(second))
  const third=frame(3,{events:[{type:'shot',paths:[[1,2,3]]}]})
  const q=enc.packets(b,third)
  assert.equal(q[0][0],FULL)
  assert.deepEqual(read(other,q).value,JSON.parse(third))
  assert.deepEqual(read(rx,enc.packets(a,third)).value,JSON.parse(third))
  enc.packets(a,frame(4))
  assert.deepEqual(read(rx,enc.packets(a,frame(5))),{needFull:true})
  assert.equal(read(rx,enc.packets(a,frame(6))),undefined)
  assert.equal(read(rx,[Uint8Array.of(RESYNC)]).kind,RESYNC)
  a.sent=null
  const repair=frame(7,{handover:{books:[]}})
  assert.deepEqual(read(rx,enc.packets(a,repair)).value,JSON.parse(repair))
  assert.equal(read(rx,enc.packets(a,frame(8))).kind,DELTA)
  assert.equal(read(rx,enc.packets(a,frame(9,{round:2}))).kind,FULL)
  assert.equal(read(rx,enc.packets(a,frame(10,{finished:true}))).kind,FULL)
  assert.equal(enc.packets({},third)[0][0],FULL)
})

test('idle loadout packets stay small, preserve handover ticks and wake on a vote or gear change',()=>{
  const encoder=new FrameEncoder(),decoder=new FrameDecoder(),link={},sent=[]
  const room=PeerRoom.create({roundCount:2,mapId:'harbor'},{
    buffered:()=>0,deliver(id,raw){
      if(id!=='peer')return
      const encoded=encoder.packets(link,raw)
      const msg=read(decoder,encoded)
      assert.deepEqual(msg.value,JSON.parse(raw))
      sent.push({kind:msg.kind,value:msg.value})
    }
  })
  room.join('host',{name:'房主'},0)
  room.join('peer',{name:'队员'},0)
  const m=room.sim
  const step=()=>{
    room.tick(m.tickNumber*STEP*1000)
    room.tick(m.tickNumber*STEP*1000)
    room.broadcast(m.tickNumber*STEP*1000)
  }
  m.time=2*STEP
  step()
  const first=sent[0].value
  for(let i=0;i<300;i++)step()
  assert.ok(sent.length>=20&&sent.length<=23)
  assert.ok(sent.filter(s=>s.kind===DELTA).length>=18)
  const latest=sent.at(-1).value
  assert.equal(latest.tick-first.tick,600)
  assert.equal(latest.frame-first.frame,300)
  assert.ok(PeerRoom.compatible(latest,first,'host','peer'))
  const prior=sent.length
  room.command('host',{type:'roundReady',round:1,ready:true},10001)
  step()
  assert.equal(sent.length,prior+1)
  assert.deepEqual(sent.at(-1).value.readyIds,[0])
  room.command('host',{type:'gear',round:1,primary:'m4'},10034)
  step()
  assert.equal(sent.length,prior+2)
  assert.deepEqual(sent.at(-1).value.readyIds,[])
  assert.equal(sent.at(-1).value.players[0].next.primary,'m4')
  assert.equal(sent.at(-1).kind,FULL)
})

test('binary controls and fragmented Unicode payloads round trip; malformed deltas fail closed',()=>{
  const enc=new FrameEncoder(),rx=new FrameDecoder()
  const msg={type:'backup',id:'三号',data:'跨楼层😀'.repeat(12500)}
  const parts=enc.packets({},msg)
  assert.ok(parts.length>4)
  assert.deepEqual(read(rx,parts),{kind:CONTROL,value:msg})
  read(rx,enc.packets({},frame(4)))
  const before=structuredClone(rx.base)
  assert.throws(()=>rx.receive(Uint8Array.of(DELTA,...encode([4,[8888,2]]))))
  assert.deepEqual(rx.base,before)
  assert.throws(()=>rx.receive('raw text'))
  assert.throws(()=>rx.receive(new Uint8Array(12002)))
  assert.throws(()=>rx.receive(Uint8Array.of(255)))
  assert.throws(()=>enc.packets({},{type:'oversized',data:'x'.repeat(1050000)}))
})

for(const mapId of ['harbor','mall']){
  test('10 active seats, exact binary recovery and wire size on '+mapId,()=>{
    const enc=new FrameEncoder(),link={},rx=new FrameDecoder(),keys=Array.from({length:10},(_,i)=>(i+1).toString(16).repeat(32))
    let now=0,json=0,wire=0,full=0,delta=0,inputJson=0,inputWire=0
    const room=PeerRoom.create({roundCount:2,mapId,difficulty:1},{
      buffered:()=>0,deliver:(id,raw)=>{
        if(id!==keys[1])return
        const parts=enc.packets(link,raw),msg=read(rx,parts)
        assert.deepEqual(msg.value,JSON.parse(raw))
        if(msg.kind===FULL)full++;else delta++
        json+=Buffer.byteLength(raw);wire+=bytes(parts)
      }
    })
    for(const key of keys)room.join(key,{name:'玩家'+key[0]},now)
    const sim=room.sim
    for(let n=0;n<1200;n++){
      now+=STEP*1000
      for(const key of keys){
        const p=sim.players[room.members.get(key).id]
        if(p.hp<=0)continue
        const input=botInput(p,sim.players,STEP,1,sim.level,sim.clouds)
        const data={type:'input',round:sim.round,life:p.life,...input,walk:false,single:false,press:0,version:p.inventoryVersion}
        room.command(key,data,now)
        if(key===keys[1]){
          const action={type:'action',term:1,data}
          const before=JSON.stringify(action)
          const parts=enc.packets(link,action)
          inputJson+=Buffer.byteLength(before)
          inputWire+=bytes(parts)
          assert.deepEqual(read(rx,parts).value,JSON.parse(before))
        }
      }
      room.tick(now)
      if(n%2)room.broadcast(now)
    }
    console.log('Wire comparison',JSON.stringify({mapId,full,delta,json,wire,inputJson,inputWire,saved:1-wire/json}))
    assert.equal(full+delta,600)
    assert.ok(full>=11&&delta>520)
    assert.ok(wire<json*.6)
    assert.ok(inputWire<inputJson)
  })
}
