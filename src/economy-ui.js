import {prices,quote,chargeFor,itemName,STARTING_GOLD,MIN_KIT,RELIEF_TARGET,RESPAWN_PERCENT,COINS_PER_POINT} from './economy.js'
import {weapons,kinds,modeName} from './gear.js'
import {getMap} from './maps.js'

export const gold=value=>Number(value).toLocaleString('zh-CN')
const coin='<i class="coin" aria-hidden="true"></i>'
const badge=n=>'<span class="cash">'+coin+gold(n)+'</span>'
export function priceLabel(id,ctx){
  const price=chargeFor(id,ctx.owned,ctx.discount)
  return '<em class="price'+(price?'':' paid')+'" data-price="'+price+'">'+
    (price?coin+gold(price):prices[id]?'已购':'免费')+'</em>'
}

export function priceBar(gear,ctx,canBudget=false){
  const bill=quote(gear,ctx.owned,ctx.discount)
  const after=ctx.balance-bill.total
  const when=ctx.between?'下局启用':ctx.inMatch?'下次复活':'开场扣款'
  const hint=ctx.between?'<b id="shopTimer" class="sale"></b>':
    ctx.discount?'<b class="sale">复活 '+RESPAWN_PERCENT/10+' 折<span id="shopTimer"></span></b>':
    ctx.owned.length?'本场已购物品免费':'整场只收一次配装费'
  const budget=canBudget?(ctx.owned.length?'<button data-action="restore" class="budget-choice">恢复原配</button>':
    '<button data-action="economy" class="budget-choice">经济配装</button>'):''
  const detail=bill.items.map(item=>itemName(item.id)+' '+(item.cost?gold(item.cost):'已购')).join(' · ')
  return '<div class="purchase" data-cost="'+bill.total+'" data-short="'+(after<0)+'" title="'+detail+'">'+
    '<div class="shop-funds">余额 '+badge(ctx.balance)+budget+'</div><div class="shop-offer">'+hint+'</div>'+
    '<div class="shop-amount"><span>'+when+' '+badge(bill.total)+'</span><small>'+
    (after<0?'还差 '+gold(-after):(bill.saved?'已省 '+gold(bill.saved)+' · ':'')+'扣后 '+gold(after))+'</small></div></div>'
}

const labels={welcome:'首次赠金',entry:'初始配装',change:'新增装备',discount:'复活折扣换装',income:'战力收入',aid:'救济金'}
const expense=n=>(n?'−':'')+gold(n)
function netChange({earned,spent,aid=0}){
  const net=earned+aid-spent
  return '<span class="net-change">净变化 <b class="'+(net>0?'gain':net<0?'expense':'')+'">'+
    (net>0?'+':net<0?'−':'')+gold(Math.abs(net))+'</b></span>'
}
function saveWarning(lan){
  return '<p class="save-warning" role="alert">'+(lan?
    '本局结算尚未写入本机。请保留页面并检查浏览器存储权限。':
    '金币暂存在当前页面，请先恢复浏览器存储权限或释放空间，再打开金币账户重试保存。')+'</p>'
}
// Older saves have only the ledger. Reconstruct a display-only receipt
// when a complete set of contiguous entries reconciles exactly.
function priorReceipt(entries,index){
  const credit=entries[index]
  const subsidy=entries[index-1]
  const aid=subsidy?.kind==='aid'&&subsidy.round===credit.round?subsidy.amount:0
  const balance=credit.balance+aid
  let spent=0,prior=credit.balance-credit.amount
  for(const e of entries.slice(index+1)){
    if(e.round!==credit.round||e.balance!==prior||e.amount>0||!['entry','change','discount'].includes(e.kind))break
    spent-=e.amount
    prior-=e.amount
    if(e.kind==='entry')return {opening:prior,spent,aid,balance}
  }
}
function lastReceipt(wallet){
  const index=wallet.entries.findIndex(e=>e.kind==='income')
  const entry=wallet.entries[index]
  if(!entry)return ''
  const r=entry.receipt??priorReceipt(wallet.entries,index)
  if(!r)return '<div class="last-credit">上局战力收入 <b class="gain">+'+gold(entry.amount)+'</b>　入账后 '+gold(entry.balance)+'</div>'
  return '<div class="last-credit"><div>上局战力收入 <b class="gain">+'+gold(entry.amount)+'</b>　配装支出 '+
    expense(r.spent)+(r.aid?'　救济 +'+gold(r.aid):'')+'</div><div>开局前 '+gold(r.opening)+
    ' → 结算后 '+gold(r.balance)+'　'+netChange({...r,earned:entry.amount})+'</div></div>'
}
function priceList(){
  const rows=Object.keys(prices).filter(id=>prices[id]).map(id=>{
    const w=weapons[id]
    const type=w?kinds[w.kind]+' · '+modeName(w.mode):id.startsWith('armor')?'护甲':id==='flare'||id==='drift'?'核心':'配件'
    return '<tr data-product="'+id+'"><th scope="row">'+itemName(id)+'<small>'+type+'</small></th>'+
      '<td>'+gold(prices[id])+'</td><td>'+gold(chargeFor(id,[],true))+'</td></tr>'
  }).join('')
  return '<details class="price-list"><summary>装备价目表 <span>原价与复活价</span></summary>'+
    '<div tabindex="0"><table><thead><tr><th>装备</th><th>原价</th><th>复活 8 折</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
    '<p>光刃、脉冲弹与标准核心免费。枪支按游戏伤害、开火模式、射速和弹量等属性定价。</p></details>'
}
export function walletPage(wallet,lan,pending=false,central=false){
  const rows=wallet.entries.filter(e=>Object.hasOwn(labels,e.kind)).map(e=>{
    const positive=e.amount>=0
    const when=central&&e.created?'<time>'+new Date(e.created).toLocaleString('zh-CN')+'</time>':''
    const label=labels[e.kind]+(e.round?' · 第 '+Number(e.round)+' 局':'')
    const map=central&&e.mapId?getMap(e.mapId).name:''
    const description=central&&e.items?.length?
      e.items.map(item=>itemName(item.id)+'　−'+gold(item.cost)).join('<br>'):
      central&&e.receipt?'开局 '+gold(e.receipt.opening)+'　支出 '+gold(e.receipt.spent)+'　救济 '+gold(e.receipt.aid):''
    const heading=description?'<details class="ledger-lines"><summary>'+label+when+'</summary>'+
      '<div>'+map+'<br>'+description+'</div></details>':'<span>'+label+when+'</span>'
    return '<div class="cash-entry">'+heading+
      '<b class="'+(positive?'gain':'expense')+'">'+(positive?'+':'−')+gold(Math.abs(e.amount))+'</b><small>余额 '+gold(e.balance)+'</small></div>'
  }).join('')
  return '<div class="wallet-head"><small>'+(central?'P2P · 联机账户':lan?'P2P · 本机结算':'人机 · 本机存档')+'</small><strong>'+badge(wallet.balance)+'</strong>'+
    '<span>首玩赠送 '+gold(STARTING_GOLD)+' 金币</span></div>'+
    (pending?saveWarning(lan):'')+lastReceipt(wallet)+
    '<div class="wallet-rules"><p><b>每局收入</b>敌方每减少 1 点战力，队内每人各得 '+COINS_PER_POINT+' 金币。中途加入也享受本局全额收入。</p>'+
    '<p><b>按场购买</b>一场打 1–10 局，初始配装只扣一次。换局、复活、换回本场已购物品都免费。试选和地面拾取也免费。</p>'+
    '<p><b>复活优惠</b>阵亡等待时确认换装，新物品享 '+RESPAWN_PERCENT/10+' 折，实际复活时扣款。</p>'+
    '<p><b>低余额救济</b>局后不足 '+gold(MIN_KIT)+' 时补到 '+gold(RELIEF_TARGET)+'。本场已购装备继续保留。</p></div>'+
    priceList()+'<h3>最近收支</h3><div class="cash-log">'+rows+'</div>'+
    '<p class="wallet-foot">人机与联机分开记账。'+(central?'每小局结束后由中心服务器入账。同一账号可在其他设备查看。':lan?'每局结算后更新本机余额。请使用相同的浏览器和游戏地址。':'清除浏览器存储会清除本机金币。')+'</p>'
}

export function roundMoney(book,state){
  const row=book.receipts?.find(r=>r.round===state.round)
  if(!row)return ''
  return '<div id="roundMoney"><b>每人 +'+gold(row.earned)+'</b><span>本局支出 '+expense(row.spent)+'</span>'+
    (row.aid?'<b>救济 +'+gold(row.aid)+'</b>':'')+netChange(row)+badge(book.balance)+
    '<small>下局沿用本场已购装备免费</small></div>'
}

export function totalMoney(book){
  if(!book?.receipts?.length)return null
  const sums={earned:0,spent:0,saved:0,aid:0,balance:book.balance}
  for(const row of book.receipts)for(const k of ['earned','spent','saved','aid'])sums[k]+=row[k]
  return sums
}
export function moneyReport(totals,pending=false,lan=false){
  if(!totals)return ''
  const {earned,spent,aid,saved,balance}=totals
  return '<div id="moneyReport"><span>战力收入 <b class="gain">+'+gold(earned)+'</b></span>'+
    '<span>配装支出 <b>'+expense(spent)+'</b></span>'+
    (saved?'<span>折扣已省 <b>'+gold(saved)+'</b></span>':'')+
    (aid?'<span>救济金 <b class="gain">+'+gold(aid)+'</b></span>':'')+
    netChange(totals)+'<span>余额 '+badge(balance)+'</span></div>'+(pending?saveWarning(lan):'')
}
