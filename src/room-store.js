import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Match} from './match.js'
import {openBook} from './room-wallet.js'
import {REJOIN_SECONDS} from './rules.js'

const lifetime=REJOIN_SECONDS*1000
const version=1
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)
const fields=['owned','selected','pending','revision','receipts','current']

// Checkpoints are private host files. Do not copy account keys, network
// inputs, open sockets or wallet balances into a public match snapshot.
function checkpoint(room,now,stamp){
  const seats=[]
  for(const s of [...room.held,...Array.from(room.users,ws=>ws.session)]){
    if(!s.id)continue
    const remaining=s.socket?lifetime:Math.max(0,Math.min(lifetime,s.until-now))
    seats.push({index:s.actor.id,id:s.id,ticket:s.ticket,until:stamp+remaining})
  }
  if(!seats.length)return null
  const books=Array.from(room.books,([id,b])=>({
    id,walletHash:digest(b.wallet),...Object.fromEntries(fields.map(k=>[k,b[k]]))
  }))
  return {version,code:room.code,stamp,seats,books,match:room.sim.checkpoint()}
}

function recover(data,stamp){
  const seats=data.seats.filter(s=>s.until>stamp)
  if(!seats.length)return
  const sim=Match.restore(data.match)
  const books=new Map()
  for(const saved of data.books){
    if(!validId(saved.id))throw Error('玩家记录无效')
    const book=openBook(saved.id)
    // An interrupted settlement may have reached disk before the next
    // checkpoint. Never roll back a wallet or pay the same award twice.
    if(seats.some(s=>s.id===saved.id)&&digest(book.wallet)!==saved.walletHash)
      throw Error('账户已更新，跳过旧战局')
    for(const key of fields)book[key]=saved[key]
    books.set(saved.id,book)
  }
  const used=new Set()
  for(const s of seats){
    const p=sim.players[s.index]
    if(!p||!books.has(s.id)||used.has(s.id)||sim.books.has(p.id)||typeof s.ticket!=='string')
      throw Error('席位记录无效')
    used.add(s.id)
    sim.books.set(p.id,books.get(s.id))
    sim.handoff(p,Math.ceil((s.until-stamp)/1000))
  }
  for(const p of sim.players)if(!sim.books.has(p.id)&&(!p.bot||p.takeover))sim.leave(p.id)
  return {code:data.code,sim,books,seats}
}

export class RoomStore{
  constructor(port){
    const base=process.env.BREAKLINE_WALLET_DIR?
      join(process.env.BREAKLINE_WALLET_DIR,'.rooms'):fileURLToPath(new URL('../.breakline/rooms',import.meta.url))
    this.dir=join(base,String(port))
    this.revisions=new WeakMap()
  }
  path(code){
    return join(this.dir,'room-'+code+'.json')
  }
  discard(code){
    try{unlinkSync(this.path(code))}
    catch(error){if(error.code!=='ENOENT')console.warn('无法清除已结束的战局',code,error.code)}
  }
  changed(room){
    const sim=room.sim
    if(room.savedRound!==sim.round||room.savedResults!==sim.rounds.length)return true
    for(const book of sim.books.values())if(this.revisions.get(book)!==book.revision)return true
    return sim.events.some(e=>e.tick===sim.tickNumber&&
      (e.type==='effect'||e.type==='throw'||e.weapon==='orb'||e.kill))
  }
  save(room,force=false){
    const now=performance.now()
    if(room.sim.finished)return this.discard(room.code)
    if(!force&&now-room.savedAt<500&&!this.changed(room))return
    room.savedAt=now
    room.savedRound=room.sim.round
    room.savedResults=room.sim.rounds.length
    for(const book of room.sim.books.values())this.revisions.set(book,book.revision)
    try{
      const state=checkpoint(room,now,Date.now())
      if(!state){
        if(room.hasSave)this.discard(room.code)
        room.hasSave=false
        return
      }
      const file=this.path(room.code)
      if(!room.hasSave||room.saveError)mkdirSync(this.dir,{recursive:true})
      // The old complete file survives a process exit during this write.
      writeFileSync(file+'.tmp',JSON.stringify({state,hash:digest(state)}),{mode:0o600,flush:true})
      renameSync(file+'.tmp',file)
      room.hasSave=true
      room.saveError=false
    }catch(error){
      if(!room.saveError)console.warn('战局存档写入失败，将重试。请保持开服窗口运行。',room.code,error.code||error.message)
      room.saveError=true
    }
  }
  load(){
    if(!existsSync(this.dir))return []
    let names
    try{names=readdirSync(this.dir)}
    catch(error){console.warn('无法读取战局存档',error.code);return []}
    const rooms=[]
    for(const name of names){
      const code=/^room-([A-Z0-9]{4,8})\.json$/.exec(name)?.[1]
      if(!code)continue
      try{
        const {state,hash}=JSON.parse(readFileSync(this.path(code),'utf8'))
        if(state.version!==version||state.code!==code||hash!==digest(state))throw Error('版本或内容校验失败')
        const now=Date.now()
        if(state.stamp>now||now-state.stamp>=lifetime){this.discard(code);continue}
        const saved=recover(state,now)
        if(saved)rooms.push(saved)
        else this.discard(code)
      }catch(error){
        console.warn('无法恢复战局',code,error.code||error.message)
        if(!error.code)this.discard(code)
      }
    }
    return rooms
  }
}
