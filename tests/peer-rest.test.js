import test from 'node:test'
import assert from 'node:assert/strict'
import {PeerMesh} from '../src/peer-mesh.js'
import {RoomLink} from '../src/room-link.js'
import {FrameEncoder,FrameDecoder} from '../src/peer-codec.js'

test('only a complete online mesh may rest, even if there are reserved or unused slots',()=>{
  const room=new RoomLink({},{}),mesh=room.mesh
  mesh.id=room.id=room.leader='a'
  mesh.epoch='current'
  const members=[['a',0,0],['b',5,0],['c',1,47000]]
  room.latest={handover:{members}}
  room.active=true
  room.played=true
  mesh.roster=new Set(['a','b'])
  assert.equal(mesh.stable(),false)
  mesh.links.set('b',{dc:{readyState:'open'}})
  assert.equal(mesh.stable(),true)
  room.election={}
  assert.equal(mesh.stable(),false)
  room.election=null
  mesh.roster.add('c')
  assert.equal(mesh.stable(),false)
  members[2][2]=0
  assert.equal(mesh.stable(),false)
  mesh.links.set('c',{dc:{readyState:'open'}})
  assert.equal(mesh.stable(),true)
  mesh.roster.delete('c')
  mesh.roster.add('d')
  mesh.links.set('d',{dc:{readyState:'open'}})
  assert.equal(mesh.stable(),false)
})

test('a wake hint is scoped to the parked roster and preserves open links',t=>{
  const prior=globalThis.RTCPeerConnection
  t.after(()=>{if(prior)globalThis.RTCPeerConnection=prior;else delete globalThis.RTCPeerConnection})
  let connects=0,received=0
  globalThis.RTCPeerConnection=class{
    createDataChannel(){return {readyState:'open'}}
    close(){throw Error('Existing RTC link must not close')}
  }
  const mesh=new PeerMesh({},{message:()=>received++})
  mesh.id='a'
  mesh.epoch='valid'
  mesh.roster=new Set(['a','b'])
  mesh.connect=()=>connects++
  mesh.parked={lease:'private',epoch:mesh.epoch}
  const peer=mesh.create('b','one'),stale=mesh.create('c','two')
  const encoder=new FrameEncoder()
  const wake=(link,epoch)=>link.dc.onmessage({data:encoder.packets({}, {type:'signalWake',epoch})[0].buffer})
  wake(peer,'obsolete')
  wake(stale,'valid')
  assert.equal(connects,0)
  wake(peer,'valid')
  wake(peer,'valid')
  assert.equal(connects,1)
  assert.equal(received,0)
  assert.equal(mesh.parked,null)
  assert.equal(mesh.links.get('b'),peer)
  assert.equal(mesh.has('b'),true)
})

test('one changed roster notifies each current peer once without sharing a private seat',()=>{
  const mesh=new PeerMesh({},{})
  const packets=[]
  mesh.id='a'
  mesh.epoch='roster'
  mesh.roster=new Set(['a','b','c'])
  mesh.parked={lease:'private',epoch:mesh.epoch}
  mesh.connect=()=>{}
  for(const id of ['b','c','old'])mesh.links.set(id,{dc:{readyState:'open',send(part){
    packets.push([id,new FrameDecoder().receive(part.buffer).value])
  }}})
  mesh.wake(true)
  mesh.notifySleeping()
  assert.deepEqual(packets,['b','c'].map(id=>[id,{type:'signalWake',epoch:'roster'}]))
})

test('a late renewal result cannot wake or discard a newer seat',async t=>{
  const mesh=new PeerMesh({account:'test'},{}),before=globalThis.fetch
  let connects=0
  const started=Promise.withResolvers(),response=Promise.withResolvers()
  globalThis.fetch=async(_url,init)=>{started.resolve(JSON.parse(init.body));return response.promise}
  t.after(()=>{globalThis.fetch=before;mesh.releaseSeat()})
  mesh.connect=()=>connects++
  mesh.parked={lease:'previous',epoch:'old',interval:15000}
  mesh.keepSeat(0)
  assert.deepEqual(await started.promise,{action:'keep',lease:'previous',epoch:'old'})
  mesh.releaseSeat()
  const replacement=mesh.parked={lease:'replacement',epoch:'new',interval:15000}
  response.resolve({ok:true,json:async()=>({live:false})})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(mesh.parked,replacement)
  assert.equal(connects,0)
})
