import {$,clock,esc} from './settings.js'
import {icon} from './icons.js'
import {armorFor} from './rules.js'
import {weapons,validateGear} from './gear.js'
import {INTERMISSION} from './rounds.js'

function label(id,value){
  const el=$(id)
  if(el.textContent!==value)el.textContent=value
}

// Preserve the focused buttons and only rebuild the roster on a change.
let lastList,signature
export function updateRoundPanel(state,me,selected,pending){
  const ids=state.readyIds
  const players=state.players.filter(p=>!p.bot)
  const done=players.filter(p=>ids.includes(p.id)).length
  const ready=ids.includes(me.id)
  const left=Math.max(0,Math.ceil(state.breakSeconds-1e-8))
  const panel=$('roundBreak')
  const list=$('roundRoster')
  const stamp=JSON.stringify(players.map(p=>[p.id,p.name,ids.includes(p.id)]))
  if(list!==lastList||stamp!==signature){
    lastList=list
    signature=stamp
    list.innerHTML=players.map(p=>{
      const yes=ids.includes(p.id)
      return '<li class="'+(p.team?'red':'blue')+(yes?' confirmed':'')+'">'+
        '<span title="'+esc(p.name)+'">'+esc(p.name)+'</span>'+(p.id===me.id?'<small>我</small>':'')+
        '<i role="img" aria-label="'+(yes?'已确认':'换装中')+'">'+icon(yes?'check':'timer')+'</i></li>'
    }).join('')
  }
  const kit=validateGear(selected??me)
  label('roundKit',weapons[kit.primary].name+' · '+weapons[kit.secondary].name+' · '+armorFor(kit.armorTier).name)
  label('roundReadyCount','已确认 '+done+' / '+players.length)
  label('roundClockLabel',left?'换装剩余':'换装计时结束')
  label('roundSeconds',clock(left))
  panel.classList.toggle('overtime',left===0)
  panel.style.setProperty('--remaining',state.breakSeconds/INTERMISSION)
  const button=$('roundReady')
  button.disabled=!!pending
  button.setAttribute('aria-pressed',String(ready))
  const text=pending?'正在同步':ready?'撤销确认':'确认换装完成'
  const span=button.querySelector('span')
  if(span.textContent!==text)span.textContent=text
  const waiting=players.length-done
  label('roundMessage',waiting===0?'全员已确认，即将开战':
    ready?'等待其余 '+waiting+' 人确认，重新换装会撤销确认':
    !left?'时间已到，仍需全员确认才能开战':
    players.length===1?'可沿用当前配装，确认后开始下一局':'可沿用当前配装，全员确认后开战')
}
