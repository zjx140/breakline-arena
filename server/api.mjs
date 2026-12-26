import {AccountError,requireValue as check,sessionSeconds} from './accounts.mjs'
import {settle} from './settlement.mjs'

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

export function accountApi(store,secureOrigin,isOnline){
  const cookie=secureOrigin?'__Host-breakline':'breakline-local'
  const secret=req=>req.headers.cookie?.split(';').map(v=>v.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1)
  const identify=req=>store.session(secret(req))
  const issue=(res,token)=>res.setHeader('Set-Cookie',cookie+'='+(token??'')+
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(token?sessionSeconds:0)+(secureOrigin?'; Secure':''))
  const buckets=new Map()
  function throttle(key,cap){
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
      if(post&&(auth||path==='/api/password'))throttle('auth:'+ip,60)
      const data=post?await readBody(req,path==='/api/settlements'?196608:4096):null
      const user=identify(req)
      if(!post&&path==='/api/session')return json(res,200,user?store.profile(user.id):{user:null})
      if(post&&auth){
        if(path==='/api/register')throttle('register:'+ip,20)
        else throttle('login:'+String(data.username??'').normalize('NFKC').trim().toLowerCase(),10)
        const next=await (path==='/api/register'?store.register(data,privateKey):store.login(data,privateKey))
        issue(res,next.secret)
        return json(res,200,store.profile(next.id))
      }
      check(user,'登录已过期，请重新登录',401)
      check(req.headers['x-breakline-account']===user.id,'账号已切换，请刷新页面',401)
      const before=url.searchParams.get('before')
      if(!post&&path==='/api/transactions')return json(res,200,store.entries(user.id,before==null?undefined:Number(before)))
      if(!post&&path==='/api/history')return json(res,200,store.history(user.id,before==null?undefined:Number(before)))
      if(post&&path==='/api/logout'){
        store.logout(privateKey);issue(res,null)
        return json(res,200,{user:null})
      }
      if(post&&path==='/api/profile'){
        store.rename(user.id,data.nickname)
        return json(res,200,store.profile(user.id))
      }
      if(post&&path==='/api/password'){
        throttle('password:'+user.id,8)
        const result=await store.changePassword(user,data,privateKey)
        issue(res,result.secret)
        return json(res,200,store.profile(result.id))
      }
      if(post&&path==='/api/settlements'){
        throttle('settle:'+user.id,180)
        const result=settle(store,user,data,Date.now(),isOnline)
        if(result.pending)return json(res,202,result)
        return json(res,200,{...result,...store.profile(user.id)})
      }
      json(res,404,{error:'接口不存在'})
    }catch(e){
      if(e instanceof AccountError)return json(res,e.status,{error:e.message})
      console.error('Account service error',e.code??e.name)
      json(res,500,{error:'账号服务暂时不可用，请稍后重试'})
    }
  }
  return {api,identify}
}
