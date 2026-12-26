import {tally,outcomeFor} from './rounds.js'
import {account,post,relieve,teamIncome} from './economy.js'

const counters=['damage','kills','deaths','critical','bonusPoints','earned']

// Explicit allowlist: a result is a scoreboard, never a playable snapshot.
export function scorecard(players,opening){
  return players.map(p=>{
    const old=opening?.[p.id]
    const same=old?.seat===p.seat
    const row={id:p.id,seat:p.seat,team:p.team,name:p.name,bot:p.bot&&!p.takeover,standIn:!!(p.takeover||p.standIn),
      streak:p.streak,bestStreak:opening?p.roundBest??p.streak:p.bestStreak}
    for(const key of counters)row[key]=p[key]-(same?old[key]:0)
    return row
  })
}
export function roundResult(match){
  const {score,duration,income}=match.rounds.at(-1)
  return {round:match.round,score:score.slice(),duration,income:income.slice(),
    winner:score[0]===score[1]?null:Number(score[1]>score[0]),players:scorecard(match.players,match.opening)}
}
export function finalResult(state,me){
  const {wins,draws,elapsed}=tally(state.rounds)
  const result=outcomeFor(wins,me.team)
  return {wins,draws,elapsed,result,winner:wins[0]===wins[1]?null:Number(wins[1]>wins[0]),
    players:scorecard(state.players),score:state.score.slice()}
}

// Reconstruct purchases against this device's last settled balance. No
// unfinished purchases, private wallet history or identifiers go to a peer.
export function applyReceipt(base,row,score,team,record){
  const wallet=account(base)
  const opening=wallet.balance
  const purchases=row.purchases??[]
  let aid=purchases.some(p=>p.kind==='entry')?relieve(wallet,row.round):0
  if(aid)record?.(wallet.entries[0])
  let spent=0
  for(const {kind,cost,gear,items} of purchases){
    if(!['entry','discount','change'].includes(kind)||!Number.isSafeInteger(cost)||cost<=0)
      throw Error('无效的装备费用')
    const payment=post(wallet,kind,-cost,row.round)
    record?.({...payment,gear,items})
    spent+=cost
  }
  if(spent!==row.spent)throw Error('装备费用不一致')
  const closed=!!score&&!row.absent
  const earned=closed?teamIncome(score)[team]:0
  if(closed){
    if(earned!==row.earned)throw Error('战力收入不一致')
    const entry=post(wallet,'income',earned,row.round)
    const subsidy=relieve(wallet,row.round)
    aid+=subsidy
    entry.receipt={opening,spent,aid,balance:wallet.balance}
    record?.(entry)
    if(subsidy)record?.(wallet.entries[0])
  }
  return {wallet,receipt:{round:row.round,opening,spent,saved:row.saved,earned,aid,
    balance:wallet.balance,closed,absent:!!row.absent,budget:!!row.budget}}
}
