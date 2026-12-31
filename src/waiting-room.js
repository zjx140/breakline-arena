import {$,clock,esc,toast} from './settings.js'
import {getMap} from './maps.js'
import {icon} from './icons.js'
import {ROOM_SIZE,ROOM_WAIT_MS} from './rules.js'

let art,tiers,lastRoster
export function joiningMeter(){
  return '<div class="connection-meter join-meter"><span>本机直连</span>'+
    '<progress id="joinProgress" aria-label="本机 P2P 连接进度"></progress>'+
    '<b id="joinCount" role="status">正在获取名单</b></div>'
}

function meter(bar,label,done,total,unit){
  bar.max=total
  bar.value=done
  const count=done+' / '+total+' '+unit+' · '+Math.round(done*100/total)+'%'
  if(label.textContent!==count)label.textContent=count
  bar.setAttribute('aria-valuetext',count)
}

export function showConnectionProgress({done,total,retrying}){
  if(!retrying&&$('joinHint'))$('joinHint').textContent='正在逐一确认直连，连接未齐时会自动重试。'
  if($('joinProgress')&&total)meter($('joinProgress'),$('joinCount'),done,total,'人')
}

function networkStatus(gate,expired){
  const complete=gate?.ready&&!gate.pending
  const checking=gate?.pending
  const pending=!gate?.ready
  $('meshStatus').classList.toggle('connected',!!complete)
  $('meshLabel').textContent=complete?(gate.total?'全员已直连':'等待队友加入'):
    gate?.final?'开局直连复核':pending?'正在建立直连':'正在确认名单'
  if(gate?.total)meter($('meshProgress'),$('meshCount'),gate.done,gate.total,'对')
  else{
    const bar=$('meshProgress')
    bar.max=1
    if(complete)bar.value=1
    else bar.removeAttribute('value')
    const label=complete?'单人就绪':'连接中'
    bar.setAttribute('aria-valuetext',label)
    $('meshCount').textContent=label
  }
  $('waitTimeLabel').textContent=expired?'入场已截止':gate?.final?'名单已确认':'入场倒计时'
  $('waitTitle').textContent=checking?(pending?'等待直连完成':'正在准备开局'):'等待玩家加入'
  $('startRoom').disabled=!complete
  $('startRoom').querySelector('strong').textContent=complete?'立即开始':pending?'连接中':'准备开局'
  $('waitForHost').textContent=complete?'房主可提前开始':'等待全员直连'
  $('waitNotice').textContent=gate?.ticket?'全员直连完成，正在同步开局。':checking&&pending?'正在自动重试，全员直连完成后自动开始。':
    complete?'满 10 人或倒计时结束自动开始，空位由 AI 补齐。':
    pending?'连接未齐时自动重试，全员连通后才能开局。':'正在核对房间名单，比赛尚未计时。'
}
export function initWaitingRoom(options){
  art=options.art
  tiers=options.tiers
  $('waitBrand').innerHTML=document.querySelector('#lobby .brand').innerHTML
  $('startRoom').onclick=()=>options.launch()
  $('leaveRoom').onclick=options.leave
  $('copyRoom').onclick=async()=>{
    const code=$('waitCode').textContent
    try{
      await navigator.clipboard.writeText(code)
      if(!$('waitingRoom').hidden)toast('已复制房间码 '+code)
    }catch{
      if($('waitingRoom').hidden)return
      const range=document.createRange()
      range.selectNodeContents($('waitCode'))
      const selection=window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      toast('房间码已选中，请手动复制')
    }
  }
}

function team(name,slots,required){
  $('wait'+name+'Count').textContent=slots.filter(p=>p&&!p.held).length+' / '+slots.length
  $('wait'+name).innerHTML=slots.map((player,i)=>{
    const position='<span class="wait-number">0'+(i+1)+'</span>'
    if(!player)return '<li class="wait-empty">'+position+'<span>等待加入</span><b aria-hidden="true">＋</b></li>'
    const role=player.held?'<small class="wait-held">掉线保留</small>':
      player.host?'<small class="wait-host">'+icon('crown')+'房主</small>':
      player.links<required?'<small class="wait-linking" aria-label="直连进度">'+player.links+' / '+required+'</small>':
        '<span class="wait-online" aria-label="已连接">'+icon('check')+'</span>'
    return '<li'+(player.self?' class="wait-self"':'')+'>'+position+
      '<b class="wait-name" title="'+esc(player.name)+'">'+esc(player.name)+'</b>'+
      (player.self?'<small class="wait-you">我</small>':'')+role+'</li>'
  }).join('')
}

export function showWaitingRoom({code,seconds,mapId,difficulty,roundCount,seats,host,gate}){
  const panel=$('waitingRoom')
  if(panel.hidden){
    lastRoster=null
    const map=getMap(mapId)
    $('waitMap').textContent=map.name
    $('waitRules').textContent='5V5 团队死斗 · '+roundCount+' 局 · '+tiers[difficulty]+' AI'
    $('waitCode').textContent=code
    panel.style.setProperty('--wait-art','url("'+art[map.id]+'")')
    panel.hidden=false
  }
  $('waitTime').textContent=clock(seconds)
  $('waitProgress').style.transform='scaleX('+seconds*1000/ROOM_WAIT_MS+')'
  $('startRoom').hidden=!host
  $('waitForHost').hidden=host
  const roster=JSON.stringify([seats,gate,seconds===0])
  if(roster===lastRoster)return
  lastRoster=roster
  networkStatus(gate,seconds===0)
  const positions=Array.from({length:ROOM_SIZE},(_,i)=>seats.find(p=>p.id===i))
  const required=gate?gate.ids.length-1:0
  team('Blue',positions.slice(0,ROOM_SIZE/2),required)
  team('Red',positions.slice(ROOM_SIZE/2),required)
  $('waitCount').textContent=seats.filter(p=>!p.held).length+' / '+ROOM_SIZE
}
