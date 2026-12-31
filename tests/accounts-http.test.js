import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {resolve} from 'node:path'
import {WebSocket} from 'ws'
import {token} from '../server/accounts.mjs'

test('only the signed-in account can discover rooms or access private receipts', {timeout:45000},async t=>{
  await mkdir('.qa',{recursive:true})
  const dir=await mkdtemp(resolve('.qa/center-http-'))
  const service=spawn(process.execPath,['server.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],env:{
    ...process.env,BREAKLINE_ORIGIN:'',BREAKLINE_TLS_CERT:'',BREAKLINE_TLS_KEY:'',BREAKLINE_HOST:'127.0.0.1',BREAKLINE_DATA_DIR:dir,PORT:'0'}})
  const closed=once(service,'exit'),peers=[]
  t.after(async()=>{for(const sock of peers)sock.terminate();service.kill();await closed})
  const [line]=await once(service.stdout,'data',{signal:AbortSignal.timeout(14000)})
  const address=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  const password='a test phrase '+token()
  const call=(path,data,{cookie='',id='',origin=address}={})=>fetch(address+path,{
    method:data?'POST':'GET',headers:{'Content-Type':'application/json',origin,cookie,'X-Breakline-Account':id},
    body:data?JSON.stringify(data):undefined})
  const join=(auth={},code='JOIN')=>new Promise((done,reject)=>{
    const ws=new WebSocket(address.replace('http:','ws:')+'/signal',{origin:address,headers:{cookie:auth.cookie??''}})
    peers.push(ws)
    ws.on('unexpected-response',(_,res)=>{res.resume();done({status:res.statusCode})})
    ws.on('open',()=>ws.send(JSON.stringify({type:'hello',account:auth.id,instance:token(16),room:code})))
    ws.once('message',raw=>done({ws,hello:JSON.parse(raw)}))
    ws.once('close',status=>done({status}))
    ws.on('error',reject)
  })
  const reg=async username=>{
    const res=await call('/api/register',{username,password,nickname:'同名'})
    assert.equal(res.status,200)
    const cookie=res.headers.get('set-cookie')
    assert.match(cookie,/HttpOnly; SameSite=Strict/)
    const data=await res.json()
    assert.ok(!/password|verifier|salt|session|approvalKey/.test(JSON.stringify(data)))
    return {cookie:cookie.split(';')[0],id:data.user.id}
  }
  assert.deepEqual(await (await call('/api/session')).json(),{user:null})
  assert.equal((await call('/api/transactions')).status,401)
  assert.equal((await call('/api/settlements',{})).status,401)
  assert.equal((await call('/api/lobby',{tab:token(16)})).status,401)
  assert.equal((await call('/api/friends',{action:'request',username:'Alpha'})).status,401)
  assert.equal(await (await call('/healthz')).text(),'ok')
  const html=await (await call('/')).text()
  assert.ok(html.includes('name="breakline-center"'))
  assert.ok(!html.includes('data:image/png;base64,'))
  const art=html.match(/\/art\/[a-f0-9]{64}\.png/)[0]
  const background=await call(art)
  assert.equal(background.headers.get('content-type'),'image/png')
  assert.match(background.headers.get('cache-control'),/immutable/)
  await background.body.cancel()
  assert.equal((await call('/art/accounts.sqlite')).status,404)
  assert.equal((await call('/presence')).status,401)
  assert.equal((await call('/api/register',{username:'alpha',password},{origin:'https://foreign.invalid'})).status,403)
  assert.equal((await join()).status,401)
  assert.equal((await call('/accounts.sqlite')).status,404)
  const a=await reg('Alpha'),b=await reg('Bravo')
  const compact=async auth=>(await fetch(address+'/api/session',{headers:{cookie:auth.cookie,
    'X-Breakline-View':'compact'}})).json()
  const initial=await compact(a)
  assert.equal(initial.compact,true)
  assert.deepEqual(initial.wallet,{balance:16000})
  assert.equal(initial.user.id,a.id)
  assert.equal((await call('/api/history?view=summary')).status,401)
  assert.equal((await call('/api/history?game=abc',null,a)).status,400)
  assert.equal((await call('/api/history?game='+token(16),null,b)).status,404)
  assert.equal((await call('/api/history?view=summary&before=none',null,b)).status,400)
  const summary=await (await call('/api/history?view=summary',null,a)).json()
  assert.deepEqual(summary.results,[])
  assert.equal(summary.career.completed,0)
  assert.equal((await call('/api/history?view=summary&before=NaN',null,a)).status,400)
  assert.equal((await call('/api/transactions',null,a)).status,200)
  assert.equal((await call('/api/transactions?before=Infinity',null,a)).status,400)
  assert.notEqual(a.id,b.id)
  const request={action:'request',username:'Bravo'}
  assert.equal((await call('/api/friends',request,{...a,id:b.id})).status,401)
  assert.equal((await call('/api/friends',request,{...a,origin:'https://other.invalid'})).status,403)
  assert.equal((await call('/api/friends',request,a)).status,200)
  assert.equal((await call('/api/friends',{action:'accept',username:'Alpha'},b)).status,200)
  const lookup={tab:token(16),view:'friends'}
  await call('/api/lobby',lookup,a)
  const seen=await (await call('/api/lobby',lookup,b)).json()
  assert.equal(seen.people[0].status,'online')
  assert.ok(!JSON.stringify(seen).includes(a.id))
  await call('/api/lobby',{...lookup,view:'leave'},a)
  assert.equal((await (await call('/api/lobby',lookup,b)).json()).online,0)
  assert.equal((await call('/api/profile',{nickname:'玩家乙'},{cookie:a.cookie,id:b.id})).status,401)
  assert.equal((await call('/api/transactions?before=-1',null,a)).status,400)
  assert.equal((await call('/api/settlements',{game:token(16),balance:1000000},a)).status,400)
  const helloA=await join(a)
  const helloB=await join(b)
  assert.equal(helloA.hello.game,helloB.hello.game)
  assert.notEqual(helloA.hello.id,helloB.hello.id)
  assert.equal(helloA.hello.approvalKey,undefined)
  assert.equal(helloB.hello.approvalKey,undefined)
  const order={game:helloA.hello.game,round:1,gear:{armorTier:5},cost:880,discount:true}
  assert.equal((await call('/api/gear-approval',order)).status,401)
  const signature=await (await call('/api/gear-approval',order,a)).json()
  assert.match(signature.mac,/^[0-9a-f]{64}$/)
  assert.deepEqual(Object.keys(signature).sort(),['cost','discount','mac','round'])
  assert.equal((await join(a,'OTHER')).status,4001)
  const removed=once(helloA.ws,'close')
  helloA.ws.terminate();await removed
  const presence=await (await call('/presence',null,a)).json()
  assert.equal(presence.code,'JOIN')
  assert.equal(await (await call('/presence',null,b)).json(),null)
  const other=await call('/api/login',{username:'Alpha',password})
  const second={cookie:other.headers.get('set-cookie').split(';')[0],id:a.id}
  const resumed=await join(second)
  assert.equal(resumed.hello.id,helloA.hello.id)
  assert.equal(resumed.hello.approvalKey,undefined)
  assert.deepEqual(await (await call('/api/gear-approval',order,second)).json(),signature)
  assert.equal((await call('/api/logout',{},a)).status,200)
  assert.deepEqual(await compact(a),{user:null})
  assert.equal((await call('/api/history?view=summary',null,a)).status,401)
  assert.equal((await join(a)).status,401)
  assert.equal((await call('/api/history',null,a)).status,401)
  const next=await call('/api/password',{current:password,password:password+' updated'},second)
  assert.equal(next.status,200)
  assert.equal((await call('/api/transactions',null,second)).status,401)
  assert.equal((await call('/api/login',{username:'Alpha',password})).status,401)
  assert.equal((await call('/api/login',{username:'alpha',password:password+' updated'})).status,200)
})
