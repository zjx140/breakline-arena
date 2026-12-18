import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readFile} from 'node:fs/promises'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {join,resolve} from 'node:path'
import {Match,STEP} from '../src/match.js'

test('an unavailable account file cannot interrupt other payouts, and retries never duplicate credits',async t=>{
  await mkdir('.qa',{recursive:true})
  const dir=await mkdtemp(resolve('.qa/coin-fault-'))
  const old=process.env.BREAKLINE_WALLET_DIR
  process.env.BREAKLINE_WALLET_DIR=dir
  const store=await import('../src/room-wallet.js?fault')
  const m=new Match()
  const files=[]
  for(let n=0;n<10;n++){
    const id=store.walletId(String(n).repeat(64))
    const p=m.join({name:'seat '+n},store.openBook(id))
    files[p.id]={id,file:join(dir,id+'.json')}
  }
  t.after(()=>{
    t.mock.restoreAll()
    syncBuiltinESMExports()
    if(old===undefined)delete process.env.BREAKLINE_WALLET_DIR
    else process.env.BREAKLINE_WALLET_DIR=old
  })

  let blocked=true
  const {renameSync,writeFileSync}=fs
  t.mock.method(fs,'renameSync',(src,target)=>{
    if(blocked&&target===files[1].file)throw Object.assign(Error('Test file busy'),{code:'EBUSY'})
    return renameSync(src,target)
  })
  t.mock.method(fs,'writeFileSync',(file,...args)=>{
    if(blocked&&file===files[3].file+'.tmp')throw Object.assign(Error('Test full disk'),{code:'ENOSPC'})
    return writeFileSync(file,...args)
  })
  syncBuiltinESMExports()
  m.time=STEP
  m.score=[1400,0]
  m.tick()
  assert.ok(m.finished)
  const disk=async file=>JSON.parse(await readFile(file,'utf8'))
  const verify=async failed=>Promise.all(files.map(async({file,id},seat)=>{
    const amount=seat<5?3600:2200
    const current=store.readRoomWallet(id)
    assert.equal(current.balance,13000+amount)
    assert.equal(current.entries[0].amount,amount)
    assert.deepEqual(current.entries.map(e=>e.kind),['income','entry','welcome'])
    assert.equal(store.roomWalletPending(id),failed.includes(seat))
    assert.equal((await disk(file)).balance,failed.includes(seat)?13000:current.balance)
    assert.equal(m.books.get(seat).receipts.length,1)
  }))
  await verify([1,3])
  store.retryRoomWallets()
  await verify([1,3])
  assert.equal((await disk(files[1].file+'.pending')).balance,16600)
  blocked=false
  // No in-memory state is shared with the newly loaded module.
  const fresh=await import('../src/room-wallet.js?after-restart')
  assert.equal(fresh.readRoomWallet(files[1].id).balance,16600)
  store.retryRoomWallets()
  store.retryRoomWallets()
  await verify([])
})
