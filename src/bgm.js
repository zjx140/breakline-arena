// J. S. Bach, The Well-Tempered Clavier I, Prelude in C major BWV 846,
// opening 11 bars, adapted as a two-pass electronic loop. Public-domain
// score: Bach-Gesellschaft XIV, ed. Franz Kroll, Breitkopf & Härtel, 1866.
// No recordings or soundfonts. The lower voice doubles down an octave.
const bars=[
  [60,64,67,72,76], [60,62,69,74,77], [59,62,67,74,77],
  [60,64,67,72,76], [60,64,69,76,81], [60,62,66,69,74],
  [59,62,67,74,79], [59,60,64,67,72], [57,60,64,67,72],
  [50,57,62,66,72], [55,59,62,67,71]
]
const pattern=[0,1,2,3,4,2,3,4]
const rate=24000, step=4000 // 90 quarter notes per minute
export const trackName='巴赫 · C 大调前奏曲 BWV 846（电子改编）'

// Cache the struck synth tones and mix their release tails across the loop
// boundary. The buffer plays on the audio thread without per-note timers.
export function renderPrelude(ctx){
  const length=bars.length*2*16*step
  const buffer=ctx.createBuffer(2,length,rate)
  const left=buffer.getChannelData(0),right=buffer.getChannelData(1)
  const tones=new Map()
  function tone(midi,bass){
    const key=midi+(bass?128:0)
    if(tones.has(key))return tones.get(key)
    const hz=440*2**((midi-69)/12)
    const samples=new Float32Array(rate*(bass?2:1.5))
    for(let j=0;j<samples.length;j++){
      const t=j/rate, a=Math.PI*2*hz*t
      const attack=Math.min(1,t/(bass?.026:.008))
      const release=(1-j/samples.length)**2
      const wave=bass
        ? .70*Math.sin(.5*a)+.32*Math.sin(a)+.12*Math.sin(1.5*a)
        : .66*Math.sin(a)+.24*Math.sin(1.002*a)+Math.exp(-7*t)*(.26*Math.sin(2*a)+.12*Math.sin(3*a))
      samples[j]=wave*attack*release*Math.exp(-(bass?1.2:2.65)*t)
    }
    tones.set(key,samples)
    return samples
  }
  function mix(samples,start,level,pan) {
    const l=level*(1-pan),r=level*(1+pan)
    for(let i=0;i<samples.length;i++){
      const j=(start+i)%length
      left[j]+=samples[i]*l
      right[j]+=samples[i]*r
    }
  }
  for(let pass=0;pass<2;pass++)bars.forEach((bar,m)=>{
    for(let n=0;n<16;n++){
      const index=pattern[n%8], bass=index===0
      const start=((pass*bars.length+m)*16+n)*step
      const level=bass?.24:(index===1?.13:.12)
      const pan=bass?0:(index-2.5)*.15
      const samples=tone(bar[index],bass)
      mix(samples,start,level,pan)
      // Second pass changes register and stereo emphasis without extra notes.
      if(pass&&!bass)mix(tone(bar[index]-12,false),start,.054,-pan)
      if(!bass)mix(samples,start+step*3,level*.13,-pan)
    }
  })
  return buffer
}

let buffer,playing
export function lobbyTrack(ctx,enabled,volume){
  const now=ctx.currentTime
  if(!enabled||!volume){
    if(playing){
      const {source,gain}=playing
      gain.cancelScheduledValues(now)
      gain.setTargetAtTime(0,now,.022)
      source.stop(now+.12)
      playing=null
    }
    return false
  }
  if(!playing){
    buffer??=renderPrelude(ctx)
    const source=ctx.createBufferSource(),gain=ctx.createGain()
    source.loop=true
    source.buffer=buffer
    gain.gain.value=0
    source.connect(gain).connect(ctx.destination)
    source.start()
    playing={source,gain:gain.gain}
  }
  playing.gain.setTargetAtTime(Math.min(1,volume/100),ctx.currentTime,.09)
  return true
}
