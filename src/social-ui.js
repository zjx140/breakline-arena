import {$,esc,toast} from './settings.js'
import {cloud,api,refreshAccount} from './account-client.js'
import {getMap} from './maps.js'
import {icon} from './icons.js'
import {randomId} from './peer-mesh.js'

const statuses={offline:'离线',online:'在线',playing:'对战中',same:'同一战局'}
const messages={request:'已发送好友申请',accept:'已成为好友',decline:'已拒绝申请',cancel:'已撤回申请',remove:'已移除好友'}
const button=(command,label,style='')=>`<button type="button" class="${style}" data-social="${command}">${label}</button>`
const joinButton=(room,text)=>room.free?button('join',room.waiting===false?'返回战局':text,'join'):
  '<span class="full">'+(room.connecting?'入场已截止':room.waiting===false?'已开局':'暂无空位')+'</span>'
const empty=text=>'<p class="social-empty">'+text+'</p>'

// An active game already proves presence through signaling or a seat
// lease. Only an explicitly open panel needs friend data during play.
export function pollDelay({playing,hidden,open,unchanged=0,errors=0}){
  if(hidden||playing&&!open)return 0
  if(errors)return Math.min(20000,2500*2**Math.min(3,errors))
  if(!open)return 20000
  return unchanged>=6?12000:unchanged>=3?8000:4000
}

export function socialPanel({modal,login,join,create,pause,art,cost}){
  const tab=randomId()
  let user,timer,version=0,view,data,panel,inGame,confirm='',busy=false
  let playing=false,unchanged=0,errors=0,last=''
  const visible=()=>panel?.isConnected&&!$('overlay').hidden
  const updateBadges=result=>{
    const count=$('friendCount')
    count.textContent=result.incoming?result.incoming+' 申请':result.online+' 在线'
    count.classList.toggle('attention',!!result.incoming)
    if(visible()&&!inGame)panel.querySelector('[data-social=friends]').textContent='好友'+(result.incoming?' · '+result.incoming+' 申请':' · '+result.online+' 在线')
  }
  function schedule(){
    clearTimeout(timer)
    const delay=pollDelay({playing,hidden:document.hidden,open:visible(),unchanged,errors})
    if(user&&delay)timer=setTimeout(refresh,delay)
  }
  async function refresh(){
    clearTimeout(timer)
    if(!user||document.hidden||playing&&!visible())return
    const id=++version,active=visible()
    try{
      const result=await api('lobby',{tab,view:active?view:'ping'},user)
      if(id!==version)return
      errors=0
      const signature=active?JSON.stringify(result):''
      unchanged=active&&last===signature?unchanged+1:0
      last=signature
      updateBadges(result)
      if(active&&visible()){
        data=result
        $('socialError').textContent=''
        render()
      }
    }catch(e){
      if(id!==version)return
      errors++
      if(e.status===401){
        if(visible())$('socialList').innerHTML=empty('登录已失效，请重新登录')
        if(!inGame)void refreshAccount()
      }
      if(visible())$('socialError').textContent=e.message
      $('friendCount').textContent='未连接'
    }finally{
      if(id===version)schedule()
    }
  }
  function match(active){
    if(playing===active)return
    playing=active
    version++
    clearTimeout(timer)
    if(!active&&user)void refresh()
  }
  function account(){
    if(user===cloud.user?.id)return
    version++
    clearTimeout(timer)
    user=cloud.user?.id
    unchanged=errors=0
    last=''
    $('friendCount').textContent=''
    if(visible()){
      data=null
      $('socialList').innerHTML=empty('登录状态已变化，请重新打开')
    }
    if(user)void refresh()
  }
  function roomRow(room){
    const level=getMap(room.mapId)
    return `<div class="social-row" data-room="${room.code}">
      <span class="social-map" data-map="${level.id}"></span>
      <div class="social-info"><strong>${level.name} <em>#${room.code}</em></strong>
      <small>${room.rounds} 局 · ${room.waiting?'等待中 · 房主':room.connecting?'等待直连 · 房主':'对战中 · 判定'} ${esc(room.host??'交接中')}</small></div>
      <span class="room-size">${room.humans}<small> / 10</small></span>${joinButton(room,'加入')}</div>`
  }
  function friendRow({username,nickname,relation,status,room}){
    const state=status==='playing'&&room?.connecting?'等待直连':status==='playing'&&room?.waiting?'等待开局':statuses[status]
    const label=relation==='friend'?state+(room?' · '+getMap(room.mapId).name+' #'+room.code:''):
      relation==='incoming'?'想加你为好友':'等待对方确认'
    let actions
    if(relation==='incoming')actions=button('accept','接受','join')+button('decline','拒绝')
    else if(relation==='outgoing')actions=button('cancel','撤回')
    else if(confirm===username)actions=button('remove','确认移除','danger')+button('keep','取消')
    else actions=(room&&!inGame&&status==='playing'?joinButton(room,'加入战局'):'')+button('askRemove','移除','subtle')
    return `<div class="social-row" data-user="${esc(username)}" data-state="${status??relation}">
      <i class="status-dot"></i><div class="social-info"><strong>${esc(nickname)} <em>@${esc(username)}</em></strong>
      <small>${label}</small></div><div class="social-tools">${actions}</div></div>`
  }
  function render(){
    if(!visible()||!data)return
    let html=''
    if(view==='rooms'){
      const q=$('socialInput').value.trim().toLowerCase().replace(/^#/,'')
      const rooms=data.rooms.filter(r=>[r.code,r.host,getMap(r.mapId).name,r.mapId].some(v=>v?.toLowerCase().includes(q)))
      $('socialCaption').textContent='公开战局 · '+rooms.length+' 场'
      html=rooms.map(roomRow).join('')||empty(q?'未找到匹配的公开战局。知道完整房间码可直接加入。':'当前没有公开战局，创建一场等队友加入吧。')
    }else{
      $('socialCaption').textContent='我的用户名 · '+cloud.user.username
      for(const [key,label] of [['incoming','收到的申请'],['friend','我的好友'],['outgoing','发出的申请']]){
        const group=data.people.filter(p=>p.relation===key).sort((a,b)=>Number(a.status==='offline')-Number(b.status==='offline'))
        if(group.length)html+='<h3>'+label+' · '+group.length+'</h3>'+group.map(friendRow).join('')
      }
      html||=empty('还没有好友。输入对方的登录用户名发送申请，双方确认后可查看在线状态并加入战局。')
    }
    const list=$('socialList')
    if(list.source===html)return
    list.source=html
    list.innerHTML=html
    for(const node of list.querySelectorAll('[data-map]'))node.style.backgroundImage='url('+art[node.dataset.map]+')'
  }
  async function change(action,username){
    if(busy)return
    const current=panel
    busy=true
    try{
      await api('friends',{action,username})
      if(current!==panel||!visible())return
      if(action==='request')$('socialInput').value=''
      confirm=''
      toast(messages[action])
      await refresh()
    }catch(e){if(current===panel&&visible())toast(e.message)}
    finally{busy=false}
  }
  function open(next,playing=false){
    if(!cloud.user)return login(()=>open(next))
    account()
    inGame=playing
    view=next
    unchanged=errors=0
    last=''
    data=null
    confirm=''
    const search=next==='rooms'
    const tabs=!inGame?'<div class="social-tabs">'+button('rooms','搜索战局',search?'selected':'')+
      button('friends','好友',search?'':'selected')+button('create','＋ 创建战局','create')+'</div>':''
    const placeholder=search?'搜索地图、房主或房间码':'输入好友的登录用户名'
    modal('social',inGame?'战局好友':'联机大厅',`<div id="social">${tabs}
      <form id="socialForm"><input id="socialInput" maxlength="24" aria-label="${placeholder}" placeholder="${placeholder}" autocomplete="off" spellcheck="false">
      <button type="submit">${search?'按码加入':'添加好友'}</button></form>
      <div class="social-bar"><span id="socialCaption"></span><button type="button" data-social="refresh">${icon('refresh')}刷新</button></div>
      <p role="alert" id="socialError"></p><div id="socialList">${empty('正在获取列表…')}</div>
      <p class="social-note">${inGame?'联机对战仍在继续。返回对局菜单可继续游戏。':'当前配装 · '+cost()+' 金币。仅限 P2P 直连，同房玩家可能看到你的公网 IP。'}</p></div>`,inGame?{close:pause}:{},true)
    panel=$('social')
    $('socialInput').oninput=()=>{if(search)render()}
    $('socialForm').onsubmit=e=>{
      e.preventDefault()
      const q=$('socialInput').value.trim()
      if(!search)return void change('request',q)
      const code=q.toUpperCase().replace(/^#/,'')
      if(!/^[A-Z0-9]{4,8}$/.test(code))return toast('请输入完整的 4–8 位字母数字房间码')
      join({code})
    }
    panel.onclick=e=>{
      const cmd=e.target.closest('button')?.dataset.social
      if(!cmd||busy)return
      if(cmd==='refresh')return void refresh()
      if(cmd==='create')return create()
      if(!inGame&&['rooms','friends'].includes(cmd))return open(cmd)
      const row=e.target.closest('.social-row')?.dataset
      if(!row)return
      if(cmd==='join'&&!inGame){
        const room=search?data.rooms.find(r=>r.code===row.room):data.people.find(p=>p.username===row.user)?.room
        if(room?.free)join(room,row.user)
      }else if(cmd==='askRemove'||cmd==='keep'){
        confirm=cmd==='keep'?'':row.user
        render()
      }else if(messages[cmd])void change(cmd,row.user)
    }
    void refresh()
  }
  $('networkActions').hidden=false
  $('browse').onclick=()=>open('rooms')
  $('friends').onclick=()=>open('friends')
  window.addEventListener('pagehide',()=>{
    clearTimeout(timer)
    version++
    if(user)void api('lobby',{tab,view:'leave'},user).catch(()=>{})
  })
  window.addEventListener('pageshow',e=>{if(e.persisted)void refresh()})
  document.addEventListener('visibilitychange',()=>{
    version++
    clearTimeout(timer)
    if(!document.hidden)void refresh()
  })
  return {open,account,match}
}
