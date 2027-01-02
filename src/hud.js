import {$,esc,clock,fx} from './settings.js'
import {gearList,weapons,equipment,current,modsOf,modules,modeOf,modeName,coreOf,cores,damageText,hasSlot,EMPTY_SLOT} from './gear.js'
import {inSmoke,SMOKE_SECONDS,FULL_WHITE_SECONDS,DAZE_SECONDS,throwModes} from './utility.js'
import {nearby,needsAmmo,slotOf,modIssue,recoveryAmount} from './supplies.js'
import {recoveryMark} from './recovery-mark.js'
import {Reticle} from './reticle.js'
import {board, lobby} from './menu.js'
import {regions,MAX_HP,armorFor,LOW_HP,TEAM_POINTS} from './rules.js'
import {resetAlert,triggerAlert,updateAlert} from './alert.js'
import {getMap} from './maps.js'
import {FLOOR,liftAccess,liftName,liftStatus,displayFloor,doorBlocked} from './lifts.js'
import {STEP} from './match.js'
import {tunnelAt,overlaps} from './terrain.js'
import {resetStreaks,announceStreak,showStreakMeter} from './streak.js'

let feed,killer,notice,impact,step,html,reticle,inventoryTime,prompt
const set=(key,str)=>{const e=$(key);if(e.textContent!==String(str))e.textContent=str}
export function inventoryNotice(message){
  set('inventoryNotice',message)
  inventoryTime=1.65
  fx('click')
}
// Use the displayed instance if another snapshot arrives between painting
// a pickup prompt and the key/touch event. The host still validates reach.
export function shownTarget(action,p){
  if(prompt?.life===p.life&&prompt.version===p.inventoryVersion)return prompt[action]
}
let lastLift='',previousDoors=[]
function updateLifts(state,p,level,touch){
  const access=liftAccess(level,state.lifts,p)
  set('takeKey',access?'Shift+E':'E')
  $('liftPanel').hidden=!access||state.finished||!!state.intermission
  if(!access||state.finished||state.intermission){lastLift='';return}
  const {id,car,inside,floor}=access
  $('liftPanel').classList.toggle('in-car',inside)
  const queued=n=>car.queue.includes(n)||car.phase==='moving'&&car.to===n
  const at=Math.round(car.y/FLOOR)
  const status=liftStatus(car)
  const title=liftName(id)+' 梯　'+(at+1)+'F'
  set('liftName',title)
  const blocked=car.phase==='open'&&car.at===floor&&doorBlocked(level.shafts[id],car,state.players)
  set('liftText',blocked?'请避开门口':car.phase==='moving'?status+' → '+(car.to+1)+'F':
    inside&&car.phase!=='closing'?(touch?'点击选层':'按数字键选层'):
    car.at!==floor?(queued(floor)?'请稍候':'待梯'):car.phase==='idle'?'可呼叫':status)
  const key=[id,inside,floor,car.phase,car.to,...car.queue].join('/')
  if(key!==lastLift){
    const button=(i,label)=>'<button type="button" data-lift="'+id+'" data-floor="'+i+'" class="'+
      (queued(i)?'queued':i===car.at&&car.phase!=='moving'?'current':'')+'" aria-label="'+
      (inside?'前往'+(i+1)+'楼':liftName(id)+'梯呼叫')+'">'+label+'</button>'
    const call=queued(floor)?'已呼叫':car.at===floor&&car.phase==='open'?'保持开门':'呼叫电梯'
    $('liftKeys').innerHTML=inside?level.floors.map((_,i)=>button(i,(i+1)+'F')).join(''):
      button(floor,(touch?'':'<kbd>E</kbd>')+call)
    lastLift=key
  }
  return access
}
function updateSupplies(state,p,level,dt){
  const station=nearby(p,state.stations,level)
  const item=nearby(p,state.loot,level)
  prompt={life:p.life,version:p.inventoryVersion,take:item?.id,refill:station?.id}
  inventoryTime=Math.max(0,inventoryTime-dt)
  $('dropAction').hidden=p.hp<=0||p.slot===EMPTY_SLOT
  $('supplyPanel').hidden=p.hp<=0||state.finished||(!station&&!item&&!inventoryTime)
  $('inventoryNotice').hidden=!inventoryTime
  $('refillAction').hidden=!station
  $('lootAction').hidden=!item
  if(station){
    set('refillDetail',p.refillDelay>0?'冷却 '+Math.ceil(p.refillDelay)+' 秒':
      !p.primary&&!p.secondary?'需要主武器或副武器':needsAmmo(p)?'补满主副武器':'弹药已满')
  }
  if(item){
    const button=$('lootAction'),mark=recoveryMark(item.source)
    button.classList.toggle('dropped',item.source==='drop')
    button.classList.toggle('module',item.source==='mod')
    const utility=equipment[item.weapon]?.limited?item.weapon:'',recovery=mark?item.source:''
    if(button.dataset.utility!==utility)button.dataset.utility=utility
    if(button.dataset.recovery!==recovery)button.dataset.recovery=recovery
    if(mark){
      const gain=recoveryAmount(p,item)
      set('lootName',(gain?'使用 ':'')+mark.name)
      set('lootDetail',mark.stat+(gain?' +'+gain:'已满'))
      return
    }
    if(item.source==='mod'){
      const mod=modules[item.mod],issue=modIssue(p,item.mod)
      set('lootName',(issue?'':'装配 ')+mod.name)
      set('lootDetail',issue||current(p).name+' · '+mod.description)
      return
    }
    const w=equipment[item.weapon],slot=slotOf(w)
    const verb=hasSlot(p,slot)?(slot>=2?'已携带':'替换'):'拾取'
    if(w.limited){
      set('lootName',verb+' '+w.name)
      set('lootDetail',hasSlot(p,slot)?'每人限带 1 枚':(w.id==='smoke'?'烟幕 '+SMOKE_SECONDS+' 秒':'闪光与眩晕')+' · 不刷新')
      return
    }
    const count=item.mods.filter(id=>Object.hasOwn(modules,id)).length
    const core=coreOf(item.mods)
    set('lootName',verb+' '+w.name)
    set('lootDetail',(w.mode?item.ammo+' / '+item.reserve+'　':'')+'伤害 '+damageText(w,item.mods)+
      (count?'　'+count+' 配件':'')+(core==='standard'?'':'　'+cores[core].name))
  }
}
function updateVision(state,p,vision){
  const blind=vision.time>0
  const fog=p.hp>0&&inSmoke(state.clouds,p.x,p.y+1.58,p.z)
  const veil=$('flashVeil'),status=$('visionStatus')
  veil.hidden=!blind
  if(blind)veil.style.opacity=vision.opacity
  status.hidden=!blind&&!fog
  if(!status.hidden){
    status.classList.toggle('blind',blind)
    if(blind){
      const white=vision.time>DAZE_SECONDS+1e-9
      const left=white?vision.time-DAZE_SECONDS:vision.time
      status.style.setProperty('--left',left/(white?FULL_WHITE_SECONDS:DAZE_SECONDS))
      set('visionStatus',(white?'闪光致盲':'眩晕中')+'　'+(Math.ceil(left*10-1e-8)/10).toFixed(1)+' 秒')
    }else set('visionStatus','烟幕中')
  }
  let smoke=0,flash=0
  for(const item of state.loot){
    if(item.weapon==='smoke')smoke++
    if(item.weapon==='flash')flash++
  }
  set('smokeCount',smoke);set('flashCount',flash)
}
export function resetHud(){
  lastLift='';previousDoors=[]
  $('liftPanel').hidden=true
  prompt=null
  feed=[];killer='';notice=0;impact=0;step=0;html=''
  inventoryTime=0
  $('supplyPanel').hidden=true
  $('visionStatus').hidden=$('flashVeil').hidden=true
  $('throwGuide').hidden=true
  reticle??=new Reticle($('target'),$('zoom'))
  reticle.reset()
  resetAlert()
  resetStreaks()
  $('impact').hidden=true
  $('feed').innerHTML=''
  $('notice').textContent=''
  $('respawn').hidden=true
  $('respawnShop').hidden=true
  $('scores').hidden=true
}
export function onEvent(event,state,me,view){
  if(event.type==='streak'){
    announceStreak(event,me)
    return
  }
  const from=state.players[event.id]
  const same=(event.seat===undefined||event.seat===from.seat)&&(event.life===undefined||event.life===from.life)
  const mine=event.id===me.id&&same
  if(event.type==='throw'){
    if(mine){inventoryNotice('已投出 '+equipment[event.weapon].name+(event.mode?' · '+throwModes[event.mode].label:''));fx('toss')}
    return
  }
  if(event.type==='effect'){
    // Sustained smoke audio follows the cloud in the room state.
    if(event.weapon==='flash')fx('flash',1/(1+.11*Math.hypot(event.x-me.x,event.z-me.z,event.y-me.y)))
    return
  }
  if(event.type==='load'&&mine)fx('load')
  if(event.type==='shot'){
    view.shot(from,event,mine,state.frame?event.tick*STEP:undefined,!same)
    const x=event.origin?.[0]??from.x,z=event.origin?.[2]??from.z
    fx(weapons[event.weapon].kind,mine?1:.38/(1+Math.hypot(x-me.x,z-me.z)*.16),event.quiet)
  }
  if(event.type!=='hit')return
  const to=state.players[event.to]
  if(mine){
    reticle.confirm(me,event.kill)
    impact=.9
    const part=regions[event.part]?.label||'命中'
    $('impact').innerHTML='<strong>'+part+'</strong>　−'+event.amount+' 生命'+
      (event.absorbed?'　<span>−'+event.absorbed+' 护甲</span>':'')
    fx(event.kill?'kill':'hit')
    if(event.kill){
      notice=1.65
      set('notice',(event.critical?'暴击  ':'')+'击败 '+to.name)
    }
  }else if(to.id===me.id&&(event.toSeat===undefined||event.toSeat===me.seat)&&(event.toLife===undefined||event.toLife===me.life)){
    // Match.tick is a method in solo play. Only network snapshots expose
    // a numeric tick for the delayed hit currently being presented.
    const elapsed=state.frame&&Number.isFinite(event.tick)?Math.max(0,(state.tick-event.tick)*STEP):0
    triggerAlert(event,me,same?from:null,elapsed)
    fx('hurt')
    if(event.kill){
      killer=(event.fromName??from.name)+'　/　'+weapons[event.weapon].name
      if(same&&!me.fall?.killer)view.rememberKiller?.(me,from)
    }
  }
  if(event.kill){
    const line=document.createElement('div')
    if(mine||to.id===me.id)line.className='mine'
    const label=(p,name)=>'<span class="'+(p.team?'red':'blue')+'">'+esc(name??p.name)+'</span>'
    line.innerHTML=label(from,event.fromName)+'<small>'+weapons[event.weapon].name+(event.critical?' ✧':'')+'</small>'+label(to,event.toName)+
      (event.bonus?'<b class="feed-bonus">'+event.streak+' 连杀 −'+event.bonus+'</b>':'')
    $('feed').prepend(line);feed.push({line,ttl:4.2})
    if(feed.length>5)feed.shift().line.remove()
  }
}
export function hud(state,p,dt,tab,age,touch,vision,throwMode=null){
  const w=current(p)
  const mods=modsOf(p,w)
  for(const f of feed)f.ttl-=dt
  while(feed[0]?.ttl<=0)feed.shift().line.remove()
  updateAlert(p,dt,vision.heading)
  updateVision(state,p,vision)
  showStreakMeter(p,state.bonusRule)
  $('impact').hidden=(impact-=dt)<=0||p.hp<=0
  $('impact').style.opacity=Math.min(1,Math.max(0,impact*5))
  $('notice').hidden=(notice-=dt)<0||p.hp<=0
  reticle.update(p,dt,!$('zoom').hidden,vision)
  set('blue',state.score[0]);set('red',state.score[1]);set('time',clock(state.time))
  for(const [i,id] of ['blue','red'].entries())$(id).style.setProperty('--fraction',state.score[i]/TEAM_POINTS)
  set('hp',p.hp);set('ammo',p.slot===EMPTY_SLOT?'—':p.slot===2?'∞':p.ammo[p.slot])
  set('reserve',p.slot>=2?'':' / '+p.reserve[p.slot]);set('weapon',w.name)
  const guide=$('throwGuide')
  guide.hidden=!w.limited||p.hp<=0||!!vision.time||tab
  if(!guide.hidden){
    const chosen=throwModes[throwMode]
    guide.style.setProperty('--throw-tone',w.color)
    set('throwLabel',chosen?chosen.label:w.name)
    $('throwBars').hidden=!chosen
    if(chosen)$('throwBars').dataset.power=chosen.bars
    set('throwHint',chosen?'约 '+vision.throwRange.toFixed(1)+' 米 · 松开投掷':touch?'长按调整方向 · 双键中投':'左键远投 · 右键近抛 · 双键中投')
  }
  set('itemDamage',w.limited?'按住预览 · 松开投掷':'伤害 '+damageText(w,mods))
  set('fire',w.limited?'投掷':'射击')
  set('aim',w.limited?'近抛':'瞄准')
  $('itemDamage').hidden=p.slot===EMPTY_SLOT
  $('itemDamage').className=coreOf(mods)
  $('gearLine').hidden=!w.mode
  const switchable=w.mode==='auto'
  const mode=modeName(modeOf(w,p.single))
  set('fireMode',mode+(switchable?(touch?' ⇄':' [V]'):''))
  $('fireMode').disabled=!switchable
  set('modList',mods.map(id=>modules[id]?.short??cores[id].name).join(' · '))
  $('ammo').style.color=p.slot<2&&p.ammo[p.slot]<=w.clip*.22?'#ff9566':'white'
  $('healthLine').style.color=p.hp<=LOW_HP?'#ff7456':'#ffffff'
  $('bar').style.width=p.hp/MAX_HP*100+'%'
  const suit=armorFor(p.armorTier)
  set('armorName',suit.name)
  set('armorPace','移速 '+suit.speed+'%')
  set('armor',p.armor)
  $('armorLine').classList.toggle('empty',p.armor===0)
  $('armorBar').style.width=p.armor/suit.capacity*100+'%'
  set('info',p.hp<=0?'':p.reload>0?'换弹中  '+(Math.ceil(p.reload*10-1e-9)/10).toFixed(1)+' 秒':p.shield>0?'重生保护  '+p.shield.toFixed(1)+' s':
    p.slot===EMPTY_SLOT?'空手 · 靠近地面装备拾取':
    p.slot<2&&!p.reserve[p.slot]&&!p.ammo[p.slot]?'弹药耗尽 · 前往绿色补给站':'')
  const level=vision.level??getMap(state.mapId)
  updateSupplies(state,p,level,dt)
  const lift=updateLifts(state,p,level,touch)
  if(state.lifts)for(const [i,c] of state.lifts.entries()){
    if(previousDoors[i]==='moving'&&c.phase==='opening'){
      const s=level.shafts[i]
      const gain=1-Math.hypot(p.x-s.x,p.z-s.z,p.y-c.y)/14
      if(gain>0&&Math.abs(p.y-c.y)<2&&p.hp>0)fx('arrival',gain)
    }
    previousDoors[i]=c.phase
  }
  set('location',level.name+' · '+(p.team?'赤焰队':'蓝锋队')+(lobby.mode?' #'+lobby.room:''))
  let route=''
  if(p.hp>0){
    const rise=p.grounded&&p.y>0&&level.ascents.find(a=>p.y>=a.bottom&&p.y<=a.bottom+a.h&&overlaps(a,p.x,p.z))
    if(level.floors){
      const n=displayFloor(level,p,lift)
      route=(n+1)+'F · '+(rise?'楼梯间':level.floors[n])
    }else if(p.climbing)route='攀爬中　'+Math.round(p.y/level.ladders[p.climbing-1].h*100)+'%'
    else if(p.y<-.23&&tunnelAt(level,p.x,p.z))route='地下通道'
    else if(rise)route=rise.steps?'阶梯':'斜坡'
    else if(level.ascents.length&&p.grounded&&level.boxes.some(b=>b.kind==='walk'&&p.y>=b.h&&overlaps(b,p.x,p.z)))route='高架桥'
    else if(p.y>2.5&&p.grounded)route='高处平台'
    else if(level.ladders.some(l=>{
      const x=p.x-l.x,z=p.z-l.z
      return x*l.dx+z*l.dz>0&&Math.hypot(x,z)<3.4&&p.y<l.h
    }))route='朝梯子前进 · 自动攀爬'
  }
  $('routeHint').hidden=!route
  $('routeHint').classList.toggle('sublevel',p.y<-.23)
  set('routeHint',route)
  $('respawn').hidden=p.hp>0
  $('respawnShop').hidden=p.hp>0||!touch||state.finished
  if(p.hp<=0){
    const cause=p.fall?.killer
    const label=cause?cause.name+'　/　'+weapons[cause.weapon].name:killer
    const content=(label?'被 '+esc(label)+' 击败':'已阵亡')+'<strong>'+Math.max(1,Math.ceil(p.spawnIn-1e-9))+' 秒后复活</strong>'+(touch?'':'按 B 换装 · 新购 8 折')
    if($('respawn').innerHTML!==content)$('respawn').innerHTML=content
  }else killer=''
  const slots=gearList(p).map((k,i)=>{
    const full=hasSlot(p,i)
    if(i>=4){
      const u=equipment[k]
      return '<div class="utility '+(!full?'vacant':i===p.slot?'active':'')+'" style="--tone:'+u.color+'">'+u.name+'　'+(i+1)+'</div>'
    }
    return '<div class="'+(!full?'vacant':i===p.slot?'active':'')+'">'+(full?weapons[k].name:'空位')+'　'+(i+1)+'</div>'
  }).join('')+(p.slot!==EMPTY_SLOT?'<small>G　丢弃当前装备</small>':'')
  if(html!==slots){$('slots').innerHTML=slots;html=slots}
  $('hint').hidden=age>8||p.hp===0||!$('supplyPanel').hidden||!!lift
  set('hint',age<3?(touch?'靠近物品点按拾取，切换后可投掷':'F 补弹　 E 拾取　 G 丢弃　 5 烟雾弹　 6 闪光弹'):
    age>5.5?(level.floors?touch?'靠近电梯点按呼叫，进梯后点楼层':'电梯门前按 E 呼叫，进梯后按数字选层':'金色梯子可攀爬　青色入口通往地下'):touch?'左侧移动　右侧转向':'WASD 移动　 R 换弹　 Tab 战绩　 Esc 菜单')
  $('scores').hidden=!tab
  if(tab)$('board').innerHTML=board(state,p)
  if(p.moving&&p.hp>0&&p.grounded&&(step-=dt)<=0){fx('step',.45);step=.36}
}
