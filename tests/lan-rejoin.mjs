import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {WebSocket} from 'ws'
import {randomBytes} from 'node:crypto'
import {mkdir,mkdtemp,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'

const id=()=>randomBytes(16).toString('hex')
test('room discovery does not accept gameplay, store wallets, or expose private IDs to peers', {timeout:25000},async t=>{
  await mkdir('.qa',{recursive:true})
  const dir=await mkdtemp(resolve('.qa/signalling-'))
  const host=spawn(process.execPath,['tests/signal-host.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...process.env,PORT:'0',BREAKLINE_WALLET_DIR:dir}})
  const stopped=once(host,'exit'),sockets=[]
  t.after(async()=>{for(const p of sockets)p.close();host.kill();await stopped})
  const [line]=await once(host.stdout,'data',{signal:t.signal})
  const name=line.toString().match(/127\.0\.0\.1:\d+/)[0]
  const origin='http://'+name
  async function join(room='PLAY',key=id()+id()){
    const ws=new WebSocket('ws://'+name+'/signal',{origin})
    sockets.push(ws)
    const messages=[]
    ws.on('message',r=>messages.push(JSON.parse(r)))
    await once(ws,'open')
    const first=Promise.race([once(ws,'message'),once(ws,'close')])
    ws.send(JSON.stringify({type:'hello',instance:id(),room,key}))
    const [data]=await first
    return {ws,messages,key,info:typeof data==='number'?{error:data}:JSON.parse(data)}
  }
  const a=await join(),b=await join(),other=await join('NEXT')
  assert.equal(a.info.leader,a.info.id)
  assert.equal(b.info.leader,a.info.id)
  assert.equal(a.info.game,b.info.game)
  assert.notEqual(other.info.game,a.info.game)
  assert.equal((await join('PLAY',a.key)).info.error,4001)
  for(const type of ['input','frame','gear','settlement','wallet','state','offer'])
    a.ws.send(JSON.stringify({type,to:b.info.id,link:id(),input:1,players:[],score:[1,0],sdp:'invalid'}))
  a.ws.send(JSON.stringify({type:'dial',to:other.info.id}))
  await wait(100)
  for(const p of [b,other]){
    assert.ok(!JSON.stringify(p.messages).includes(a.key))
    assert.ok(p.messages.every(m=>['welcome','peers'].includes(m.type)))
  }
  for(let n=2;n<10;n++)await join()
  assert.equal((await join()).info.error,4001)
  const presence=key=>fetch(origin+'/presence',{headers:{'X-Breakline-Player':key}}).then(r=>r.json())
  const removed=once(a.ws,'close')
  a.ws.terminate()
  await removed
  await wait(60)
  const reserved=await presence(a.key)
  assert.equal(reserved.code,'PLAY')
  assert.ok(reserved.remaining>0&&reserved.remaining<=60000)
  const back=await join('PLAY',a.key)
  assert.equal(back.info.id,a.info.id)
  assert.equal(await presence(a.key),null)
  back.ws.send(JSON.stringify({type:'exit'}))
  await once(back.ws,'close')
  assert.equal(await presence(a.key),null)
  assert.equal((await fetch(origin+'/wallet')).status,404)
  assert.equal((await fetch(origin+'/play')).status,404)
  assert.deepEqual(await readdir(dir),[])
})
