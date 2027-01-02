import {settings as s, $, esc, clock, toast, save, fx, enableAudio, setupMusic, syncMusic, resultCue} from './settings.js'
import {resultSummary,roundRecord,results} from './results.js'
import {MAX_ROUNDS,ROUND_SECONDS,INTERMISSION,outcomeFor,tally} from './rounds.js'
import {FULL_WHITE_SECONDS,DAZE_SECONDS} from './utility.js'
import {resetStreaks} from './streak.js'
import {TEAM_POINTS,armorTypes,armorFor,absorbedDamage,LOW_HP,DEFAULT_BONUS,BONUS_LIMITS,STREAK_START,STREAK_CAP,streakBonus,REJOIN_SECONDS} from './rules.js'
import {HEALTH_GAIN,ARMOR_GAIN,RECOVERY_MIN_DELAY,RECOVERY_MAX_DELAY} from './supplies.js'
import {trackName} from './bgm.js'
import {kinds,weapons,nameOf,validateGear,cleanMods,modsOf,modules,modeName,recoilScale} from './gear.js'
import {drawIcons, icon} from './icons.js'
import {preview,armorPreview} from './models.js'
import {damageLabel,coreControls,damageTable} from './damage-ui.js'
import {reticleGallery} from './reticle.js'
import {getMap,maps} from './maps.js'
import {chart} from './chart.js'
import {budgetGear,quote,MIN_KIT,teamIncome} from './economy.js'
import {gold,priceLabel,priceBar,walletPage,totalMoney,moneyReport} from './economy-ui.js'
import {walletPending,refreshWallets,checkPresence,heldSeconds,lobbyWallet} from './wallet.js'
import {centered,cloud,readArchive,initAccount,refreshAccount,accountStatus,acceptServerBalance} from './account-client.js'
import {showAccount,syncLabel} from './account-ui.js'
import {socialPanel} from './social-ui.js'
import {initWaitingRoom} from './waiting-room.js'
import harborArt from '../assets/maps/harbor.webp'
import canyonArt from '../assets/maps/canyon.webp'
import glacierArt from '../assets/maps/glacier.webp'
import gardenArt from '../assets/maps/garden.webp'
import neonArt from '../assets/maps/neon.webp'
import foundryArt from '../assets/maps/foundry.webp'
import lagoonArt from '../assets/maps/lagoon.webp'
import canopyArt from '../assets/maps/canopy.webp'
import citadelArt from '../assets/maps/citadel.webp'
import orbitalArt from '../assets/maps/orbital.webp'
import mallArt from '../assets/maps/mall.webp'
import residenceArt from '../assets/maps/residence.webp'
import libraryArt from '../assets/maps/library.webp'
import hotelArt from '../assets/maps/hotel.webp'
import stationArt from '../assets/maps/station.webp'
import {FLOOR} from './lifts.js'

const art={harbor:harborArt,canyon:canyonArt,glacier:glacierArt,garden:gardenArt,neon:neonArt,
  foundry:foundryArt,lagoon:lagoonArt,canopy:canopyArt,citadel:citadelArt,orbital:orbitalArt,
  mall:mallArt,residence:residenceArt,library:libraryArt,hotel:hotelArt,station:stationArt}

const tiers=['简单','普通','困难']
const lastLan=s.matchMode===1||(s.matchMode==null&&s.history?.[0]?.mode?.endsWith('局域网'))
export const lobby={mode:Number(location.protocol!=='file:'&&!!lastLan),
  room:/^[A-Z0-9]{4,8}$/.test(s.lastRoom)?s.lastRoom:'2026',dialog:'',pending:false}
const btn=(id,text,css='')=>`<button class="${css}" data-action="${id}">${text}</button>`
const group=(arr,value,key)=>`<div class="row">${arr.map((a,i)=>btn(key+i,a,i===value?'selected':'')).join('')}</div>`
const tip=text=>`<p style="margin:12px 0">${text}</p>`
export const colors=['#87ffff','#8bff45','#ffffff','#ff5b9a']
let callbacks={}, draft, game, menuTab, gear,offer,social
export function matchPresence(active){social?.match(active)}
export function closeDialog(){
  offer=null
  if(lobby.dialog==='account'||lobby.dialog==='social'){
    $('body').replaceChildren()
    callbacks={}
  }
  if(lobby.dialog==='end'){
    resultCue()
    delete $('overlay').dataset.outcome
  }
  lobby.dialog=''
  $('overlay').hidden=true
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page==='home'))
}
export function modal(id,title,body,actions,wide=false,closable=true){
  offer=null
  const panel=$('title').closest('article')
  const scroll=lobby.dialog===id?panel.scrollTop:0
  lobby.dialog=id
  $('overlay').hidden=false
  $('body').innerHTML=body
  $('title').textContent=title
  panel.classList.toggle('wide',wide)
  $('title').nextElementSibling.hidden=!closable
  panel.scrollTop=scroll
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id))
  callbacks=actions
}
export function back(){
  if(callbacks.close)callbacks.close()
  else if(!$('title').nextElementSibling.hidden)closeDialog()
}
let holdTimer
let changedPreference=false
function startLabel(){
  clearTimeout(holdTimer)
  const seconds=lobby.mode&&heldSeconds(lobby.room)
  const button=$('start')
  if(centered&&lobby.mode&&!cloud.user){
    button.querySelector('strong').textContent='登录联机'
    button.removeAttribute('data-returning')
    $('entryCost').innerHTML='<small>联机账号</small><b>登录 / 注册</b>'
    return
  }
  button.querySelector('strong').textContent=seconds?'返回对局':lobby.mode?'进入房间':'开始对战'
  button.toggleAttribute('data-returning',!!seconds)
  if(seconds){
    $('entryCost').innerHTML='<small>保留席位 · 免费返回</small><b>'+seconds+' 秒</b>'
    holdTimer=setTimeout(startLabel,500)
  }else{
    const cost=quote(s).total
    $('entryCost').innerHTML='<small>'+(cost>game.shopContext(false).balance?'余额不足':'整场配装')+'</small><b>'+gold(cost)+'</b>'
  }
}
export function syncLobby(){
  if(changedPreference&&$('game').hidden){
    // Only the explicitly chosen preset is a preference. Never copy
    // pickups, pending orders or the live combatant into settings.
    changedPreference=false
    save()
  }
  const level=getMap(s.mapId)
  $('mapName').textContent=level.name
  $('chooseMap').style.setProperty('--zone',level.accent)
  $('modeDetail').textContent=(lobby.mode?'#'+lobby.room+'\n':tiers[s.difficulty]+' · ')+s.roundCount+' 局'
  $('modeTitle').textContent=lobby.mode?(centered?'P2P 联机':'局域网对战'):'人机对战'
  $('mode').firstElementChild.innerHTML=icon(lobby.mode?'lan':'bot')
  $('gearSummary').textContent=weapons[s.primary].name+'  /  '+weapons[s.secondary].name
  $('armorSummary').textContent=armorFor(s.armorTier).name
  const {balance,entries}=game.shopContext(false)
  const guest=centered&&lobby.mode&&!cloud.user
  $('coins').textContent=guest?'—':gold(balance)
  const ledger=lobby.mode?(centered?'联机金币':'局域网金币'):'人机金币'
  $('wallet').querySelector('span').textContent=ledger
  $('wallet').title=ledger+' · 查看收支'
  $('wallet').setAttribute('aria-label',guest?'登录查看联机金币':'金币账户，'+ledger+'，余额 '+balance)
  $('wallet').classList.toggle('unsaved',walletPending(lobby.mode))
  $('wallet').classList.toggle('gift',centered&&lobby.mode?cloud.user?.revision===0:entries.length===1&&entries[0].kind==='welcome')
  startLabel()
  $('nickname').textContent=centered?cloud.user?.nickname??(cloud.loading?'连接中':'登录 / 注册'):s.name
  if(centered){
    $('profile').dataset.auth=cloud.user?'in':'out'
    $('profile').title=cloud.user?'我的联机账号 · '+cloud.user.username:'登录或注册联机账号'
    $('profile').setAttribute('aria-label',$('profile').title)
  }
  $('sound').innerHTML=icon(s.muted||!s.volume?'mute':'volume')
  $('target').style.setProperty('--idle-color',colors[s.color]||colors[0])
}
export async function checkRoomWallet(){
  if(!lobby.mode||$('lobby').hidden)return
  if(!await checkPresence()||!lobby.mode||$('lobby').hidden)return
  syncLobby()
  if(lobby.dialog==='wallet'&&!centered)showWallet()
}
function mapPicker(id,done,close){
  let selected=getMap(id)
  const a={close,choose(){done(selected.id)}}
  for(let i=0;i<4;i++)a['floor-'+i]=()=>plan(i)
  function plan(n){
    const floors=selected.floors
    $('mapFloors').hidden=!floors
    $('mapFloors').innerHTML=floors?floors.map((name,i)=>
      '<button data-action="floor-'+i+'" title="'+name+'" aria-pressed="'+(i===n)+'">'+(i+1)+'F</button>').join(''):''
    chart($('mapChart').getContext('2d'),selected,true,false,n*FLOOR)
    $('mapCaption').textContent=selected.code+'　/　'+(floors?(n+1)+'F '+floors[n]:selected.tag)
    $('mapChart').setAttribute('aria-label',selected.name+(floors?' '+(n+1)+' 楼':'')+'俯视路线图')
  }
  const cards=maps.map(m=>{
    a['map-'+m.id]=()=>{selected=m;paint()}
    return `<button class="map-card" data-action="map-${m.id}" style="--zone:${m.accent}"><img src="${art[m.id]}" alt=""><span>${m.name}</span>${icon('check')}</button>`
  }).join('')
  function paint(){
    const level=selected
    for(const button of document.querySelectorAll('.map-card')){
      button.setAttribute('aria-pressed',String(button.dataset.action==='map-'+level.id))
    }
    $('mapArt').src=art[level.id]
    $('mapArt').alt=level.name+' 场景预览'
    $('mapFocus').style.setProperty('--zone',level.accent)
    $('mapTitle').textContent=level.name
    $('mapFeatures').textContent=level.floors?level.floors.length+' 层　·　'+level.shafts.length+' 部电梯　·　双楼梯':''
    $('mapGuide').textContent=level.guide
    $('mapLegend').innerHTML=level.floors?'<span>▣ 电梯</span><em>▲ 上楼</em><span>▼ 下楼</span><b>▥ 补给站</b>':
      '<span>▲ 攀爬梯</span>'+(level.ascents.length?'<em>▨ 阶梯 / 坡道</em>':'')+
      '<span>▼ 地道口</span><b>▥ 补给站</b>'
    plan(0)
  }
  modal('maps','选择地图',
    '<div id="mapFocus"><div class="map-photo"><img id="mapArt" alt=""><b id="mapFeatures"></b><div><small id="mapCaption"></small><h3 id="mapTitle"></h3></div></div>'+
    '<div class="map-plan"><div id="mapFloors" hidden></div><canvas width="550" height="510" id="mapChart" aria-label="俯视路线图"></canvas><div id="mapLegend"></div></div></div>'+
    '<p id="mapGuide"></p><div class="map-cards">'+cards+'</div>'+btn('choose','确认地图','primary'),a,true)
  paint()
}
function bonusSummary(rule=DEFAULT_BONUS){
  return STREAK_START+' 杀起扣 '+rule.base+' 点，每杀递增 '+rule.step+' 点，'+STREAK_CAP+' 杀封顶 '+streakBonus(STREAK_CAP,rule)+' 点'
}
function bonusEditor(rule){
  return `<details class="bonus-editor"><summary>连杀加成 <span id="bonusSummary"></span></summary>
    <div class="bonus-fields">
      <label>第 ${STREAK_START} 杀额外扣分<input id="bonusBase" type="number" inputmode="numeric" min="1" max="${BONUS_LIMITS.base}" step="1" required value="${rule.base}"></label>
      <label>每级递增<input id="bonusStep" type="number" inputmode="numeric" min="1" max="${BONUS_LIMITS.step}" step="1" required value="${rule.step}"></label>
    </div>
    <div id="bonusScale" aria-live="polite"></div>
    <div class="bonus-reset"><small>只在击败时额外扣除对方战力，阵亡清零。</small>${btn('resetBonus','恢复默认')}</div>
  </details>`
}
function newCode(){
  const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>chars[n%chars.length]).join('')
}
function selectMode(create=false){
  const actions={}
  function chooseCount(n){
    draft.roundCount=n
    $('roundRule').textContent=n===1?'单局定胜负':'局间换装 '+INTERMISSION/60+' 分钟 · 全员确认后开战'
    for(const button of $('roundChoices').children){
      button.setAttribute('aria-pressed',String(button.dataset.action==='round'+n))
    }
  }
  const counts=Array.from({length:MAX_ROUNDS},(_,i)=>{
    const n=i+1
    actions['round'+n]=()=>chooseCount(n)
    return '<button data-action="round'+n+'" aria-label="'+n+' 局">'+n+'</button>'
  }).join('')
  function readBonus(){
    const base=$('bonusBase'),step=$('bonusStep')
    const valid=base.validity.valid&&step.validity.valid
    if(!valid){
      $('bonusSummary').textContent='请检查数值'
      $('bonusScale').textContent='起始值为 1–'+BONUS_LIMITS.base+' 的整数，增量为 1–'+BONUS_LIMITS.step+' 的整数。'
      return false
    }
    const rule=draft.bonusRule={base:base.valueAsNumber,step:step.valueAsNumber}
    $('bonusSummary').textContent=STREAK_START+' 杀 −'+rule.base+'　/　'+STREAK_CAP+' 杀 −'+streakBonus(STREAK_CAP,rule)
    $('bonusScale').innerHTML=Array.from({length:STREAK_CAP-STREAK_START+1},(_,i)=>{
      const count=i+STREAK_START
      return '<span>'+count+' 杀<b>−'+streakBonus(count,rule)+'</b></span>'
    }).join('')
    return true
  }
  function draw(){
    const lan=draft.mode
    const info=location.protocol==='file:'?'联机请打开中心服务器提供的游戏网址，登录后输入相同房间码。':'P2P 直连。首位玩家选择地图和规则，掉线后自动切换判定玩家。保留原席位 '+REJOIN_SECONDS+' 秒。'
    modal('mode',create?'创建战局':'对战模式',
      (create?'':group([icon('bot')+'人机对战',icon('lan')+(centered?'P2P 联机':'局域网')],lan,'m'))+
      (lan&&centered&&!create?'<div class="row mode-social">'+btn('browse','搜索战局')+btn('friends','好友战局')+'</div>':'')+
      btn('maps',icon('pin')+'对战地图<strong>'+getMap(draft.mapId).name+'</strong>'+icon('right'),'plain mode-map')+
      (lan?`<label for="room">房间码 · 4 至 8 位字母或数字</label><div class="code-input"><input id="room" maxlength="8" autocomplete="off" value="${esc(draft.room)}">${centered?btn('random','随机生成'):''}</div>`+
        (centered?'<h3>新战局可见范围</h3>'+group(['好友和房间码','公开搜索'],Number(draft.listed),'list')+
          tip((create?'':'已有同码战局时直接加入。')+(draft.listed?'所有登录玩家都能搜索并加入。':'不在搜索列表展示。好友和知道房间码的玩家都能加入。')+' 仅限 P2P 直连，同房玩家可能看到你的公网 IP。'):tip(info)):'')+
      '<h3>AI 难度</h3>'+group(tiers,draft.difficulty,'d')+
      '<h3 class="count-label">战局数<small id="roundRule" aria-live="polite"></small></h3>'+
      '<div id="roundChoices" role="group" aria-label="战局数">'+counts+'</div>'+
      bonusEditor(draft.bonusRule)+
      tip('初始配装整场只扣一次，战力收入每局结算。每局 '+ROUND_SECONDS/60+' 分钟，每队 '+TEAM_POINTS+' 战力。阵亡后 3 秒复活。对方战力归零或时间结束时我方战力较高，本局获胜。胜局数相同则整场平局。')+
      (lan?tip('入场限时 3 分钟。满 10 人、时间到或房主点击开始后，全房一起载入。所有玩家直连并准备好地图后同步开战。'):'')+
      btn('confirm',create?'创建房间 · '+gold(quote(s).total)+' 金币':'确认模式','primary'),actions)
    chooseCount(draft.roundCount)
    if(lan)$('room').oninput=e=>draft.room=e.target.value.toUpperCase().trim()
    $('bonusBase').oninput=$('bonusStep').oninput=readBonus
    readBonus()
  }
  draft={mode:create?1:lobby.mode,difficulty:s.difficulty,room:create?newCode():lobby.room,listed:create||!!s.listed,
    mapId:getMap(s.mapId).id,bonusRule:s.bonusRule,roundCount:s.roundCount}
  actions.browse=()=>social.open('rooms')
  actions.friends=()=>social.open('friends')
  actions.random=()=>{$('room').value=draft.room=newCode()}
  actions.list0=()=>{draft.listed=false;draw()}
  actions.list1=()=>{draft.listed=true;draw()}
  if(create)actions.close=actions.browse
  actions.resetBonus=()=>{
    $('bonusBase').value=DEFAULT_BONUS.base
    $('bonusStep').value=DEFAULT_BONUS.step
    readBonus()
  }
  actions.maps=()=>mapPicker(draft.mapId,id=>{draft.mapId=id;draw()},draw)
  for(const i of [0,1,2]){
    actions['m'+i]=()=>{draft.mode=i;draw()}
    actions['d'+i]=()=>{draft.difficulty=i;draw()}
  }
  actions.confirm=()=>{
    if(!readBonus()){
      const invalid=document.querySelector('.bonus-editor input:invalid')
      invalid.closest('details').open=true
      invalid.reportValidity()
      return
    }
    if(draft.mode&&!/^[A-Z0-9]{4,8}$/.test(draft.room))return toast('请填写 4 至 8 位字母或数字')
    if(!draft.mode&&!/^[A-Z0-9]{4,8}$/.test(draft.room))draft.room=lobby.room
    lobby.mode=draft.mode;lobby.room=draft.room;s.difficulty=draft.difficulty;s.mapId=draft.mapId
    s.matchMode=lobby.mode;s.lastRoom=lobby.room
    if(centered&&lobby.mode)s.listed=draft.listed
    s.bonusRule=draft.bonusRule
    s.roundCount=draft.roundCount
    save();syncLobby();closeDialog()
    if(create)game.start(null,{target:{intent:'create'}})
    else checkRoomWallet()
  }
  draw()
}
export function accountDialog(afterLogin){
  showAccount({modal,close:closeDialog,guest:profile,wallet:()=>openWallet(true),career:()=>openCareer(true),afterLogin})
}
function profile(){
  modal('profile','修改昵称','<label for="name">对局昵称 · 最长 12 个字符</label><input id="name" maxlength="12" autocomplete="off" value="'+esc(s.name)+'">'+btn('save','保存','primary'),{
    save(){s.name=nameOf($('name').value);save();syncLobby();closeDialog()}
  })
  $('name').select()
  $('name').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)callbacks.save()}
}
function preferences(returnTo=closeDialog){
  const a={close:returnTo,save(){
    Object.assign(s,draft);save();syncLobby();syncMusic();game.resize();returnTo()
  }}
  const range=(key,title,min,max)=>`<label class="row" for="${key}">${title}<strong id="${key}Text">${draft[key]}%</strong></label><input type="range" id="${key}" min="${min}" max="${max}" value="${draft[key]}">`
  function draw(){
    modal('settings','游戏设置',
      range('sensitivity','视角灵敏度',20,220)+range('volume','音效音量',0,100)+
      range('musicVolume','大厅音乐音量',0,100)+tip(trackName)+
      '<h3>画面质量</h3>'+group(['流畅','标准','高清'],draft.quality,'q')+
      '<h3>准星颜色</h3>'+group(colors.map((c,i)=>'<span style="color:'+c+'">'+['冰蓝','草绿','白色','桃红'][i]+'</span>'),draft.color,'c')+
      reticleGallery(colors[draft.color]||colors[0])+
      btn('save','应用设置','primary'),a)
    for(const key of ['sensitivity','volume','musicVolume'])$(key).oninput=e=>{
      draft[key]=+e.target.value;$(key+'Text').textContent=draft[key]+'%'
      if(key==='volume')draft.muted=false
      if(key==='musicVolume')draft.music=draft.musicVolume>0
    }
  }
  draft={volume:s.volume,musicVolume:s.musicVolume,music:s.music,sensitivity:s.sensitivity,quality:s.quality,color:s.color,muted:s.muted}
  colors.forEach((_,i)=>{
    a['q'+i]=()=>{draft.quality=i;draw()}
    a['c'+i]=()=>{draft.color=i;draw()}
  })
  draw()
}
function help(returnTo=closeDialog){
  const keys=[['W A S D','移动'],['鼠标','转动视角'],['左键','射击'],['右键按住','瞄准'],['1 / 2 / 3 / 4','切换装备'],['R','换弹'],['Space','跳跃'],['Shift','慢走'],['B','更改配装'],['Tab 按住','实时战绩'],['Esc / P','对局菜单'],['V','自动 / 单发']]
  keys.push(['5 / 6','烟雾弹 / 闪光弹'],['F','补充弹药'],['E','拾取物品'],['G','丢弃当前装备'],['滚轮','循环切换'])
  modal('help','操作指南',`<div class="keys">${keys.map(([k,v])=>'<div class="entry"><kbd>'+k+'</kbd>'+v+'</div>').join('')}</div>`+
    tip('每场开始时只收一次配装费。换局、复活和换回本场已购物品免费。阵亡时按 B 或点「换装 8 折」，只对新购物品打折。敌方每减少 1 点战力，我方每人各得 1 金币。点大厅金币余额可查看收支。')+
    tip('多局对战每局结束后有 '+INTERMISSION/60+' 分钟换装。按 B 或点「更换装备」，也可沿用原配装。全体在线玩家点击「确认换装完成」后进入下一局。时间到仍需确认，重新换装会撤销确认。')+
    tip('在「对战模式」选 1–'+MAX_ROUNDS+' 局。打满后比较胜局数，胜局相同则平局。个人战绩按整场累计。')+
    tip('房间开放入场 3 分钟。满 10 人、时间到或房主点击开始后，停止入场并建立直连。短片右下角显示已确认的连接进度。全员直连、地图就绪后同步开战。连接未齐会继续等待，此时离开不扣费。')+
    tip('P2P 对战由在线玩家判定，掉线时自动接管，AI 暂代 '+REJOIN_SECONDS+' 秒。联机结算按账号保存在中心服务器，人机结算留在本机。所有玩家都离线后无法恢复未完成的战局。')+
    tip('室内图每层都有 2 个弹药站、2 枚烟雾弹和 2 枚闪光弹。室外图全场有 4 个弹药站、两种手雷各 3 枚。投掷物随机布置，双方共享，每种限带 1 枚。小地图下方显示全场可捡数量。未用的道具在阵亡或离开时落地。')+
    tip('手持烟雾弹或闪光弹时，左键远投、右键近抛、双键中投。按住并移动鼠标调整方向，圆点标出预计反弹位置，圆环标出预计爆点。松开任一键投出，切换装备可取消。触屏可按住「投掷」或「近抛」拖动瞄准，也可同时按住两键。')+
    tip('两种道具碰墙或落地都会反弹，触点会短暂亮起。撞击声跟随表面材质和碰撞力度变化。闪光弹投出约 1.05 秒后生效，烟雾弹约 1.43 秒后展开。')+
    tip('脉冲弹在爆炸时判定伤害。光球飞行期间可以躲开。爆点 5 米内的敌人会受伤，实体掩体和重生保护可挡住伤害，护甲能吸收一部分。')+
    tip('子弹碰到地面、墙壁、斜坡或天花板时，撞点旁会闪过一小截金色光迹。只有直接命中才会造成伤害。')+
    tip('青色圆点为烟雾弹，烟幕持续 8 秒。黄色星形为闪光弹。近距离正面受闪时，全白 '+FULL_WHITE_SECONDS+' 秒，随后眩晕 '+DAZE_SECONDS+' 秒。准星随瞄准方向漂移并逐渐回正，耳鸣淡出，其他音效恢复。开启系统的「减少动态效果」可关闭晃动和重影。两种道具都影响自己、队友、对手和 AI，不扣生命或护甲。')+
    tip('绿色补给站位置固定，靠近按 F 补满主副武器弹药，冷却 10 秒。紫色菱形是随机武器，粉色六边形是随机配件，按 E 拾取，取走 20 秒后换位置刷新。配件装在当前主武器或副武器上，同款不重复消耗。')+
    tip('战斗中每隔 '+RECOVERY_MIN_DELAY+'–'+RECOVERY_MAX_DELAY+' 秒会在随机位置刷新补给。绿色十字补血包恢复 '+HEALTH_GAIN+' 点生命，蓝色盾牌补充 '+ARMOR_GAIN+' 点防御。靠近按 E 或点触屏按钮拾取，满值不消耗。')+
    tip('按 G 丢弃当前装备。替换武器时，同栏旧武器会连同弹药与配件落地，显示为金色圆点。触屏点对应按钮。复活时恢复保存的配装。')+
    tip('阵亡后在全地图随机选择安全位置复活，室内各楼层均有机会。开局仍在本队基地。复活后有 2 秒保护，开火会提前解除。更换配装后，下次复活时生效。')+
    tip('◆ 标记队友，▼ 标记对手，◇ 表示重生保护。')+
    tip('朝金色梯子前进可自动攀爬，松开停留，退后下爬，跳跃脱离。沿青色箭头走下坡道进入地下。白昼港的 B1 地道贯穿 03 控制塔下方。小地图上的虚线连接地道两端。')+
    tip('室内电梯 · 门前按 E 叫梯，进梯后按数字键选层。也能对准实体按钮点左键，触屏可直接点按。门口有人时会保持开启，请先走进轿厢。电梯范围内用 Shift + E 拾取装备，滚轮切换武器。')+
    tip('每队初始战力 '+TEAM_POINTS+'，损失的生命点会扣减全队战力。五档护甲的防御力逐级提升，移动和攀爬速度逐级降低。每次复活补满护甲。生命不高于 '+LOW_HP+' 点时，准星周围会持续出现红色警示。')+
    tip('同一条生命内连续击败对手可获得连杀加成。'+bonusSummary(game.rule())+'，之后保持满级，阵亡清零。')+
    tip('单发需逐次点击，自动可长按。按 V 或点触屏开火模式标签，可将自动武器切为单发。滚轮切换装备。')+
    tip('触屏可用左侧摇杆移动，滑动右侧转动视角。建议横屏游玩。')+btn('close','知道了','primary'),{close:returnTo},true)
}
export function lowFunds(cost,balance,startCheap){
  modal('funds','配装预算不足',
    tip('当前配装整场需要 '+gold(cost)+' 金币，余额 '+gold(balance)+'，还差 '+gold(cost-balance)+'。')+
    tip('经济配装包含 '+weapons[budgetGear.primary].name+'、'+weapons[budgetGear.secondary].name+' 和超轻甲。只用于这场对战，保留大厅的配装偏好。')+
    btn('budget','使用经济配装开局 · '+gold(MIN_KIT),'primary')+btn('change','改选装备','plain'),
    {budget:startCheap,change:()=>armory(false)})
}
let accountLedger=false,historyOnline=false,archive,archiveRequest=0
async function loadArchive(kind,render){
  const id=++archiveRequest,owner=cloud.user.id
  const history=kind==='career'
  const title=history?'联机战绩':'联机金币'
  const path=history?'history?view=summary':'transactions'
  const retry=()=>loadArchive(kind,render)
  modal(kind,title,tip('正在读取…'),{},history)
  await refreshAccount()
  if(id!==archiveRequest||lobby.dialog!==kind)return
  if(owner!==cloud.user?.id)return accountDialog()
  try{
    const page=await readArchive(path)
    if(id!==archiveRequest||lobby.dialog!==kind)return
    archive={...page,owner,path}
    render()
  }catch(e){
    if(id===archiveRequest&&lobby.dialog===kind)modal(kind,title,tip(esc(e.message))+btn('refresh','重试','plain'),{refresh:retry})
  }
}
async function openWallet(network=!!lobby.mode){
  $('toast').hidden=true
  if(centered&&network&&!cloud.user)return accountDialog(()=>openWallet(true))
  accountLedger=!!(centered&&network)
  refreshWallets()
  syncLobby()
  if(accountLedger)return loadArchive('wallet',showWallet)
  showWallet()
  checkRoomWallet()
}
function showWallet(){
  const ctx=game.shopContext(false)
  if(accountLedger){
    if(!cloud.user)return accountDialog()
    if(archive?.owner!==cloud.user.id||archive.revision!==cloud.user.revision)return openWallet(true)
    const actions={armory:()=>armory(false),refresh:()=>openWallet(true),more:async()=>{
      await moreRecords('entries','before',showWallet)
    }}
    const controls='<div class="account-state">'+syncLabel()+btn('refresh','刷新','account-link')+'</div>'
    const rejected=cloud.rejected?btn('resolve','核对未通过的结算','plain'):''
    actions.resolve=()=>modal('reconcile','结算未通过',
      tip(esc(cloud.error))+tip('选择按服务器余额继续，将停止重试这一笔被拒绝的本地结算。已入账的流水和余额不受影响。')+
      btn('confirm','按服务器余额继续','primary')+btn('close','返回流水','plain'),{
        close:showWallet,async confirm(){
          try{await acceptServerBalance();openWallet(true)}catch(e){toast(e.message)}
        }
      })
    const next=archive.before?btn('more','查看更早的收支','plain'):''
    const equip=lobby.mode?btn('armory','前往武器库','primary'):''
    return modal('wallet','联机金币',controls+rejected+walletPage({...cloud.wallet,entries:archive.entries},true,false,true)+next+equip,actions)
  }
  modal('wallet','金币账户',walletPage(ctx,lobby.mode,walletPending(lobby.mode))+btn('armory','前往武器库','primary'),{armory:()=>armory(false)})
}
async function moreRecords(field,cursor,render){
  const wallet=archive,key=wallet[cursor],dialog=lobby.dialog
  if(!key)return
  const list=document.querySelector('.cash-log'),scroll=list?.scrollTop
  try{
    const page=await readArchive(wallet.path+(wallet.path.includes('?')?'&':'?')+'before='+key)
    if(archive!==wallet||wallet[cursor]!==key||lobby.dialog!==dialog)return
    wallet[field]=wallet[field].concat(page[field])
    wallet[cursor]=page[cursor]
    render()
    if(list)document.querySelector('.cash-log').scrollTop=scroll
  }catch(e){toast(e.message)}
}
function currentGear(inMatch){
  const selected=(inMatch&&game.shopContext().selected)||validateGear(s)
  const mods=cleanMods(s.mods)
  for(const id of [selected.primary,selected.secondary])mods[id]=selected.mods?.[id]??[]
  return {...validateGear(selected),mods:cleanMods(mods)}
}
function scope(ctx){
  return [ctx.discount,ctx.between,ctx.balance,...ctx.owned].join('/')
}
function trackOffer(ctx,draw){
  if(!ctx.inMatch)return
  game.holdShop(true)
  offer={stamp:scope(ctx),draw}
  refreshOffer()
}
export function refreshOffer(){
  if(!offer)return
  const ctx=game.shopContext()
  if(scope(ctx)!==offer.stamp){
    offer.draw()
    return
  }
  const timer=$('shopTimer')
  const remaining=ctx.between?(ctx.breakSeconds>0?'换装剩余 '+clock(ctx.breakSeconds):'等待全员确认'):
    ctx.seconds?' · '+ctx.seconds+' 秒':''
  if(timer&&timer.textContent!==remaining)timer.textContent=remaining
}
function confirmGear(inMatch,next){
  const ctx=game.shopContext(inMatch)
  const {total}=quote(next,ctx.owned,ctx.discount)
  if(total>ctx.balance)return toast('金币不足，还差 '+gold(total))
  const apply=({error}={})=>{
    if(error){toast(error);offer?.draw();return}
    Object.assign(s,next)
    if(inMatch)changedPreference=true
    else save()
    syncLobby()
    if(inMatch){
      game.resume()
      toast((ctx.between?'已保存 · 下局':'下次复活')+(total?'扣除 '+gold(total)+' 金币':'免费沿用已购装备'))
    }else{closeDialog();toast('配装已保存 · 开场一次扣除 '+gold(total)+' 金币')}
  }
  if(inMatch)game.equip(next,total,apply)
  else apply()
}
function selectArmor(inMatch=false,editDraft=null){
  const source=editDraft?gear:currentGear(inMatch)
  let selected=armorFor(source.armorTier)
  const actions={
    close:editDraft||(inMatch?pauseMenu:closeDialog),
    equipArmor(){
      if(editDraft){source.armorTier=selected.tier;editDraft();return}
      confirmGear(inMatch,{...source,armorTier:selected.tier})
    }
  }
  const meter=(title,n,limit,suffix='')=>`<span class="suit-stat">${title}<b>${n}${suffix}</b><i style="--amount:${n/limit*100}%"></i></span>`
  const cards=armorTypes.map(a=>{
    actions['tier'+a.tier]=()=>{selected=a;paint()}
    const image=armorPreview(a.tier)
    return `<button class="suit-card" data-action="tier${a.tier}">
      <span class="suit-art"><small>0${a.tier}</small>${image?'<img alt="" src="'+image+'">':icon('shield')}<i>${icon('check')}</i></span>
      <strong>${a.name}</strong>
      <span class="armor-price"></span>
      ${meter('护甲值',a.capacity,armorTypes.at(-1).capacity)}
      ${meter('吸收率',a.absorb,100,'%')}
      ${meter('移速',a.speed,armorTypes[0].speed,'%')}
    </button>`
  }).join('')
  function paint(){
    const ctx=game.shopContext(inMatch)
    const next={...source,armorTier:selected.tier}
    document.querySelectorAll('.suit-card').forEach((b,i)=>{
      b.setAttribute('aria-pressed',String(b.dataset.action==='tier'+selected.tier))
      b.querySelector('.armor-price').innerHTML=priceLabel('armor'+armorTypes[i].tier,ctx)
    })
    $('armorBill').innerHTML=priceBar(next,ctx)
    const absorbed=absorbedDamage(40,selected.capacity,selected.tier)
    $('suitExample').innerHTML=`<b>${selected.name}</b><span>满甲承受 40 点伤害</span><strong>护甲 −${absorbed}</strong><strong>生命 −${40-absorbed}</strong>`
    $('suitSave').textContent=editDraft?'应用到配装':ctx.between?'确认更换 · 下局生效':inMatch?'确认更换 · 下次复活生效':'装备'+selected.name
    $('suitSave').disabled=!editDraft&&quote(next,ctx.owned,ctx.discount).total>ctx.balance
    if($('suitSave').disabled)$('suitSave').textContent='余额不足 · 请调整配装'
    trackOffer(ctx,paint)
  }
  modal('armor','选择护甲',
    '<div class="shop-scroll"><p>防御越高，移动和攀爬越慢。移速以标准甲为 100%，护甲耗尽后仍保留速度差异。</p>'+
    '<div class="suit-grid" role="group" aria-label="护甲类型">'+cards+'</div>'+
    '<div id="suitExample" aria-live="polite"></div></div><div class="checkout"><div id="armorBill"></div><button class="primary" id="suitSave" data-action="equipArmor"></button></div>',
    actions,true)
  paint()
}
export function armory(inMatch=false){
  // Edit a private draft for the entire collection. Only equipped kits enter a match.
  gear=currentGear(inMatch)
  menuTab=weapons[gear.primary].kind
  const a={
    close:inMatch?game.resume:closeDialog,
    armor(){selectArmor(inMatch,draw)},
    compare(){
      modal('damage','伤害总览',damageTable(gear)+btn('close','返回武器库','primary'),{close:draw},true)
    },
    primary(){menuTab=weapons[gear.primary].kind;draw()},
    secondary(){menuTab='pistol';draw()},
    economy(){
      gear={...budgetGear,mods:cleanMods(gear.mods)}
      for(const key of ['primary','secondary'])delete gear.mods[gear[key]]
      menuTab=weapons[gear.primary].kind;draw()
    },
    restore(){gear=currentGear(inMatch);menuTab=weapons[gear.primary].kind;draw()},
    equip(){confirmGear(inMatch,gear)}
  }
  function draw(){
    const ctx=game.shopContext(inMatch),bill=quote(gear,ctx.owned,ctx.discount)
    const price=id=>priceLabel(id,ctx)
    const small=menuTab==='pistol'
    const previous=document.querySelector('.collection .options')
    const shopScroll=previous?.closest('.shop-scroll')?.scrollTop??0
    const scroll=previous?.dataset.kind===menuTab?previous.scrollTop:0
    const slot=small?'secondary':'primary'
    const selected=weapons[gear[slot]]
    const kit=modsOf(gear,selected)
    const visual=preview(selected.kind,selected.id,kit)
    const quiet=kit.includes('quiet')
    const change=list=>{
      gear.mods=cleanMods({...gear.mods,[selected.id]:list})
      draw()
    }
    a.listen=()=>{
      if(s.muted||!s.volume)return toast('音效已关闭，请在大厅开启音效并调高音量')
      enableAudio()
      fx(selected.kind,1,quiet)
    }
    const controls=Object.entries(modules).map(([id,m])=>{
      const on=kit.includes(id)
      a[id]=()=>change(on?kit.filter(k=>k!==id):[...kit,id])
      return `<button class="mod ${id}" data-action="${id}" aria-pressed="${on}">
        ${icon(id)}<span>${m.name}<small>${m.description}</small></span>${price(id)}<i>${on?icon('check'):'+'}</i></button>`
    }).join('')
    const meter=Math.round(selected.lift*recoilScale(kit)*2200)
    const inspector=`<aside class="workbench">
      <div class="bench-summary"><b>${selected.name}</b><small>${kinds[selected.kind]}　/　${selected.mode==='auto'?'自动 · 可切单发':'手动单发'}</small></div>
      <div class="bench-view">${visual?'<img src="'+visual+'" alt="'+selected.name+' 装备预览">':''}</div>
      <div class="bench-stats">
        <div class="recoil-meter">后坐力<div><b style="width:${meter}%"></b></div>${meter}</div>
        <div class="reload-duration">换弹 <strong>${selected.load.toFixed(1)} 秒</strong></div>
      </div>
      ${coreControls(selected,kit,a,change,price)}
      <div class="bench-caption">辅助配件 <small>${kit.filter(id=>Object.hasOwn(modules,id)).length} / 3</small>${btn('listen',icon('volume')+(quiet?'试听消音':'试听枪声'))}</div>
      <div class="mod-grid">${controls}</div>
    </aside>`
    const categories=Object.keys(kinds).slice(0,6).map(k=>{
      a[k]=()=>{menuTab=k;draw()}
      return btn(k,kinds[k],k===menuTab?'selected':'')
    }).join('')
    const choices=Object.values(weapons).filter(w=>w.kind===menuTab).map(w=>{
      const active=gear[slot]===w.id
      a['id'+w.id]=()=>{gear[slot]=w.id;draw()}
      const activeKit=modsOf(gear,w)
      const image=preview(w.kind,w.id,activeKit)
      return btn('id'+w.id,`<span>${w.name}${price(w.id)}</span>${image?'<img alt="" src="'+image+'">':''}${active?icon('check'):''}<small>${modeName(w.mode)}　${w.clip} / ${w.reserve}　${damageLabel(w,activeKit)}</small>`,'choice'+(active?' selected':''))
    }).join('')
    const slotLabel=(title,w)=>`<small>${title}${damageLabel(w,modsOf(gear,w))}</small>${w.name}`
    modal('armory','武器库','<div class="shop-scroll"><div class="loadout">'+
      btn('primary',slotLabel('1　主武器',weapons[gear.primary]),!small?'selected':'')+
      btn('secondary',slotLabel('2　副武器',weapons[gear.secondary]),small?'selected':'')+
      '<div>'+slotLabel('3　近战',weapons.blade)+'</div><div>'+slotLabel('4　投掷物',weapons.orb)+'</div></div>'+
      '<div class="armory-main"><div class="collection"><div class="tabs">'+categories+'</div><div class="options" data-kind="'+menuTab+'">'+choices+'</div></div>'+inspector+'</div></div>'+
      '<div class="checkout">'+priceBar(gear,ctx,true)+'<div class="armory-actions">'+btn('compare','伤害总览','plain')+
      btn('armor',icon('shield')+armorFor(gear.armorTier).name+icon('right'),'plain suit-edit')+
      btn('equip',bill.total>ctx.balance?'金币不足':inMatch?(ctx.between?'下局使用':bill.total?'确认换装':'免费换装'):'保存配装','primary')+'</div></div>',a,true)
    document.querySelector('[data-action=equip]').disabled=bill.total>ctx.balance
    document.querySelector('.collection .options').scrollTop=scroll
    document.querySelector('.shop-scroll').scrollTop=shopScroll
    trackOffer(ctx,draw)
  }
  draw()
}
function openCareer(network=!!lobby.mode){
  $('toast').hidden=true
  historyOnline=centered&&network
  if(historyOnline&&!cloud.user)return accountDialog(()=>openCareer(true))
  if(historyOnline)return loadArchive('career',career)
  career()
}
function career(){
  if(historyOnline){
    if(!cloud.user)return accountDialog()
    if(archive?.owner!==cloud.user.id||archive.revision!==cloud.user.revision)return openCareer(true)
    const records=archive.results
    const {completed,won,kills,deaths}=archive.career
    const stats=[['完成对局',completed],['获胜',won],['击败',kills],['K / D',(kills/Math.max(1,deaths)).toFixed(2)]]
    const actions={refresh:()=>openCareer(true),more:()=>moreRecords('results','older',career)}
    const list=records.map((g,i)=>{
      actions['report'+i]=async()=>{
        const request=++archiveRequest
        try{
          const match=await readArchive('history?game='+g.id)
          if(lobby.dialog==='career'&&request===archiveRequest)report(match)
        }catch(e){toast(e.message)}
      }
      return btn('report'+i,'<span>'+getMap(g.mapId).name+' · '+(g.result?results[g.result]:'已结算小局')+
        '<small>'+esc(new Date(g.date).toLocaleString())+' · '+g.kills+' 击败 / '+g.deaths+' 阵亡</small></span>'+
        '<b>'+g.played+'/'+g.roundCount+' 局　›</b>','plain')
    }).join('')
    return modal('career','联机战绩','<div class="account-state">'+syncLabel()+btn('refresh','刷新','account-link')+'</div>'+
      '<div class="stats">'+stats.map(([key,n])=>'<div class="stat"><small>'+key+'</small><b>'+n+'</b></div>').join('')+'</div>'+
      (list?'<div class="result-archive">'+list+'</div>':tip('完成一小局后，这里会显示本账号的联机结算。'))+
      (archive.older?btn('more','查看更早的战绩','plain'):''),actions,true)
  }
  const logs=centered?s.history.filter(g=>!g.mode?.endsWith('局域网')):s.history
  const records=[...(centered?[]:lobbyWallet(true).results),...lobbyWallet(false).results]
    .filter(g=>g.rounds?.length).sort((a,b)=>b.rounds.at(-1).date-a.rounds.at(-1).date)
  const actions={}
  const localArchive=records.length?'<h3>本机结算记录</h3><div class="result-archive">'+records.map((g,i)=>{
    actions['report'+i]=()=>report(g)
    const date=new Date(g.rounds.at(-1).date).toLocaleString()
    return btn('report'+i,'<span>'+getMap(g.mapId).name+' · '+(g.mode==='p2p'?'P2P':'人机')+
      '<small>'+esc(date)+'</small></span><b>'+(g.total?results[g.total.result]+' · 整场':'仅小局')+
      '　'+g.rounds.length+'/'+g.roundCount+' 局　›</b>','plain')
  }).join('')+'</div>':''
  const sum=k=>logs.reduce((a,row)=>a+row[k],0)
  const summary=g=>g.roundCount>1?
    esc(g.wins)+' 胜 '+esc(g.losses)+' 负 '+esc(g.draws)+' 平':
    (g.damage==null?'旧版':'战力')+' '+esc(g.score)
  const earnings=g=>g.money?'<small class="career-gold">收入 +'+gold(g.money.earned)+' · 支出 −'+gold(g.money.spent)+
    (g.money.aid?' · 救济 +'+gold(g.money.aid):'')+'</small>':''
  const stats=[['完成对局',logs.length],['获胜',logs.filter(g=>g.result==='胜利').length],['击败',sum('kills')],['K / D',(sum('kills')/Math.max(1,sum('deaths'))).toFixed(2)]]
  modal('career','生涯战绩','<div class="stats">'+stats.map(([k,v])=>`<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('')+'</div>'+localArchive+'<h3>近期对局 · 本设备最近 50 场</h3>'+
    (logs.length?'<div class="list">'+logs.map(g=>`<div class="entry match-record"><b class="${g.result==='胜利'?'blue':g.result==='战败'?'red':''}">${esc(g.result)}</b><b>${summary(g)}</b><span>${esc(g.mode)}</span><span>${g.damage==null?'':esc(g.damage)+' 伤害 · '}${esc(g.kills)} 击败 / ${esc(g.deaths)} 阵亡${g.bestStreak==null?'':'<br>最高连杀 '+esc(g.bestStreak)+' · 额外扣分 '+esc(g.bonusPoints)}${earnings(g)}</span><span>${esc(g.date)}</span></div>`).join('')+'</div>':tip('完成一场对战后，这里会显示比分和个人表现。')),actions,true)
}
function report(record,active=record.total??record.rounds.at(-1)){
  const actions={close:career}
  const tab=(key,name,row)=>{
    actions[key]=()=>report(record,row)
    return btn(key,name,row===active?'selected':'')
  }
  const team=active.team
  const final=active===record.total
  const score=final?active.wins:active.score
  const tabs=record.rounds.map(r=>tab('result'+r.round,'第 '+r.round+' 局',r)).join('')+
    (record.total?tab('total','整场结算',record.total):'')
  const me=active.players[active.me]
  const heading=(final?'胜局':'剩余战力')+'　'+score[team]+' : '+score[1-team]+
    '　·　'+clock(final?active.elapsed:active.duration)
  modal('report',getMap(record.mapId).name+' · '+results[outcomeFor(score,team)],
    '<div class="row report-tabs">'+tabs+'</div><h3>'+heading+'</h3>'+
    '<p>个人伤害 '+me.damage+'　·　暴击击败 '+me.critical+'　·　最高连杀 '+me.bestStreak+'</p>'+
    moneyReport(active.money)+'<div class="boards">'+board({...active,bonusRule:record.bonusRule},me,true)+'</div>'+
    btn('close','返回生涯战绩','plain'),actions,true)
}
export function board(state,me,final=false){
  const stats=state.wins?state:state.roundCount>1?tally(state.rounds):null
  const payout=teamIncome(state.score)
  const label=p=>p.takeover?'AI 暂代 · '+p.takeover+' 秒':p.standIn?'AI 暂代':p.bot?'AI':p===me?'我':''
  return state.score.map((score,t)=>{
    const rows=state.players.filter(p=>p.team===t).sort((a,b)=>b.damage-a.damage||b.kills-a.kills||a.deaths-b.deaths)
    const status=final?(t===me.team?'我方':'对方')+(stats?' · '+stats.wins[t]+' 胜':' · 每人 +'+gold(payout[t])):
      (stats?stats.wins[t]+' 胜 · ':'')+'剩余战力 '+score+'<small class="team-gold">本局每人 +'+gold(payout[t])+'</small>'
    return `<div><div class="team ${t?'red':'blue'}">${t?'赤焰队':'蓝锋队'}<strong>${status}</strong></div>
      <table><thead><tr><th>队员</th><th>伤害</th><th>击败</th><th>阵亡</th><th>K / D</th><th>连杀加成</th></tr></thead>
      <tbody>${rows.map(p=>`<tr class="${p===me?'self':''}"><td>${esc(p.name)}<small class="${p.takeover?'stand-in':''}">${label(p)}</small>${p.streak>=STREAK_START?'<b class="hot-player">'+p.streak+' 连杀</b>':''}</td><td>${p.damage}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${(p.kills/Math.max(1,p.deaths)).toFixed(1)}</td><td class="bonus-total">${p.bonusPoints||'—'}</td></tr>`).join('')}</tbody></table></div>`
  }).join('')+'<p class="streak-rule">连杀加成　'+bonusSummary(state.bonusRule)+'</p>'
}
export function finish(state,me){
  if(lobby.dialog==='end')return
  resetStreaks()
  const stats=state.roundCount>1?tally(state.rounds):null
  const score=stats?.wins??state.score
  const [own,other]=[score[me.team],score[1-me.team]]
  const outcome=outcomeFor(score,me.team),result=results[outcome]
  const level=getMap(state.mapId)
  const totals=stats?{roundCount:state.roundCount,wins:own,losses:other,draws:stats.draws}:
    {roundCount:1,wins:Number(outcome==='win'),losses:Number(outcome==='loss'),draws:Number(outcome==='draw')}
  const money=totalMoney(game.shopContext())
  const connected=centered&&lobby.mode
  if(!connected)s.history.unshift({result,score:own+' : '+other,...totals,money,mode:level.name+' · '+(lobby.mode?'局域网':tiers[s.difficulty]),damage:me.damage,kills:me.kills,deaths:me.deaths,bestStreak:me.bestStreak,bonusPoints:me.bonusPoints,date:new Date().toLocaleDateString()})
  s.history.length=Math.min(50,s.history.length)
  changedPreference=false
  save()
  modal('end','对战'+result,resultSummary(state,me,outcome,result,level.name,art[level.id],clock(stats?.elapsed??ROUND_SECONDS-state.time),stats)+
    '<div class="result-details">'+moneyReport(money,!connected&&walletPending(lobby.mode),lobby.mode)+(connected?syncLabel():'')+roundRecord(state,me,stats,clock)+'<div class="boards">'+board(state,me,true)+'</div></div>'+
    '<div class="row result-actions">'+btn('home','返回大厅')+btn('again',(stats?'再来一场':'再来一局')+icon('right'),'primary')+'</div>',
    {home:game.leave,again(){game.leave();game.start(state)}},true,false)
  $('overlay').dataset.outcome=outcome
  resultCue(outcome)
}
export function pauseMenu(){
  const ctx=game.shopContext()
  const traffic=game.traffic?.()
  const size=n=>n<1e6?(n/1000).toFixed(1)+' KB':(n/1e6).toFixed(2)+' MB'
  modal('pause',lobby.mode?'对局菜单':'对局已暂停',
    '<div class="pause-wallet">金币余额 <span class="cash"><i class="coin"></i>'+gold(ctx.balance)+'</span></div>'+
    (lobby.mode?tip('房间 #'+lobby.room+'　·　'+game.transport()+'　·　退出对局会立即让出席位'):'')+
    (traffic?'<p id="peerBytes">本次直连数据　上传 '+size(traffic.up)+'　下载 '+size(traffic.down)+'</p>':'')+
    (centered&&lobby.mode?btn('friends','查看好友','plain'):'')+
    '<div class="stack">'+btn('resume',ctx.between?'返回换装确认':'继续对战','primary')+btn('armory','更改配装','plain')+btn('armor','更换护甲','plain')+
    btn('settings','游戏设置','plain')+btn('help','操作指南','plain')+btn('home','退出对局','plain')+'</div>',
    {close:game.resume,resume:game.resume,friends:()=>social.open('friends',true),armory:()=>armory(true),armor:()=>selectArmor(true),settings:()=>preferences(pauseMenu),help:()=>help(pauseMenu),home:game.leave})
}
export function initMenu(actions){
  game=actions
  initWaitingRoom({art,tiers,leave:game.leave,launch:game.launch})
  drawIcons();syncLobby();setupMusic();checkRoomWallet()
  if(centered)social=socialPanel({modal,login:accountDialog,art,pause:pauseMenu,cost:()=>gold(quote(s).total),
    create:()=>selectMode(true),join:({code,listing},friend)=>{
      lobby.mode=s.matchMode=1
      lobby.room=s.lastRoom=code
      // Joining another person's match must not make its code a future public listing.
      s.listed=false
      save();syncLobby();closeDialog()
      game.start(null,{target:{intent:'join',listing,friend}})
    }})
  initAccount(()=>{
    social?.account()
    if(!$('lobby').hidden){
      syncLobby()
      if(archive&&archive.owner!==cloud.user?.id)archive=null
    }
    for(const status of document.querySelectorAll('[data-sync]')){
      status.textContent=accountStatus()
      status.toggleAttribute('data-wait',!!(cloud.pending||cloud.error))
    }
  })
  $('mode').onclick=()=>selectMode()
  $('chooseMap').onclick=()=>mapPicker(s.mapId,id=>{s.mapId=id;save();syncLobby();closeDialog()},closeDialog)
  $('profile').onclick=()=>centered?accountDialog():profile()
  $('wallet').onclick=()=>openWallet()
  $('settings').onclick=()=>preferences()
  $('sound').onclick=()=>{if(!s.volume){s.volume=55;s.muted=false}else s.muted=!s.muted;save();syncLobby()}
  $('full').onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}
    catch{toast('浏览器未允许全屏，请使用浏览器全屏功能')}
  }
  document.onfullscreenchange=()=>$('full').querySelector('span').textContent=document.fullscreenElement?'退出全屏':'全屏显示'
  $('help').onclick=()=>help()
  $('equipped').onclick=()=>armory()
  $('armorQuick').onclick=()=>selectArmor()
  $('start').onclick=()=>game.start()
  document.querySelector('nav').onclick=e=>{
    const page=e.target.dataset.page
    if(page==='armory')armory()
    if(page==='armor')selectArmor()
    if(page==='career')openCareer()
    if(page==='home')selectMode()
  }
  $('overlay').onclick=e=>{
    const action=e.target.closest('button')?.dataset.action
    if(action==='close'||e.target===$('overlay'))back()
    else callbacks[action]?.()
  }
  document.addEventListener('click',e=>{if(e.target.closest('button:not([data-action="listen"]):not(#music)')){enableAudio();fx('click')}},true)
  $('lobby').removeAttribute('inert')
}
