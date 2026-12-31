import {createHmac,timingSafeEqual} from 'node:crypto'
import {getMap} from '../src/maps.js'
import {quote,teamIncome} from '../src/economy.js'
import {validateGear,nameOf} from '../src/gear.js'
import {ROOM_WAIT_MS,TEAM_POINTS,bonusSettings} from '../src/rules.js'
import {MAX_ROUNDS,ROUND_SECONDS} from '../src/rounds.js'
import {applyReceipt,finalResult} from '../src/settlement.js'
import {requireValue as check,token,digest,atomic} from './accounts.mjs'

const validId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const json=JSON.stringify
const resultKeys=['damage','kills','deaths','critical','bonusPoints']
const credentialAge=7*86400000

function rules({mapId='harbor',roundCount=1,difficulty=1,bonusRule}={}){
  check(getMap(mapId).id===mapId&&integer(roundCount,1,MAX_ROUNDS)&&integer(difficulty,0,2))
  return {mapId,roundCount,difficulty,bonusRule:bonusSettings(bonusRule)}
}

// Keep only temporary authorization metadata, never an active match or
// the WebRTC messages. A restart must not invalidate a finished receipt.
export function grants(store){
  return {
    register(ws,room,id,hello,reselect=false){
      return atomic(store,function*(){
        const user=yield store.user(ws.account.id)
        const match=yield store.get('SELECT * FROM matches WHERE id=?',room.game)
        const prior=yield store.get('SELECT * FROM participants WHERE game=? AND user_id=?',room.game,user.id)
        if(hello.game)
          check(match&&match.room===digest(room.code)&&prior?.route===id,'原场对战已失效',403)
        if(hello.game&&room.restoring)room.startAt=Math.min(room.startAt,match.created+ROOM_WAIT_MS)
        if(!match){
          check(!(yield store.get('SELECT 1 FROM round_scores WHERE game=?',room.game)),'本场对战已结束',409)
          const header=rules(hello.rules)
          yield store.run('INSERT INTO matches VALUES (?,?,?,?,?)',room.game,digest(room.code),id,Date.now(),digest(json(header)))
          yield store.run('INSERT INTO listings VALUES (?,?,?,?)',room.game,header.mapId,header.roundCount,Number(hello.listed===true))
        }
        // A follower can be first to reconnect after a center restart.
        // Never republish a private match with that player's preferences.
        room.details??=yield store.get('SELECT map_id AS "mapId", rounds, listed FROM listings WHERE game=?',room.game)
        if(prior){
          // Leaving the waiting room voluntarily releases the unpaid kit.
          // A later fresh admission can bring a different one.
          if(reselect){
            const kit=validateGear(hello.kit)
            check(quote(kit).total<=user.balance,'金币不足，请先调整配装',409)
            yield store.run('UPDATE participants SET kit=?,nickname=? WHERE game=? AND user_id=?',
              digest(json(kit)),user.nickname,room.game,user.id)
            return {nickname:user.nickname}
          }
          // After an offline takeover, a spectator of the election can
          // reconnect to the directory before the actual new referee.
          if(hello.game&&room.leader===id&&hello.leader===id&&room.term>1)
            yield store.run('UPDATE matches SET leader=? WHERE id=?',id,room.game)
          return {nickname:prior.nickname,paid:hello.game?undefined:yield store.paidRounds(user.id,room.game)}
        }
        const kit=validateGear(hello.kit),key=token()
        check(quote(kit).total<=user.balance,'金币不足，请先调整配装',409)
        yield store.run('INSERT INTO participants VALUES (?,?,?,?,?,?)',room.game,user.id,id,user.nickname,digest(json(kit)),key)
        return {nickname:user.nickname}
      })
    },
    lead(room){
      return store.run('UPDATE matches SET leader=? WHERE id=?',room.leader,room.game)
    }
  }
}

function publicPlayer(p,i){
  check(p?.id===i&&p.team===Number(i>=5)&&integer(p.seat,0,100000)&&typeof p.name==='string'&&
    typeof p.bot==='boolean'&&typeof p.standIn==='boolean','结算席位无效')
  const row={id:i,team:p.team,seat:p.seat,name:nameOf(p.name),bot:p.bot,standIn:p.standIn}
  for(const key of [...resultKeys,'streak','bestStreak']){
    check(integer(p[key],0,1000000),'结算统计无效')
    row[key]=p[key]
  }
  return row
}
function normalize(data){
  const {game,report}=data
  const header=rules(data)
  check(validId(game))
  const {round,duration,score,players,payees}=report??{}
  check(integer(round,1,header.roundCount)&&Number.isFinite(duration)&&duration>=0&&duration<=ROUND_SECONDS)
  check(Array.isArray(score)&&score.length===2&&score.every(n=>integer(n,0,TEAM_POINTS))&&
    (score.includes(0)||duration>=ROUND_SECONDS-.1),'战力或小局时间无效')
  check(Array.isArray(players)&&players.length===10&&Array.isArray(payees)&&payees.length>0&&payees.length<=10)
  const roster=players.map(publicPlayer),seen=new Set(),seats=new Set()
  const parties=payees.map(party=>{
    const {route,id,orders}=party??{}
    check(validId(route)&&integer(id,0,9)&&!seats.has(id)&&!seen.has(route)&&
      !roster[id].bot&&Array.isArray(orders)&&orders.length<=64,'结算玩家无效')
    seen.add(route);seats.add(id)
    return {route,id,orders:orders.map(order=>{
      check(order&&['entry','discount','change'].includes(order.kind)&&order.gear,'装备清单无效')
      const {kind,gear,approval}=order
      return {kind,gear:validateGear(gear),approval:approval&&{
        round:approval.round,cost:approval.cost,discount:approval.discount,mac:approval.mac}}
    })}
  }).sort((a,b)=>a.id-b.id)
  check(roster.every(p=>p.bot||seats.has(p.id)),'缺少结算玩家')
  const winner=score[0]===score[1]?null:Number(score[1]>score[0])
  return {game,header,parties,result:{round,score,duration,winner,players:roster,income:teamIncome(score)}}
}

function approvalText(game,route,gear,round,cost,discount){
  return JSON.stringify([game,route,validateGear(gear),round,cost,discount])
}

// Only the authenticated account can authorize its own purchase. Neither
// the peer, the browser nor the inter-instance bus receives the signing key.
export async function approveGear(store,user,{game,gear,round,cost,discount},isOnline){
  check(validId(game)&&gear&&typeof gear==='object'&&integer(round,1,MAX_ROUNDS)&&
    integer(cost,1,1000000)&&typeof discount==='boolean','换装参数有误')
  const seat=await store.get(`SELECT p.route,p.approval_key,l.rounds FROM participants p
    JOIN listings l ON p.game=l.game WHERE p.game=? AND p.user_id=?`,game,user.id)
  check(seat&&round<=seat.rounds,'当前账号未参加这场对战',403)
  const present=store.onlineRoutes?(await store.onlineRoutes(game)).has(seat.route):isOnline?.(game,seat.route)
  check(present,'请先恢复战局连接再换装',409)
  const message=approvalText(game,seat.route,gear,round,cost,discount)
  const mac=createHmac('sha256',seat.approval_key).update(message).digest('hex')
  return {round,cost,discount,mac}
}

function verifyOrder(game,grant,order,round,bill){
  if(order.kind==='entry'&&digest(json(bill.gear))===grant.kit)return
  const a=order.approval
  check(a&&typeof a.mac==='string'&&/^[0-9a-f]{64}$/.test(a.mac)&&
    integer(a.round,1,round)&&a.cost===bill.total&&
    a.discount===(order.kind==='discount'),'缺少本人换装确认',403)
  const message=approvalText(game,grant.route,bill.gear,a.round,a.cost,a.discount)
  const expected=createHmac('sha256',grant.approval_key).update(message).digest()
  check(timingSafeEqual(expected,Buffer.from(a.mac,'hex')),'换装确认无效',403)
}
function price(orders,grant,game,prior,round){
  const owned=prior?.owned?.slice()??[]
  let spent=0,saved=0
  const purchases=[]
  check(prior||orders[0]?.kind==='entry','首局缺少配装清单')
  for(const order of orders){
    check((order.kind==='entry')===!owned.length,'配装费只能收取一次')
    const bill=quote(order.gear,owned,order.kind==='discount')
    check(bill.total>0,'重复的装备费用')
    verifyOrder(game,grant,order,round,bill)
    owned.push(...bill.items.filter(item=>item.cost).map(item=>item.id))
    purchases.push({kind:order.kind,cost:bill.total,gear:bill.gear,items:bill.items.filter(item=>item.cost)})
    spent+=bill.total;saved+=bill.saved
  }
  return {owned,purchases,spent,saved}
}
function totals(rounds){
  return rounds.at(-1).players.map(last=>{
    const rows=rounds.map(r=>r.players[last.id]).filter(p=>p.seat===last.seat)
    const row={...last,bestStreak:Math.max(...rows.map(p=>p.bestStreak))}
    for(const key of [...resultKeys,'earned'])row[key]=rows.reduce((sum,p)=>sum+p[key],0)
    return row
  })
}
function* pay(store,game,header,rounds,party,grant,fingerprint,now){
  const result=rounds.at(-1),uid=grant.user_id
  const earlier=(yield store.all('SELECT report FROM results WHERE user_id=? AND game=? ORDER BY round',uid,game))
    .map(v=>JSON.parse(v.report))
  const me=party.id,team=Number(me>=5),n=result.round
  const {purchases,spent,saved,owned}=price(party.orders,grant,game,earlier.at(-1),n)
  const user=yield store.user(uid)
  check(spent<=user.balance,'账户余额不足，请核对流水',409)
  const row={round:n,purchases,spent,saved,earned:result.income[team]}
  const entries=[]
  const {wallet,receipt}=applyReceipt({balance:user.balance},row,result.score,team,e=>entries.push(e))
  for(const e of entries)yield store.entry(uid,game,n,{...e,mapId:header.mapId},now)
  const record={...header,owned,round:{...result,me,team,date:now,money:receipt}}
  if(n===header.roundCount){
    const state={rounds,score:result.score,players:totals(rounds)}
    const all=earlier.map(r=>r.round.money).concat(receipt)
    const money={balance:wallet.balance}
    for(const k of ['earned','spent','aid','saved'])money[k]=all.reduce((s,r)=>s+r[k],0)
    record.total={...finalResult(state,{team}),me,team,date:now,money}
  }
  yield store.run('INSERT INTO results(user_id,game,round,fingerprint,report) VALUES (?,?,?,?,?)',
    uid,game,n,fingerprint,json(record))
  yield store.run('UPDATE accounts SET balance=?,revision=revision+1 WHERE id=?',wallet.balance,uid)
}

// All seats are credited by one transaction, including a reserved seat
// under AI control. Another client can retry the same statement safely.
export function settle(store,user,input,now=Date.now(),isOnline=()=>true){
  const {game,header,parties,result}=normalize(input)
  const n=result.round
  const fingerprint=digest(json({game,header,parties,result}))
  return atomic(store,function*(){
    const existing=yield store.get('SELECT fingerprint FROM results WHERE user_id=? AND game=? AND round=?',user.id,game,n)
    if(existing){
      check(existing.fingerprint===fingerprint,'本局已按另一份结果结算',409)
      return {duplicate:true}
    }
    const match=yield store.get('SELECT * FROM matches WHERE id=?',game)
    check(match&&match.created>now-credentialAge,'本场入场记录无效或已过期',403)
    check(digest(json(header))===match.rules,'结算规则与开局设置不符',409)
    const participants=yield store.all('SELECT * FROM participants WHERE game=?',game)
    const grants=parties.map(p=>participants.find(g=>g.route===p.route))
    const reporter=grants.find(g=>g?.user_id===user.id)
    check(reporter&&grants.every(Boolean),'当前账号未参加这场对战',403)
    const previous=(yield store.all('SELECT summary FROM round_scores WHERE game=? ORDER BY round',game)).map(v=>JSON.parse(v.summary))
    if(previous.length<n-1)return {pending:true}
    check(previous.length===n-1&&(!previous.length||json(previous[0].header)===json(header)),'已有结算或场次不匹配',409)
    for(const [i,grant] of grants.entries())
      check(result.players[parties[i].id].name===grant.nickname,'本局玩家与入场账号不一致',409)
    // Normally the elected referee confirms the scores. Two independent
    // identical reports can finish an interrupted handover, even if the
    // directory went offline before the election.
    if(match.leader!==reporter.route){
      yield store.run('INSERT INTO votes VALUES (?,?,?,?) ON CONFLICT DO NOTHING',game,n,reporter.route,fingerprint)
      const agrees=yield store.get('SELECT COUNT(*) AS count FROM votes WHERE game=? AND round=? AND fingerprint=?',game,n,fingerprint)
      // A two-player match can finish with the directory down and only
      // one human left. Only that participant can attest such a finish,
      // after the former referee and the other seats are all offline.
      const online=store.onlineRoutes?yield store.onlineRoutes(game):null
      const present=route=>online?online.has(route):isOnline(game,route)
      const survivor=!present(match.leader)&&parties.every(p=>p.route===reporter.route||
        result.players[p.id].standIn&&!present(p.route))&&
        !result.players[parties[grants.indexOf(reporter)].id].standIn
      if(agrees.count<2&&!survivor)return {pending:true}
    }
    for(const p of result.players)p.earned=result.income[p.team]
    const rounds=previous.map(p=>p.result).concat(result)
    for(const [i,party] of parties.entries())yield* pay(store,game,header,rounds,party,grants[i],fingerprint,now)
    yield store.run('INSERT INTO round_scores VALUES (?,?,?)',game,n,json({header,result}))
    yield store.run('DELETE FROM votes WHERE game=? AND round=?',game,n)
    if(n===header.roundCount){
      yield store.run('DELETE FROM matches WHERE id=?',game)
      if(store.finishMatch)yield store.finishMatch(game)
    }
    return {duplicate:false}
  })
}
