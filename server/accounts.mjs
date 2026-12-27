import {DatabaseSync} from 'node:sqlite'
import {randomBytes,createHash,timingSafeEqual,argon2} from 'node:crypto'
import {promisify} from 'node:util'
import {mkdirSync} from 'node:fs'
import {dirname} from 'node:path'
import {STARTING_GOLD} from '../src/economy.js'
import {nameOf} from '../src/gear.js'

export class AccountError extends Error{
  constructor(status,message){super(message);this.status=status}
}
export function requireValue(ok,message='请求参数有误',status=400){
  if(!ok)throw new AccountError(status,message)
}
export const token=(bytes=32)=>randomBytes(bytes).toString('hex')
export const digest=value=>createHash('sha256').update(value).digest('hex')
export const sessionSeconds=7*86400
const derive=promisify(argon2)
let deriving=0
async function passwordHash(password,salt){
  requireValue(deriving<4,'登录请求较多，请稍后重试',429)
  deriving++
  try{
    return await derive('argon2id',{message:Buffer.from(password),nonce:Buffer.from(salt,'hex'),
      memory:19456,passes:2,parallelism:1,tagLength:32})
  }finally{deriving--}
}
function loginName(input){
  requireValue(typeof input==='string')
  const name=input.normalize('NFKC').trim()
  requireValue(/^[\p{L}\p{N}_-]{3,24}$/u.test(name),'用户名需为 3–24 个字母、汉字、数字、下划线或连字符')
  return name
}
function nickname(value){
  requireValue(typeof value==='string')
  const name=value.trim()
  requireValue(name.length>0&&name.length<=12&&nameOf(name)===name&&!/[\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(name),'请输入 1–12 个字符的对局昵称')
  return name
}
function checkPassword(value){
  requireValue(typeof value==='string'&&Array.from(value).length>=15&&Array.from(value).length<=128&&value.trim(),'密码需为 15–128 个字符，可使用一整句短语')
}
const schema=`
  CREATE TABLE IF NOT EXISTS accounts(
    id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, username TEXT NOT NULL, nickname TEXT NOT NULL,
    salt TEXT NOT NULL, verifier BLOB NOT NULL, balance INTEGER NOT NULL CHECK(balance>=0),
    revision INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions(
    hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS ledger(
    seq INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id),
    game TEXT, round INTEGER, kind TEXT NOT NULL, amount INTEGER NOT NULL,
    balance INTEGER NOT NULL CHECK(balance>=0), created INTEGER NOT NULL, details TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS entries_user ON ledger(user_id,seq DESC);
  CREATE TABLE IF NOT EXISTS results(
    seq INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id),
    game TEXT NOT NULL, round INTEGER NOT NULL, fingerprint TEXT NOT NULL, report TEXT NOT NULL,
    UNIQUE(user_id,game,round)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS results_by_user ON results(user_id,seq DESC);
  CREATE TABLE IF NOT EXISTS matches(
    id TEXT PRIMARY KEY, room TEXT NOT NULL, leader TEXT, created INTEGER NOT NULL, rules TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS participants(
    game TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES accounts(id), route TEXT NOT NULL, nickname TEXT NOT NULL,
    kit TEXT NOT NULL, approval_key TEXT NOT NULL, PRIMARY KEY(game,user_id), UNIQUE(game,route)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS votes(
    game TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, round INTEGER NOT NULL,
    route TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(game,round,route)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS round_scores(
    game TEXT NOT NULL, round INTEGER NOT NULL, summary TEXT NOT NULL, PRIMARY KEY(game,round)
  ) STRICT;
`

export class Accounts {
  constructor(file){
    if(file!==':memory:')mkdirSync(dirname(file),{recursive:true,mode:0o700})
    this.db=new DatabaseSync(file)
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
    this.db.exec(schema)
    this.cleanup()
  }
  close(){this.db.close()}
  run(sql,...args){return this.db.prepare(sql).run(...args)}
  get(sql,...args){return this.db.prepare(sql).get(...args)}
  all(sql,...args){return this.db.prepare(sql).all(...args)}
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE')
    try{const result=fn();this.db.exec('COMMIT');return result}
    catch(error){this.db.exec('ROLLBACK');throw error}
  }
  cleanup(now=Date.now()){
    this.run('DELETE FROM sessions WHERE expires<=?',now)
    // Only admission metadata expires. Settled results and ledger rows are permanent.
    this.run('DELETE FROM matches WHERE created<?',now-7*86400000)
  }
  user(id){
    const row=this.get('SELECT id,username,nickname,balance,revision,created FROM accounts WHERE id=?',id)
    requireValue(row,'请重新登录',401)
    return row
  }
  session(secret){
    if(!/^[0-9a-f]{64}$/.test(secret??''))return null
    const id=this.get('SELECT user_id FROM sessions WHERE hash=? AND expires>?',digest(secret),Date.now())?.user_id
    return id?this.user(id):null
  }
  logout(secret){
    if(secret)this.run('DELETE FROM sessions WHERE hash=?',digest(secret))
  }
  issue(id,previous){
    this.logout(previous)
    const secret=token()
    this.run('INSERT INTO sessions VALUES (?,?,?)',digest(secret),id,Date.now()+sessionSeconds*1000)
    return {secret,id}
  }
  async register({username,password,nickname:alias},previous){
    const name=loginName(username),login=name.toLowerCase()
    const nick=nickname(alias||Array.from(name).slice(0,12).join(''))
    checkPassword(password)
    const salt=token(16),id=token(16),verifier=await passwordHash(password,salt)
    return this.transaction(()=>{
      requireValue(!this.get('SELECT 1 FROM accounts WHERE login=?',login),'用户名已被使用',409)
      const now=Date.now()
      this.run('INSERT INTO accounts(id,login,username,nickname,salt,verifier,balance,created) VALUES (?,?,?,?,?,?,?,?)',
        id,login,name,nick,salt,verifier,STARTING_GOLD,now)
      this.entry(id,null,null,{kind:'welcome',amount:STARTING_GOLD,balance:STARTING_GOLD},now)
      return this.issue(id,previous)
    })
  }
  async verify(login,password){
    requireValue(typeof password==='string'&&password.length<=256,'用户名或密码错误',401)
    const row=this.get('SELECT id,salt,verifier FROM accounts WHERE login=?',login)
    const hash=await passwordHash(password,row?.salt??token(16))
    requireValue(row&&timingSafeEqual(hash,row.verifier)&&
      this.get('SELECT 1 FROM accounts WHERE id=? AND salt=?',row.id,row.salt),'用户名或密码错误',401)
    return row
  }
  async login({username,password},previous){
    const row=await this.verify(loginName(username).toLowerCase(),password)
    return this.issue(row.id,previous)
  }
  async changePassword(user,{current,password},secret){
    checkPassword(password)
    const row=await this.verify(user.username.toLowerCase(),current)
    const salt=token(16),hash=await passwordHash(password,salt)
    return this.transaction(()=>{
      requireValue(this.session(secret)?.id===user.id&&row.id===user.id,'请重新登录',401)
      this.run('UPDATE accounts SET salt=?,verifier=? WHERE id=?',salt,hash,user.id)
      this.run('DELETE FROM sessions WHERE user_id=?',user.id)
      return this.issue(user.id)
    })
  }
  rename(id,name){
    this.run('UPDATE accounts SET nickname=?,revision=revision+1 WHERE id=?',nickname(name),id)
  }
  entry(id,game,round,row,now){
    const details=row.mapId?JSON.stringify({receipt:row.receipt,gear:row.gear,items:row.items,mapId:row.mapId}):null
    this.run('INSERT INTO ledger(user_id,game,round,kind,amount,balance,created,details) VALUES(?,?,?,?,?,?,?,?)',
      id,game,round,row.kind,row.amount,row.balance,now,details)
  }
  entries(id,before=Number.MAX_SAFE_INTEGER){
    requireValue(Number.isSafeInteger(before)&&before>0)
    const list=this.all('SELECT seq,game,round,kind,amount,balance,created,details FROM ledger WHERE user_id=? AND seq<? ORDER BY seq DESC LIMIT 31',id,before)
    const rows=list.slice(0,30).map(({details,...e})=>({...e,...JSON.parse(details)}))
    return {entries:rows,before:list.length>30?rows.at(-1).seq:null}
  }
  history(id,before=Number.MAX_SAFE_INTEGER){
    requireValue(Number.isSafeInteger(before)&&before>0)
    const games=this.all('SELECT game,MAX(seq) AS last FROM results WHERE user_id=? GROUP BY game HAVING last<? ORDER BY last DESC LIMIT 21',id,before)
    const results=games.slice(0,20).map(({game})=>{
      const rows=this.all('SELECT report FROM results WHERE user_id=? AND game=? ORDER BY round',id,game).map(r=>JSON.parse(r.report))
      const {mapId,difficulty,roundCount,bonusRule}=rows[0]
      return {id:game,mode:'p2p',mapId,difficulty,roundCount,bonusRule,rounds:rows.map(r=>r.round),total:rows.at(-1).total}
    })
    return {results,older:games.length>20?games[19].last:null}
  }
  career(id){
    return this.get(`SELECT count(*) AS completed,
        coalesce(sum(json_extract(report,'$.total.result')='win'),0) AS won,
        coalesce(sum(json_extract(report,'$.total.players['||json_extract(report,'$.total.me')||'].kills')),0) AS kills,
        coalesce(sum(json_extract(report,'$.total.players['||json_extract(report,'$.total.me')||'].deaths')),0) AS deaths
      FROM results WHERE user_id=? AND json_type(report,'$.total')='object'`,id)
  }
  profile(id){
    const {balance,...user}=this.user(id)
    return {user,wallet:{balance,...this.entries(id),...this.history(id),career:this.career(id)}}
  }
}
