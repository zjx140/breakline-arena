import {STREAK_START,STREAK_CAP,streakBonus} from './rules.js'
import {$} from './settings.js'

// Notifications use wall time, independent of the local simulation and the
// respawn overlay. Online players still see announcements while in menus.
const pending=[]
let timer,started=0,active=false

export function resetStreaks(){
  clearTimeout(timer)
  pending.length=0
  active=false
  $('streakLayer').replaceChildren()
  $('streakMeter').hidden=true
}

export function announceStreak(event,me){
  const side=event.team!==me.team?'enemy':event.id===me.id&&event.name===me.name?'self':'ally'
  pending.push({...event,side})
  if(!active)showNext()
  else if(pending.length===1)expireSoon()
}
function expireSoon(){
  clearTimeout(timer)
  const duration=pending.length?1050:2650
  timer=setTimeout(showNext,Math.max(0,duration-(performance.now()-started)))
}

function showNext(){
  const layer=$('streakLayer')
  if(!pending.length){
    active=false
    layer.replaceChildren()
    return
  }
  active=true
  const {name,side,streak,bonus}=pending.shift()
  const cap=streak===STREAK_CAP
  const tag=side==='enemy'?'敌方警报':side==='ally'?'我方捷报':'你已达成'
  const team=side==='enemy'?'我方':'敌方'
  const award=bonus?team+'战力额外 −'+bonus:team+'战力已耗尽'
  const banner=document.createElement('div')
  banner.className='streak-banner'+(cap?' at-cap':'')
  banner.dataset.side=side
  banner.dataset.streak=String(streak)
  banner.innerHTML=`<div class="streak-plate">
    <div class="streak-rank"><b>${streak}</b><strong>连杀</strong></div>
    <div class="streak-copy"><div><span>${tag}</span><bdi></bdi></div>
      <div class="streak-cost">${award}${cap?'<em>已封顶</em>':''}</div>
    </div>
  </div>`
  // The name is player-supplied, including over the network.
  banner.querySelector('bdi').textContent=name
  layer.replaceChildren(banner)
  started=performance.now()
  expireSoon()
}

export function showStreakMeter(p,rule){
  const meter=$('streakMeter')
  meter.hidden=p.hp<=0||p.streak<STREAK_START
  if(meter.hidden)return
  const next=streakBonus(p.streak+1,rule)
  const text=p.streak+' 连杀　'+(p.streak===STREAK_CAP?'已封顶':'下次击败')+' −'+next+' 战力'
  if(meter.textContent!==text)meter.textContent=text
}
