import {$,clock,esc,toast} from './settings.js'
import {getMap} from './maps.js'
import {icon} from './icons.js'
import {ROOM_SIZE,ROOM_WAIT_MS} from './rules.js'

let art,tiers,lastRoster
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

function team(name,slots){
  $('wait'+name+'Count').textContent=slots.filter(p=>p&&!p.held).length+' / '+slots.length
  $('wait'+name).innerHTML=slots.map((player,i)=>{
    const position='<span class="wait-number">0'+(i+1)+'</span>'
    if(!player)return '<li class="wait-empty">'+position+'<span>等待加入</span><b aria-hidden="true">＋</b></li>'
    const role=player.held?'<small class="wait-held">掉线保留</small>':
      player.host?'<small class="wait-host">'+icon('crown')+'房主</small>':
        '<span class="wait-online" aria-label="已连接">'+icon('check')+'</span>'
    return '<li'+(player.self?' class="wait-self"':'')+'>'+position+
      '<b class="wait-name" title="'+esc(player.name)+'">'+esc(player.name)+'</b>'+
      (player.self?'<small class="wait-you">我</small>':'')+role+'</li>'
  }).join('')
}

export function showWaitingRoom({code,seconds,mapId,difficulty,roundCount,seats,host}){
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
  const roster=JSON.stringify(seats)
  if(roster===lastRoster)return
  lastRoster=roster
  const positions=Array.from({length:ROOM_SIZE},(_,i)=>seats.find(p=>p.id===i))
  team('Blue',positions.slice(0,ROOM_SIZE/2))
  team('Red',positions.slice(ROOM_SIZE/2))
  $('waitCount').textContent=seats.filter(p=>!p.held).length+' / '+ROOM_SIZE
}
