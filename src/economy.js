import {weapons,modules,cores,validateGear,modsOf} from './gear.js'
import {TEAM_POINTS,armorFor} from './rules.js'

export const STARTING_GOLD=16000
export const RELIEF_TARGET=2400
export const RESPAWN_PERCENT=80
export const SHOP_SECONDS=25
export const COINS_PER_POINT=1

// Price the game's base stats, never the player's selected firing toggle.
// A multi-hit shot only gets partial credit for its extra pellets.
export function weaponPrice(w){
  if(!w?.mode)return 0
  const base={smg:-360,rifle:230,heavy:420,shotgun:420,sniper:800,pistol:-640}[w.kind]
  const mode=w.mode==='auto'?({shotgun:580,sniper:650,pistol:180}[w.kind]??240):0
  const accuracy=Math.max(0,300-8500*w.spread)
  const pace=Math.min(18,1/w.delay)
  const capacity=70*Math.sqrt(w.clip)
  const scope=Math.max(0,w.zoom-1.26)*300
  const hit=w.damage*w.pellets**.62
  const value=base+hit*(w.kind==='sniper'?20:w.kind==='pistol'?22:16)+pace*52+
    accuracy+capacity+scope-w.load*65+mode
  return Math.max(50,50*Math.round(value*(w.kind==='pistol'?.6:1)/50))
}
export const prices=Object.freeze({
  ...Object.fromEntries(Object.values(weapons).map(w=>[w.id,weaponPrice(w)])),
  armor1:150,armor2:300,armor3:550,armor4:800,armor5:1100,
  focus:250,steady:300,quiet:200,standard:0,flare:350,drift:350
})
export const budgetGear=Object.freeze({primary:'ump',secondary:'usp',armorTier:1})
export const MIN_KIT=quote(budgetGear).total
export const itemName=id=>id.startsWith('armor')?armorFor(Number(id.slice(5))).name:
  (weapons[id]??modules[id]??cores[id]).name

export function chargeFor(id,owned=[],discount=false){
  if(owned.includes(id))return 0
  return Math.round(prices[id]*(discount?RESPAWN_PERCENT:100)/100)
}
export function quote(raw,owned=[],discount=false){
  const gear=validateGear(raw)
  const ids=new Set([gear.primary,gear.secondary,'armor'+gear.armorTier])
  // A module is bought once per match, even when shared by both slots.
  for(const id of [gear.primary,gear.secondary])for(const mod of modsOf(gear,weapons[id]))ids.add(mod)
  const items=[...ids].map(id=>({id,cost:chargeFor(id,owned,discount)}))
  const total=items.reduce((sum,line)=>sum+line.cost,0)
  const saved=items.reduce((sum,{id,cost})=>sum+(cost?prices[id]-cost:0),0)
  return {gear,items,total,saved}
}

const validGold=n=>Number.isSafeInteger(n)&&n>=0
export function account(raw){
  if(!validGold(raw?.balance))return {balance:STARTING_GOLD,entries:[{kind:'welcome',amount:STARTING_GOLD,balance:STARTING_GOLD}]}
  return {balance:raw.balance,entries:Array.isArray(raw.entries)?raw.entries.slice(0,30):[]}
}
export function post(wallet,kind,amount,round){
  if(!validGold(wallet.balance+amount))throw Error('无效的金币余额')
  wallet.balance+=amount
  const entry={kind,amount,balance:wallet.balance,round}
  wallet.entries.unshift(entry)
  wallet.entries.length=Math.min(30,wallet.entries.length)
  return entry
}
export function relieve(wallet,round){
  if(wallet.balance>=MIN_KIT)return 0
  const amount=RELIEF_TARGET-wallet.balance
  post(wallet,'aid',amount,round)
  return amount
}
export function teamIncome(scores){
  // Each value is the full payout to ONE member of that team.
  return [1,0].map(enemy=>Math.min(TEAM_POINTS,Math.max(0,TEAM_POINTS-scores[enemy]))*COINS_PER_POINT)
}

// A P2P referee holds a price journal (wallet === null), never other
// players' balances. The same price and discount rules apply in both modes.
export class RoundBook{
  constructor(wallet=account(),persist=()=>{}){
    this.wallet=wallet
    this.persist=persist
    this.receipts=[]
    this.owned=[]
    this.revision=0
  }
  changed(){
    this.revision++
    this.persist(this.wallet)
  }
  snapshot(){
    return {balance:this.wallet?.balance,entries:this.wallet?.entries,owned:this.owned,
      current:this.current,receipts:this.receipts,selected:this.selected,revision:this.revision}
  }
  static fromJournal(journal){
    const book=new RoundBook(null)
    for(const key of ['owned','current','receipts','selected','pending','revision'])
      if(journal[key]!==undefined)book[key]=journal[key]
    return book
  }
  begin(round,initial,change=null){
    // A reconnect resumes the paid loadout. Each new round needs a fresh
    // receipt, but only the player's first spawn in this match has an entry fee.
    if(this.current?.round===round)return this.selected
    if(this.current&&!this.current.closed){
      // The player left before settlement and rejoined in a later round.
      // Count their earlier purchases without posting any missed income.
      this.receipts.push({...this.current,closed:true,absent:true})
    }
    const opening=this.wallet?.balance
    const aid=this.selected||!this.wallet?0:relieve(this.wallet,round)
    this.current={round,opening,spent:0,saved:0,aid,earned:0,closed:false,budget:false,purchases:[]}
    if(this.selected){
      this.revision++
      return this.respawn(change)
    }
    const approval=this.pending?.approval
    const desired=validateGear(this.pending?.gear??change??initial)
    this.pending=null
    this.current.budget=!!this.wallet&&quote(desired).total>this.wallet.balance
    return this.buy(this.current.budget?budgetGear:desired,false,'entry',approval)
  }
  buy(gear,discount,kind,approval){
    const bill=quote(gear,this.owned,discount)
    if(this.wallet&&bill.total>this.wallet.balance)return null
    if(bill.total){
      if(this.wallet)post(this.wallet,kind,-bill.total,this.current.round)
      this.current.purchases.push({kind,cost:bill.total})
      if(!this.wallet)(this.current.orders??=[]).push({kind,gear:bill.gear,...(approval?{approval}:{})})
      this.current.spent+=bill.total
      this.current.saved+=bill.saved
      this.owned.push(...bill.items.filter(item=>item.cost).map(item=>item.id))
    }
    this.selected=bill.gear
    this.changed()
    return this.selected
  }
  plan(raw,discount,expected,between=false){
    if(!between&&(!this.current||this.current.closed))return {error:'本局已结束'}
    const bill=quote(raw,this.owned,discount)
    if(expected!==undefined&&expected!==bill.total)return {error:'价格已更新，请重新确认'}
    if(this.wallet&&bill.total>this.wallet.balance)return {error:'金币不足，请调整配装'}
    this.pending={gear:bill.gear,discount}
    if(!this.wallet&&raw?.approval)this.pending.approval=raw.approval
    this.revision++
    return {gear:bill.gear,cost:bill.total}
  }
  respawn(change=null){
    const next=this.pending??(change&&{gear:change,discount:false})
    this.pending=null
    if(!next)return this.selected
    return this.buy(next.gear,next.discount,next.discount?'discount':'change',next.approval)??this.selected
  }
  settle(round,earned,final=false){
    const row=this.current
    if(!row||row.round!==round||row.closed)return
    row.closed=true
    row.earned=earned
    if(this.wallet){
      const entry=post(this.wallet,'income',row.earned,round)
      row.aid+=relieve(this.wallet,round)
      row.balance=this.wallet.balance
      entry.receipt={opening:row.opening,spent:row.spent,aid:row.aid,balance:row.balance}
    }
    this.receipts.push({...row})
    if(final)this.pending=null
    this.changed()
  }
}
