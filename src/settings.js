import {validateGear,nameOf,cleanMods} from './gear.js'
import {playShot} from './sfx.js'
import {createFlashAudio} from './flash-audio.js'
import {createSmokeAudio} from './smoke-audio.js'
import {createImpactAudio} from './impact-audio.js'
import {createResultAudio} from './result-audio.js'
import {FLASH_SECONDS} from './utility.js'
import {lobbyTrack,trackName} from './bgm.js'
import {bonusSettings} from './rules.js'
import {roundCount} from './rounds.js'
export const $=id=>document.getElementById(id)
export const esc=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export const digits=n=>('0'+n).slice(-2)
export const clock=t=>digits(Math.floor(Math.ceil(t)/60))+':'+digits(Math.ceil(t)%60)
let raw
try {raw=JSON.parse(localStorage.getItem('breakline-v1'))} catch {}
export const settings={name:'先锋',difficulty:1,volume:55,muted:false,sensitivity:100,quality:1,color:0,history:[],...raw,...validateGear(raw)}
settings.name=nameOf(settings.name)
settings.sensitivity=Number.isFinite(raw?.sensitivity)?Math.max(20,Math.min(220,raw.sensitivity)):100
settings.roundCount=roundCount(raw?.roundCount)
settings.bonusRule=bonusSettings(raw?.bonusRule)
settings.mods=cleanMods(raw?.mods)
settings.music=raw?.music??(!settings.muted&&settings.volume>0)
settings.musicVolume=Number.isFinite(raw?.musicVolume)?Math.max(0,Math.min(100,raw.musicVolume)):42
export const save=()=>{try{localStorage.setItem('breakline-v1',JSON.stringify(settings))}catch{}}
let timeout
export function toast(text){
  $('toast').hidden=false
  $('toast').textContent=text
  clearTimeout(timeout)
  timeout=setTimeout(()=>$('toast').hidden=true,3200)
}

let ctx,noise,mix,smoke,impact,resultAudio
export function resultCue(outcome){
  if(!outcome||document.hidden||settings.muted)return resultAudio?.stop()
  resultAudio?.play(outcome,settings.volume/100)
}
export function playImpact(event,listener,yaw,level){
  if(impact&&!document.hidden&&!settings.muted)impact(event,listener,yaw,settings.volume/100,level)
}
export function updateMatchAudio(listener,clouds,yaw,level){
  if(!mix)return
  const volume=settings.muted||document.hidden?0:settings.volume/100
  mix.update(listener?.blind??0,volume)
  smoke.update(clouds,listener,yaw,volume,level)
}
export function syncMusic(){
  const el=$('music')
  const enabled=settings.music&&settings.musicVolume>0
  const active=enabled&&!$('lobby').hidden&&!document.hidden
  let running=false
  if(ctx){
    try{running=lobbyTrack(ctx,active,settings.musicVolume)&&ctx.state==='running'}
    catch(error){console.warn('大厅音乐暂时无法播放',error)}
  }
  el.classList.toggle('playing',running)
  el.setAttribute('aria-pressed',String(running))
  el.title=trackName+'　·　'+(running?'关闭大厅音乐':'播放大厅音乐')
  el.querySelector('span').textContent=running?'大厅音乐':'播放音乐'
}
export function setupMusic(){
  // Defer the first playback to a user gesture to respect autoplay policy.
  const unlock=e=>{
    if($('lobby').hidden||e.target.closest?.('#music,#start'))return
    if(!ctx||ctx.state==='suspended')enableAudio()
    syncMusic()
  }
  document.addEventListener('pointerdown',unlock)
  document.addEventListener('keydown',unlock)
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)resultCue()
    syncMusic()
  })
  $('music').onclick=()=>{
    const wasPlaying=$('music').classList.contains('playing')
    enableAudio()
    settings.music=!wasPlaying
    if(!settings.musicVolume)settings.musicVolume=42
    save()
    syncMusic()
  }
  syncMusic()
}
export function enableAudio(){
  try{
    if(!ctx){
      ctx=new AudioContext()
      mix=createFlashAudio(ctx,FLASH_SECONDS)
      smoke=createSmokeAudio(ctx,mix.effects)
      impact=createImpactAudio(ctx,mix.effects)
      resultAudio=createResultAudio(ctx)
      ctx.onstatechange=syncMusic
    }
    if(ctx.state==='suspended')ctx.resume().catch(()=>{})
    if(!noise){
      noise=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.5),ctx.sampleRate)
      const data=noise.getChannelData(0)
      for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
    }
  }catch{}
}
export function fx(key,gain=1,quiet=false){
  if(settings.muted||!mix||!noise||!settings.volume)return
  if(key==='arrival'){
    const t=ctx.currentTime
    for(const [delay,hz] of [[0,880],[.14,659.25]]){
      const tone=ctx.createOscillator(),volume=ctx.createGain()
      const at=t+delay
      tone.frequency.value=hz
      volume.gain.setValueAtTime(.0001,at)
      volume.gain.linearRampToValueAtTime(Math.max(.0001,.11*gain*settings.volume/100),at+.009)
      volume.gain.exponentialRampToValueAtTime(.0001,at+.58)
      tone.connect(volume).connect(mix.effects)
      tone.start(at);tone.stop(at+.61)
    }
    return
  }
  if(playShot(ctx,noise,key,quiet,gain*settings.volume/100,mix.effects))return
  const [hz,end,len,amp]=({
    click:[3250,1300,.044,.2],load:[600,4800,.22,.33],
    toss:[2200,360,.2,.26],flash:[6800,820,.34,.4],
    hit:[6300,2100,.12,.47],kill:[3500,6800,.31,.48],hurt:[280,90,.22,1],
    orb:[5800,100,.38,.85],blade:[350,2100,.17,.42],step:[330,110,.11,.39]
  })[key]||[1830,220,.16,.8]
  const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),vol=ctx.createGain()
  source.buffer=noise
  const t=ctx.currentTime
  filter.type='lowpass';filter.frequency.value=hz;filter.frequency.exponentialRampToValueAtTime(end,t+len)
  vol.gain.value=Math.max(.0001,amp*gain*settings.volume/100)
  vol.gain.exponentialRampToValueAtTime(.0001,t+len)
  source.connect(filter).connect(vol).connect(mix.effects)
  source.start(t,Math.random()*.05,len)
}
