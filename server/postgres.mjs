import pg from 'pg'
import {AsyncLocalStorage} from 'node:async_hooks'
import {AccountStore,schema,digest,requireValue as check} from './accounts.mjs'

const extension=`
  CREATE TABLE IF NOT EXISTS arena_lobby(
    session TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE, tab TEXT NOT NULL,
    account TEXT NOT NULL, expires BIGINT NOT NULL, PRIMARY KEY(session,tab)
  );
  CREATE INDEX IF NOT EXISTS arena_lobby_expiry ON arena_lobby(expires);
  CREATE TABLE IF NOT EXISTS arena_limits(
    key TEXT PRIMARY KEY, expires BIGINT NOT NULL, hits INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS arena_directory(
    id INTEGER PRIMARY KEY CHECK(id=1), state JSONB NOT NULL
  );
  INSERT INTO arena_directory VALUES(1,'{}') ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS arena_nodes(
    id TEXT PRIMARY KEY, expires BIGINT NOT NULL
  );
`

// Only a dedicated, unpooled connection may LISTEN. Require authenticated
// TLS for all non-loopback servers, including Marketplace connection URLs.
export function connection(url){
  if(!url)throw Error('需要配置 DATABASE_URL_UNPOOLED')
  const u=new URL(url)
  if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname))u.searchParams.set('sslmode','verify-full')
  return {connectionString:u.href,connectionTimeoutMillis:7000,keepAlive:true,
    types:{getTypeParser:(oid,format)=>oid===20&&format!=='binary'?Number:pg.types.getTypeParser(oid,format)}}
}

export class Postgres extends AccountStore{
  active=new AsyncLocalStorage()
  constructor(url){
    super()
    this.options=connection(url)
    this.pool=new pg.Pool({...this.options,max:5,idleTimeoutMillis:8000,allowExitOnIdle:true})
    this.pool.on('error',e=>console.error('Postgres connection',e.code))
  }
  async init(){
    if(!this.ready)this.ready=this.transaction(async()=>{
      if(!(await this.get("SELECT to_regclass('public.arena_directory') AS installed")).installed)
        await this.run(schema(true)+extension)
    }).catch(e=>{this.ready=null;throw e})
    await this.ready
  }
  close(){return this.pool.end()}
  run(sql,...values){
    let n=0
    return (this.active.getStore()??this.pool).query(sql.replaceAll('?',()=>'$'+(++n)),values)
  }
  async all(sql,...values){return (await this.run(sql,...values)).rows}
  async get(sql,...values){return (await this.all(sql,...values))[0]??null}
  async transaction(work){
    if(this.active.getStore())return work()
    const client=await this.pool.connect()
    try{
      await client.query('BEGIN')
      // One short writer at a time for admission, friendship and money.
      // This mirrors SQLite BEGIN IMMEDIATE across function instances.
      await client.query('SELECT pg_advisory_xact_lock(24691675)')
      const result=await this.active.run(client,work)
      await client.query('COMMIT')
      return result
    }catch(e){
      await client.query('ROLLBACK').catch(()=>{})
      throw e
    }finally{client.release()}
  }
  async throttle(key,cap){
    const now=Date.now()
    const row=await this.get(`INSERT INTO arena_limits VALUES(?,?,1)
      ON CONFLICT (key) DO UPDATE SET
        expires=CASE WHEN arena_limits.expires<=? THEN excluded.expires ELSE arena_limits.expires END,
        hits=CASE WHEN arena_limits.expires<=? THEN 1 ELSE arena_limits.hits+1 END
      RETURNING hits`,digest(key),now+60000,now,now)
    check(row.hits<=cap,'请求过于频繁，请稍后再试',429)
    if(!this.cleanupAt||now>=this.cleanupAt){
      this.cleanupAt=now+60000
      await this.run(`WITH cleared AS (DELETE FROM arena_limits WHERE expires<=?),
        tabs AS (DELETE FROM arena_lobby WHERE expires<=?),expired AS (DELETE FROM sessions WHERE expires<=?)
        DELETE FROM matches WHERE created<?`,now,now,now,now-7*86400000)
    }
  }
  async entries(id,before=Number.MAX_SAFE_INTEGER){
    check(Number.isSafeInteger(before)&&before>0)
    const rows=await this.all('SELECT seq,game,round,kind,amount,balance,created,details FROM ledger WHERE user_id=? AND seq<? ORDER BY seq DESC LIMIT 31',id,before)
    return {entries:rows.slice(0,30).map(({details,...e})=>({...e,...JSON.parse(details)})),before:rows.length>30?rows[29].seq:null}
  }
  async history(id,before=Number.MAX_SAFE_INTEGER){
    check(Number.isSafeInteger(before)&&before>0)
    const list=await this.all(`SELECT game,max(seq) AS last,json_agg(report::json ORDER BY round) AS reports
      FROM results WHERE user_id=? GROUP BY game HAVING max(seq)<? ORDER BY last DESC LIMIT 21`,id,before)
    const results=list.slice(0,20).map(({game,reports})=>{
      const {mapId,difficulty,roundCount,bonusRule}=reports[0]
      return {id:game,mode:'p2p',mapId,difficulty,roundCount,bonusRule,rounds:reports.map(r=>r.round),total:reports.at(-1).total}
    })
    return {results,older:list.length>20?list[19].last:null}
  }
  async paidRounds(id,game){
    return this.all(`SELECT round,report::json->'round'->'money' AS money
      FROM results WHERE user_id=? AND game=? ORDER BY round`,id,game)
  }
  async summaries(id,before=Number.MAX_SAFE_INTEGER){
    check(Number.isSafeInteger(before)&&before>0)
    const list=await this.all(`WITH recent AS (
      SELECT game,max(seq) AS last,count(*) AS played FROM results WHERE user_id=?
      GROUP BY game HAVING max(seq)<? ORDER BY last DESC LIMIT 21),
      source AS (SELECT recent.*,report::jsonb AS doc FROM recent JOIN results ON seq=last WHERE user_id=?),
      cards AS (SELECT *,coalesce(doc->'total',doc->'round') AS card FROM source)
      SELECT game AS id,last,played,doc->>'mapId' AS "mapId",(doc->>'roundCount')::int AS "roundCount",
        doc->'total'->>'result' AS result,(card->>'date')::bigint AS date,
        (card->'players'->((card->>'me')::int)->>'kills')::int AS kills,
        (card->'players'->((card->>'me')::int)->>'deaths')::int AS deaths
      FROM cards ORDER BY last DESC`,id,before,id)
    return {results:list.slice(0,20).map(({last,...row})=>row),older:list.length>20?list[19].last:null}
  }
  career(id){
    return this.get(`WITH scores AS (SELECT report::json->'total' AS t FROM results WHERE user_id=?)
        SELECT count(*) AS completed,count(*) FILTER (WHERE t->>'result'='win') AS won,
          coalesce(sum((t->'players'->((t->>'me')::int)->>'kills')::int),0) AS kills,
          coalesce(sum((t->'players'->((t->>'me')::int)->>'deaths')::int),0) AS deaths
        FROM scores WHERE t IS NOT NULL`,id)
  }
  async profile(id){
    const [{balance,...user},entries,history,career]=await Promise.all([this.user(id),this.entries(id),this.history(id),this.career(id)])
    return {user,wallet:{balance,...entries,...history,career}}
  }
  leaveLobby(session){return this.run('DELETE FROM arena_lobby WHERE session=?',session)}
  async finishMatch(game){
    // WebRTC can finish while all server instances are down. A replayed
    // final receipt must also retire the old leases in this transaction,
    // otherwise the same account cannot immediately start another match.
    const {state}=await this.get('SELECT state FROM arena_directory WHERE id=1')
    const room=state.rooms?.find(r=>r.game===game)
    if(!room)return
    state.rooms=state.rooms.filter(r=>r.game!==game)
    state.holds=state.holds.filter(([,code])=>code!==room.code)
    await this.run('UPDATE arena_directory SET state=? WHERE id=1',JSON.stringify(state))
    await this.run('DELETE FROM arena_nodes WHERE id=ANY(?::text[])',room.peers.map(p=>p.pin))
  }
  async touchLobby(id,session,tab,view,now,ttl){
    if(view==='leave')return this.run('DELETE FROM arena_lobby WHERE session=? AND tab=?',session,tab)
    // A closed panel shows two numbers. Count in Postgres, so neither
    // player lists nor room routing data cross the wire for these pings.
    if(view==='ping'){
      const counts=await this.get(`WITH heartbeat AS (INSERT INTO arena_lobby VALUES (?,?,?,?)
        ON CONFLICT (session,tab) DO UPDATE SET expires=excluded.expires WHERE arena_lobby.expires<?),
        friends AS (SELECT accepted,sender,CASE WHEN sender=? THEN recipient ELSE sender END AS id
          FROM friendships WHERE sender=? OR recipient=?),
        online AS (SELECT account FROM arena_lobby WHERE expires>?
          UNION SELECT p->'account'->>'id' FROM arena_directory d
          CROSS JOIN LATERAL jsonb_array_elements(d.state->'rooms') AS r
          CROSS JOIN LATERAL jsonb_array_elements(r->'peers') AS p
          JOIN arena_nodes n ON n.id=p->>'pin' AND n.expires>?)
        SELECT count(*) FILTER(WHERE accepted=1 AND id IN (SELECT account FROM online)) AS online,
          count(*) FILTER(WHERE accepted=0 AND sender<>?) AS incoming FROM friends`,
        session,tab,id,now+ttl,now+ttl-5000,id,id,id,now,now,id)
      return {counts}
    }
    const [rows,rooms]=await Promise.all([
      this.all(`WITH heartbeat AS (INSERT INTO arena_lobby VALUES (?,?,?,?)
        ON CONFLICT (session,tab) DO UPDATE SET expires=excluded.expires WHERE arena_lobby.expires<?)
        SELECT DISTINCT account FROM arena_lobby WHERE expires>? AND account IN (
          SELECT CASE WHEN sender=? THEN recipient ELSE sender END FROM friendships WHERE accepted=1 AND (sender=? OR recipient=?)
        )`,session,tab,id,now+ttl,now+ttl-5000,now,id,id,id),
      this.directory.listing()])
    return {online:new Set(rows.map(r=>r.account)),rooms}
  }
  async onlineRoutes(game){
    const hub=await this.directory.read()
    const room=[...hub.rooms.values()].find(r=>r.game===game)
    return new Set(room?.peers.keys())
  }
}
