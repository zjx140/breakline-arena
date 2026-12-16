import {SMOKE_SECONDS} from './utility.js'
import {clearView} from './terrain.js'

// Vary the broad bands of a noise source without introducing a pitched loop.
function band(rate,q){
  let a,b,c,s=0,t=0
  return {
    tune(hz){
      const w=2*Math.PI*hz/rate
      const k=Math.sin(w)/(2*q)
      a=k/(1+k)
      b=2*Math.cos(w)/(1+k)
      c=(k-1)/(k+1)
    },
    filter(x){
      const y=a*x+s
      s=b*y+t
      t=c*y-a*x
      return y
    }
  }
}

// One continuous take, including a short initial rush, fluctuating air flow
// and a soft tail. Its local noise generator never changes match randomness.
function* renderHiss(ctx,take){
  const rate=32000
  const buffer=ctx.createBuffer(1,rate*SMOKE_SECONDS,rate)
  const data=buffer.getChannelData(0)
  let seed=0x6b8231+take*1299709
  function noise(){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return seed/2147483648-1
  }
  const body=band(rate,.9),jet=band(rate,1.15),air=band(rate,2.3)
  let slow=0,flutter=0,grain=0,gain=0,step=0,breath=0,edge=0
  for(let i=0;i<data.length;i++){
    if(i%64===0){
      if(i&&i%8192===0)yield
      const sec=i/rate
      const burst=Math.exp(-sec*8.5)
      slow=.986*slow+.12*noise()
      flutter=.916*flutter+.28*noise()
      grain=.58*grain+.58*noise()
      const tail=Math.min(1,(SMOKE_SECONDS-sec)/1.65)
      const flow=1-.4*sec/SMOKE_SECONDS+.12*slow+.08*flutter
      body.tune(430+220*flow+500*burst)
      jet.tune(1530+1940*flow+410*flutter+1150*burst)
      air.tune(4600+2080*flow+360*grain)
      breath=.52+1.1*burst+.22*slow
      edge=.35+.32*flow+.16*grain
      const level=(.125*flow+.096*burst)*tail*tail*(3-2*tail)
      step=(level-gain)/64
    }
    gain+=step
    const attack=Math.min(1,i/(rate*.011))
    const wind=body.filter(noise())*breath
    const hiss=jet.filter(noise())+edge*air.filter(noise())
    data[i]=attack*gain*(wind+hiss)
  }
  return buffer
}

export function createSmokeAudio(ctx,output){
  const clips=[],pending=[],voices=new Map()
  // Prepare the three independent takes in small idle slices. A late join
  // can finish a partially prepared take synchronously at the current age.
  function prepare(take){
    const result=(pending[take]??=renderHiss(ctx,take)).next()
    if(result.done){
      clips[take]=result.value
      pending[take]=null
    }
  }
  function warm(deadline){
    do{
      const take=[0,1,2].find(i=>!clips[i])
      if(take===undefined)return
      prepare(take)
    }while(deadline.timeRemaining()>5)
    requestIdleCallback(warm,{timeout:120})
  }
  if(typeof requestIdleCallback==='function')requestIdleCallback(warm,{timeout:120})
  function start(cloud){
    // Independent takes prevent simultaneous clouds from phasing together.
    const used=new Set([...voices.values()].map(v=>v.take))
    let take=cloud.id%3
    while(used.has(take)&&used.size<3)take=(take+1)%3
    while(!clips[take])prepare(take)
    const source=ctx.createBufferSource()
    source.buffer=clips[take]
    const filter=ctx.createBiquadFilter(),pan=ctx.createStereoPanner(),gain=ctx.createGain()
    filter.type='lowpass'
    filter.Q.value=-4
    gain.gain.value=0
    source.connect(filter).connect(pan).connect(gain).connect(output)
    const voice={source,filter,pan,gain,take}
    source.onended=()=>{
      source.disconnect();filter.disconnect();pan.disconnect();gain.disconnect()
      if(voices.get(cloud.id)===voice)voices.delete(cloud.id)
    }
    voices.set(cloud.id,voice)
    source.start(ctx.currentTime,cloud.age)
    return voice
  }
  function stop(id,v){
    voices.delete(id)
    const now=ctx.currentTime
    v.gain.gain.setTargetAtTime(0,now,.007)
    v.source.stop(now+.04)
  }
  function update(clouds,listener,yaw,volume,level){
    const enabled=listener&&volume>0&&clouds?.length
    for(const [id,v] of voices){
      if(!enabled||!clouds.some(c=>c.id===id&&c.age<SMOKE_SECONDS))stop(id,v)
    }
    if(!enabled)return
    const eye=listener.y+1.58
    const sin=Math.sin(yaw),cos=Math.cos(yaw)
    for(const c of clouds){
      if(c.age>=SMOKE_SECONDS)continue
      const dx=c.x-listener.x,dz=c.z-listener.z
      const d=Math.hypot(dx,c.y-eye,dz)
      const covered=!clearView(listener.x,eye,listener.z,c.x,c.y,c.z,level)
      const levelAtEar=volume*(covered?.32:1)/(1+(d/8)**2)
      const stereo=.85*(dx*cos-dz*sin)/Math.max(3.5,d)
      const cutoff=covered?1500:11200/(1+d*.052)
      const v=voices.get(c.id)??start(c)
      const now=ctx.currentTime
      if(v.volume!==levelAtEar){
        v.gain.gain.setTargetAtTime(levelAtEar,now,v.volume===undefined?.008:.045)
        v.volume=levelAtEar
      }
      if(v.stereo!==stereo){
        v.pan.pan.setTargetAtTime(stereo,now,.026)
        v.stereo=stereo
      }
      if(v.cutoff!==cutoff){
        v.filter.frequency.setTargetAtTime(cutoff,now,.045)
        v.cutoff=cutoff
      }
    }
  }
  return {update}
}
