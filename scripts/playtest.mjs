// Run a single, temporary Docker deployment. The public origin is pinned to
// the URL reported by this tunnel instance, never to a request header.
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'

const cwd=fileURLToPath(new URL('../',import.meta.url))
const cloudflare=process.argv.includes('--cloudflare')
const compose=['compose','-f','compose.play.yaml']
if(!cloudflare)compose.push('-f','compose.play-pinggy.yaml')
function docker(args,capture=false){
  const run=spawnSync('docker',args,{cwd,encoding:'utf8',windowsHide:true,
    stdio:capture?'pipe':'inherit',timeout:240000})
  if(run.error)throw run.error
  if(run.status!==0)throw Error(run.stderr?.trim()||'请检查 Docker Desktop 或 Docker Compose 是否已启动')
  return capture?run.stdout.trim():''
}
async function main(){
  if(process.argv.includes('--stop')){
    docker([...compose,'stop'])
    console.log('已关闭公网试玩。账号与好友保留在独立数据卷中。')
    return
  }
  const pattern=cloudflare?/https:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/g:
    /https:\/\/([a-z0-9-]+\.run\.pinggy-free\.link)\b/g
  docker([...compose,'up','-d','tunnel'])
  const id=docker([...compose,'ps','-q','tunnel'],true)
  if(!id)throw Error('隧道没有启动，请检查 Docker 日志')
  const started=docker(['inspect','-f','{{.State.StartedAt}}',id],true)
  let domain
  for(let i=0;i<45;i++){
    const log=docker([...compose,'logs','--no-color','--since',started,'--tail','120','tunnel'],true)
    domain=Array.from(log.matchAll(pattern)).at(-1)?.[1]
    if(domain&&(!cloudflare||log.includes('Registered tunnel connection')))break
    domain=null
    if(docker(['inspect','-f','{{.State.Running}}',id],true)!=='true')break
    await wait(1000)
  }
  if(!domain)throw Error('没有获得可用的公网入口。请用 docker compose -f compose.play.yaml logs --tail 20 tunnel 查看原因。')
  process.env.PLAY_DOMAIN=domain
  docker([...compose,'up','-d','--wait','--wait-timeout','60','--build','gateway'])
  const origin='https://'+domain
  for(let i=0;i<6;i++){
    try{
      const res=await fetch(origin+'/healthz',{redirect:'error',signal:AbortSignal.timeout(7000)})
      if(res.ok&&await res.text()==='ok'){
        console.log('\n越界行动 · 公网试玩  '+origin)
        if(!cloudflare){
          console.log('首次访问请核对地址，选择 Enter site。只用试玩专用密码。')
          console.log('当前免费隧道预计到期时间  '+new Date(Date.parse(started)+3600000).toLocaleString())
        }
        console.log('请保持电脑和 Docker 在线。结束时执行 npm run play:stop。')
        return
      }
    }catch{}
    await wait(2000)
  }
  throw Error('公网健康检查未通过，请检查网络和 Docker 服务日志')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
