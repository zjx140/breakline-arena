// Local-only estimate. Replay the server-visible control and settlement
// traffic of a room and count bytes returned by real Postgres.
// It uses a temporary, isolated DB and synthetic data. A compressed
// timetable samples repeated operations, not the passage of wall time.
import {execFileSync,spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
import {writeFileSync} from 'node:fs'
import {WebSocket} from 'ws'
import pg from 'pg'
import {cloudServer} from '../server/cloud.mjs'
import {protocol} from '../src/direct.js'
import {PeerRoom} from '../src/peer-room.js'
import {validateGear} from '../src/gear.js'
import {STEP} from '../src/rules.js'
import assert from 'node:assert/strict'
const token=()=>randomBytes(16).toString('hex')
const seats=Number(process.env.QA_SEATS??10)
const recover=process.env.QA_RECOVER==='1'
assert.ok(Number.isInteger(seats)&&seats>=2&&seats<=10)
const interval=Math.min(15000,4000*seats)
const password=token()
const docker=(...args)=>execFileSync('docker',args,{windowsHide:true,encoding:'utf8',env:{...process.env,POSTGRES_PASSWORD:password},stdio:['ignore','pipe','inherit']}).trim()
const id=docker('run','--rm','--detach','--env','POSTGRES_PASSWORD','-p','127.0.0.1::5432','--tmpfs','/var/lib/postgresql/data','postgres:17-alpine')
let pgBytes=0,httpBytes=0
const original=pg.Client.prototype.connect
pg.Client.prototype.connect=function(...args){
  this.connection.stream.on('data',b=>pgBytes+=b.length)
  return original.apply(this,args)
}
const cases=[],nodes=[]
const output=process.argv[2]
if(output&&!/^\.qa\/[a-z0-9-]+\.json$/.test(output))throw Error('Save only to a new QA JSON file')
async function batch(users,fn){return Promise.all(users.map(fn))}
async function api(u,path,data){
  const headers={'Content-Type':'application/json',origin:u.url,'X-Breakline-View':'compact'}
  if(u.cookie)Object.assign(headers,{cookie:u.cookie,'x-breakline-account':u.account})
  const result=await fetch(u.url+path,{headers,method:data?'POST':'GET',body:data?JSON.stringify(data):undefined})
  const bytes=await result.arrayBuffer()
  httpBytes+=bytes.byteLength
  assert.ok(result.ok,path+' '+result.status+' '+Buffer.from(bytes).toString().slice(0,64))
  if(!u.cookie)u.cookie=result.headers.get('set-cookie').split(';')[0]
  return JSON.parse(Buffer.from(bytes))
}
try{
  const port=docker('port',id,'5432/tcp').match(/^127\.0\.0\.1:(\d+)$/)[1]
  for(let n=0;n<40;n++){
    if(!spawnSync('docker',['exec',id,'pg_isready','-h','127.0.0.1','-U','postgres'],{windowsHide:true,stdio:'ignore'}).status)break
    await wait(400)
  }
  const url='postgres://postgres:'+password+'@127.0.0.1:'+port+'/postgres'
  const settings={mapId:'harbor',roundCount:1,difficulty:1},kit=validateGear({})
  for(let i=0;i<seats;i++){
    const node=cloudServer({url,local:true})
    node.server.listen(0,'127.0.0.1')
    await once(node.server,'listening')
    node.url='http://127.0.0.1:'+node.server.address().port
    await node.db.init()
    nodes.push(node)
  }
  const db=nodes[0].db,users=[]
  for(let i=0;i<seats;i++){
    const u={url:nodes[0].url,tab:token(),instance:token(),nickname:'网测玩家'+i}
    const reg=await api(u,'/api/register',{username:'player'+i+token().slice(0,8),nickname:u.nickname,password:token()})
    u.account=reg.user.id
    users.push(u)
  }
  for(let i=0;i<seats;i++)for(let j=0;j<i;j++)await db.run('INSERT INTO friendships VALUES (?,?,1)',users[i].account,users[j].account)
  for(const [history,count] of [[0,1],...[...new Set([1,2,Math.min(4,seats),seats])].map(n=>[20,n])]){
    const room=token().slice(0,8).toUpperCase(),info={seats,history,count,interval}
    async function sample(name,fn,scale=1){
      const a=pgBytes,b=httpBytes
      await fn()
      await wait(40)
      info[name]=Math.round((pgBytes-a)*scale)
      if(httpBytes>b)info['payload_'+name]=Math.round((httpBytes-b)*scale)
    }
    for(const [i,u] of users.entries())u.url=nodes[i%count].url
    await sample('start',async()=>batch(users,async u=>{
      const account=await api(u,'/api/session')
      assert.equal(account.wallet.results,undefined)
      await api(u,'/presence')
    }))
    async function join(u,resume=false,continued=resume){
      const original=u.hello
      const ws=new WebSocket(u.url.replace('http:','ws:')+'/signal',{origin:u.url,headers:{cookie:u.cookie}})
      ws.on('error',err=>console.warn('ws',err.code))
      u.epoch=null
      ws.on('message',raw=>{
        const msg=JSON.parse(raw)
        if(msg.type==='peers'){
          u.epoch=msg.epoch
          u.started=!!msg.started
          u.live=!!msg.live
        }
      })
      await once(ws,'open')
      const welcome=once(ws,'message',{signal:AbortSignal.timeout(4000)})
      ws.send(JSON.stringify({type:'hello',room,protocol,account:u.account,instance:u.instance,kit,rules:settings,
        game:resume?u.hello.game:undefined,term:1}))
      u.hello=JSON.parse((await welcome)[0])
      assert.equal(u.hello.type,'welcome')
      if(!u.epoch)await once(ws,'message',{signal:AbortSignal.timeout(4000)})
      assert.ok(u.epoch)
      if(resume){
        assert.equal(u.hello.continued,continued)
        assert.equal(u.hello.game,original.game)
        assert.equal(u.hello.id,original.id)
      }
      u.ws=ws
      for(const n of nodes){clearInterval(n.directory.timer);n.directory.timer=null}
    }
    async function park(u){
      const ack=new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Missing lease ack')),6000)
        u.ws.on('message',raw=>{
          const msg=JSON.parse(raw)
          if(msg.type==='parked'){clearTimeout(timer);resolve(msg)}
        })
      })
      u.ws.send(JSON.stringify({type:'park',epoch:u.epoch}))
      const msg=await ack
      assert.equal(msg.epoch,u.epoch)
      u.lease=msg.lease
      return msg.interval
    }
    const keep=u=>api(u,'/api/seat',{action:'keep',lease:u.lease,epoch:u.epoch})
    async function phase(type,flag){
      users[0].ws.send(JSON.stringify({type,term:1,ids:users.map(u=>u.hello.id)}))
      for(let i=0;i<120&&!users.every(u=>u[flag]);i++)await wait(25)
      assert.ok(users.every(u=>u[flag]),'Missing '+type+' confirmation')
    }
    await sample('join',async()=>{
      const [host,second]=users
      await join(host)
      if(seats<10){
        assert.equal(await park(host),4000)
        if(history===0)assert.equal((await keep(host)).live,true)
        await join(second)
        assert.equal((await keep(host)).live,false)
        await join(host,true)
        if(history===0)assert.equal((await keep(host)).live,false,'the retired seat must stay invalid')
      }else await join(second)
      for(const u of users.slice(2))await join(u)
      await phase('launch','started')
    })
    // Connection negotiation is the only peer-to-peer signaling carried by
    // these servers. Traffic after negotiation travels directly over RTC.
    async function negotiate(rejoining){
      for(const [i,a] of users.entries())for(const b of users.slice(i+1)){
        if(rejoining&&a!==rejoining&&b!==rejoining)continue
        const link=token()
        for(const [src,dst,type] of [[a,b,'offer'],[b,a,'answer']]){
          const sdp='v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=ice-ufrag:'+token()+'\r\na=ice-pwd:'+token()+'\r\na=fingerprint:sha-256 '+token()+token()+'\r\na=mid:0\r\na=sctp-port:5000\r\na=max-message-size:262144\r\n'
          src.ws.send(JSON.stringify({type,to:dst.hello.id,link,sdp}))
          for(const kind of ['host','srflx'])src.ws.send(JSON.stringify({type:'ice',link,to:dst.hello.id,
            candidate:'candidate:1 1 udp 123 192.0.2.10 23456 typ '+kind+' generation 0 ufrag '+token()+' network-cost 999'}))
        }
      }
      await wait(320)
    }
    await sample('ice',async()=>{
      await negotiate()
      await phase('running','live')
    })
    await sample('standby',async()=>{
      for(let i=0;i<4;i++)users[0].ws.send(JSON.stringify({type:'standbys',term:1,version:i+1,
        ids:users.slice(1).sort((a,b)=>(i%2?1:-1)*a.hello.id.localeCompare(b.hello.id)).slice(0,2).map(u=>u.hello.id)}))
      await wait(150)
    },3)
    // 12 standby changes during staggered entry. Two badge refreshes per
    // person (before and after). Charge full-room query sizes for both.
    await sample('lobby',async()=>{
      const results=await batch(users,u=>api(u,'/api/lobby',{tab:u.tab,view:'ping'}))
      assert.ok(results.every(v=>v.online===seats-1))
    },2)
    // Approximately 30s setup / 270s stable. Sample 10 three-second
    // server batches, then staggered authenticated renewals per seat.
    await sample('leases',async()=>{
      for(let n=0;n<2;n++)await batch(nodes.slice(0,count),s=>s.directory.heartbeat())
    },5)
    await sample('park',async()=>{
      await batch(users,async u=>assert.equal(await park(u),interval))
      await wait(150)
    })
    await sample('renew',async()=>{
      for(let i=0;i<2;i++){
        const response=await batch(users,keep)
        assert.ok(response.every(r=>r.live))
      }
    },Math.ceil(270000/interval)/2)
    if(recover)await sample('reconnect',async()=>{
      const returning=users.at(-1),others=users.slice(0,-1)
      await api(returning,'/api/seat',{action:'away',lease:returning.lease})
      for(const u of others)await join(u,true)
      await batch(others,park)
      await join(returning,true,false)
      assert.equal((await keep(others[0])).live,false)
      for(const u of others)await join(u,true)
      await negotiate(returning)
      await batch(users,park)
    })
    const simulation=PeerRoom.create(settings,{buffered:()=>0,deliver(){}})
    for(const u of users)simulation.join(u.hello.id,{...kit,name:u.nickname},0)
    const sim=simulation.sim
    sim.score=[3365,3435];sim.time=STEP
    simulation.tick(1000)
    simulation.broadcast(1010)
    const packet=simulation.feed.state
    const receipt={game:users[0].hello.game,...settings,bonusRule:packet.bonusRule,report:packet.handover.reports.at(-1)}
    assert.equal(receipt.report.payees.length,seats)
    await sample('settle',async()=>{
      const results=await batch(users,u=>api(u,'/api/settlements',receipt))
      for(const [i,result] of results.entries())if(result.pending)await api(users[i],'/api/settlements',receipt)
    })
    await sample('close',async()=>{
      await api(users[0],'/api/seat',{action:'done',lease:users[0].lease})
    })
    const saved=await db.get(`SELECT
      (SELECT SUM(pg_column_size(r)) FROM results r WHERE game=?) +
      (SELECT SUM(pg_column_size(l)) FROM ledger l WHERE game=?) +
      (SELECT SUM(pg_column_size(s)) FROM round_scores s WHERE game=?) AS bytes`,
      receipt.game,receipt.game,receipt.game)
    info.savedRowBytes=Number(saved.bytes)
    if(history===0){
      await db.run(`INSERT INTO results(user_id,game,round,fingerprint,report)
        SELECT user_id,md5(i::text),round,fingerprint,report FROM results CROSS JOIN generate_series(1,19) i`)
      await db.run(`INSERT INTO ledger(user_id,game,round,kind,amount,balance,created,details)
        SELECT user_id,md5(i::text),round,kind,amount,balance,created,details FROM ledger CROSS JOIN generate_series(1,19) i WHERE game IS NOT NULL`)
    }
    const value=['start','join','ice','standby','lobby','leases','park','renew','settle','close'].reduce((a,k)=>a+info[k],0)
    info.mbPerHour=(value+(info.reconnect??0))*12/1e6
    info.neonHours=5000/info.mbPerHour
    if(history===20){
      const user=users[0]
      let list
      await sample('viewSummary',async()=>{list=await api(user,'/api/history?view=summary')})
      assert.equal(list.results.length,20)
      assert.equal(list.results[0].id,users[0].hello.game)
      assert.equal(list.results[0].players,undefined)
      await sample('viewSummaryWarm',async()=>{await api(user,'/api/history?view=summary')})
      await sample('viewDetails',async()=>{await api(user,'/api/history?game='+list.results[0].id)})
      await sample('viewDetailsWarm',async()=>{await api(user,'/api/history?game='+list.results[0].id)})
      await sample('ledger',async()=>{await api(user,'/api/transactions')})
      await sample('ledgerWarm',async()=>{await api(user,'/api/transactions')})
    }
    cases.push(info)
    console.log(JSON.stringify(info))
    if(output)writeFileSync(output,JSON.stringify(cases,null,2))
  }
}finally{
  for(const n of nodes){n.directory.disconnect();n.directory.bus.stop();n.server.close();await n.db.close()}
  if(/^[0-9a-f]{64}$/.test(id))docker('stop','--timeout','3',id)
}
