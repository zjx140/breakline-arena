// Non-musical game cues. Filtered air, impacts and short, diffuse applause
// are baked once per outcome, without relying on the simulation's RNG.
const durations={win:1.84,loss:1.58,draw:.94}
const rate=24000

export function renderResult(ctx,outcome){
  const win=outcome==='win',loss=outcome==='loss'
  const sound=ctx.createBuffer(2,Math.round(durations[outcome]*rate),rate)
  const left=sound.getChannelData(0),right=sound.getChannelData(1)
  let seed=win?905:loss?511:317
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  const hit=win?.245:loss?.255:.19

  // A moving band of noise follows the incoming ribbons. The low impact
  // stays centred while the upper texture spreads to either side.
  let bass=0,base=0,mid=0,high=0,side=0,weight=0
  for(let i=0;i<sound.length;i++){
    const t=i/rate,age=Math.max(0,t-hit)
    const n=random()*2-1
    const sweep=Math.min(t/hit,1)
    const air=sweep*sweep*Math.exp(-age*9)
    bass+=(n-bass)*.032
    base+=(bass-base)*.009
    mid+=(n-mid)*.22
    high+=(n-high)*(.25+.55*(loss?1-sweep:sweep))
    side+=((random()*2-1)-side)*.37
    const body=(bass-base)*Math.min(1,age*280)*Math.exp(-age*(loss?3.9:7.1))
    const swell=(high-bass)*air*(loss?.11:.18)
    const crack=(high-mid)*Math.min(1,age*1400)*Math.exp(-age*(loss?23:41))
    const rush=(mid-bass)*Math.min(1,age*7)*Math.exp(-age*(win?1.85:3))
    weight+=(bass-weight)*.014
    const centre=swell+crack*(win?.86:.65)+body*(loss?2.95:1.9)+rush*(win?.34:.14)
      +(loss?(bass-weight)*Math.min(1,age*8)*Math.exp(-age*2.6)*.9:0)
    const width=side*(air*.09+Math.min(1,age*6)*Math.exp(-age*2.2)*(win?.12:.055))
    left[i]=centre+width
    right[i]=centre-width
  }

  function scatter(start,level,life,brightness,pan){
    const index=Math.floor(start*rate)
    const stop=Math.min(sound.length,index+Math.ceil(life*rate*6))
    let edge=0,warm=0
    for(let j=index;j<stop;j++){
      const t=(j-index)/rate
      edge+=(random()*2-1-edge)*brightness
      warm+=(edge-warm)*.13
      const v=(edge-warm)*level*Math.min(1,t*1800)*Math.exp(-t/life)
      left[j]+=v*(1-pan)
      right[j]+=v*(1+pan)
    }
  }
  if(win){
    // A bright latch, followed by a loose crowd of unpitched handclaps.
    scatter(hit,.57,.012,.95,0)
    for(let i=0;i<160;i++){
      const t=random()
      scatter(hit+.06+1.42*t,(.03+random()*.13)*(1-t*t),.004+random()*.012,
        .38+random()*.5,random()*1.6-.8)
    }
  }else if(loss){
    // Scattered grit and a receding, heavy scrape.
    for(let i=0;i<42;i++){
      const t=random()**2
      scatter(hit+t*.94,.17*(1-t),.009+random()*.023,.25+random()*.32,random()-.5)
    }
  }
  let peak=0
  for(const data of [left,right]){
    for(let i=0;i<data.length;i++){
      data[i]*=Math.min(1,(data.length-1-i)/(rate*.27))
      peak=Math.max(peak,Math.abs(data[i]))
    }
  }
  const scale=(win?.61:loss?.58:.32)/peak
  for(const data of [left,right])for(let i=0;i<data.length;i++)data[i]*=scale
  return sound
}

export function createResultAudio(ctx){
  const buffers=new Map()
  let active
  function stop(){
    if(!active)return
    const {gain,source}=active,now=ctx.currentTime
    active=null
    gain.gain.setTargetAtTime(0,now,.01)
    source.stop(now+.05)
  }
  function play(outcome,volume){
    stop()
    if(!(volume>0)||!Object.hasOwn(durations,outcome))return
    if(!buffers.has(outcome))buffers.set(outcome,renderResult(ctx,outcome))
    const source=ctx.createBufferSource(),gain=ctx.createGain()
    source.buffer=buffers.get(outcome)
    gain.gain.value=Math.min(1,volume)
    source.connect(gain).connect(ctx.destination)
    source.onended=()=>{
      source.disconnect()
      gain.disconnect()
      if(active?.source===source)active=null
    }
    active={source,gain}
    source.start()
  }
  return {play,stop}
}
