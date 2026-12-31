import {loginName,requireValue as check,digest,atomic,queries} from './accounts.mjs'

const leaseMs=30000

// Friendship survives restarts. Presence belongs to an open tab or an
// authenticated game socket, never to a saved seven-day login cookie.
export class Social{
  tabs=new Map()
  constructor(store,rooms){
    this.store=store
    this.rooms=rooms
  }
  relation(a,b){
    return this.store.get(`SELECT sender,recipient,accepted FROM friendships
      WHERE (sender=? AND recipient=?) OR (sender=? AND recipient=?)`,a,b,b,a)
  }
  change(user,{action,username}){
    const db=this.store,me=user.id
    return atomic(db,()=>this.edit(db,me,action,username))
  }
  *edit(db,me,action,username){
    const other=(yield db.get('SELECT id FROM accounts WHERE login=?',loginName(username).toLowerCase()))?.id
    check(other,'没有找到该用户名，请核对拼写',404)
    check(me!==other,'不能添加自己')
    const row=yield this.relation(me,other)
    function* capacity(id){
      check((yield db.get(`SELECT count(*) AS n FROM friendships
        WHERE accepted=1 AND (sender=? OR recipient=?)`,id,id)).n<100,'好友数量已达上限',409)
    }
    if(action==='request'){
      check(!row,row?.accepted?'你们已经是好友':row?.sender===me?'已发送申请':'对方已申请，请直接接受',409)
      yield* capacity(me)
      for(const id of [me,other])check((yield db.get(`SELECT count(*) AS n FROM friendships
        WHERE accepted=0 AND (sender=? OR recipient=?)`,id,id)).n<40,'待处理申请过多，请稍后再试',409)
      yield db.run('INSERT INTO friendships(sender,recipient) VALUES (?,?)',me,other)
    }else if(action==='accept'){
      check(row?.recipient===me&&!row.accepted,'申请已失效',409)
      yield* capacity(me);yield* capacity(other)
      yield db.run('UPDATE friendships SET accepted=1 WHERE sender=? AND recipient=?',other,me)
    }else{
      check(row&&(row.accepted?action==='remove':action===(row.sender===me?'cancel':'decline')),'好友关系已变化，请刷新',409)
      yield db.run('DELETE FROM friendships WHERE sender=? AND recipient=?',row.sender,row.recipient)
    }
    return {ok:true}
  }
  leave(secret){
    if(!secret)return
    const session=digest(secret)
    if(this.store.leaveLobby)return this.store.leaveLobby(session)
    for(const [key,tab] of this.tabs)if(tab.session===session)this.tabs.delete(key)
  }
  prune(now=Date.now()){
    for(const [key,tab] of this.tabs)if(tab.until<=now)this.tabs.delete(key)
  }
  lobby(user,secret,{tab,view},now=Date.now()){
    return queries(this.list(user,secret,tab,view,now))
  }
  *list(user,secret,tab,view,now){
    check(typeof tab==='string'&&/^[a-f0-9]{32}$/.test(tab))
    const session=digest(secret),key=session+tab
    let online,rooms=this.rooms
    if(this.store.touchLobby){
      const state=yield this.store.touchLobby(user.id,session,tab,view,now,leaseMs)
      if(view==='leave')return {ok:true}
      if(state.counts)return state.counts
      online=state.online
      rooms=state.rooms
    }else{
      if(view==='leave'){
        this.tabs.delete(key)
        return {ok:true}
      }
      this.prune(now)
      check(this.tabs.has(key)||this.tabs.size<4096,'大厅繁忙，请稍后再试',429)
      this.tabs.set(key,{session,id:user.id,until:now+leaseMs})
      online=new Set(Array.from(this.tabs.values(),t=>t.id))
    }
    const db=this.store,me=user.id,own=rooms.playing(me)
    const result={online:0,incoming:0}
    if(view==='friends')result.people=[]
    const people=yield db.all(`SELECT a.username,a.nickname,a.id,f.accepted,f.sender
      FROM friendships f JOIN accounts a ON a.id=CASE WHEN f.sender=? THEN f.recipient ELSE f.sender END
      WHERE f.sender=? OR f.recipient=? ORDER BY a.login`,me,me,me)
    for(const {username,nickname,id,accepted,sender} of people){
      const relation=accepted?'friend':sender===me?'outgoing':'incoming'
      const info={username,nickname,relation}
      if(relation==='incoming')result.incoming++
      if(accepted){
        const room=rooms.playing(id)
        info.status=room?room===own?'same':'playing':online.has(id)?'online':'offline'
        if(info.status!=='offline')result.online++
        if(room&&view==='friends')info.room=rooms.describe(room,me)
      }
      result.people?.push(info)
    }
    if(view==='rooms')result.rooms=Array.from(rooms.rooms.values())
      .filter(room=>room.details?.listed).map(room=>rooms.describe(room,me))
    return result
  }
}
