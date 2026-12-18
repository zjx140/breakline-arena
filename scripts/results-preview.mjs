// Build a local, replayable showcase with the game's actual result components.
// No match is created and no history is saved.
import {build} from 'esbuild'
import {readFile,writeFile} from 'node:fs/promises'

const [css,streak,results,roundCSS,economyCSS,bundle]=await Promise.all([
  ...['game','streak','results','rounds','economy'].map(id=>readFile('src/'+id+'.css','utf8')),
  build({bundle:true,write:false,minify:true,format:'iife',target:'es2020',loader:{'.webp':'dataurl'},
    stdin:{resolveDir:process.cwd(),contents:`
      import {resultSummary,roundRecord,results as labels} from './src/results.js'
      import {tally,ROUND_SECONDS} from './src/rounds.js'
      import {STARTING_GOLD,teamIncome,quote} from './src/economy.js'
      import {moneyReport} from './src/economy-ui.js'
      import {clock} from './src/settings.js'
      import {board} from './src/menu.js'
      import {createResultAudio} from './src/result-audio.js'
      import map from './assets/maps/harbor.webp'
      const demo=document.getElementById('overlay'),body=document.getElementById('body')
      const records=[
        ['逐风',803,7,3,3,5,48],['夜航',722,6,4,2,4,25],['雨燕',580,5,4,2,3,10],
        ['飞鱼',464,4,5,1,2,0],['隼',318,3,5,1,2,0],
        ['星尘',711,6,5,3,4,25],['海岸线',606,5,4,2,3,10],['北辰',489,4,6,2,3,10],
        ['赤潮',387,3,5,1,2,0],['余晖',314,3,5,0,2,0]]
      let audio,ctx,multi=false
      function display(outcome,sound){
        const players=records.map(([name],id)=>({
          name,damage:0,kills:0,deaths:0,critical:0,bestStreak:0,bonusPoints:0,id,team:+(id>=5),streak:0,bot:id%5!==0
        }))
        const me=players[outcome==='loss'?5:0]
        const order=multi?(outcome==='draw'?'WLWDLLWDLW':'WLDWWLWWDL'):(outcome==='draw'?'D':'W')
        const rounds=Array.from(order,round=>{
          const score=[3600,3600]
          for(const p of players){
            const side=round==='D'?0:round==='W'?p.team:1-p.team
            const [,damage,kills,deaths,critical,best,bonus]=records[side*5+p.id%5]
            p.damage+=damage;p.kills+=kills;p.deaths+=deaths;p.critical+=critical;p.bonusPoints+=bonus
            p.bestStreak=Math.max(p.bestStreak,best)
            score[1-p.team]-=damage+bonus
          }
          return {score,duration:ROUND_SECONDS}
        })
        const state={score:rounds.at(-1).score,players,rounds,roundCount:rounds.length}
        const stats=multi?tally(rounds):null
        const earned=rounds.reduce((sum,r)=>sum+teamIncome(r.score)[me.team],0)
        const spent=quote({}).total
        const report=moneyReport({earned,spent,balance:STARTING_GOLD+earned-spent})
        demo.dataset.outcome=outcome
        body.innerHTML=resultSummary(state,me,outcome,labels[outcome],'白昼港',map,clock(stats?.elapsed??ROUND_SECONDS),stats)+
          '<div class="result-details">'+report+roundRecord(state,me,stats,clock)+'<div class="boards">'+board(state,me,true)+'</div></div>'+
          '<div class="demo-note"><small>示例战绩 · 点击结果试听</small><button data-switch>'+ (multi?'查看单局':'查看 10 局') +'</button></div>'+
          '<div class="row result-actions">'+Object.entries(labels).map(([id,title])=>
          '<button data-play="'+id+'" class="'+(outcome===id?'primary':'')+'">▶ '+title+'</button>').join('')+'</div>'
        const panel=demo.querySelector('article')
        for(const a of [...demo.getAnimations(),...panel.getAnimations()])a.currentTime=0
        if(sound){
          if(!ctx){ctx=new AudioContext();audio=createResultAudio(ctx)}
          if(ctx.state==='suspended')ctx.resume()
          audio.play(outcome,.55)
        }
      }
      document.getElementById('scenery').src=map
      demo.addEventListener('click',e=>{
        if(e.target.closest('[data-switch]')){
          multi=!multi
          audio?.stop()
          display(demo.dataset.outcome,false)
          return
        }
        const id=e.target.closest('[data-play]')?.dataset.play
        if(id)display(id,true)
      })
      document.addEventListener('visibilitychange',()=>{if(document.hidden)audio?.stop()})
      display('win',false)
    `}})
])
const page=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>越界行动 · 对局结算预览</title>
<style>${css.replace('url(harbor.png)','none')}\n${streak}\n${results}\n${roundCSS}\n${economyCSS}
#scenery{position:fixed;inset:0;width:100%;height:100%;object-fit:cover}
.demo-note{display:flex;color:#c4d8ec;justify-content:center;align-items:center;margin:0 0 7px;gap:12px}
.demo-note button{color:var(--ice);min-height:32px;font-size:13px;background:#16364e}
.result-actions button{color:white}
#overlay[data-outcome] .result-actions button.primary{background:var(--accent);color:#09172c}
</style></head><body><img id="scenery" alt=""><div id="overlay" class="overlay">
<article class="panel wide" aria-label="对局结算预览"><div id="body"></div></article></div>
<script>${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script></body></html>`
await writeFile('结算预览.html',page)
console.log('Built 结算预览.html',Buffer.byteLength(page),'bytes')
