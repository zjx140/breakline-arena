import {execFileSync,spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {qaEnv} from './qa-env.mjs'

// Acquire and release a single ephemeral instance, never an existing DB.
// Docker removes the container on stop, including interrupted test runs.
export async function withTestPostgres(work){
  const password=randomBytes(24).toString('hex')
  const label='io.breakline.qa.run='+randomBytes(20).toString('hex')
  const env=qaEnv()
  const docker=(...args)=>execFileSync('docker',args,{windowsHide:true,encoding:'utf8',
    env:args[0]==='run'?{...env,POSTGRES_PASSWORD:password}:env,stdio:['ignore','pipe','inherit']}).trim()
  const id=docker('run','--rm','--detach','--label',label,'--env','POSTGRES_PASSWORD','-p','127.0.0.1::5432',
    '--tmpfs','/var/lib/postgresql/data','postgres:17-alpine')
  if(!/^[a-f0-9]{64}$/.test(id))throw Error('无法识别 PostgreSQL 测试容器')
  let stopped=false
  const stop=()=>{
    if(stopped)return
    docker('stop','--timeout','3',id)
    stopped=true
  }
  const signals=['SIGINT','SIGTERM','SIGHUP']
  function interrupt(){
    process.exitCode=130
    stop()
  }
  for(const signal of signals)process.on(signal,interrupt)
  try{
    const port=docker('port',id,'5432/tcp').match(/^127\.0\.0\.1:(\d+)$/)?.[1]
    if(!port)throw Error('未获取本机测试端口')
    for(let i=0;;i++){
      if(stopped)throw Error('测试已中断')
      if(spawnSync('docker',['exec',id,'pg_isready','-h','127.0.0.1','-U','postgres'],
        {env,windowsHide:true,stdio:'ignore'}).status===0)break
      if(i>=30)throw Error('PostgreSQL 启动超时')
      await wait(500)
    }
    const url=new URL('postgres://127.0.0.1:'+port+'/postgres')
    url.username='postgres'
    url.password=password
    return await work(url.href,id)
  }finally{
    for(const signal of signals)process.off(signal,interrupt)
    stop()
  }
}
