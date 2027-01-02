import {Match,MatchClock,STEP,clamp} from './match.js'
import {current,validateGear,gearList,hasSlot,firstSlot,EMPTY_SLOT} from './gear.js'
import {nearby} from './supplies.js'
import {settings as s,$,toast,enableAudio,fx,syncMusic,updateMatchAudio,playImpact,resultCue} from './settings.js'
import {lobby,initMenu,closeDialog,back,modal,armory,pauseMenu,finish,syncLobby,refreshOffer,lowFunds,checkRoomWallet,accountDialog,matchPresence} from './menu.js'
import {View} from './view.js'
import {KILL_SHOT_SECONDS} from './kill-camera.js'
import {resetHud,hud,onEvent,inventoryNotice,shownTarget} from './hud.js'
import {resetStreaks} from './streak.js'
import {RESPAWN,REJOIN_SECONDS} from './rules.js'
import {RoomLink} from './room-link.js'
import {showWaitingRoom,joiningMeter,showConnectionProgress,showLoading,hideLoading} from './waiting-room.js'
import {randomId} from './peer-mesh.js'
import {scorecard} from './settlement.js'
import {getMap} from './maps.js'
import {liftAccess,aimedButton} from './lifts.js'
import {MouseLook} from './look-input.js'
import {tally,outcomeFor} from './rounds.js'
import {updateRoundPanel} from './round-panel.js'
import {roundBreak} from './results.js'
import {RoomTimeline} from './lan-sync.js'
import {throwFrame} from './throw-pose.js'
import {EXPLOSION_SECONDS,fadeExplosions} from './utility.js'
import {playerId,settleFrame,lobbyWallet,refreshWallets,soloBook} from './wallet.js'
import {budgetGear,quote} from './economy.js'
import {gold,roundMoney} from './economy-ui.js'
import {centered,cloud,api,accountStatus,refreshAccount,enqueueReceipt} from './account-client.js'

const canvas=$('world')
let view,sim,socket,state,me,myId,life,inventoryVersion,frame,last=0,simAt=0,simClock,age=0,sendTimer=0,roomLink
let playing=false,paused=false,locked=false,waiting=false,touch=false
let yaw=0,pitch=0,slot=0,fire=false,tap=false,aim=false,reload=false,jump=false,tab=false
let stickX=0,stickY=0
const keys=new Set()
const singleFire=new Set()
const mouse=new MouseLook(look)
let lookSession=0
function resetLook(){
  mouse.reset(performance.now())
  lookSession++
}
const timeline=new RoomTimeline()
const hitFeedback=[]
let localBook,roomBook,waitingOrder,heldLife,lastBalance,readyRequest,order=0
let gameId
function shopContext(inMatch=true){
  const wallet=inMatch?(localBook?.snapshot()??roomBook):null
  const active=!!(inMatch&&state&&!state.intermission&&!state.finished)
  return {...(wallet??lobbyWallet(lobby.mode)),owned:inMatch?wallet?.owned??[]:[],inMatch,
    discount:!!(active&&me?.hp<=0&&me.spawnIn>0),between:!!(inMatch&&state?.intermission),
    selected:inMatch?(me?.next??wallet?.selected):null,
    breakSeconds:inMatch&&state?.intermission?state.breakSeconds:undefined,
    seconds:inMatch&&socket&&me?.shopping?Math.ceil(me.shopTime-1e-8):0}
}
function holdShop(open){
  if(!socket||!me||!playing)return
  if(open){
    if(me.hp>0||state.intermission||heldLife===life)return
    heldLife=life
  }else{
    if(heldLife!==life)return
    heldLife=null
  }
  send({type:'shop',open,life,round:state.round})
}
const heldPads=new Set()
let press=0,activeRound=0
let throwButtons=0,toss,displayedThrow
const live=()=>playing&&!paused&&!state?.intermission&&me&&me.hp>0
const syncHearing=()=>updateMatchAudio(live()&&!state.finished?me:null,state?.clouds,yaw,view?.level)
document.addEventListener('visibilitychange',syncHearing)
const holdingGrenade=()=>slot>=4&&slot<EMPTY_SLOT&&hasSlot(me,slot)
const throwMode=()=>throwButtons===3?'mid':throwButtons===2?'near':throwButtons===1?'far':null
function pressButton(bit){
  if(!live())return
  if(holdingGrenade()){
    if(!throwButtons)displayedThrow=null
    if(!toss&&!me.queuedThrow)throwButtons|=bit
    fire=tap=aim=false
  }else if(bit===2)aim=touch?!aim:true
  else if(!fire){press++;fire=tap=true}
}
function releaseButton(bit,commit){
  if(throwButtons&bit){
    // Release either button to commit a two-button throw exactly once.
    if(commit&&live()&&holdingGrenade()){
      const mode=throwMode()
      toss=displayedThrow?.mode===mode&&displayedThrow.slot===slot
        ?displayedThrow:{mode,slot,yaw,pitch}
      press++
    }
    throwButtons=0
  }
  if(bit===1)fire=false
  else if(!touch)aim=false
}
function selectSlot(next){
  if(next!==slot)throwButtons=0
  slot=next
  if(holdingGrenade())fire=tap=aim=false
}
function toggleMode(){
  if(!live())return
  const w=current(me)
  if(w.mode!=='auto'){
    if(w.mode)toast('此装备仅支持单发')
    return
  }
  if(singleFire.has(w.id))singleFire.delete(w.id)
  else singleFire.add(w.id)
  fx('click')
  sendTimer=0
}
function clearInput(){
  resetLook()
  throwButtons=0
  displayedThrow=null
  for(const cancel of heldPads)cancel()
  keys.clear()
  fire=tap=aim=jump=reload=tab=false
  stickX=stickY=0
  $('stick').firstElementChild.style.transform=''
  $('scores').hidden=true
}
function lock(){
  if(touch||state?.intermission||document.pointerLockElement===canvas)return
  try{
    const ok=canvas.requestPointerLock()
    ok?.catch(()=>{if(playing&&!paused)toast('点击画面锁定鼠标，也可按住鼠标拖动视角')})
  }catch{toast('按住鼠标拖动视角，按 P 打开菜单')}
}
function unlock(){
  resetLook()
  locked=false
  if(document.pointerLockElement)document.exitPointerLock()
}
function pause(forGear=false) {
  if(!playing||paused)return
  if(state.intermission&&(state.readyIds.includes(myId)||readyRequest?.ready))confirmRound(false)
  hitFeedback.length=0
  paused=true;clearInput();unlock()
  syncHearing()
  if(socket&&me&&!state.intermission)send({type:'input',round:state.round,life:me.life,...input()})
  if(forGear)armory(true)
  else pauseMenu()
}
function resume(){
  if(!playing)return
  holdShop(false)
  paused=false;closeDialog();last=simAt=performance.now();lock()
  syncHearing()
}
function leave(){
  const hadWallet=!!roomBook
  playing=waiting=paused=false
  clearRound()
  syncHearing()
  resetStreaks()
  $('toast').hidden=true
  cancelAnimationFrame(frame)
  roomLink?.stop(true)
  roomLink=null
  $('waitingRoom').hidden=true
  hideLoading()
  matchPresence(false)
  unlock();clearInput();closeDialog()
  timeline.reset()
  sim=state=me=null
  localBook=roomBook=waitingOrder=heldLife=null
  $('game').hidden=true
  $('peerRole').hidden=true
  delete $('game').dataset.referee
  delete $('game').dataset.standbys
  $('backdrop').hidden=$('lobby').hidden=false
  refreshWallets();syncLobby()
  if(hadWallet||$('start').hasAttribute('data-returning'))checkRoomWallet()
  syncMusic()
  $('start').disabled=false
}
async function equip(gear,cost,callback){
  if(waitingOrder)return
  const next=validateGear(gear)
  const request={type:'gear',...next,cost,life,round:state.round,order:++order}
  if(sim)return callback(sim.planGear(myId,request))
  waitingOrder={order,callback}
  if(centered&&cost){
    const link=roomLink
    try{
      request.approval=await api('gear-approval',{game:link.mesh.game,gear:next,round:request.round,
        cost,discount:!!shopContext().discount},link.config.account)
    }
    catch(e){
      if(waitingOrder?.order===request.order){waitingOrder=null;callback({error:e.message})}
      return
    }
    if(link!==roomLink||waitingOrder?.order!==request.order)return
  }
  send(request)
}
function interact(action,access,floor){
  if(!live())return
  const list=action==='take'?state.loot:state.stations
  const target=access?access.id:action==='drop'?undefined:shownTarget(action,me)??nearby(me,list,view.level)?.id
  if(action!=='drop'&&target===undefined){
    inventoryNotice(action==='take'?'请靠近地面装备':'请靠近绿色补给站')
    return
  }
  const message={type:'interact',round:state.round,action,target,life,version:inventoryVersion,slot:me.slot,floor}
  if(sim){
    const result=sim.interact(myId,message)
    sync()
    if(result)inventoryNotice(result)
  }else send(message)
}
function liftControl(mode,index){
  if(!live()||!state.lifts)return false
  const access=liftAccess(view.level,state.lifts,me)
  if(!access)return false
  const aim=aimedButton(view.level,access,me,yaw,pitch)
  if(mode==='aim'&&!(aim>=0))return false
  if(mode==='floor'&&!access.inside)return false
  const floor=mode==='floor'?index:aim>=0?aim:access.floor
  if(floor<0||floor>=view.level.floors.length||access.inside&&access.car.phase==='moving'&&mode==='use'&&!(aim>=0))return false
  interact('lift',access,floor)
  fx('click',.65)
  return true
}
let checking=false
async function authorize(replay,cheap,target){
  const previous=cloud.user?.id
  checking=true
  $('start').disabled=true
  try{await refreshAccount();await checkRoomWallet()}
  finally{checking=false;$('start').disabled=false}
  if(!lobby.mode||playing||waiting||lobby.dialog)return
  if(!cloud.user)return accountDialog(()=>start(replay,{cheap,target}))
  if(previous&&previous!==cloud.user.id)return toast('账号已切换，请重新确认配装')
  if(cloud.error||cloud.pending)return toast(accountStatus())
  start(replay,{cheap,target,authorized:true})
}
function start(replay,{cheap=false,authorized=false,target}={}){
  if(playing||waiting||checking)return
  if(lobby.mode&&centered&&!authorized)return authorize(replay,cheap,target)
  refreshWallets()
  const bank=lobbyWallet(lobby.mode)
  const bill=quote(cheap?budgetGear:s)
  const returning=!replay&&target?.intent!=='create'&&$('start').hasAttribute('data-returning')
  if((!lobby.mode||centered&&!returning)&&!cheap&&bank.balance<bill.total)
    return lowFunds(bill.total,bank.balance,()=>{closeDialog();start(replay,{cheap:true,target})})
  $('toast').hidden=true
  if(lobby.mode&&location.protocol==='file:'){
    modal('lan-help','从中心服务器进入联机',
      '<p>本地文件可直接玩人机对战。联机时请打开管理员提供的 HTTPS 游戏网址，登录联机账号后输入相同房间码。所有房间共用一个联机钱包。</p><button class="primary" data-action="close">返回大厅</button>',{})
    return
  }
  enableAudio()
  try{
    view??=new View(s)
  }catch(e){
    console.error(e)
    return toast('无法启动 3D 画面，请在支持 WebGL 2 的浏览器中开启硬件加速')
  }
  view.reset()
  roomBook=localBook=lastBalance=heldLife=waitingOrder=null
  timeline.reset()
  clearRound()
  resetHud()
  clearInput()
  singleFire.clear()
  touch=matchMedia('(pointer:coarse)').matches
  $('touch').hidden=!touch
  $('start').disabled=true
  age=life=sendTimer=0
  myId=null
  const config={name:cloud.user?.nickname??s.name,...bill.gear,difficulty:replay?.difficulty??s.difficulty,room:lobby.room,
    mapId:getMap(replay?.mapId??s.mapId).id,bonusRule:replay?.bonusRule??s.bonusRule,roundCount:replay?.roundCount??s.roundCount}
  if(lobby.mode){
    waiting=true
    modal('joining',returning?'正在重新连接':'正在进入房间','<p id="joinHint">房间 #'+lobby.room+' · 正在获取房间名单。</p>'+
      (returning?joiningMeter():'')+'<button class="plain" data-action="close">取消</button>',{close:leave})
    const account=cloud.user?.id
    roomLink=new RoomLink({...(centered?{account,listed:s.listed===true,...target}:{playerKey:playerId()}),...config,returning,affordable:bill.total<=bank.balance},{
      socket:ws=>{socket=ws},
      settle:centered?result=>enqueueReceipt(account,result):undefined,
      receive:data=>receiveRoom(data,replay,target),
      connecting:showConnectionProgress,
      retrying:message=>{
        if($('joinHint'))$('joinHint').textContent=message
        toast(message)
      },
      waiting:data=>{
        if($('waitingRoom').hidden){
          hideLoading()
          closeDialog()
          $('lobby').hidden=$('backdrop').hidden=true
          matchPresence(true)
          syncMusic()
        }
        showWaitingRoom(data)
      },
      loading:data=>{
        if($('battleLoading').hidden){
          closeDialog()
          $('lobby').hidden=$('backdrop').hidden=$('waitingRoom').hidden=true
          matchPresence(true)
          syncMusic()
        }
        showLoading(data)
      },
      prepare:async(packet,id)=>{
        const link=roomLink
        await new Promise(requestAnimationFrame)
        if(link!==roomLink||link.closed||!link.loading)return
        view.setMap(packet.mapId)
        // Compile and draw the actual spawn scene behind the film. This
        // snapshot is frozen and never feeds controls or the match clock.
        const p=packet.players[id]
        view.draw(packet,p,0,p.yaw,p.pitch)
        view.renderer.getContext().finish()
        await new Promise(requestAnimationFrame)
      },
      interrupted:reconnecting,
      countdown:seconds=>{$('rejoinSeconds').textContent=seconds},
      closed:reason=>{leave();toast(reason)}
    })
    roomLink.connect()
  }else{
    gameId=randomId()
    simClock=new MatchClock()
    sim=Match.fromSettings(config)
    state=sim
    if(!begin())return
    localBook=soloBook()
    myId=sim.join(config,localBook).id
    sync()
  }
}
function reconnecting(){
  playing=paused=false
  waiting=true
  $('waitingRoom').hidden=true
  hideLoading()
  cancelAnimationFrame(frame)
  clearRound()
  clearInput()
  unlock()
  syncHearing()
  resetHud()
  view.reset()
  timeline.reset()
  state=me=myId=waitingOrder=heldLife=null
  life=age=sendTimer=0
  $('toast').hidden=true
  modal('rejoin','正在恢复连接',
    '<div class="rejoin-line" role="status"><strong>房间 #'+lobby.room+'</strong>'+
    '<span>自动重试剩余 <b id="rejoinSeconds">'+REJOIN_SECONDS+'</b> 秒</span></div>'+joiningMeter()+
    '<p>正在连接在线队员。判定玩家掉线时，其他玩家会自动接管战局。</p>'+
    '<p>请保持页面开启。若所有玩家都关闭了游戏，未结算进度将无法恢复。</p>'+
    '<button class="plain" data-action="home">退出对局</button>',{home:leave},false,false)
}
function receiveRoom(data,replay,target){
  if(data.type==='ready'){
    myId=data.id
    roomLink.resumed=data.resumed
    return
  }
  if(data.type==='funds'){
    leave()
    lowFunds(data.cost,data.book?.balance??lobbyWallet(true).balance,()=>{closeDialog();start(replay,{cheap:true,target})})
    return
  }
  if(data.type==='gearResult'){
    if(waitingOrder?.order===data.order){
      const {callback}=waitingOrder
      waitingOrder=null
      callback(data)
    }
    return
  }
  if(data.type==='inventory'){
    if(data.life===life)inventoryNotice(data.message)
    return
  }
  if(myId===null||!timeline.accept(data,performance.now()))return
  const lastState=state
  state=data
  if(data.referee!==undefined){
    const backups=data.standbys??[],roles=$('peerRole')
    const label=id=>'#'+(id+1)+' '+data.players[id].name+(id===myId?'（我）':'')
    const summary=['判定 '+label(data.referee),...backups.map((id,i)=>(i?'第二备用 ':'第一备用 ')+label(id))].join('　·　')
    if(roles.hidden||roles.textContent!==summary){
      $('game').dataset.referee=String(data.referee)
      $('game').dataset.standbys=backups.join(',')
      roles.hidden=false
      roles.textContent=summary
    }
  }
  gameId=data.gameId
  if(data.journal&&(!roomBook||roomBook.revision!==data.journal.revision||data.finished)){
    roomBook=settleFrame(true,gameId,data,data.players[myId],data.journal)
  }
  const rejoined=waiting&&roomLink.resumed
  if(waiting&&!begin())return
  sync()
  if(data.finished)return end()
  if(rejoined)toast(data.referee===myId?'已接管战局 · 比赛继续':'已恢复连接 · 继续原队伍的对战')
  else if(lastState&&!paused){
    for(const p of data.players){
      const old=lastState.players[p.id]
      if(!old||p.id===myId)continue
      if(p.takeover&&!old.takeover)toast(p.name+' 已掉线，AI 暂代')
      else if(old.takeover&&!p.takeover&&old.seat===p.seat&&!p.bot)toast(p.name+' 已重新连接')
      else if((!old.bot||old.takeover)&&old.seat!==p.seat)toast(old.name+' 已离开对局')
    }
  }
}
function begin(){
  const level=getMap(state.mapId)
  try{view.setMap(level.id)}
  catch(e){
    console.error(e)
    leave();toast('地图加载失败，请重新选择地图')
    return false
  }
  waiting=false;playing=true;paused=false
  $('waitingRoom').hidden=true
  hideLoading()
  closeDialog()
  matchPresence(!!lobby.mode)
  $('backdrop').hidden=$('lobby').hidden=true
  syncMusic()
  $('game').hidden=false
  $('game').dataset.map=level.id
  if(lobby.mode&&(level.id!==getMap(s.mapId).id||state.roundCount!==s.roundCount)){
    toast('已跟随房间设置 · '+level.name+' · '+state.roundCount+' 局')
  }
  last=simAt=performance.now()
  lock()
  frame=requestAnimationFrame(run)
  return true
}
function clearRound(){
  activeRound=0
  readyRequest=null
  hitFeedback.length=0
  resultCue()
  $('roundBreak').hidden=$('roundStatus').hidden=true
  $('roundBreak').replaceChildren()
  $('game').classList.remove('series','between')
}
function confirmRound(ready){
  if(!playing||paused||!state?.intermission||!me||me.bot||ready&&waitingOrder)return
  const request={type:'roundReady',ready,round:state.round,seat:me.seat,life:me.life}
  if(sim)sim.setReady(myId,request)
  else{
    if(socket?.readyState!==1)return
    readyRequest={ready,sent:performance.now()}
    send(request)
  }
  syncRound()
}
function syncRound(){
  const panel=$('roundBreak')
  if(state.round!==activeRound){
    hitFeedback.length=0
    if(activeRound){
      clearInput()
      resetHud()
      view.reset()
      resultCue()
      sendTimer=life=0
      if(!paused)lock()
    }
    readyRequest=null
    activeRound=state.round
    panel.hidden=true
    panel.replaceChildren()
    $('game').classList.remove('between')
    $('game').classList.add('series')
    const {wins}=tally(state.rounds)
    $('roundStatus').hidden=false
    $('roundNo').textContent='第 '+state.round+' / '+state.roundCount+' 局'
    $('blueWins').textContent=wins[0]+' 胜'
    $('redWins').textContent=wins[1]+' 胜'
  }
  if(!state.intermission)return
  if(panel.hidden){
    if(!view.closingShot){
      clearInput()
      unlock()
      resetHud()
      $('toast').hidden=true
      // The last broadcast can contain live shots as well as silent history.
      presentEvents(true)
      hitFeedback.length=0
      $('game').classList.add('between')
      if(!paused)view.beginClosingShot(me,state.events)
    }
    if(view.closingShot&&state.breakIntro>view.closingShot.elapsed)return
    view.reset()
    const outcome=outcomeFor(state.score,me.team)
    panel.dataset.result=outcome
    panel.innerHTML=roundBreak(state,me,outcome,roundMoney(shopContext(),state))
    $('roundMenu').onclick=()=>pause()
    $('roundGear').onclick=()=>pause(true)
    $('roundReady').onclick=()=>confirmRound(!state.readyIds.includes(myId))
    panel.hidden=false
    if(!paused)resultCue(outcome)
  }
  // A request is not confirmation. Only the next referee snapshot can
  // update another player's status or release the room.
  if(readyRequest&&(state.readyIds.includes(myId)===readyRequest.ready||
    performance.now()-readyRequest.sent>3000))readyRequest=null
  updateRoundPanel(state,me,me.next??localBook?.selected??roomBook?.selected,readyRequest||waitingOrder)
}
function sync(){
  me=state.players[myId]
  if(sim&&sim.reports.length&&sim.reports.length!==sim.savedReports){
    settleFrame(false,gameId,state,me,localBook.snapshot())
    sim.savedReports=sim.reports.length
  }
  if(state.roundCount>1)syncRound()
  if(life!==me.life){
    heldLife=null
    life=me.life
    inventoryVersion=me.inventoryVersion
    press=0
    toss=undefined
    yaw=me.yaw;pitch=me.pitch;slot=me.slot
    clearInput()
    if(!state.intermission&&(roomBook??localBook)?.current?.budget&&me.life===1)toast('金币不足，本局已启用经济配装')
  }
  if(inventoryVersion!==me.inventoryVersion){
    inventoryVersion=me.inventoryVersion
    slot=me.slot
    throwButtons=0
    toss=undefined
    fire=tap=aim=reload=false
    sendTimer=0
  }
  if(me.hp<=0)throwButtons=0
  if(toss&&me.press>=press)toss=undefined
  if(!hasSlot(me,slot))selectSlot(firstSlot(me))
  const balance=localBook?.wallet.balance??roomBook?.balance
  if(lastBalance!==balance){
    lastBalance=balance
    $('hudCoins').textContent=gold(balance??lobbyWallet(lobby.mode).balance)
  }
  if(paused){
    if(['armory','armor','damage'].includes(lobby.dialog))holdShop(true)
    refreshOffer()
  }
  syncHearing()
  if(!state.intermission)presentEvents()
  state.events.length=0
}
function presentEvents(closing=false){
  for(const e of state.traces||[])view.shot(state.players[e.id],e,false,e.tick*STEP,true)
  for(const e of state.events){
    if(closing&&(e.type!=='shot'||!e.paths))continue
    if((e.type==='hit'||e.type==='streak')&&state.frame&&timeline.previous&&!paused){
      hitFeedback.push(e)
      continue
    }
    const elapsed=state.frame?(state.tick-e.tick)*STEP:0
    if((elapsed>.35||paused)&&e.type!=='streak'&&e.type!=='hit'){
      if(e.type==='shot'&&e.paths)view.shot(state.players[e.id],e,false,e.tick*STEP,true)
      continue
    }
    if(e.type==='bounce'){
      if(live())playImpact(e,me,yaw,view.level)
    }else{
      onEvent(e,state,me,view)
      if(e.paths&&live())playImpact(e,me,yaw,view.level)
    }
  }
}
function end(){
  if(!playing)return
  $('toast').hidden=true
  playing=paused=false;clearInput();unlock()
  syncHearing()
  roomLink?.stop()
  roomLink=null
  matchPresence(false)
  // Hold the last frame long enough for a final elimination to play out.
  // Only the presentation clock runs; match points and timers are final.
  const newest=Math.max(...state.players.filter(p=>p.hp<=0).map(p=>p.spawnIn))
  let remaining=1.12-(RESPAWN-newest)
  if(me.hp<=0&&me.fall?.killer)remaining=Math.max(remaining,KILL_SHOT_SECONDS-(RESPAWN-me.spawnIn))
  for(const e of state.explosions||[])remaining=Math.max(remaining,EXPLOSION_SECONDS[e.kind]-e.age)
  if(lobby.dialog||remaining<=0)return showResults()
  cancelAnimationFrame(frame)
  last=performance.now()
  function outro(ms){
    const dt=clamp((ms-last)/1000,0,.15)
    last=ms
    remaining-=dt
    if(state.frame)state.tick+=dt/STEP
    for(const p of state.players)if(p.hp<=0)p.spawnIn=Math.max(0,p.spawnIn-dt)
    if(state.explosions)fadeExplosions(state.explosions,dt)
    const vision=view.draw(state,me,dt,yaw,pitch)
    hud(state,me,dt,false,10,touch,vision)
    $('respawn').hidden=true
    if(remaining>0)frame=requestAnimationFrame(outro)
    else showResults()
  }
  frame=requestAnimationFrame(outro)
}
function showResults(){
  const {mapId,difficulty,bonusRule,roundCount,rounds,score,time,round}=state
  const result={mapId,difficulty,bonusRule,roundCount,rounds,score,time,round,
    players:scorecard(state.players),finished:true,gameId}
  timeline.reset()
  view.reset()
  hitFeedback.length=0
  sim=state=me=simClock=waitingOrder=displayedThrow=toss=null
  finish(result,result.players[myId])
  localBook=roomBook=null
}
function send(data){if(socket?.readyState===1)socket.send(JSON.stringify(data))}
function input(){
  const x=Number(keys.has('KeyD'))-Number(keys.has('KeyA'))+stickX
  const z=Number(keys.has('KeyS'))-Number(keys.has('KeyW'))+stickY
  const cos=Math.cos(yaw),sin=Math.sin(yaw)
  return {x:x*cos+z*sin,z:-x*sin+z*cos,yaw,pitch,fire:fire||tap,press,toss,version:inventoryVersion,
    single:singleFire.has(gearList(me)[slot]),aim,slot,reload,jump:jump||keys.has('Space'),walk:keys.has('ShiftLeft')||keys.has('ShiftRight')}
}
// Finish elapsed input time before changing a key or trigger. At 30 Hz a
// release can otherwise erase two simulation ticks from the previous frame.
function advanceSolo(ms){
  if(!sim||!playing||paused||ms<=simAt)return
  const steps=simClock.advance((ms-simAt)/1000)
  simAt=ms
  for(let n=0;n<steps&&!sim.finished;n++){
    if(live())sim.inputs[myId]=input()
    sim.tick();sync()
    tap=reload=jump=false
  }
}
function sendInput(){
  if(!socket||!live())return
  send({type:'input',round:state.round,life:me.life,...input()})
  tap=jump=reload=false
}
function run(ms){
  if(!playing)return
  // Keep view animation smoothing separate from elapsed game time.
  const elapsed=Math.max(0,(ms-last)/1000)
  const dt=Math.min(elapsed,.15)
  last=ms
  if(!paused){
    const started=roomLink?performance.now():0
    age+=dt
    if(sim)advanceSolo(ms)
    else if(!state.intermission){
      sendTimer-=dt
      if(sendTimer<=1e-9||tap||reload||jump){
        sendInput()
        // Retain fractional frame time at 75/90/144 Hz without queuing
        // a burst of obsolete inputs after a slow frame.
        sendTimer=STEP+(sendTimer<0&&sendTimer>-STEP?sendTimer:0)
      }
    }
    if(!state.intermission){
      const shown=timeline.sample(ms)??state
      const player=shown.players[myId]
      while(hitFeedback.length&&hitFeedback[0].tick<=shown.tick)onEvent(hitFeedback.shift(),shown,player,view)
      const mode=slot===player.slot&&player.hp>0?throwMode():null
      const vision=view.draw(shown,player,dt,yaw,pitch,mode)
      // Keep the exact pose and aim represented by the last drawn guide.
      // A mouseup may advance several solo ticks before it is dispatched.
      displayedThrow=mode&&vision.throwRange!==undefined
        ?{mode,slot,yaw,pitch,frame:throwFrame(shown)}:null
      hud(shown,player,dt,tab,age,touch,vision,mode)
      if(roomLink)roomLink.health.rendered(started,performance.now()-started)
    }
    if(state.intermission&&view.closingShot)view.drawClosingShot(KILL_SHOT_SECONDS-state.breakIntro)
    if(state.finished){end();return}
  }
  frame=requestAnimationFrame(run)
}
function look(x,y){
  if(!Number.isFinite(x)||!Number.isFinite(y))return
  const k=.0021*s.sensitivity/100/(aim?current(me).zoom:1)
  yaw-=x*k
  pitch=clamp(pitch-y*k,-1.48,1.48)
}
function cycle(dir){
  if(slot===EMPTY_SLOT)return
  for(let n=1;n<=EMPTY_SLOT;n++){
    const next=(slot+dir*n+EMPTY_SLOT)%EMPTY_SLOT
    if(hasSlot(me,next)){selectSlot(next);return}
  }
}
document.addEventListener('pointerlockchange',()=>{
  resetLook()
  const prior=locked
  locked=document.pointerLockElement===canvas
  if(prior&&!locked&&playing&&!paused&&!state?.intermission)pause()
  if(locked&&(!playing||paused||state?.intermission))unlock()
})
document.addEventListener('pointermove',e=>{
  if(live()&&!touch&&!document.hidden&&locked&&document.pointerLockElement===canvas)mouse.collect(e)
})
document.addEventListener('mousemove',e=>{
  if(!live()||touch||document.hidden)return
  if(document.pointerLockElement===canvas){
    if(locked)mouse.lockedMove(e)
  }else if(!locked)mouse.dragMove(e)
})
canvas.addEventListener('mousedown',e=>{
  if(!live()||touch)return
  advanceSolo(e.timeStamp)
  if(!live())return
  if(!locked){
    if(e.button===0||e.button===2)mouse.beginDrag(e)
    lock()
  }
  if(e.button===0&&!throwButtons&&liftControl('aim'))return
  if(e.button===0||e.button===2)pressButton(e.button===0?1:2)
  sendInput()
})
document.addEventListener('mouseup',e=>{
  if(!locked&&!(e.buttons&3))mouse.reset(e.timeStamp)
  if(touch||!live())return
  advanceSolo(e.timeStamp)
  if(e.button===0||e.button===2)releaseButton(e.button===0?1:2,true)
  sendInput()
})
canvas.addEventListener('contextmenu',e=>e.preventDefault())
canvas.addEventListener('wheel',e=>{
  if(!live())return
  advanceSolo(e.timeStamp)
  if(live())cycle(e.deltaY>0?1:-1)
  sendInput()
},{passive:true})
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(e.repeat)return
    if(lobby.dialog)back()
    else if(playing)pause()
    return
  }
  if(!playing||paused)return
  if(state?.intermission){
    if(e.repeat)return
    if(e.code==='KeyB'||e.code==='KeyP')pause(e.code==='KeyB')
    return
  }
  if(['Space','Tab','ArrowUp','ArrowDown'].includes(e.code))e.preventDefault()
  if(e.repeat)return
  advanceSolo(e.timeStamp)
  keys.add(e.code)
  if(e.code==='KeyP')return pause()
  if(e.code==='KeyB')return pause(true)
  if(e.code==='Tab')tab=true
  if(!live())return
  if(e.code==='KeyE'){
    if(!e.shiftKey&&liftControl('use'))return
    return interact('take')
  }
  if(/^(Digit|Numpad)[1-4]$/.test(e.code)&&liftControl('floor',Number(e.code.slice(-1))-1))return
  if(e.code==='KeyF')return interact('refill')
  if(e.code==='KeyG')return interact('drop')
  if(e.code==='KeyV')toggleMode()
  if(e.code==='KeyR')reload=true
  if(e.code==='Space')jump=true
  if(/^Digit[1-6]$/.test(e.code)){
    const n=Number(e.code.slice(-1))-1
    if(hasSlot(me,n))selectSlot(n)
    else inventoryNotice('该栏为空，请拾取装备')
  }
  sendInput()
})
document.addEventListener('keyup',e=>{
  if(!keys.has(e.code))return
  advanceSolo(e.timeStamp)
  keys.delete(e.code)
  if(e.code==='Tab')tab=false
  sendInput()
})
window.addEventListener('blur',()=>{if(playing&&!paused)pause()})
window.addEventListener('resize',resetLook)
window.addEventListener('focus',resetLook)
document.addEventListener('visibilitychange',resetLook)
document.addEventListener('mouseleave',()=>{if(!locked)resetLook()})
function pad(el,down,move,up){
  let pointer=null
  function cancel(event){
    const id=pointer
    pointer=null
    heldPads.delete(cancel)
    if(el.hasPointerCapture(id))el.releasePointerCapture(id)
    up?.(event)
  }
  el.addEventListener('pointerdown',e=>{
    if(pointer!==null||!touch||!live()||e.pointerType==='mouse')return
    advanceSolo(e.timeStamp)
    if(!live())return
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    heldPads.add(cancel)
    pointer=e.pointerId;down(e)
    sendInput()
  })
  el.addEventListener('pointermove',e=>{if(e.pointerId===pointer)move?.(e)})
  for(const event of ['pointerup','pointercancel','lostpointercapture']){
    el.addEventListener(event,e=>{
      if(e.pointerId!==pointer)return
      advanceSolo(e.timeStamp)
      cancel(e);sendInput()
    })
  }
}
function lookPad(el,down,up){
  // Each captured finger has its own origin, even with two simultaneous drags.
  let px,py,session
  function track(e){px=e.clientX;py=e.clientY;session=lookSession}
  pad(el,e=>{track(e);down?.()},e=>{
    // A resize or return to the tab can change the coordinate space.
    // Re-anchor the held finger before accepting relative movement.
    if(live()&&session===lookSession)look((e.clientX-px)*2.15,(e.clientY-py)*2.15)
    track(e)
  },up)
}
function steer(e){
  advanceSolo(e.timeStamp)
  const b=$('stick').getBoundingClientRect(),r=b.width*.35
  const x=e.clientX-b.left-b.width/2,y=e.clientY-b.top-b.height/2
  const f=Math.max(r,Math.hypot(x,y))
  stickX=x/f;stickY=y/f
  $('stick').firstElementChild.style.transform='translate('+stickX*r+'px,'+stickY*r+'px)'
}
pad($('stick'),steer,steer,()=>{stickX=stickY=0;$('stick').firstElementChild.style.transform=''})
lookPad(canvas)
lookPad($('fire'),()=>pressButton(1),e=>releaseButton(1,e?.type==='pointerup'))
pad($('fireMode'),toggleMode)
lookPad($('aim'),()=>pressButton(2),e=>releaseButton(2,e?.type==='pointerup'))
pad($('reload'),()=>reload=true)
pad($('swap'),()=>cycle(1))
pad($('jump'),()=>jump=true)
pad($('dropAction'),()=>interact('drop'))
pad($('lootAction'),()=>interact('take'))
$('liftKeys').addEventListener('click',e=>{
  const button=e.target.closest('button')
  if(!button||!live())return
  e.preventDefault()
  const access=liftAccess(view.level,state.lifts,me)
  if(!access||access.id!==Number(button.dataset.lift))return
  interact('lift',access,Number(button.dataset.floor))
  fx('click',.65)
  button.blur()
})
pad($('refillAction'),()=>interact('refill'))
$('touchPause').onclick=()=>pause()
$('respawnShop').onclick=()=>{if(me?.hp<=0)pause(true)}
refreshWallets()
initMenu({start,leave,launch:()=>roomLink?.launch(),equip,resume,shopContext,holdShop,transport:()=>roomLink?.mesh?.transport??'局域网',
  traffic:()=>roomLink?.mesh?.bytes,
  resize:()=>view?.resize(s),rule:()=>state?.bonusRule??s.bonusRule})
window.addEventListener('storage',()=>{
  if(!playing&&!waiting){refreshWallets();syncLobby()}
})
window.addEventListener('online',()=>{
  if(!playing&&!waiting){checkRoomWallet();if(centered)void refreshAccount()}
})
if(centered)window.addEventListener('focus',()=>{
  if(!playing&&!waiting&&!checking&&!lobby.dialog)void refreshAccount()
})
