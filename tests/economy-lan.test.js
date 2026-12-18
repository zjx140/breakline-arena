import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {on,once} from 'node:events'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {randomBytes} from 'node:crypto'
import {WebSocket} from 'ws'
import {walletId} from '../src/room-wallet.js'
import {account,budgetGear} from '../src/economy.js'

test('private server accounts, price checks, reconnect and low-balance admission', {timeout:25000}, async t=>{
  const probe=createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(done=>probe.close(done))
  await mkdir('.qa',{recursive:true})
  const directory=await mkdtemp(resolve('.qa/coin-test-'))
  const service=spawn(process.execPath,['server.mjs'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...process.env,PORT:String(port),BREAKLINE_WALLET_DIR:directory}})
  const finished=once(service,'exit')
  const connections=[]
  t.after(async()=>{
    for(const ws of connections)ws.terminate()
    service.kill()
    await finished
  })
  await Promise.race([once(service.stdout,'data'),finished.then(()=>assert.fail('Server failed to start'))])
  const host='127.0.0.1:'+port
  const profile=()=>randomBytes(32).toString('hex')
  const file=key=>resolve(directory,walletId(key)+'.json')
  const stored=async key=>JSON.parse(await readFile(file(key),'utf8'))
  async function connect(key,options={}){
    const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
    connections.push(ws)
    const iterator=on(ws,'message',{signal:t.signal,close:['close']})
    const send=msg=>ws.send(JSON.stringify(msg))
    const read=async(type)=>{
      for(;;){
        const packet=await iterator.next()
        assert.ok(!packet.done,'Missing '+type)
        const message=JSON.parse(packet.value[0])
        if(message.type===type)return message
      }
    }
    await once(ws,'open')
    send({type:'join',room:'COIN22',playerKey:key,balance:99999999,owned:['ak'],...options})
    return {ws,send,read}
  }

  const key=profile(),other=profile()
  const a=await connect(key,{name:'A'})
  const {id}=await a.read('ready')
  const wallet=(await a.read('wallet')).book
  assert.equal(wallet.balance,13000)
  assert.equal(wallet.current.spent,3000)
  assert.deepEqual(wallet.owned,['ak','usp','armor3'])
  const lookup=(id,origin='http://'+host)=>fetch('http://'+host+'/wallet',{headers:{
    Origin:origin,...(id?{'X-Breakline-Player':id}:{})
  }})
  const [noKey,foreign,missing,found]=await Promise.all([lookup(),lookup(key,'http://example.invalid'),lookup(profile()),lookup(key)])
  assert.equal(noKey.status,403)
  assert.equal(foreign.status,403)
  assert.equal(missing.status,204)
  assert.equal(found.status,200)
  assert.match(found.headers.get('cache-control'),/no-store/)
  const balanceCopy=await found.json()
  assert.equal(balanceCopy.balance,wallet.balance)
  assert.deepEqual(balanceCopy.entries,wallet.entries)
  assert.equal(balanceCopy.hostPending,false)
  assert.ok(!JSON.stringify(balanceCopy).includes(key))
  const b=await connect(other,{name:'A'})
  await b.read('ready')
  assert.equal((await b.read('wallet')).book.balance,13000)
  const before=await b.read()
  for(const privateText of [key,other,'entries','balance','owned','receipts'])assert.ok(!JSON.stringify(before).includes(privateText))
  const duplicate=await connect(key)
  const [code]=await once(duplicate.ws,'close')
  assert.equal(code,4001)
  const offer={type:'gear',order:1,round:1,life:before.players[id].life,primary:'m4'}
  a.send({...offer,cost:0,discount:true,owned:['m4'],balance:9999999})
  const rejected=await a.read('gearResult')
  assert.match(rejected.error,/价格/)
  a.send({...offer,order:2,cost:2050})
  assert.equal((await a.read('gearResult')).cost,2050)
  assert.equal((await stored(key)).balance,13000,'no charge for a pending change before spawn')
  const done=once(a.ws,'close')
  a.ws.close()
  await done
  while(!(await b.read()).players[id].bot){}
  const again=await connect(key,{name:'Renamed'})
  assert.equal((await again.read('ready')).id,id)
  const returned=(await again.read('wallet')).book
  assert.equal(returned.balance,13000)
  assert.equal(returned.entries.filter(e=>e.kind==='entry').length,1)
  assert.equal(returned.entries.filter(e=>e.kind==='welcome').length,1)

  const broke=profile()
  await writeFile(file(broke),JSON.stringify(account({balance:100})))
  const denied=await connect(broke)
  const funds=await denied.read('funds')
  assert.equal(funds.book.balance,2400)
  assert.equal(funds.cost,3000)
  assert.equal((await stored(broke)).balance,2400)
  const economy=await connect(broke,budgetGear)
  const seat=(await economy.read('ready')).id
  const after=(await economy.read('wallet')).book
  assert.equal(after.balance,500)
  assert.deepEqual(after.entries.map(e=>e.kind),['entry','aid'])
  const quit=once(economy.ws,'close')
  economy.ws.close()
  await quit
  while(!(await b.read()).players[seat].bot){}
  const reconnect=await connect(broke,budgetGear)
  await reconnect.read('ready')
  assert.equal((await reconnect.read('wallet')).book.balance,500)
  assert.deepEqual((await stored(broke)).entries.map(e=>e.kind),['entry','aid'])
})
