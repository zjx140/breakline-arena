import {account,relieve,RoundBook} from './economy.js'

const localKey='breakline-coins-v1'
const networkKey='breakline-room-coins-v1'
const playerKey='breakline-player-v1'
const pending=new Map()
const backupKey=key=>key+'-pending'
let roomVersion=0,hostPending=false,cacheOnly=false,reservation
for(const key of [localKey,networkKey,playerKey]){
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
  const value=JSON.stringify(data)
  try{
    localStorage.setItem(key,value)
    pending.delete(key)
    try{sessionStorage.removeItem(backupKey(key))}catch{}
  }catch{
    // A later lobby refresh must never replace a successful settlement
    // with the older, pre-credit balance left in localStorage.
    pending.set(key,data)
    try{sessionStorage.setItem(backupKey(key),value)}catch{}
  }
}
export function walletPending(network){
  if(network&&hostPending)return 'host'
  if(network&&cacheOnly)return 'cached'
  return network?pending.has(playerKey)||pending.has(networkKey):pending.has(localKey)
}

export function playerId(){
  let id=read(playerKey)
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)){
    const bytes=crypto.getRandomValues(new Uint8Array(32))
    id=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
    write(playerKey,id)
  }
  return id
}

let offline=account(read(localKey)),online=account(read(networkKey))
function saveLocal(wallet){
  offline=wallet
  write(localKey,wallet)
}
export function cacheRoomWallet(book){
  // This copy is for the lobby only. It is never sent to the host.
  roomVersion++
  hostPending=!!book.hostPending
  cacheOnly=false
  const held=book.reservation
  reservation=held?.remaining>0?{code:held.code,until:performance.now()+held.remaining}:null
  online=account(book)
  write(networkKey,online)
}
export function heldSeconds(code){
  if(reservation?.code!==code)return 0
  return Math.max(0,Math.ceil((reservation.until-performance.now())/1000))
}
export async function reconcileRoomWallet(){
  const id=read(playerKey)
  if(!id||location.protocol==='file:')return
  const version=++roomVersion
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),4000)
  try{
    const response=await fetch('/wallet',{headers:{'X-Breakline-Player':id},
      redirect:'error',cache:'no-store',mode:'same-origin',signal:controller.signal})
    if(response.status!==200)throw Error('房主存档不可用')
    const saved=await response.json()
    // An active game's private update always wins over a delayed lobby read.
    if(version!==roomVersion||id!==read(playerKey))return
    if(!Number.isSafeInteger(saved?.balance)||saved.balance<0||!Array.isArray(saved.entries))throw Error('金币存档无效')
    if(!reservation&&!saved.reservation&&!cacheOnly&&JSON.stringify(account(saved))===JSON.stringify(online)&&hostPending===!!saved.hostPending&&!pending.has(networkKey))return
    cacheRoomWallet(saved)
    return true
  }catch{
    if(version!==roomVersion||cacheOnly)return false
    cacheOnly=true
    return true
  }finally{clearTimeout(timer)}
}
export function lobbyWallet(network){
  return network?online:offline
}
export function refreshWallets(){
  for(const [key,data] of pending)write(key,data)
  const local=read(localKey),remote=read(networkKey)
  if(local)offline=account(local)
  if(remote)online=account(remote)
  if(relieve(offline)||!local)saveLocal(offline)
}
export function soloBook(){
  return new RoundBook(offline,saveLocal)
}
