import {spawnSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {interruptible,startRun} from '../qa/run.mjs'
import {qaEnv} from '../../scripts/qa-env.mjs'

const ownership='io.breakline.qa.run'
function call(args,env=qaEnv(),optional=false){
  const p=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:180000,
    maxBuffer:8*1024*1024,env,stdio:['ignore','pipe',optional?'ignore':'inherit']})
  if(p.error)throw p.error
  if(p.status!==0){
    if(optional)return null
    throw Error('Docker '+args[0]+' failed ('+p.status+')')
  }
  return p.stdout.trim()
}

export function imageNames(id){
  if(!/^[a-f0-9]{48}$/.test(id))throw Error('Invalid QA run')
  return {client:'breakline-wan-client:qa-'+id,router:'breakline-qa-router:qa-'+id}
}

export function removeImage(name,id,exec=call){
  if(!Object.values(imageNames(id)).includes(name))throw Error('Unexpected QA image')
  const ref=exec(['image','ls','--quiet','--no-trunc',name])
  if(!ref)return
  if(!/^sha256:[0-9a-f]{64}$/.test(ref))throw Error('Ambiguous Docker image')
  const owner=exec(['image','inspect','--format','{{index .Config.Labels "'+ownership+'"}}',ref])
  if(owner!==id)throw Error('Refusing to remove an image owned by another run')
  exec(['image','rm','--no-prune',name])
  if(exec(['image','ls','-q',name]))throw Error('Temporary QA tag was not removed')
}

export async function withLab({url,code,roles,names,router,configure},play){
  const qa=startRun(url,code,names)
  const images=imageNames(qa.id)
  const project='breakline-qa-'+qa.id.slice(0,20)
  const interrupt=interruptible(()=>{})
  const env={...qaEnv(),QA_CLIENT_IMAGE:images.client,QA_ROUTER_IMAGE:images.router,
    QA_CODE:code,QA_URL:url,QA_FIRST:qa.login(0),QA_SECOND:qa.login(1)}
  // Only explicitly named values from this object go into the compose spec.
  const managed=[],failures=[]
  let file,started=false
  const compose=(...args)=>call(['compose','-p',project,'-f',file,...args],env)
  const logs=()=>compose('logs','--no-color',...roles)
  function build(name,dockerfile){
    interrupt.check()
    if(call(['image','ls','-q',name]))throw Error('Test image tag already exists')
    managed.push(name)
    call(['build','--label',ownership+'='+qa.id,'-q','-t',name,'-f','tests/wan/'+dockerfile,'tests/wan'])
  }
  function attempt(work){
    try{work()}catch(e){failures.push(e)}
  }
  try{
    file=configure(qa,images)
    if(call(['ps','-aq','--filter','label=com.docker.compose.project='+project]))throw Error('Project in use')
    if(router)build(images.router,'Dockerfile.router')
    build(images.client,'Dockerfile')
    interrupt.check()
    started=true
    compose('up','-d','--no-build','--pull','missing')
    await play(logs,interrupt)
  }catch(e){failures.push(e)}
  finally{
    if(started){
      attempt(()=>compose('stop','--timeout','3'))
      attempt(()=>writeFileSync('.qa/breakline-full-'+code.toLowerCase()+'.log',logs()))
      // Copy only the receipt, never an entire browser profile. An actor
      // may not even have started if an earlier registration failed.
      for(const [i,role] of roles.entries())attempt(()=>{
        const id=compose('ps','--all','--quiet',role)
        if(!id)return
        if(!/^[0-9a-f]{12,64}$/.test(id))throw Error('Ambiguous test container')
        call(['cp',id+':/tmp/breakline-registration.json',qa.receipt(i)],env,true)
      })
      attempt(()=>compose('down','--timeout','3'))
      attempt(()=>{
        const filter='label=com.docker.compose.project='+project
        if(call(['ps','-aq','--filter',filter])||call(['network','ls','-q','--filter',filter]))
          throw Error('Temporary QA containers or networks still exist: '+project)
      })
    }
    for(const name of managed)attempt(()=>removeImage(name,qa.id))
    attempt(()=>qa.finish())
    interrupt.dispose()
  }
  if(failures.length)throw new AggregateError(failures,'WAN test or scoped cleanup failed')
  console.log('Temporary Docker project removed',project)
}
