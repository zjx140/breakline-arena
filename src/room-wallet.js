import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {account,RoundBook} from './economy.js'

// The player key stays on its private connection. Never attach the wallet
// or its storage key to the public actor list or room event history.
const directory=process.env.BREAKLINE_WALLET_DIR||fileURLToPath(new URL('../.breakline/wallets',import.meta.url))
const pending=new Map()
export function walletId(key){
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))return null
  return createHash('sha256').update(key).digest('hex')
}
function readFile(file){
  try{
    const saved=JSON.parse(readFileSync(file,'utf8'))
    if(!Number.isSafeInteger(saved?.balance)||saved.balance<0)throw Error('无效的金币存档')
    return account(saved)
  }catch(e){if(e.code!=='ENOENT')throw e;return null}
}
export const roomWalletPending=id=>pending.has(id)
function store(id,value){
  const file=join(directory,id+'.json')
  try{
    // Only a completely written file can be promoted to a recovery copy.
    // If the main file is locked, the copy also survives a host restart.
    writeFileSync(file+'.tmp',JSON.stringify(value),{mode:0o600,flush:true})
    renameSync(file+'.tmp',file+'.pending')
    renameSync(file+'.pending',file)
    pending.delete(id)
  }catch(error){
    if(!error.code)throw error
    if(!pending.has(id))console.warn('金币存档暂时无法写入，将自动重试。请保持房主服务运行。',error.code)
    pending.set(id,value)
  }
}
export function retryRoomWallets(){
  // Retry the latest absolute state. Never apply a credit a second time.
  for(const [id,value] of pending)store(id,value)
}
export function readRoomWallet(id){
  if(!id)return null
  if(pending.has(id))return account(pending.get(id))
  const file=join(directory,id+'.json')
  const recovery=readFile(file+'.pending')
  if(!recovery)return readFile(file)
  store(id,recovery)
  return recovery
}
export function openBook(id,prior){
  if(!id)return new RoundBook()
  mkdirSync(directory,{recursive:true})
  const wallet=readRoomWallet(id)??account()
  if(prior){
    prior.wallet=wallet
    return prior
  }
  return new RoundBook(wallet,value=>store(id,value))
}
