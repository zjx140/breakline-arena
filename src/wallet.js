import {account,relieve,RoundBook} from './economy.js'
import {applyReceipt,finalResult,scorecard} from './settlement.js'
import {centered,cloud} from './account-client.js'

const localKey='breakline-coins-v1',networkKey='breakline-room-coins-v1'
const playerKey='breakline-player-v1'
const pending=new Map()
const backupKey=key=>key+'-pending'
let reservation,request=0
for(const key of centered?[localKey]:[localKey,networkKey,playerKey]){
  try{
    const copy=JSON.parse(sessionStorage.getItem(backupKey(key)))
    if(copy!=null)pending.set(key,copy)
  }catch{}
}
function read(key){
  if(pending.has(key))return pending.get(key)
  try{return JSON.parse(localStorage.getItem(key))}catch{return null}
}
function write(key,data){
  try{
    localStorage.setItem(key,JSON.stringify(data))
    pending.delete(key)
    try{sessionStorage.removeItem(backupKey(key))}catch{}
  }catch{
    pending.set(key,data)
    try{sessionStorage.setItem(backupKey(key),JSON.stringify(data))}catch{}
  }
}
export function walletPending(network){
  if(centered&&network)return !!cloud.pending
  return pending.has(network?networkKey:localKey)||!!network&&pending.has(playerKey)
}
export function playerId(){
  let id=read(playerKey)
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)){
    id=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
    write(playerKey,id)
  }
  return id
}
function load(key){
  const value=read(key)
  return {...account(value),results:Array.isArray(value?.results)?value.results:[]}
}
let offline=load(localKey),online=centered?null:load(networkKey)
export function heldSeconds(code){
  if(!reservation||reservation.code!==code||centered&&reservation.key!==cloud.user?.id)return 0
  return Math.max(0,Math.ceil((reservation.until-performance.now())/1000))
}
export async function checkPresence(){
  const key=centered?cloud.user?.id:read(playerKey)
  if(!key||location.protocol==='file:')return false
  const id=++request
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),4000)
  try{
    const resp=await fetch('/presence',{headers:{[centered?'X-Breakline-Account':'X-Breakline-Player']:key},
      redirect:'error',cache:'no-store',mode:'same-origin',signal:controller.signal})
    const held=resp.ok?await resp.json():null
    if(id!==request||key!==(centered?cloud.user?.id:read(playerKey)))return false
    reservation=held?.remaining>0?{key,code:held.code,until:performance.now()+held.remaining}:null
    return true
  }catch{return false}
  finally{clearTimeout(timer)}
}
export function lobbyWallet(network){
  if(centered&&network)return cloud.wallet
  return network?online:offline
}
export function refreshWallets(){
  for(const [key,data] of pending)write(key,data)
  offline=load(localKey)
  if(!centered)online=load(networkKey)
  // New accounts and low-balance assistance are provisional until settlement.
  relieve(offline)
  if(!centered)relieve(online)
}
export function soloBook(){
  return new RoundBook(account(offline))
}

// All purchases remain provisional. Store the last committed account and
// its result together, so a repeated final frame cannot grant money twice.
export function settleFrame(network,gameId,state,me,journal){
  const key=network?networkKey:localKey
  const base=lobbyWallet(network)
  const existing=base.results.find(r=>r.id===gameId)
  let wallet=account(base)
  const series=existing?{...existing,rounds:existing.rounds.slice()}:{
    id:gameId,mode:network?'p2p':'solo',mapId:state.mapId,difficulty:state.difficulty,
    roundCount:state.roundCount,bonusRule:state.bonusRule,rounds:[]}
  const receipts=[]
  let changed=false
  for(const row of journal.receipts){
    const saved=series.rounds.find(r=>r.round===row.round)??state.paid?.find(r=>r.round===row.round)
    if(saved){
      receipts.push(saved.money)
      continue
    }
    const report=state.reports.find(r=>r.round===row.round)
    if(!report)continue
    const {wallet:next,receipt}=applyReceipt(wallet,row,report.score,me.team)
    wallet=next
    receipts.push(receipt)
    series.rounds.push({round:report.round,score:report.score.slice(),duration:report.duration,
      income:report.income.slice(),winner:report.winner,players:scorecard(report.players),
      me:me.id,team:me.team,money:receipt,date:Date.now()})
    if(!row.absent)changed=true
  }
  if(state.finished&&!series.total){
    series.total={...finalResult(state,me),me:me.id,team:me.team,date:Date.now(),
      money:{balance:wallet.balance,...Object.fromEntries(['spent','earned','saved','aid'].map(k=>
        [k,receipts.reduce((sum,r)=>sum+r[k],0)]))}}
    changed=true
  }
  if(changed){
    const saved={...wallet,results:[series,...base.results.filter(g=>g.id!==gameId)].slice(0,50)}
    if(network&&centered){
      // Project the new balance immediately. The server replaces this
      // in-memory copy with its own committed statement after validation.
      cloud.wallet={...base,...saved,results:[series]}
    }else{
      if(network)online=saved
      else offline=saved
      write(key,saved)
    }
  }
  if(journal.current&&!journal.current.closed)wallet=applyReceipt(wallet,journal.current).wallet
  return {...journal,balance:wallet.balance,entries:wallet.entries,receipts}
}
