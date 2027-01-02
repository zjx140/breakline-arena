import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {join} from 'node:path'
import {Accounts,token,digest} from '../server/accounts.mjs'
import {validateGear} from '../src/gear.js'
import {grants} from '../server/settlement.mjs'
import {Social} from '../server/social.mjs'
import {SignalRooms} from '../src/signalling.js'

async function setup(t){
  const store=new Accounts(':memory:')
  t.after(()=>store.close())
  const rooms=new SignalRooms(grants(store))
  const social=new Social(store,rooms)
  rooms.authority.friends=(a,b)=>social.relation(a,b)?.accepted
  async function register(username){
    const {id,secret}=await store.register({username,nickname:'同名',password:token()})
    const user=store.user(id),tab=token(16)
    return {...user,secret,tab,change:(action,username)=>social.change(user,{action,username}),
      lobby:(view='friends',time)=>social.lobby(user,secret,{tab,view},time)}
  }
  function connect(user,details={}){
    const ws=Object.assign(new EventEmitter(),{readyState:1,log:[],send(raw){this.log.push(JSON.parse(raw))},
      close(status,message){this.readyState=3;this.status=status;this.reason=message;this.emit('close')},
      put(m){this.emit('message',JSON.stringify(m))}})
    rooms.connect(ws,'127.0.0.1',user)
    ws.put({type:'hello',account:user.id,instance:token(16),room:'ROOM',...details})
    return ws
  }
  const a=await register('Alpha'),b=await register('Bravo'),c=await register('Charlie')
  return {a,b,c,register,store,social,rooms,connect}
}

test('membership epoch follows admissions and departures, never a mere socket replacement',async t=>{
  const {a,b,c,connect,rooms}=await setup(t)
  rooms.network.parkAfter=8000
  const first=connect(a),solo=first.log.at(-1)
  assert.match(solo.epoch,/^[0-9a-f]{32}$/)
  const second=connect(b),duo=first.log.at(-1)
  assert.notEqual(duo.epoch,solo.epoch)
  assert.equal(duo.attached,second.id)
  const next=connect(a,{instance:first.instance,game:first.log[0].game})
  assert.equal(next.log[0].continued,true)
  assert.equal(next.log.at(-1).epoch,duo.epoch)
  assert.equal(second.log.at(-1).attached,next.id)
  second.put({type:'exit'})
  assert.notEqual(next.log.at(-1).epoch,duo.epoch)
  connect(c)
  const replaced=next.log.at(-1)
  assert.equal(replaced.ids.length,duo.ids.length)
  assert.notEqual(replaced.epoch,duo.epoch)
})

test('start closes search and direct admission, only the host of the current term can start',async t=>{
  const {a,b,c,connect}=await setup(t)
  const host=connect(a,{listed:true}),room=host.room
  const first=room.startAt
  assert.ok(host.log[0].waitMs>175000&&host.log[0].waitMs<=180000)
  const guest=connect(b)
  const ids=[host.id,guest.id]
  guest.put({type:'launch',term:1,ids})
  host.put({type:'launch',term:2,ids})
  host.put({type:'launch',term:1,ids:[host.id]})
  host.put({type:'launch',term:1,ids:[host.id,host.id]})
  host.put({type:'launch',term:1,ids:[host.id,token(16)]})
  assert.equal(room.started,false)
  assert.equal(c.lobby('rooms').rooms[0].free,8)
  assert.equal(room.startAt,first)
  host.put({type:'launch',term:1,ids})
  assert.equal(room.started,true)
  const [entry]=c.lobby('rooms').rooms
  assert.equal(entry.waiting,false)
  assert.equal(entry.free,0)
  assert.match(connect(c,{intent:'join',listing:entry.listing}).reason,/已开始/)
  assert.match(connect(c).reason,/已开始/)
  const replacement=connect(a,{instance:host.instance,game:room.game})
  assert.equal(replacement.log[0].continued,true)
  assert.equal(replacement.log[0].waitMs,0)
  guest.put({type:'away'})
  assert.equal(b.lobby('rooms').rooms[0].free,1)
  assert.equal(connect(b,{returning:true}).room,room)
  assert.equal(room.startAt,first)
})

test('the original three minute admission deadline survives a host change',async t=>{
  const {a,b,c,connect}=await setup(t)
  const host=connect(a,{listed:true}),room=host.room
  room.startAt=Date.now()+60000
  const guest=connect(b)
  assert.ok(guest.log[0].waitMs>0&&guest.log[0].waitMs<=60000)
  const until=room.startAt
  host.put({type:'exit'})
  assert.equal(room.leader,guest.id)
  assert.equal(room.startAt,until)
  room.startAt=Date.now()
  assert.equal(c.lobby('rooms').rooms[0].waiting,false)
  assert.equal(c.lobby('rooms').rooms[0].connecting,true)
  assert.equal(c.lobby('rooms').rooms[0].free,0)
  assert.match(connect(c,{returning:true}).reason,/已开始/)
})

test('leaving before launch releases a kit, reservations that never started cannot enter later',async t=>{
  const {a,b,c,connect,store}=await setup(t)
  const host=connect(a,{listed:true}),game=host.room.game
  const loadout=()=>store.get('SELECT kit FROM participants WHERE user_id=? AND game=?',b.id,game).kit
  const b1=connect(b,{kit:{primary:'ak'}})
  const initial=loadout()
  b1.put({type:'exit'})
  const changed=validateGear({primary:'ump',secondary:'usp',armorTier:1})
  const b2=connect(b,{kit:changed})
  assert.notEqual(loadout(),initial)
  assert.equal(loadout(),digest(JSON.stringify(changed)))
  b2.put({type:'away'})
  const b3=connect(b,{returning:true,kit:{primary:'ak'}})
  assert.equal(loadout(),digest(JSON.stringify(changed)))
  assert.equal(b3.id,b1.id)
  connect(c).put({type:'away'})
  host.put({type:'launch',term:1,ids:[host.id,b3.id]})
  assert.equal(c.lobby('rooms').rooms[0].free,0)
  assert.match(connect(c,{returning:true}).reason,/已开始/)
  for(const user of [a,b,c])assert.equal(store.user(user.id).balance,16000)
})

test('only accepted friends see presence, scoped to open sessions and live rooms',async t=>{
  const {a,b,c,social,connect}=await setup(t)
  assert.throws(()=>a.change('request','ALPHA'),{status:400})
  assert.throws(()=>a.change('request','missing'),{status:404})
  a.change('request','Ｂｒａｖｏ')
  assert.throws(()=>a.change('accept','Bravo'),{status:409})
  assert.throws(()=>b.change('request','alpha'),{status:409})
  assert.deepEqual(b.lobby().people,[{username:'Alpha',nickname:'同名',relation:'incoming'}])
  const host=connect(a,{listed:false,rules:{mapId:'mall',roundCount:4}})
  assert.equal(b.lobby().people[0].room,undefined)
  assert.equal(c.lobby('rooms').rooms.length,0)
  assert.equal(connect(c,{intent:'join',friend:'Alpha'}).status,4003)
  b.change('accept','Alpha')
  const [friend]=b.lobby().people
  assert.equal(friend.status,'playing')
  assert.equal(friend.room.code,'ROOM')
  assert.equal(friend.room.mapId,'mall')
  assert.equal(friend.room.rounds,4)
  assert.ok(!JSON.stringify(friend).includes(a.id))
  const second=connect(b,{intent:'join',friend:'Alpha',listing:friend.room.listing})
  assert.equal(a.lobby().people[0].status,'same')
  second.put({type:'exit'})
  assert.equal(a.lobby().people[0].status,'online')
  social.leave(b.secret)
  assert.equal(a.lobby().people[0].status,'offline')
  b.lobby('ping',10000)
  assert.equal(a.lobby('friends',10005).online,1)
  assert.equal(a.lobby('friends',40001).online,0)
  b.change('remove','Alpha')
  assert.deepEqual(a.lobby().people,[])
  assert.equal(connect(b,{intent:'join',friend:'Alpha',listing:friend.room.listing}).status,4003)
  host.put({type:'exit'})
  a.change('request','Bravo');b.change('decline','Alpha')
  a.change('request','Bravo');a.change('cancel','Bravo')
  assert.equal(b.lobby().incoming,0)
})

test('listings exclude private data, stale selections never create or replace a game, holds count toward capacity',async t=>{
  const {a,b,c,connect,register,rooms}=await setup(t)
  assert.equal(connect(a,{intent:'join'}).status,4003)
  assert.equal(rooms.rooms.size,0)
  const host=connect(a,{intent:'create',listed:true})
  assert.equal(connect(b,{intent:'create'}).status,4001)
  const [entry]=b.lobby('rooms').rooms
  assert.equal(entry.free,9)
  assert.equal(entry.waiting,true)
  assert.deepEqual(Object.keys(entry).sort(),['code','free','host','humans','listing','mapId','rounds','waiting'])
  assert.notEqual(entry.listing,host.room.game)
  host.put({type:'exit'})
  assert.equal(connect(b,{intent:'join',listing:entry.listing}).status,4003)
  const next=connect(a,{intent:'create',listed:true})
  assert.equal(connect(b,{intent:'join',listing:entry.listing}).status,4003)
  const seat=connect(b,{intent:'join'})
  for(let i=0;i<8;i++)connect(await register('Full'+i))
  assert.equal(c.lobby('rooms').rooms[0].free,0)
  seat.put({type:'away'})
  assert.equal(c.lobby('rooms').rooms[0].free,0)
  assert.equal(connect(c).status,4001)
  assert.equal(b.lobby('rooms').rooms[0].free,1)
  assert.equal(connect(b,{returning:true}).room,next.room)
})

test('only the current owner can mark a sealed roster live and a loading handoff preserves slots',async t=>{
  const {a,b,c,connect}=await setup(t)
  const host=connect(a,{rules:{mapId:'canyon',difficulty:2,roundCount:1,custom:'discard-me'}})
  const next=connect(b),last=connect(c)
  const room=host.room,ids=[host.id,next.id,last.id]
  const lobby=last.log.at(-1)
  assert.equal(lobby.rules.mapId,'canyon')
  assert.equal(lobby.rules.custom,undefined)
  assert.deepEqual(ids.map(id=>lobby.slots[id]),[0,5,1])
  host.put({type:'running',term:1})
  assert.equal(room.live,false)
  host.put({type:'launch',term:1,ids})
  last.put({type:'running',term:1})
  assert.equal(room.live,false)
  host.put({type:'exit'})
  assert.equal(room.leader,next.id)
  assert.equal(room.term,2)
  assert.equal(room.lineup[next.id],5)
  assert.equal(last.log.at(-1).slots[last.id],1)
  next.put({type:'running',term:1})
  assert.equal(room.live,false)
  next.put({type:'running',term:2})
  assert.equal(room.live,true)
  assert.equal(last.log.at(-1).live,true)
})

test('signaling refuses relay requests, relayed candidates, and game packets even in the same room',async t=>{
  const {a,b,c,connect}=await setup(t)
  const host=connect(a),peer=connect(b),other=connect(c,{room:'ELSE'})
  const link=token(16)
  const route={to:peer.id,link}
  const lobbyMessages=peer.log.length
  host.put({type:'dial',to:peer.id})
  host.put({...route,type:'ice',candidate:'candidate:1 1 udp 2 192.0.2.1 4123 typ host'})
  assert.equal(peer.log.length,lobbyMessages,'no negotiation before launch')
  host.put({type:'launch',term:1,ids:[host.id,peer.id]})
  const prior=peer.log.length
  for(const type of ['bridge','relay','frame','action','input'])host.put({...route,type,data:'{}',links:[link]})
  const candidate='candidate:1 1 udp 2 192.0.2.1 4123 typ relay'
  host.put({...route,type:'ice',candidate})
  host.put({...route,type:'offer',sdp:'v=0\\r\\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\\r\\na='+candidate+'\\r\\n'})
  other.put({...route,type:'dial'})
  assert.equal(peer.log.length,prior)
  host.put({...route,type:'ice',candidate:candidate.replace('relay','srflx')})
  assert.equal(peer.log.at(-1).type,'ice')
  assert.equal(peer.log.at(-1).from,host.id)
  assert.doesNotMatch(JSON.stringify(peer.log),/approvalKey|approval_key|password|account|secret|verifier/)
})

test('friendships and requests survive a restart, presence does not',async t=>{
  await mkdir('.qa',{recursive:true})
  const file=join(await mkdtemp('.qa/social-'),'accounts.sqlite')
  let store=new Accounts(file)
  t.after(()=>store.close())
  const register=async username=>store.register({username,password:token()})
  const a=await register('Forest'),b=await register('River'),c=await register('Lake')
  const social=new Social(store,new SignalRooms())
  social.change(a,{action:'request',username:'River'})
  social.change(b,{action:'accept',username:'Forest'})
  social.change(c,{action:'request',username:'Forest'})
  social.lobby(b,b.secret,{tab:token(16)})
  store.close()
  store=new Accounts(file)
  const after=new Social(store,new SignalRooms())
  const result=after.lobby(a,a.secret,{tab:token(16),view:'friends'})
  assert.equal(result.incoming,1)
  assert.equal(result.online,0)
  assert.deepEqual(result.people.map(p=>[p.username,p.relation,p.status]),
    [['Lake','incoming',undefined],['River','friend','offline']])
})
