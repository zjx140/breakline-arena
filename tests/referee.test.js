import assert from 'node:assert/strict'
import test from 'node:test'
import {BackupPlan,PeerHealth,priorities,scoreHealth,validHealth,validPlan} from '../src/referee.js'
import {RoomLink} from '../src/room-link.js'
import {SignalRooms} from '../src/signalling.js'
import {EventEmitter} from 'node:events'

const good={power:90,fps:100,rtt:12,stability:97,links:5,visible:true}
test('CPU headroom, real frame rate, full-mesh latency and reliability each influence the rank',()=>{
  assert.ok(validHealth(good))
  for(const change of [{power:35},{fps:22},{rtt:170},{stability:44}]){
    const down={...good,...change}
    assert.ok(scoreHealth(down)<scoreHealth(good))
    const plan=new BackupPlan()
    const ids=['low','other','fast']
    plan.update('low',down,0)
    plan.update('fast',good,0)
    plan.update('other',{...good,power:60,fps:15,rtt:800,stability:20},0)
    assert.deepEqual(plan.choose(0,1,ids).ids,['fast','low'])
  }
  for(const change of [{power:101},{fps:Infinity},{rtt:-1},{stability:NaN},{links:10},{visible:'yes'}])
    assert.equal(validHealth({...good,...change}),false)
  const plan=new BackupPlan()
  plan.update('spoofed',{...good,fps:9999},10)
  assert.equal(plan.reports.size,0)
})
test('measure actual rendering cost, dropped probes, jitter, channel loss and recovery without leaking hardware IDs',()=>{
  function measure({cost=2,frame=10,cores=8,drop=false,jitter=false,ms=15,lost=false}={}){
    const health=new PeerHealth()
    const mesh={has:()=>true,send:(id,msg)=>{queued=msg.seq;return true}}
    let queued
    const values=[]
    for(let poll=0;poll<=9;poll++){
      const time=poll*1000
      if(poll)for(let t=time-1000;t<time;t+=frame)health.rendered(t,cost)
      const r=health.measure(time,mesh,['id'],cores,true)
      if(r)values.push(r)
      if(lost&&poll===2)health.lost('id',time+1)
      if(!drop||poll!==2)health.pong('id',queued,time+ms+(jitter&&poll===2?170:0))
      health.pong('id',queued,time+4000)
    }
    return values
  }
  const [sample]=measure()
  assert.deepEqual(sample,{fps:99,power:93,rtt:15,stability:100,links:1,visible:true})
  for(const change of [{frame:45},{cost:16},{cores:2},{drop:true},{jitter:true},{ms:230},{lost:true}]){
    const values=measure(change)
    assert.ok(scoreHealth(values[2])<scoreHealth(sample))
  }
  assert.equal(measure({lost:true}).at(-1).stability,100)
})
test('no churn on small fluctuations, replace stale or disconnected candidates, keep a deterministic fallback',()=>{
  const plan=new BackupPlan(),ids=['early','late','newest']
  assert.deepEqual(plan.choose(0,1,ids).ids,['early','late'])
  for(const id of ids)plan.update(id,{...good,links:3,power:id==='newest'?100:90},100)
  const stable=plan.choose(2100,63,ids)
  assert.equal(stable.version,1)
  assert.deepEqual(stable.ids,['early','late'])
  plan.update('late',{...good,links:3},4200)
  plan.update('newest',{...good,links:3},4200)
  plan.update('early',{...good,visible:false},4200)
  assert.deepEqual(plan.choose(4400,134,ids).ids,['newest','late'])
  assert.deepEqual(plan.choose(4500,135,['late','early']).ids,['late','early'])
  assert.deepEqual(plan.choose(4501,136,['late']).ids,['late'])
  assert.deepEqual(plan.choose(4502,137,[]).ids,[])
  const members=[['early',0,0],['late',5,0],['absent',1,500],['top',6,0]]
  assert.deepEqual(priorities(members,{version:99,ids:['top','absent']}),['top','early','late'])
  for(const invalid of [{ids:['late','late'],version:1},{ids:['x','y','z'],version:1},{ids:['x'],version:-1}])
    assert.equal(validPlan(invalid),false)
})
test('returning players stay behind connected alternatives, including while their samples warm up',()=>{
  const plan=new BackupPlan()
  const others=['steady-a','steady-b']
  const ids=['first','second',...others]
  for(const id of others)plan.update(id,{...good,power:42,fps:26},0)
  plan.choose(1,1,others)
  // An outage can take longer than the lifetime of the old measurements.
  for(const id of ids.slice(0,2))plan.interrupted(id,7000)
  assert.deepEqual(plan.choose(7010,2,ids).ids,others)
  for(const id of ids.slice(0,2))plan.update(id,good,8000)
  assert.deepEqual(plan.choose(9300,3,ids).ids,others)
  assert.deepEqual(plan.choose(9400,4,ids.slice(0,3)).ids,['steady-a','first'])
  assert.deepEqual(plan.choose(9500,5,ids.slice(0,2)).ids,['first','second'])
  for(const time of [10800,14000,17300,19700]){
    for(const id of ids)plan.update(id,others.includes(id)?{...good,power:42,fps:26}:good,time)
    assert.deepEqual(plan.choose(time,6,ids).ids,time<19000?others:['first','second'])
  }
})
test('directory honors only the referee order and skips two failed routes in either order',()=>{
  for(const reverse of [false,true]){
    const changes=[]
    const rooms=new SignalRooms({register(ws){return {nickname:ws.account.id}},lead(room){changes.push(room.leader)}})
    const peers=Array.from({length:5},(_,i)=>{
      const ws=Object.assign(new EventEmitter(),{send(){},readyState:1})
      const user={id:String(i+1)}
      rooms.connect(ws,'127.0.0.1',user)
      ws.emit('message',JSON.stringify({type:'hello',room:'PLAY',account:user.id,instance:'a'.repeat(32)}))
      return ws
    })
    const [leader,early,,second,first]=peers,room=leader.room
    leader.emit('message',JSON.stringify({type:'launch',term:1,ids:peers.map(p=>p.id)}))
    leader.emit('message','{"type":"running","term":1}')
    const publish=(ws,ids,version=5,term=1)=>ws.emit('message',JSON.stringify({type:'standbys',term,ids,version}))
    publish(leader,[first.id,second.id])
    publish(early,[early.id],20)
    publish(leader,[early.id],3)
    publish(leader,[early.id],22,3)
    publish(leader,[early.id,early.id],23)
    assert.deepEqual(room.plan.ids,[first.id,second.id])
    for(const sock of reverse?[first,leader]:[leader,first])rooms.remove(sock)
    assert.equal(room.leader,second.id)
    second.emit('message',JSON.stringify({type:'lead',term:2}))
    assert.equal(room.term,2)
    assert.equal(changes.at(-1),second.id)
    early.emit('message',JSON.stringify({type:'lead',term:3}))
    assert.equal(room.leader,second.id)
  }
})
test('the directory skips an offline client and a frozen reserve even if its socket answers ping',()=>{
  const service=new SignalRooms()
  const users=Array.from({length:5},(_,i)=>{
    const ws=Object.assign(new EventEmitter(),{send(){},readyState:1,
      ping(){this.emit('pong')},close(){this.readyState=3},terminate(){this.readyState=3}})
    service.connect(ws,'127.0.0.1')
    ws.emit('message',JSON.stringify({type:'hello',room:'PLAY',watch:true,key:String(i).repeat(64),instance:'a'.repeat(32)}))
    return ws
  })
  const [old,first,,second]=users,room=old.room
  old.emit('message',JSON.stringify({type:'launch',term:1,ids:users.map(p=>p.id)}))
  old.emit('message','{"type":"running","term":1}')
  old.emit('message',JSON.stringify({type:'standbys',term:1,version:8,ids:[first.id,second.id]}))
  old.emit('message','{"type":"away"}')
  assert.equal(room.leader,first.id)
  assert.equal(service.holds.size,1)
  first.aliveAt-=8000
  first.emit('pong')
  second.aliveAt-=8000
  second.emit('message','{"type":"alive"}')
  service.check(users.slice(1))
  assert.equal(room.leader,second.id)
  assert.equal(service.holds.size,2)
  assert.equal(room.peers.size,3)
  assert.equal(room.provisional,true)
  second.emit('message','{"type":"lead","term":2}')
  assert.equal(room.provisional,false)
})
test('a newer ranking can resolve a last-frame mismatch while a stale term cannot change a live leader',()=>{
  const client=new RoomLink({room:'TEST'},{})
  const members=['old','one','two','three'].map((id,n)=>[id,n,0])
  const h={members,plan:{ids:['one','two'],version:1}}
  Object.assign(client,{id:'two',leader:'old',latest:{frame:4,handover:h},deadline:1000})
  const msg={type:'succession',leader:'old',term:1,frame:7,plan:{ids:['three','two'],version:5}}
  client.message('bad',msg)
  client.message('three',{...msg,term:0})
  assert.equal(client.priority(h)[0],'one')
  client.message('three',msg)
  assert.equal(client.priority(h)[0],'three')
  client.message('one',{...msg,plan:h.plan})
  assert.equal(client.priority(h)[0],'three')
  client.term=2;client.leader='three';client.termOrder=client.priority(h)
  client.claim('old',1);client.claim('one',2)
  assert.equal(client.leader,'three')
})

test('dropping the primary moves the second up immediately, then fresh reports replace stale ones',()=>{
  const plan=new BackupPlan(),ids=['a','b','c','d']
  for(const [i,id] of ids.entries())plan.update(id,{...good,power:[10,40,78,100][i]},0)
  assert.deepEqual(plan.choose(0,1,ids).ids,['d','c'])
  const next=plan.choose(5,2,ids.slice(0,3))
  assert.deepEqual(next,{version:2,ids:['c','b']})
  plan.update('a',good,5000)
  assert.equal(plan.choose(5100,155,ids.slice(0,3)).ids[0],'a')
  assert.equal(validPlan(next,1),false)
  assert.equal(validPlan(next,2,[['c',2,0],['b',1,60000]]),false)
})

test('a reserve can use the other peers’ health reports on its first broadcast after takeover',()=>{
  const client=new RoomLink({room:'TEST'},{})
  const members=['old','early','weak','strong','reserve'].map((id,i)=>[id,i,0])
  const sent=[]
  const h={members,plan:{version:3,ids:['weak','reserve']}}
  Object.assign(client,{id:'reserve',leader:'old',latest:{handover:h},
    mesh:{signal:m=>sent.push(m),has:()=>true}})
  client.message('strong',{type:'health',term:1,...good})
  client.message('early',{type:'health',term:1,...good,power:30})
  client.message('stranger',{type:'health',term:1,...good})
  assert.equal(client.backups.reports.size,2)
  client.leader=client.id;client.term=2
  const plan=client.standbys(members.filter(([id])=>!['old','weak'].includes(id)),4,performance.now())
  assert.deepEqual(plan.ids,['strong','early'])
  assert.deepEqual(sent,[{type:'standbys',version:4,term:2,ids:['strong','early']}])
})

test('a returning first reserve waits for the incumbent instead of electing itself on an empty mesh',()=>{
  const client=new RoomLink({room:'TEST'},{countdown(){}})
  const members=['old','first','second'].map((id,i)=>[id,i,0])
  const h={members,plan:{version:1,ids:['first','second']}}
  Object.assign(client,{id:'first',leader:'old',latest:{frame:6,handover:h},played:true,
    lastFrame:performance.now()-9000,deadline:performance.now()+50000,rejoining:true,wokeAt:performance.now()-3000})
  let votes=0
  client.elect=()=>votes++
  client.mesh={roster:new Set(),links:new Map(),has:()=>false,ws:{readyState:0}}
  client.check()
  client.mesh.ws.readyState=1
  client.welcome({id:'first',leader:'second',term:2})
  client.check()
  client.mesh.roster=new Set(['first','second'])
  client.check()
  assert.equal(client.leader,'second')
  assert.equal(client.term,2)
  assert.equal(votes,0)
  client.mesh.roster.delete('second')
  client.check()
  assert.equal(votes,1)
})
