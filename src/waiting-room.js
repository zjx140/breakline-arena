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

let countdown,shownTarget
function playFilm(){
  const film=$('battleFilm')
  if(!film.getAttribute('src'))film.src=film.dataset.src
  film.muted=true
  film.play().catch(()=>{if(film.paused)$('filmToggle').textContent='播放短片'})
}

export function hideLoading(){
  cancelAnimationFrame(countdown)
  shownTarget=null
  $('battleLoading').hidden=true
  $('battleFilm').pause()
}

export function showLoading({mapId,done,total,target,preparing,offline}){
  const panel=$('battleLoading')
  if(panel.hidden){
    const map=getMap(mapId)
    $('loadMap').textContent=map.name
    panel.style.setProperty('--load-art','url("'+art[map.id]+'")')
    panel.hidden=false
    // Leave the map visible while decoding, or if autoplay is unavailable.
    $('battleFilm').hidden=true
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)playFilm()
    else $('filmToggle').textContent='播放短片'
  }
  const bar=$('meshProgress')
  bar.max=total||1
  bar.value=offline?0:total?done:1
  const progress=Math.round(bar.value*100/bar.max)+'%'
  $('loadPercent').textContent=progress
  $('meshCount').textContent=offline?'等待网络恢复':total?done+' / '+total+' 对直连':'单人战局'
  bar.setAttribute('aria-valuetext',$('meshCount').textContent+' · '+progress)
  $('meshStatus').classList.toggle('connected',!offline&&done===total)
  if(target!=null&&target===shownTarget)return
  cancelAnimationFrame(countdown)
  shownTarget=target
  if(target==null){
    $('meshLabel').textContent=offline?'网络已断开':done<total?'正在建立直连':preparing?'正在准备地图':'正在同步开战时间'
    return
  }
  function tick(){
    const remaining=Math.ceil((target-performance.now())/1000)
    $('meshLabel').textContent=remaining>0?'全员就绪 · '+remaining+' 秒后开战':'全员就绪'
    if(remaining>0)countdown=requestAnimationFrame(tick)
  }
  tick()
}
export function initWaitingRoom(options){
  art=options.art
  tiers=options.tiers
  $('waitBrand').innerHTML=document.querySelector('#lobby .brand').innerHTML
  $('loadBrand').innerHTML=$('waitBrand').innerHTML
  const film=$('battleFilm')
  film.onplaying=()=>{film.hidden=false;$('filmToggle').textContent='暂停短片'}
  film.onpause=()=>{$('filmToggle').textContent='播放短片'}
  film.onerror=()=>{film.hidden=true;$('filmToggle').hidden=true}
  $('filmToggle').onclick=()=>film.paused?playFilm():film.pause()
  $('leaveLoading').onclick=options.leave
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

function team(name,slots){
  $('wait'+name+'Count').textContent=slots.filter(p=>p&&!p.held).length+' / '+slots.length
  $('wait'+name).innerHTML=slots.map((player,i)=>{
    const position='<span class="wait-number">0'+(i+1)+'</span>'
    if(!player)return '<li class="wait-empty">'+position+'<span>等待加入</span><b aria-hidden="true">＋</b></li>'
    const role=player.held?'<small class="wait-held">掉线保留</small>':
      player.host?'<small class="wait-host">'+icon('crown')+'房主</small>':
      '<span class="wait-online" aria-label="已入座">'+icon('check')+'</span>'
    return '<li'+(player.self?' class="wait-self"':'')+'>'+position+
      '<b class="wait-name" title="'+esc(player.name)+'">'+esc(player.name)+'</b>'+
      (player.self?'<small class="wait-you">我</small>':'')+role+'</li>'
  }).join('')
}

export function showWaitingRoom({code,seconds,mapId,difficulty,roundCount,seats,host,pending}){
  const panel=$('waitingRoom')
  if(panel.hidden){
    lastRoster=null
    const map=getMap(mapId)
    $('waitMap').textContent=map.name
    $('waitRules').textContent='5V5 团队死斗 · '+roundCount+' 局 · '+tiers[difficulty]+' AI'
    $('waitCode').textContent=code
    panel.style.setProperty('--wait-art','url("'+art[map.id]+'")')
    panel.hidden=false
    // Fetch once while assembling so even a short load can play immediately.
    const film=$('battleFilm')
    if(!film.getAttribute('src')&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      film.preload='auto'
      film.src=film.dataset.src
    }
  }
  $('waitTime').textContent=clock(seconds)
  $('waitProgress').style.transform='scaleX('+seconds*1000/ROOM_WAIT_MS+')'
  $('startRoom').hidden=!host
  $('waitForHost').hidden=host
  const starting=pending||seconds===0||seats.length===ROOM_SIZE
  $('waitTitle').textContent=starting?'正在确认名单':'等待玩家加入'
  $('waitTimeLabel').textContent=seconds?'入场倒计时':'入场已截止'
  $('startRoom').disabled=!!starting
  $('startRoom').querySelector('strong').textContent=starting?'准备载入':'立即开始'
  const roster=JSON.stringify(seats)
  if(roster===lastRoster)return
  lastRoster=roster
  const positions=Array.from({length:ROOM_SIZE},(_,i)=>seats.find(p=>p.id===i))
  team('Blue',positions.slice(0,ROOM_SIZE/2))
  team('Red',positions.slice(ROOM_SIZE/2))
  $('waitCount').textContent=seats.filter(p=>!p.held).length+' / '+ROOM_SIZE
}
