import {STARTING_GOLD} from './economy.js'

// The centre inserts this marker when serving the game. A standalone
// offline copy never contacts an account service or reads account data.
export const centered=typeof document!=='undefined'&&!!document.querySelector?.('meta[name="breakline-center"]')
const empty=()=>({balance:STARTING_GOLD,entries:[],results:[]})
export const cloud={user:null,wallet:empty(),loading:centered,error:'',pending:0,volatile:false,rejected:null}
let notify=()=>{},epoch=0,worker,retry,delay=700
const prefix=id=>'breakline-receipt-v1:'+id+':'
const queue=new Map()
const message='暂时无法连接中心服务，请检查网络后重试'

export async function api(path,data,account=cloud.user?.id){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000)
  const headers={'X-Breakline-View':'compact'}
  if(account)headers['X-Breakline-Account']=account
  if(data)headers['Content-Type']='application/json'
  try{
    const body=data&&JSON.stringify(data)
    const response=await fetch('/api/'+path,{method:data?'POST':'GET',headers,body,
      keepalive:path==='lobby'&&data?.view==='leave'||path==='seat'&&data.action!=='keep'||
        path==='settlements'&&new TextEncoder().encode(body).length<60000,
      signal:controller.signal,mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store'})
    const value=await response.json()
    if(!response.ok)throw Object.assign(new Error(value.error||message),{status:response.status})
    return value
  }catch(e){if(e.status)throw e;throw new Error(message)}
  finally{clearTimeout(timer)}
}

function loadQueue(id){
  if(!id)return
  const key=prefix(id)
  try{
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i)
      if(!k?.startsWith(key)||queue.has(k))continue
      try{
        const data=JSON.parse(localStorage.getItem(k))
        if(data?.report&&k===key+data.game+':'+data.report.round)queue.set(k,data)
      }catch{}
    }
  }catch{}
}
const pendingFor=id=>[...queue].filter(([k])=>k.startsWith(prefix(id)))
  .sort((a,b)=>a[1].report.round-b[1].report.round)
function updated(){
  cloud.pending=cloud.user?pendingFor(cloud.user.id).length:0
  if(!cloud.pending)cloud.volatile=false
  notify()
}
function apply(data){
  const changed=data.user?.id!==cloud.user?.id
  if(changed){
    clearTimeout(retry)
    epoch++
    worker=null
    cloud.rejected=null
    cloud.error=''
    cloud.volatile=false
    delay=700
    loadQueue(data.user?.id)
  }
  if(!changed&&data.user?.revision<cloud.user?.revision)return
  if(changed||data.user?.revision!==cloud.user?.revision)pages.clear()
  // The current game's receipts are needed for idempotent projections.
  // The career and ledger read caches are separate from this journal.
  const recent=changed?[]:cloud.wallet.results
  cloud.user=data.user
  cloud.wallet=data.compact?{...empty(),...data.wallet,results:recent}:data.wallet??empty()
}
const pages=new Map()
export async function readArchive(path){
  const user=cloud.user
  if(!user)throw Error('请重新登录')
  const id=user.id,revision=user.revision,version=epoch
  let entry=pages.get(path)
  if(!entry||entry.until<=Date.now()){
    entry={until:Date.now()+60000,promise:api(path,undefined,id)}
    pages.set(path,entry)
    if(pages.size>24)pages.delete(pages.keys().next().value)
  }
  try{
    const data=await entry.promise
    if(version!==epoch||id!==cloud.user?.id||revision!==cloud.user.revision||data.revision!==revision)
      throw Error('账号或记录已更新，请刷新列表')
    return data
  }catch(e){
    if(pages.get(path)===entry)pages.delete(path)
    throw e
  }
}
export function accountStatus(){
  if(cloud.pending&&cloud.volatile)return '本页有待提交的结算，请保持页面开启'
  if(cloud.error)return cloud.error+(cloud.pending?' · '+cloud.pending+' 局待同步':'')
  if(cloud.pending)return '正在同步 '+cloud.pending+' 局结算'
  return cloud.user?'已同步至中心服务器':'登录后同步联机金币和战绩'
}

let refreshing
export function refreshAccount(){
  if(!centered)return
  if(refreshing?.epoch===epoch)return refreshing.promise
  const current=refreshing={epoch}
  current.promise=refreshSession().finally(()=>{if(current===refreshing)refreshing=null})
  return current.promise
}
async function refreshSession(){
  const version=epoch
  try{
    const data=await api('session')
    if(version!==epoch)return
    apply(data)
    cloud.error=''
    if(cloud.user)loadQueue(cloud.user.id)
  }catch(e){if(version===epoch)cloud.error=e.message}
  finally{cloud.loading=false;updated()}
  if(cloud.pending)await syncReceipts()
}

export async function accountAction(action,data){
  const value=await api(action,data)
  apply(value)
  cloud.error=''
  cloud.loading=false
  updated()
  if(cloud.pending)void syncReceipts()
}
export function enqueueReceipt(id,data){
  if(!id||!data.report?.payees?.length)return
  const key=prefix(id)+data.game+':'+data.report.round
  if(queue.has(key))return
  // Only completed scorecards and authorized orders enter the persistent
  // retry queue. No session, approval key or live simulation is serialized.
  const receipt=JSON.stringify(data)
  queue.set(key,JSON.parse(receipt))
  try{localStorage.setItem(key,receipt)}catch{cloud.volatile=true}
  updated()
  void syncReceipts()
}
function acknowledged(key){
  queue.delete(key)
  try{localStorage.removeItem(key)}catch{}
  if(cloud.rejected===key)cloud.rejected=null
}
// Network errors remain retryable. Only an explicitly rejected receipt
// may be set aside after the player checks a fresh authoritative balance.
export async function acceptServerBalance(){
  const key=cloud.rejected,id=cloud.user?.id,version=epoch
  if(!id||!key||!key.startsWith(prefix(id)))return
  const saved=await api('session')
  if(epoch!==version||saved.user?.id!==id||cloud.rejected!==key)throw Error('账号或结算状态已变化，请重新核对')
  acknowledged(key)
  apply(saved)
  cloud.error=''
  updated()
  if(cloud.pending)await syncReceipts()
}
export function syncReceipts(){
  if(worker)return worker
  const id=cloud.user?.id,version=epoch
  if(!id)return Promise.resolve()
  clearTimeout(retry)
  worker=(async()=>{
    for(const [key,data] of pendingFor(id)){
      if(version!==epoch)return
      let saved
      try{saved=await api('settlements',data,id)}
      catch(e){
        if(version===epoch&&[400,403,409,413].includes(e.status))cloud.rejected=key
        throw e
      }
      if(version!==epoch)return
      if(saved.pending){cloud.error='正在等待对局结果确认';return}
      if(saved.user?.id!==id)throw Error('登录身份已改变，请重新登录')
      acknowledged(key)
      apply(saved)
      cloud.error=''
      delay=700
      updated()
    }
  })().catch(e=>{
    if(version===epoch)cloud.error=e.message
  }).finally(()=>{
    if(version!==epoch)return
    worker=null
    updated()
    if(cloud.pending&&!cloud.rejected){
      retry=setTimeout(syncReceipts,delay)
      delay=Math.min(30000,delay*2)
    }
  })
  return worker
}
export function initAccount(listener){
  if(!centered)return
  notify=listener
  window.addEventListener('online',()=>void syncReceipts())
  void refreshAccount()
}
