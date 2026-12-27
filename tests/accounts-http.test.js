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
  assert.equal((await call('/presence')).status,401)
  assert.equal((await call('/api/register',{username:'alpha',password},{origin:'https://foreign.invalid'})).status,403)
  assert.equal((await join()).status,401)
  assert.equal((await call('/accounts.sqlite')).status,404)
  const a=await reg('Alpha'),b=await reg('Bravo')
  assert.notEqual(a.id,b.id)
  assert.equal((await call('/api/profile',{nickname:'玩家乙'},{cookie:a.cookie,id:b.id})).status,401)
  assert.equal((await call('/api/transactions?before=-1',null,a)).status,400)
  assert.equal((await call('/api/settlements',{game:token(16),balance:1000000},a)).status,400)
  const helloA=await join(a)
  const helloB=await join(b)
  assert.equal(helloA.hello.game,helloB.hello.game)
  assert.notEqual(helloA.hello.id,helloB.hello.id)
  assert.notEqual(helloA.hello.approvalKey,helloB.hello.approvalKey)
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
  assert.equal(resumed.hello.approvalKey,helloA.hello.approvalKey)
  assert.equal((await call('/api/logout',{},a)).status,200)
  assert.equal((await join(a)).status,401)
  assert.equal((await call('/api/history',null,a)).status,401)
  const next=await call('/api/password',{current:password,password:password+' updated'},second)
  assert.equal(next.status,200)
  assert.equal((await call('/api/transactions',null,second)).status,401)
  assert.equal((await call('/api/login',{username:'Alpha',password})).status,401)
  assert.equal((await call('/api/login',{username:'alpha',password:password+' updated'})).status,200)
})
