import {icon} from './icons.js'
import {outcomeFor,tally} from './rounds.js'
import {teamIncome} from './economy.js'
import {gold} from './economy-ui.js'

const captions={win:'VICTORY',loss:'DEFEAT',draw:'DRAW'}
const short={win:'胜',loss:'负',draw:'平'}
export const results={win:'胜利',loss:'战败',draw:'平局'}

function breakdown({wins,draws},team){
  return wins[team]+' 胜 '+wins[1-team]+' 负 '+draws+' 平'
}

function roundChips(state,team){
  return state.rounds.map(({score},i)=>{
    const result=outcomeFor(score,team)
    return '<span class="round-chip '+result+'"><i>'+(i+1)+'</i>'+short[result]+'</span>'
  }).join('')
}

export function roundRecord(state,me,stats,clock){
  if(state.roundCount<=1||!stats)return ''
  const rows=state.rounds.map(({score,duration},i)=>{
    const outcome=outcomeFor(score,me.team)
    return '<tr><td>第 '+(i+1)+' 局</td><td>'+score[me.team]+'</td><td>'+score[1-me.team]+
      '</td><td>'+clock(duration)+'</td><td class="gain">+'+gold(teamIncome(score)[me.team])+'</td><td class="'+outcome+'">'+results[outcome]+'</td></tr>'
  }).join('')
  return '<details class="round-record"><summary><strong>我方 '+breakdown(stats,me.team)+'</strong>'+
    '<span class="round-chips">'+roundChips(state,me.team)+'</span><small>各局详情</small></summary>'+
    '<table><thead><tr><th>局次</th><th>我方战力</th><th>对方战力</th><th>用时</th><th>每人收入</th><th>结果</th></tr></thead><tbody>'+rows+'</tbody></table></details>'
}

export function roundBreak(state,me,outcome,money=''){
  const stats=tally(state.rounds)
  const side=t=>'<div class="round-side '+(t?'red':'blue')+'"><span>'+(t?'赤焰队':'蓝锋队')+
    (me.team===t?' · 我方':'')+'</span><b>'+stats.wins[t]+'</b><small>胜局</small></div>'
  return '<div class="round-card"><div class="round-heading">第 '+state.round+' / '+state.roundCount+' 局</div>'+
    '<button type="button" id="roundMenu" aria-label="对局菜单">'+icon('settings')+'</button>'+
    '<div class="round-teams">'+side(0)+'<div><strong>本局'+results[outcome]+'</strong>'+
    '<p>剩余战力　'+state.score[0]+' : '+state.score[1]+'</p></div>'+side(1)+'</div>'+
    '<div class="round-progress"><b>我方 '+breakdown(stats,me.team)+'</b><span class="round-chips">'+roundChips(state,me.team)+'</span></div>'+
    money+'<div class="round-kit"><div><small>第 '+(state.round+1)+' 局配装</small><strong id="roundKit"></strong></div>'+
    '<button type="button" id="roundGear" aria-keyshortcuts="b">'+icon('gear')+'更换装备<kbd>B</kbd></button></div>'+
    '<div class="round-readiness"><div class="round-ready-line"><b id="roundReadyCount"></b>'+
    '<span>'+icon('timer')+'<span id="roundClockLabel">换装剩余</span> <b id="roundSeconds" role="timer"></b></span></div>'+
    '<ul id="roundRoster" aria-label="在线玩家确认状态"></ul></div>'+
    '<div class="round-actions"><p id="roundMessage" role="status"></p>'+
    '<button type="button" id="roundReady" aria-pressed="false">'+icon('check')+'<span>确认换装完成</span></button></div></div>'
}

// The mark is assembled from facets so the two halves of the defeated
// shield and the wings on the victory crest can move independently.
function emblem(outcome){
  const wings={
    win:'M-34 -18H-122L-109 -5H-37ZM-35 0H-100L-88 11H-32ZM-28 16H-78L-63 26H-18Z',
    loss:'M-35 -15H-111L-98 -3H-39ZM-35 3H-86L-75 13H-30Z',
    draw:'M-37 -10H-111L-102 -2H-37ZM-37 4H-92L-83 12H-37Z'
  }
  const core=outcome==='loss'?
    `<g class="split-left"><path d="M-30 -23L1 -33L-11 -5H-1L-12 27L-27 15Z"/>
      <path d="M-23 -18L-10 -23L-19 -1L-10 0L-15 14L-21 10Z" fill="#501c2d"/></g>
    <g class="split-right"><path d="M9 -30L30 -23L27 15L-5 36L9 -11H0Z"/>
      <path d="M14 -22L23 -18L21 11L6 21L17 -16H11Z" fill="#421524"/></g>`:
    `<path d="M0 -35L32 -24L28 12L0 35L-28 12L-32 -24Z"/>
     <path d="M0 -28L25 -19L22 9L0 27L-22 9L-25 -19Z" fill="#142238"/>
     <path d="M0 -25L22 -17L19 7L0 23Z" fill="currentColor" opacity=".22"/>
     <path d="${outcome==='win'?'M0 -20 5 -8 18 -7 8 2 11 15 0 8 -11 15 -8 2 -18 -7 -5 -8Z':'M-14 -10H14V-4H-14ZM-14 2H14V8H-14Z'}"/>`
  return `<svg class="result-emblem" viewBox="-132 -39 264 78" aria-hidden="true">
    <defs><linearGradient id="result-metal" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="var(--shine)"/><stop offset=".45" stop-color="currentColor"/>
      <stop offset="1" stop-color="var(--shade)"/>
    </linearGradient></defs>
    <g fill="url(#result-metal)">
      <path class="wing" d="${wings[outcome]}"/>
      <g transform="scale(-1 1)"><path class="wing" d="${wings[outcome]}"/></g>
      <g class="result-core">${core}</g>
    </g>
  </svg>`
}

function fragments(outcome){
  if(outcome==='draw')return ''
  const pieces=Array.from({length:32},(_,i)=>{
    const sign=i%2?1:-1
    const dx=sign*(60+(i*71)%408)
    const dy=outcome==='win'?-112+(i*47)%185:55+(i*37)%95
    return `<i style="--x:${dx}px;--y:${dy}px;--wait:${220+(i*73)%340}ms;--turn:${sign*(75+i*39)}deg"></i>`
  })
  return '<div class="result-fragments" aria-hidden="true">'+pieces.join('')+'</div>'
}

export function resultSummary(state,me,outcome,result,mapName,image,elapsed,stats){
  const score=(team)=>`<div class="result-score ${team?'red':'blue'}">
    <span>${team?'赤焰队':'蓝锋队'}${team===me.team?'<em>我方</em>':''}</span>
    <strong>${(stats?.wins??state.score)[team]}</strong><small>${stats?'胜局':'剩余战力'}</small>
  </div>`
  const stat=(label,n,short=label)=>`<span><em data-short="${short}">${label}</em> <b>${n}</b></span>`
  return `<div class="result-banner">
    <img class="result-map" alt="" src="${image}">
    <div class="result-field" aria-hidden="true"></div>
    <div class="result-meta"><span>${icon('pin')}${mapName}</span><span>${stats?'共 '+state.roundCount+' 局 · ':''}用时 ${elapsed}</span></div>
    ${score(0)}
    <div class="result-center">
      ${emblem(outcome)}
      <strong class="result-word">${result}</strong>
      <div class="result-english" aria-hidden="true">${captions[outcome]}</div>
    </div>
    ${score(1)}
    ${fragments(outcome)}
  </div>
  <div class="result-stats">
    ${stat('伤害',me.damage)}${stat('个人击败',me.kills)}${stat('暴击击败',me.critical)}
    <div class="streak-result">${stat('个人最高连杀',me.bestStreak,'最高连杀')}${stat('额外扣除敌方战力',me.bonusPoints,'额外扣分')}</div>
  </div>`
}
