import {AccountError,requireValue as check,sessionSeconds} from './accounts.mjs'
import {settle,approveGear} from './settlement.mjs'
import {ReadCache} from './read-cache.mjs'

function json(res,status,body){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(body))
}
async function readBody(req,limit){
  check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''),'请求需要 JSON',415)
  check(!(Number(req.headers['content-length'])>limit),'请求过大',413)
  const chunks=[]
  let length=0
  for await(const part of req){
    length+=part.length
    check(length<=limit,'请求过大',413)
    chunks.push(part)
  }
  let value
  try{value=JSON.parse(Buffer.concat(chunks))}catch{}
  check(value&&typeof value==='object'&&!Array.isArray(value),'请求格式有误')
  return value
}

export function accountApi(store,secureOrigin,isOnline,social){
  const cache=new ReadCache()
  const cookie=secureOrigin?'__Host-breakline':'breakline-local'
  const secret=req=>req.headers.cookie?.split(';').map(v=>v.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1)
  const identify=req=>store.session(secret(req))
  const issue=(res,token)=>res.setHeader('Set-Cookie',cookie+'='+(token??'')+
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(token?sessionSeconds:0)+(secureOrigin?'; Secure':''))
  const buckets=new Map()
  function throttle(key,cap){
    if(store.throttle)return store.throttle(key,cap)
    const now=Date.now()
    const bucket=buckets.get(key)
    if(!bucket||now>=bucket.until){
      if(buckets.size>=4000)for(const [k,v] of buckets)if(v.until<=now)buckets.delete(k)
      check(buckets.size<4000,'请求过于频繁，稍后再试',429)
      buckets.set(key,{until:now+60000,count:1})
    }else check(++bucket.count<=cap,'尝试次数过多，请稍后再试',429)
  }
  const api=async(req,res,url)=>{
    try{
      const path=url.pathname,post=req.method==='POST'
      check(post||req.method==='GET','不支持该操作',405)
      const privateKey=secret(req)
      const auth=path==='/api/register'||path==='/api/login'
      const ip=req.clientAddress
      if(post&&(auth||path==='/api/password'))await throttle('auth:'+ip,60)
      const data=post?await readBody(req,path==='/api/settlements'?196608:4096):null
      const brief=req.headers['x-breakline-view']==='compact'
      // Old tabs can still request the full profile. New pages do not
      // fetch archives on login, on focus, or after every round.
      const profile=async(id,known)=>{
        if(!brief)return store.profile(id)
        const {balance,...user}=known??await store.user(id)
        return {user,wallet:{balance},compact:true}
      }
      const user=await identify(req)
      if(!post&&path==='/api/session')return json(res,200,user?await profile(user.id,user):{user:null})
      if(post&&auth){
        if(path==='/api/register')await throttle('register:'+ip,20)
        else await throttle('login:'+String(data.username??'').normalize('NFKC').trim().toLowerCase(),10)
        const next=await (path==='/api/register'?store.register(data,privateKey):store.login(data,privateKey))
        await social?.leave(privateKey)
        issue(res,next.secret)
        return json(res,200,await profile(next.id))
      }
      check(user,'登录已过期，请重新登录',401)
      check(req.headers['x-breakline-account']===user.id,'账号已切换，请刷新页面',401)
      if(post&&path==='/api/seat'&&store.directory){
        await throttle('seat:'+user.id,30)
        return json(res,200,await store.directory.seat(user,privateKey,data))
      }
      if(post&&path==='/api/lobby'){
        await throttle('lobby:'+user.id,150)
        return json(res,200,await social.lobby(user,privateKey,data))
      }
      if(post&&path==='/api/friends'){
        await throttle('friends:'+user.id,30)
        return json(res,200,await social.change(user,data))
      }
      const cursor=url.searchParams.get('before'),before=cursor===null?undefined:Number(cursor)
      // Reject NaN and Infinity before encoding the key: JSON would
      // otherwise turn them into the same null as the first page.
      if(!post&&cursor!==null&&(path==='/api/transactions'||path==='/api/history'))
        check(Number.isSafeInteger(before)&&before>0)
      const cached=async(key,read)=>json(res,200,{...await cache.read(user,key,read),revision:user.revision})
      if(!post&&path==='/api/transactions')return await cached(['ledger',before],()=>store.entries(user.id,before))
      if(!post&&path==='/api/history'){
        const game=url.searchParams.get('game')
        if(game!==null){
          check(/^[0-9a-f]{32}$/.test(game))
          return await cached(['match',game],()=>store.report(user.id,game))
        }
        if(url.searchParams.get('view')==='summary'){
          return await cached(['summary',before],async()=>({
            ...await store.summaries(user.id,before),
            ...(before===undefined?{career:await store.career(user.id)}:{})
          }))
        }
        return json(res,200,await store.history(user.id,before))
      }
      if(post&&path==='/api/logout'){
        await social?.leave(privateKey)
        await store.logout(privateKey);issue(res,null)
        return json(res,200,{user:null})
      }
      if(post&&path==='/api/profile'){
        await store.rename(user.id,data.nickname)
        return json(res,200,await profile(user.id))
      }
      if(post&&path==='/api/password'){
        await throttle('password:'+user.id,8)
        const result=await store.changePassword(user,data,privateKey)
        await social?.leave(privateKey)
        issue(res,result.secret)
        return json(res,200,await profile(result.id))
      }
      if(post&&path==='/api/gear-approval'){
        await throttle('gear:'+user.id,60)
        return json(res,200,await approveGear(store,user,data,isOnline))
      }
      if(post&&path==='/api/settlements'){
        await throttle('settle:'+user.id,180)
        const result=await settle(store,user,data,Date.now(),isOnline)
        if(result.pending)return json(res,202,result)
        return json(res,200,{...result,...await profile(user.id)})
      }
      json(res,404,{error:'接口不存在'})
    }catch(e){
      if(e instanceof AccountError)return json(res,e.status,{error:e.message})
      console.error('Account service error',e.code??e.name)
      json(res,500,{error:'账号服务暂时不可用，请稍后重试'})
    }
  }
  return {api,identify,secret}
}
