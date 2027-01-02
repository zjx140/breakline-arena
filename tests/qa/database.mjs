// This module runs on the operator's machine. It is never bundled into a
// page, game server or WAN client image. It has no username deletion API.
import pg from 'pg'
import {connection} from '../../server/postgres.mjs'
import {sessionSeconds} from '../../server/accounts.mjs'
import {hash,loginFor} from '../wan/receipt.mjs'
import {setTimeout as wait} from 'node:timers/promises'

export function requireQA(condition,reason){
  if(!condition)throw Object.assign(new Error(reason),{guard:reason})
}

export function validateRun(run){
  requireQA(/^[0-9a-f]{48}$/.test(run.id)&&/^(https:\/\/[a-z0-9.-]+|http:\/\/127\.0\.0\.1:\d+)$/.test(run.origin)&&
    /^[A-Z0-9]{4,8}$/.test(run.room)&&Array.isArray(run.names)&&run.names.length>=1&&run.names.length<=11&&
    run.names.every(s=>typeof s==='string'&&s.length>0&&s.length<=12),'invalid-run')
  return run.names.map((_,i)=>loginFor(run.id,i))
}

export async function withDatabase(url,work){
  const db=new pg.Client({...connection(url),application_name:'breakline-qa',connectionTimeoutMillis:15000})
  db.on('error',()=>{}) // Query failures propagate; never log a connection string.
  try{
    await db.connect()
    const u=new URL(url)
    const database=hash(JSON.stringify([u.hostname,u.port||'5432',u.pathname]))
    return await work(db,database)
  }finally{await db.end().catch(()=>{})}
}

const tables=['accounts','sessions','friendships','ledger','results','matches','participants',
  'listings','votes','round_scores','arena_lobby','arena_limits','arena_directory','arena_nodes']

async function permissions(db){
  const {rows}=await db.query(`SELECT c.relname, c.relrowsecurity,
    has_table_privilege(c.oid,'SELECT') AND has_table_privilege(c.oid,'DELETE') AS writable,
    EXISTS(SELECT FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal) AS custom,
    EXISTS(SELECT FROM pg_rewrite WHERE ev_class=c.oid) AS rewritten,
    EXISTS(SELECT FROM pg_constraint WHERE contype='f' AND confrelid=c.oid
      AND conrelid<>ALL($1::regclass[])) AS outside
    FROM pg_class c WHERE c.oid=ANY($1::regclass[]) AND c.relkind='r'`,[tables.map(t=>'public.'+t)])
  requireQA(rows.length===tables.length&&rows.every(r=>r.writable&&!r.custom&&!r.rewritten&&!r.outside&&!r.relrowsecurity),'unexpected-schema-or-permissions')
}

export async function preflight(db,database,run){
  const logins=validateRun(run)
  await permissions(db)
  const {rows:[row]}=await db.query(`SELECT (extract(epoch FROM clock_timestamp())*1000)::bigint AS started,
    EXISTS(SELECT FROM public.accounts WHERE login=ANY($1)) OR
    EXISTS(SELECT FROM public.matches WHERE room=$2) AS conflict,
    has_table_privilege('public.arena_directory','UPDATE') AND NOT pg_is_in_recovery()
      AND current_setting('transaction_read_only')='off' AS writable`,[logins,hash(run.room)])
  requireQA(!row.conflict&&row.writable,'conflict-or-read-only')
  return {...run,database,started:row.started}
}

const countSql=`SELECT
 (select count(*) from public.accounts where id=any($1)) accounts,
 (select count(*) from public.sessions where user_id=any($1)) sessions,
 (select count(*) from public.friendships where sender=any($1) or recipient=any($1)) friendships,
 (select count(*) from public.ledger where user_id=any($1) or game=any($2)) ledger,
 (select count(*) from public.results where user_id=any($1) or game=any($2)) results,
 (select count(*) from public.round_scores where game=any($2)) round_scores,
 (select count(*) from public.matches where id=any($2)) matches,
 (select count(*) from public.participants where user_id=any($1) or game=any($2)) participants,
 (select count(*) from public.listings where game=any($2)) listings,
 (select count(*) from public.votes where game=any($2)) votes,
 (select count(*) from public.arena_lobby where account=any($1)) arena_lobby,
 (select count(*) from public.arena_limits where key=any($3)) arena_limits,
 (select count(*) from public.arena_nodes where id=any($4)) arena_nodes`

// The room directory can outlive a closed browser until the last lease
// expires. A mixed room or a live lease must never be torn down.
async function directory(db,ids,games,room){
  const {rows:[row]}=await db.query('SELECT state FROM public.arena_directory WHERE id=1 FOR UPDATE')
  const state=row.state,pins=[],codes=new Set()
  const keys=ids.map(id=>hash('account:'+id))
  for(const r of state.rooms??[]){
    const related=r.peers.some(p=>ids.includes(p.account.id))
    if(!games.includes(r.game)&&!related)continue
    requireQA(games.includes(r.game)&&r.code===room&&r.peers.every(p=>ids.includes(p.account.id)),'mixed-room')
    codes.add(r.code)
    pins.push(...r.peers.map(p=>p.pin))
  }
  for(const [key,code] of state.holds??[])if(keys.includes(key)||codes.has(code))
    requireQA(keys.includes(key)&&codes.has(code),'mixed-reservation')
  if(pins.length){
    const active=await db.query('SELECT id FROM public.arena_nodes WHERE id=ANY($1) AND expires>extract(epoch FROM now())*1000 FOR UPDATE',[pins])
    requireQA(!active.rowCount,'lease-active')
  }
  if(codes.size){
    state.rooms=state.rooms.filter(r=>!games.includes(r.game))
    state.holds=(state.holds??[]).filter(([,c])=>!codes.has(c))
    await db.query('UPDATE public.arena_directory SET state=$1 WHERE id=1',[JSON.stringify(state)])
  }
  return pins
}

async function clean(db,database,run,proofs){
  const logins=validateRun(run)
  requireQA(run.database===database&&Number.isSafeInteger(run.started),'database-mismatch')
  await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
  try{
    await db.query("SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='12s'; SET LOCAL idle_in_transaction_session_timeout='20s'")
    const rows=async(sql,...params)=>(await db.query(sql,params)).rows
    const one=async(sql,...params)=>(await rows(sql,...params))[0]
    requireQA((await one('SELECT pg_try_advisory_xact_lock(24691675) AS locked')).locked,'busy')
    await permissions(db)
    const targets=await rows(`SELECT id,login,username,nickname,created FROM public.accounts
      WHERE login=ANY($1) OR id=ANY($2) ORDER BY id FOR UPDATE`,logins,proofs.filter(Boolean).map(r=>r.id))
    const ids=targets.map(a=>a.id)
    // A successful registration with no matching row may indicate a
    // misconfigured origin/database pair. Keep its proof for review.
    requireQA(ids.length===proofs.filter(Boolean).length,'unverified-registration')
    if(!ids.length){
      await db.query('ROLLBACK')
      return {accounts:0}
    }
    const sessions=await rows('SELECT user_id,hash,expires FROM public.sessions WHERE user_id=ANY($1) FOR UPDATE',ids)
    for(const a of targets){
      const i=logins.indexOf(a.login),proof=proofs[i]
      requireQA(i>=0&&proof?.id===a.id&&proof.created===a.created&&a.username===logins[i]&&
        a.nickname===run.names[i]&&a.created>=run.started-10000&&a.created<=run.started+1800000,'unverified-registration')
      requireQA(sessions.some(s=>s.user_id===a.id&&s.hash===proof.session&&
        Math.abs(s.expires-sessionSeconds*1000-a.created)<30000),'missing-registration-session')
    }
    const grants=await rows('SELECT game,user_id,route FROM public.participants WHERE user_id=ANY($1) FOR UPDATE',ids)
    const reports=await rows('SELECT user_id,game,round FROM public.results WHERE user_id=ANY($1) FOR UPDATE',ids)
    const games=[...new Set([...grants,...reports].map(r=>r.game))]
    const matches=await rows('SELECT id,room,created FROM public.matches WHERE id=ANY($1) FOR UPDATE',games)
    requireQA(matches.every(m=>m.room===hash(run.room)&&m.created>=run.started-10000&&
      grants.some(g=>g.game===m.id)),'unrelated-match')
    // Never include a game found only via a charge, and never follow a
    // relation to a non-test account. Every participant must have a receipt.
    const external=await one(`SELECT
      EXISTS(SELECT FROM public.friendships WHERE (sender=ANY($1))<>(recipient=ANY($1))) AS friendship,
      EXISTS(SELECT FROM public.participants WHERE game=ANY($2) AND NOT user_id=ANY($1)) AS membership,
      EXISTS(SELECT FROM public.results WHERE game=ANY($2) AND NOT user_id=ANY($1)) AS result,
      EXISTS(SELECT FROM public.ledger WHERE
        (game=ANY($2) AND NOT user_id=ANY($1)) OR
        (user_id=ANY($1) AND ((game IS NULL AND kind<>'welcome') OR
          (game IS NOT NULL AND NOT game=ANY($2))))) AS payment,
      EXISTS(SELECT FROM public.arena_lobby l JOIN public.sessions s ON s.hash=l.session
        WHERE (s.user_id=ANY($1) OR l.account=ANY($1)) AND s.user_id<>l.account) AS presence,
      EXISTS(SELECT FROM public.votes v WHERE game=ANY($2) AND NOT EXISTS(
        SELECT FROM public.participants p WHERE p.game=v.game AND p.route=v.route AND p.user_id=ANY($1))) AS vote`,ids,games)
    requireQA(!Object.values(external).some(Boolean),'non-test-relationship')
    const scores=await rows('SELECT game,round,summary::jsonb AS summary FROM public.round_scores WHERE game=ANY($1) FOR UPDATE',games)
    for(const score of scores){
      const played=reports.filter(r=>r.game===score.game&&r.round===score.round)
      const human=score.summary.result.players.filter(p=>!p.bot).map(p=>p.name).sort()
      const owners=played.map(r=>targets.find(a=>a.id===r.user_id).nickname).sort()
      requireQA(played.length>0&&JSON.stringify(human)===JSON.stringify(owners),'mixed-round')
    }
    requireQA(reports.every(r=>scores.some(s=>r.game===s.game&&r.round===s.round)),'incomplete-results')
    const pins=await directory(db,ids,games,run.room)
    const keys=targets.flatMap(a=>[hash('login:'+a.login),...['seat','lobby','friends','settle','password','gear'].map(k=>hash(k+':'+a.id))])
    const counts=()=>one(countSql,ids,games,keys,pins)
    const before=await counts()
    const del=async(name,where,...args)=>{
      const removed=await db.query('DELETE FROM public.'+name+' WHERE '+where,args)
      requireQA(before[name]===removed.rowCount,'unexpected-count')
    }
    await del('arena_nodes','id=ANY($1) AND expires<=extract(epoch FROM now())*1000',pins)
    await del('arena_lobby','account=ANY($1)',ids)
    await del('arena_limits','key=ANY($1)',keys)
    await del('friendships','sender=ANY($1) AND recipient=ANY($1)',ids)
    await del('sessions','user_id=ANY($1)',ids)
    await del('ledger','user_id=ANY($1) AND (game IS NULL OR game=ANY($2))',ids,games)
    await del('results','user_id=ANY($1) AND game=ANY($2)',ids,games)
    await del('round_scores','game=ANY($1)',games)
    await del('votes','game=ANY($1)',games)
    await del('participants','user_id=ANY($1) AND game=ANY($2)',ids,games)
    await del('listings','game=ANY($1)',games)
    await del('matches','id=ANY($1)',games)
    await del('accounts','id=ANY($1) AND login=ANY($2)',ids,logins)
    requireQA(Object.values(await counts()).every(n=>n===0),'remaining-rows')
    await db.query('COMMIT')
    // Check again from a fresh snapshot, including the browser's room leases.
    requireQA(Object.values(await counts()).every(n=>n===0),'post-commit-check')
    return before
  }catch(e){
    await db.query('ROLLBACK').catch(()=>{})
    throw e
  }
}

export async function cleanup(db,database,run,proofs){
  const until=Date.now()+45000
  for(;;){
    try{return await clean(db,database,run,proofs)}
    catch(error){
      if(Date.now()>until||!(['busy','lease-active'].includes(error.guard)||['40001','40P01','55P03'].includes(error.code)))throw error
      await wait(1400)
    }
  }
}
