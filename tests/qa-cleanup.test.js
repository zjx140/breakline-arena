import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {validateRun} from './qa/database.mjs'
import {browserOptions,finishBrowser,interruptible,startRun} from './qa/run.mjs'
import {hash,loginFor,recordRegistration} from './wan/receipt.mjs'
import {imageNames,removeImage} from './wan/lab.mjs'
import {localServerEnv,qaEnv} from '../scripts/qa-env.mjs'
const run={id:randomBytes(24).toString('hex'),origin:'https://example.test',room:'1234ABCD',names:['同名','同名']}

test('a run derives its logins, never accepts an account name for removal',()=>{
  const users=validateRun({...run,logins:['a-real-player']})
  assert.equal(users.length,2)
  assert.ok(users.every(u=>/^qa[0-9a-f]{22}$/.test(u)))
  assert.notEqual(users[0],users[1])
  assert.notEqual(users[0],loginFor(randomBytes(24).toString('hex'),0))
  assert.throws(()=>validateRun({...run,id:'../anything'}))
  assert.throws(()=>validateRun({...run,names:Array(12).fill('many')}))
  assert.throws(()=>startRun('http://example.test','ROOM',run.names))
  assert.equal(startRun(null,'LOCAL',run.names),null)
})
test('registration evidence needs a successful response from this origin and never stores a cookie',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'breakline-evidence-')),path=join(dir,'0.json')
  t.after(()=>{if(existsSync(path))unlinkSync(path);rmdirSync(dir)})
  const secret=randomBytes(32).toString('hex'),username=loginFor(run.id,0)
  const user={id:randomBytes(16).toString('hex'),username,nickname:run.names[0],created:Date.now()}
  const ok={status:()=>200,url:()=>run.origin+'/api/register',json:()=>({user}),
    headersArray:()=>[{name:'set-cookie',value:'__Host-breakline='+secret+'; HttpOnly; Secure'}]}
  const record=reply=>recordRegistration(reply,run.origin,username,user.nickname,path)
  for(const patch of [{status:()=>409},{url:()=>run.origin+'/api/login'},{headersArray:()=>[]},
    {json:()=>({user:{...user,username:'existing'}})}]){
    await assert.rejects(record({...ok,...patch}))
    assert.ok(!existsSync(path))
  }
  await record(ok)
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),{id:user.id,created:user.created,session:hash(secret)})
  await assert.rejects(record(ok),{code:'EEXIST'})
})
test('cleanup only removes an image tagged and labelled by this exact run',()=>{
  const name=imageNames(run.id).client
  const calls=[]
  let owner='other'
  const docker=args=>{
    calls.push(args)
    if(args[1]==='ls')return calls.some(a=>a[1]==='rm')?'':'sha256:'+'1'.repeat(64)
    if(args[1]==='inspect')return owner
  }
  assert.throws(()=>removeImage('customer-image:latest',run.id,docker))
  assert.throws(()=>removeImage(name,run.id,docker))
  assert.ok(!calls.some(a=>a[1]==='rm'))
  owner=run.id
  removeImage(name,run.id,docker)
  assert.deepEqual(calls.find(a=>a[1]==='rm'),['image','rm','--no-prune',name])
})
test('test subprocesses inherit normal settings but not host credentials',()=>{
  const settings={PATH:'tools',QA_SEATS:'10',DOCKER_HOST:'local'}
  const local='postgres://127.0.0.1:5432/test'
  const source={...settings,QA_DATABASE_URL:'private',database_url_unpooled:'private',PGPASSWORD:'private',
    VERCEL_TOKEN:'private',POSTGRES_URL_NON_POOLING:'private',NEON_API_KEY:'private',GITHUB_TOKEN:'private',
    BREAKLINE_TEST_PG:local,BREAKLINE_TLS_KEY:'private'}
  assert.deepEqual(qaEnv(source),settings)
  assert.deepEqual(localServerEnv(false,source),settings)
  assert.deepEqual(localServerEnv(true,source),{...settings,BREAKLINE_TEST_PG:local})
  assert.throws(()=>localServerEnv(true,{BREAKLINE_TEST_PG:'postgres://example.test/test'}))
  assert.equal(source.VERCEL_TOKEN,'private')
})
test('browser subprocesses are not given database connection variables',()=>{
  const key='QA_DATABASE_URL',old=process.env[key]
  try{
    process.env[key]='not-a-credential'
    assert.ok(!(key in browserOptions().env))
  }finally{if(old===undefined)delete process.env[key];else process.env[key]=old}
})
test('teardown attempts account cleanup even if the browser and server both fail to close',async()=>{
  const calls=[]
  const close=label=>()=>{calls.push(label);throw Error(label)}
  await assert.rejects(finishBrowser({browser:{close:close('browser')},server:{kill:close('server')},
    qa:{finish:()=>calls.push('clean')},interrupt:{dispose:()=>calls.push('dispose')}}),
    e=>e instanceof AggregateError&&e.errors.length===2)
  assert.deepEqual(calls,['browser','server','clean','dispose'])
})
test('a caught termination closes the test once and runs its usual finally path',async()=>{
  let calls=0
  const prior=process.exitCode
  const handler=interruptible(()=>calls++)
  const listener=process.listeners('SIGTERM').at(-1)
  try{
    listener();listener()
    await Promise.resolve()
    assert.throws(()=>handler.check(),/已中断/)
    assert.equal(calls,1)
  }finally{
    handler.dispose()
    process.exitCode=prior
  }
  assert.ok(!process.listeners('SIGTERM').includes(listener))
})
