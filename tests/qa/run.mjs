import {spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,unlinkSync,writeFileSync,rmdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {loginFor} from '../wan/receipt.mjs'
import {qaEnv} from '../../scripts/qa-env.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url))
const vault=join(root,'.qa','test-runs')
const worker=fileURLToPath(new URL('./worker.mjs',import.meta.url))
const read=file=>JSON.parse(readFileSync(file,'utf8'))

function execute(bin,args,cwd,env=process.env){
  const result=spawnSync(bin,args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:120000,
    maxBuffer:4*1024*1024,stdio:['ignore','pipe','pipe']})
  // Never propagate raw provider errors, environment values or connection URLs.
  if(result.error)throw Error('无法运行数据库核验工具，请检查 Vercel CLI 和网络')
  return result
}

function connect(origin){
  if(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)){
    const url=process.env.BREAKLINE_TEST_PG
    if(!url||new URL(url).hostname!=='127.0.0.1')throw Error('仅允许本机独立测试库')
    return (mode,dir)=>execute(process.execPath,[worker,mode,dir],root,{...qaEnv(),QA_DATABASE_URL:url})
  }
  if(process.env.QA_DATABASE_URL){
    if(process.env.QA_DATABASE_ORIGIN!==origin)throw Error('QA_DATABASE_ORIGIN 与测试站点不一致')
    const url=process.env.QA_DATABASE_URL
    return (mode,dir)=>execute(process.execPath,[worker,mode,dir],root,{...qaEnv(),QA_DATABASE_URL:url})
  }
  const cwd=process.env.QA_VERCEL_DIR?resolve(process.env.QA_VERCEL_DIR):join(root,'.qa','vercel-stage')
  const file=join(cwd,'.vercel','project.json')
  if(!existsSync(file))throw Error('公网测试需要先绑定 Vercel 项目，或指定对应的 QA_DATABASE_URL 和 QA_DATABASE_ORIGIN')
  const {orgId,projectId}=read(file)
  const native=join(root,'.qa','vercel-tools','node_modules','@vercel','vc-native-win32-x64','bin','vercel.exe')
  const cli=process.env.QA_VERCEL_BIN||(existsSync(native)?native:'vercel')
  const host=new URL(origin).hostname
  const info=execute(cli,['api','/v13/deployments/'+host,'--scope',orgId],cwd)
  let deployment
  try{deployment=JSON.parse(info.stdout)}catch{}
  if(info.status!==0||!projectId||!orgId||deployment?.projectId!==projectId||
    deployment.ownerId!==orgId||deployment.target!=='production'||deployment.readyState!=='READY')
    throw Error('未核实测试网址属于本机绑定的正式项目')
  return (mode,dir)=>execute(cli,['env','run','-e','production','--scope',orgId,'--',
    process.execPath,worker,mode,dir],cwd)
}

function invoke(executeWorker,mode,dir){
  const result=executeWorker(mode,dir)
  const line=result.stdout?.split(/\r?\n/).find(s=>s.startsWith('BREAKLINE_QA '))
  const msg=line&&JSON.parse(line.slice('BREAKLINE_QA '.length))
  if(result.status!==0||!msg?.ok){
    const code=/^[\w-]{1,60}$/.test(msg?.error??'')?msg.error:'worker-failed'
    throw Error('测试账号核验未通过 ('+code+')')
  }
  return msg.result
}

// Only the run that created the receipts can supply the derived login, ID,
// creation timestamp and one-way session proof. There is no global sweep.
function finish(run,dir,executeWorker){
  const counts=invoke(executeWorker,'finish',dir)
  console.log('QA cleanup verified',JSON.stringify(counts))
  for(const name of [...run.names.map((_,i)=>i+'.json'),'plan.json','armed.json']){
    const path=join(dir,name)
    if(existsSync(path))unlinkSync(path)
  }
  rmdirSync(dir)
  return counts
}

export function startRun(origin,room,names){
  if(!origin)return null // Local servers use a disposable store of their own.
  if(!/^https:\/\/[a-z0-9.-]+$/.test(origin)&&!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('请使用 HTTPS 站点根地址')
  const executeWorker=connect(origin)
  const id=randomBytes(24).toString('hex'),run={id,origin,room,names}
  const dir=join(vault,id)
  mkdirSync(vault,{recursive:true,mode:0o700})
  mkdirSync(dir,{mode:0o700})
  writeFileSync(join(dir,'plan.json'),JSON.stringify(run),{flag:'wx',mode:0o600})
  try{invoke(executeWorker,'prepare',dir)}
  catch(error){
    if(!existsSync(join(dir,'armed.json'))){
      unlinkSync(join(dir,'plan.json'))
      rmdirSync(dir)
    }
    throw error
  }
  console.log('QA run',id)
  let ended=false
  return {
    id,
    login:i=>loginFor(id,i),
    receipt:i=>join(dir,i+'.json'),
    finish(){
      if(ended)return
      try{
        const counts=finish(run,dir,executeWorker)
        ended=true
        return counts
      }catch(e){
        throw Error(e.message+'。清理未确认，保留本次凭据摘要。核查后重试 npm run test:cleanup -- '+id)
      }
    }
  }
}

export function interruptible(close){
  let stopping=false
  function stop(){
    if(stopping)return
    stopping=true
    process.exitCode=130
    void Promise.resolve().then(close).catch(()=>{})
  }
  const signals=['SIGINT','SIGTERM','SIGHUP']
  for(const sig of signals)process.on(sig,stop)
  return {
    check(){if(stopping)throw Error('测试已中断')},
    dispose(){for(const sig of signals)process.off(sig,stop)}
  }
}

export function browserOptions(){
  return {env:qaEnv(),handleSIGINT:false,handleSIGTERM:false,handleSIGHUP:false}
}

export async function finishBrowser({browser,server,stopped,qa,interrupt}){
  const failures=[]
  try{await browser?.close()}catch(error){failures.push(error)}
  try{if(server){server.kill();await stopped}}catch(error){failures.push(error)}
  try{qa?.finish()}catch(error){failures.push(error)}
  interrupt.dispose()
  if(failures.length)throw new AggregateError(failures,'Browser test cleanup failed')
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const id=process.argv[2]
  if(!/^[0-9a-f]{48}$/.test(id??''))throw Error('请提供单一测试运行编号')
  const dir=join(vault,id),run=read(join(dir,'armed.json'))
  if(run.id!==id||!/^https:\/\/[a-z0-9.-]+$/.test(run.origin))throw Error('测试清单不匹配')
  finish(run,dir,connect(run.origin))
}
