// A disposable loopback-only database. Never use the production URL or
// an existing database for integration tests that create accounts.
import {execFileSync,spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const password=randomBytes(24).toString('hex')
const docker=(...args)=>execFileSync('docker',args,{windowsHide:true,encoding:'utf8',
  env:{...process.env,POSTGRES_PASSWORD:password},stdio:['ignore','pipe','inherit']}).trim()
const id=docker('run','--rm','--detach','--env','POSTGRES_PASSWORD','-p','127.0.0.1::5432',
  '--tmpfs','/var/lib/postgresql/data','postgres:17-alpine')
if(!/^[a-f0-9]{64}$/.test(id))throw Error('无法识别 PostgreSQL 测试容器')
try{
  const port=docker('port',id,'5432/tcp').match(/^127\.0\.0\.1:(\d+)$/)?.[1]
  if(!port)throw Error('未获取本机测试端口')
  for(let i=0;;i++){
    const status=spawnSync('docker',['exec',id,'pg_isready','-h','127.0.0.1','-U','postgres'],
      {windowsHide:true,stdio:'ignore'})
    if(status.status===0)break
    if(i>=30)throw Error('PostgreSQL 启动超时')
    await wait(500)
  }
  const env={...process.env,BREAKLINE_TEST_PG:`postgres://postgres:${password}@127.0.0.1:${port}/postgres`}
  function run(...args){
    const test=spawnSync(process.execPath,args,{windowsHide:true,stdio:'inherit',env})
    if(test.status!==0)throw Error('云端测试未通过 '+args[0])
  }
  run('tests/browser/online.mjs','--cluster')
  run('tests/browser/mesh-gate.mjs','--cluster')
  run('tests/browser/online.mjs','--cluster','--rollover')
  run('tests/browser/accounts.mjs','--cluster','--full')
}finally{docker('stop','--timeout','3',id)}
