// Keep the ringing independent of the game effects it masks. Schedule the
// entire recovery on the audio clock so a stalled frame cannot leave it on.
export function createFlashAudio(ctx,maxSeconds){
  const effects=ctx.createGain()
  effects.connect(ctx.destination)
  let voice=null

  function hold(param,now){
    if(param.cancelAndHoldAtTime)param.cancelAndHoldAtTime(now)
    else {
      const current=param.value
      param.cancelScheduledValues(now)
      param.setValueAtTime(current,now)
    }
  }

  function update(remaining,volume){
    const now=ctx.currentTime
    const seconds=Math.min(maxSeconds,remaining)
    const level=Math.min(1,volume)
    if(!(seconds>.01&&level>0)){
      if(!voice)return
      hold(voice.gain,now)
      hold(effects.gain,now)
      voice.gain.linearRampToValueAtTime(0,now+.018)
      effects.gain.linearRampToValueAtTime(1,now+.025)
      voice.tone.stop(now+.02)
      voice=null
      return
    }

    const end=now+seconds
    // The server sends many snapshots per effect. Reuse one quiet, steady
    // tone; only reschedule for a new exposure, changed volume or clock drift.
    if(voice&&voice.level===level&&Math.abs(end-voice.end)<.055)return
    if(!voice||now>=voice.end){
      const tone=ctx.createOscillator(),gain=ctx.createGain()
      tone.frequency.value=2740
      gain.gain.value=0
      tone.connect(gain).connect(ctx.destination)
      tone.onended=()=>{
        tone.disconnect()
        gain.disconnect()
        if(voice?.tone===tone)voice=null
      }
      tone.start(now)
      voice={tone,gain:gain.gain}
    }
    voice.level=level
    voice.end=end
    hold(effects.gain,now)
    hold(voice.gain,now)
    const attack=Math.min(.032,seconds*.2)
    for(let i=0;i<=12;i++){
      const t=attack+(seconds-attack)*i/12
      const left=(seconds-t)/maxSeconds
      const mask=left*(2-left)
      effects.gain.linearRampToValueAtTime(1-.8*mask,now+t)
      voice.gain.linearRampToValueAtTime(.024*level*mask,now+t)
    }
    voice.tone.stop(end+.01)
  }

  return {effects,update}
}
