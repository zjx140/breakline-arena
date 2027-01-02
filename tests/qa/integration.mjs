// Never import a remote connection string into this test. The parent creates
// a throwaway PostgreSQL instance and hands us its loopback URL.
import assert from 'node:assert/strict'
import {readFileSync,existsSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {Postgres} from '../../server/postgres.mjs'
import {withTestPostgres} from '../../scripts/qa-postgres.mjs'
import {startRun} from './run.mjs'
import {hash,recordRegistration} from '../wan/receipt.mjs'

const token=()=>randomBytes(16).toString('hex')
const origin='https://example.test'
await withTestPostgres(async url=>{
  assert.equal(new URL(url).hostname,'127.0.0.1')
  const store=new Postgres(url)
  await store.init()
  process.env.QA_DATABASE_URL=url
  process.env.QA_DATABASE_ORIGIN=origin
  const register=(username,nickname)=>store.register({username,nickname,password:token()})
  const table=async(t,k,...ids)=>store.all('SELECT * FROM '+t+' WHERE '+k+'=ANY(?::text[]) ORDER BY 1',ids)
  try{
    const a=await register('qa'+'a'.repeat(22),'网测1'),b=await register('player2cafefeed','网测2')
    await store.run('INSERT INTO friendships VALUES (?,?,1)',a.id,b.id)
    const real=token()
    await store.run('INSERT INTO results(user_id,game,round,fingerprint,report) VALUES (?,?,1,?,?)',a.id,real,token(),'{}')
    await store.run('INSERT INTO round_scores VALUES (?,1,?)',real,'{}')
    const snapshot=async()=>hash(JSON.stringify(await Promise.all([
      table('accounts','id',a.id,b.id),table('ledger','user_id',a.id,b.id),table('sessions','user_id',a.id,b.id),
      table('friendships','sender',a.id),table('results','game',real),table('round_scores','game',real)
    ])))
    const before=await snapshot()
    assert.throws(()=>startRun('https://another.test','TEST',['A']),/QA_DATABASE_ORIGIN/)
    const qa=startRun(origin,'RUN1',['网测1','网测2','未注册'])
    const players=[]
    for(const i of [0,1]){
      const nickname='网测'+(i+1)
      const {id,secret}=await register(qa.login(i),nickname)
      const user=await store.user(id)
      await recordRegistration({
        status:()=>200,url:()=>origin+'/api/register',json:()=>({user}),
        headersArray:()=>[{name:'Set-Cookie',value:'__Host-breakline='+secret+'; HttpOnly'}]
      },origin,qa.login(i),nickname,qa.receipt(i))
      assert.ok(!readFileSync(qa.receipt(i),'utf8').includes(secret))
      players.push(user)
    }
    const [x,y]=players
    const owned=await table('ledger','user_id',x.id,y.id)
    assert.equal(owned.length,2)
    const original=JSON.parse(readFileSync(qa.receipt(0)))
    writeFileSync(qa.receipt(0),JSON.stringify({...original,id:a.id}))
    assert.throws(()=>qa.finish(),/unverified-registration/)
    writeFileSync(qa.receipt(0),JSON.stringify({...original,session:'1'.repeat(64)}))
    assert.throws(()=>qa.finish(),/missing-registration-session/)
    writeFileSync(qa.receipt(0),JSON.stringify(original))
    await store.run('INSERT INTO friendships VALUES (?,?,0)',a.id,x.id)
    assert.throws(()=>qa.finish(),/non-test-relationship/)
    await store.run('DELETE FROM friendships WHERE sender=? AND recipient=?',a.id,x.id)
    const match=token(),room=token()
    await store.run('INSERT INTO matches VALUES(?,?,?,?,?)',room,hash('RUN1'),null,Date.now(),token())
    for(const p of [x,y,b])await store.run('INSERT INTO participants VALUES(?,?,?,?,?,?)',room,p.id,token(),p.nickname??'真人',token(),token())
    assert.throws(()=>qa.finish(),/non-test-relationship/)
    await store.run('DELETE FROM participants WHERE game=? AND user_id=?',room,b.id)
    assert.ok(before===await snapshot())
    await store.run('INSERT INTO friendships VALUES(?,?,1)',x.id,y.id)
    await store.run('INSERT INTO listings VALUES(?,?,1,0)',room,'harbor')
    await store.run('INSERT INTO arena_lobby VALUES(?,?,?,?)',original.session,token(),x.id,Date.now()+60000)
    await store.run('INSERT INTO arena_limits VALUES(?,?,1)',hash('login:'+qa.login(0)),Date.now()+30000)
    for(const p of players){
      await store.run('INSERT INTO results(user_id,game,round,fingerprint,report) VALUES(?,?,1,?,?)',p.id,match,token(),'{}')
      await store.entry(p.id,match,1,{kind:'entry',amount:-3000,balance:13000},Date.now())
      await store.entry(p.id,match,1,{kind:'income',amount:200,balance:13200},Date.now())
    }
    const summary=JSON.stringify({result:{players:players.map(p=>({name:p.nickname,bot:false}))}})
    await store.run('INSERT INTO round_scores VALUES(?,1,?)',match,summary)
    await store.run('INSERT INTO results(user_id,game,round,fingerprint,report) VALUES(?,?,1,?,?)',a.id,match,token(),'{}')
    assert.throws(()=>qa.finish(),/non-test-relationship/)
    await store.run('DELETE FROM results WHERE game=? AND user_id=?',match,a.id)
    const pin=token()
    await store.run('INSERT INTO arena_nodes VALUES(?,?)',pin,Date.now()-1000)
    const active={code:'REAL',game:real,peers:[{account:{id:a.id}}]}
    await store.run('UPDATE arena_directory SET state=? WHERE id=1',JSON.stringify({
      rooms:[active,{game:room,code:'RUN1',peers:[{account:{id:x.id},pin}]}],holds:[]}))
    assert.throws(()=>startRun(origin,'RUN1',['A']),/conflict-or-read-only/)
    assert.equal((await table('accounts','id',x.id,y.id)).length,2)
    const counts=qa.finish()
    assert.equal(counts.accounts,2)
    assert.equal(counts.results,2)
    assert.equal(counts.ledger,6)
    assert.equal(counts.matches,1)
    assert.equal(counts.friendships,1)
    assert.equal(counts.arena_nodes,1)
    assert.deepEqual((await store.get('SELECT state FROM arena_directory')).state.rooms,[active])
    assert.equal((await table('accounts','id',x.id,y.id)).length,0)
    assert.equal((await table('ledger','user_id',x.id,y.id)).length,0)
    assert.equal((await table('results','game',match)).length,0)
    assert.equal((await table('round_scores','game',match)).length,0)
    assert.ok(!existsSync(qa.receipt(0)))
    assert.equal(qa.finish(),undefined)
    assert.ok(before===await snapshot())
    const none=startRun(origin,'NONE',['未开始'])
    assert.equal(none.finish().accounts,0)
    const retry=startRun(origin,'SAFE',['网测1'])
    const actor=await register(retry.login(0),'网测1')
    const registered=await store.user(actor.id)
    assert.throws(()=>retry.finish(),/unverified-registration/)
    writeFileSync(retry.receipt(0),JSON.stringify({id:actor.id,created:registered.created,session:hash(actor.secret)}))
    const second=startRun(origin,'NEXT',['网测1'])
    const another=await register(second.login(0),'网测1')
    const saved=await store.user(another.id)
    writeFileSync(second.receipt(0),JSON.stringify({id:another.id,created:saved.created,session:hash(another.secret)}))
    const replay=spawnSync(process.execPath,['tests/qa/run.mjs',retry.id],{windowsHide:true,encoding:'utf8'})
    assert.equal(replay.status,0)
    assert.match(replay.stdout,/QA cleanup verified/)
    assert.equal((await table('accounts','id',actor.id)).length,0)
    assert.equal((await table('accounts','id',another.id)).length,1)
    assert.equal(second.finish().accounts,1)
    assert.ok(before===await snapshot())
    console.log('PASS partial and empty runs, spoofed IDs, invalid sessions, mixed friends and games, exact recovery, real data preserved')
  }finally{await store.close()}
})
