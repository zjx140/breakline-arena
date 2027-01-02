import {test} from 'node:test'
import assert from 'node:assert/strict'
import {MeshGate,pairCount,sameRoster,validGate} from '../src/mesh-gate.js'
import {PeerMesh} from '../src/peer-mesh.js'
import {FrameEncoder,FrameDecoder} from '../src/peer-codec.js'

const key=i=>i.toString(16).padStart(32,'0')
const ids=['host','blue','red']
const rows=[[null,key(1),key(2)],[key(1),null,key(3)],[key(2),key(3),null]]

test('pair counts require two reports for the same channel and unexpired roster generation',()=>{
  assert.deepEqual([1,2,3,4,6,8,10].map(pairCount),[0,1,3,6,15,28,45])
  const gate=new MeshGate(ids,key(11))
  assert.ok(!gate.record('outsider',gate.round,rows[0],0))
  assert.ok(!gate.record('host',key(9),rows[0],0))
  assert.ok(!gate.record('host',gate.round,[null,key(1)],0))
  assert.ok(!gate.record('host',gate.round,[key(4),key(1),key(2)],0))
  assert.ok(!gate.record('host',gate.round,[null,key(1),true],0))
  gate.record('host',gate.round,rows[0],0)
  assert.equal(gate.progress(0).done,0)
  gate.record('blue',gate.round,rows[1],50)
  gate.record('red',gate.round,[key(2),key(4),null],100)
  assert.equal(gate.progress(100).done,2)
  assert.deepEqual(gate.progress(100).counts,[2,1,1])
  gate.record('red',gate.round,rows[2],150)
  assert.equal(gate.progress(150).done,3)
  assert.equal(gate.progress(3520).done,1)
  assert.equal(gate.progress(4000).done,0)
  assert.ok(sameRoster(ids,new Set([...ids].reverse())))
  assert.equal(sameRoster(ids,new Set(['host','red','x'])),false)
  assert.equal(sameRoster(['host','red','red'],new Set(ids)),false)
  assert.equal(sameRoster([],new Set()),false)
})

test('replaced paths revoke the final acknowledgement for the entire group',()=>{
  const gate=new MeshGate(ids,key(1),true)
  ids.forEach((id,i)=>gate.record(id,gate.round,rows[i],1))
  gate.ticket=key(2)
  assert.equal(gate.acknowledged('host'),false)
  const complete={...gate.progress(10),ready:true,ticket:gate.ticket}
  assert.ok(validGate(complete,'red'))
  assert.ok(!validGate({...complete,done:2},'red'))
  assert.ok(!validGate({...complete,counts:[1,1]},'red'))
  assert.ok(!validGate(complete,'visitor'))
  const start={serial:7,committed:true,confirmed:true,targets:[3001,42134,8219]}
  assert.ok(validGate({...complete,start},'blue'))
  for(const invalid of [null,{}, {...start,targets:[12,34]}, {...start,targets:[NaN,1,2]},
    {...start,serial:-1},{...start,committed:'yes'},{...start,committed:false}])
    assert.ok(!validGate({...complete,start:invalid},'blue'))
  assert.ok(!validGate({...complete,ticket:undefined,start},'blue'))
  gate.record('blue',gate.round,rows[1],10,gate.ticket)
  gate.record('red',gate.round,rows[2],10,key(99))
  assert.equal(gate.acknowledged('host'),false)
  gate.record('red',gate.round,rows[2],15,gate.ticket)
  assert.equal(gate.acknowledged('host'),true)
  gate.record('blue',gate.round,[key(1),null,key(7)],20,gate.ticket)
  assert.equal(gate.ticket,null)
  assert.equal(gate.acknowledged('host'),false)
  assert.equal(gate.progress(20).done,2)
})

test('a channel has to return the actual probe before the room can count it',t=>{
  const before=globalThis.RTCPeerConnection
  t.after(()=>{if(before)globalThis.RTCPeerConnection=before;else delete globalThis.RTCPeerConnection})
  const sent=[]
  globalThis.RTCPeerConnection=class{
    connectionState='connected'
    createDataChannel(){return {readyState:'open',send:part=>sent.push(new FrameDecoder().receive(part.buffer).value)}}
    close(){}
  }
  const mesh=new PeerMesh({},{open(){},lost(){}})
  const link=mesh.create('peer',key(2)),encoder=new FrameEncoder()
  const receive=value=>link.dc.onmessage({data:encoder.packets({},value)[0].buffer})
  link.dc.onopen()
  assert.equal(mesh.path('peer','first'),null)
  assert.equal(sent[0].type,'pathCheck')
  receive({type:'pathReply',nonce:key(3)})
  assert.equal(mesh.path('peer','first'),null)
  receive({type:'pathReply',nonce:sent[0].nonce})
  assert.equal(mesh.path('peer','first'),key(2))
  assert.equal(mesh.path('peer','final'),null)
  receive({type:'pathReply',nonce:sent[0].nonce})
  assert.equal(mesh.path('peer','final'),null)
  receive({type:'pathReply',nonce:sent[1].nonce})
  assert.equal(mesh.path('peer','final'),key(2))
  link.pc.connectionState='disconnected'
  link.pc.onconnectionstatechange()
  assert.equal(mesh.path('peer','final'),null)
  link.pc.connectionState='connected'
  assert.equal(mesh.path('peer','final'),null)
})
