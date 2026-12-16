import {clearView} from './terrain.js'

// Short, irregular transients for arcade impacts. Each surface has
// its own body, contact noise and quickly damped, inharmonic resonances.
const materials={
  stone:{length:.20,body:530,bite:5900,snap:.85,ring:.36,decay:.026,volume:.94,modes:[346,934,2587,4378]},
  metal:{length:.31,body:880,bite:8000,snap:.68,ring:.66,decay:.056,volume:1,modes:[673,1528,3121,5382]},
  wood:{length:.18,body:330,bite:3300,snap:.57,ring:.48,decay:.024,volume:.83,modes:[176,437,1038,2026]},
  snow:{length:.15,body:235,bite:1450,snap:.31,ring:.08,decay:.012,volume:.55,modes:[112,284,761,1215]}
}
function makeContact(ctx,mat,kind,take){
  const rate=ctx.sampleRate
  const trail=kind==='trail'
  const buffer=ctx.createBuffer(1,Math.ceil(mat.length*rate*(trail?.46:1)),rate)
  const data=buffer.getChannelData(0)
  let seed=2789331+take*431+(kind==='flash'?197:0)
  function noise(){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    return seed/2147483648-1
  }
  const pole=hz=>1-Math.exp(-Math.PI*2*hz/rate)
  const bright=pole(mat.bite),warm=pole(mat.body),low=pole(95)
  const settling=.012+take*.003
  let body=0,edge=0,bass=0,peak=0
  for(let i=0;i<data.length;i++){
    const t=i/rate,v=noise()
    edge+=(v-edge)*bright
    body+=(edge-body)*warm
    bass+=(body-bass)*low
    const tick=t<settling?0:.32*Math.exp(-(t-settling)*240)
    const snap=mat.snap*(Math.exp(-t*(trail?370:245))+tick)
    data[i]=(edge-body)*snap+(body-bass)*(trail?.9:1.85)*Math.exp(-t*(trail?125:68))
  }
  // A little shell chatter follows the initial knock. Keep the tail short
  // enough for weaker subsequent contacts to remain distinct.
  mat.modes.forEach((hz,j)=>{
    const freq=hz*(1+.038*noise())*(trail?1.48:kind==='flash'?1.12:.94)
    const decay=mat.decay*(1-.14*j)*(trail?.45:1)
    const delay=j===3?settling:0
    const amplitude=mat.ring*[1,.75,.5,.31][j]
    for(let i=Math.ceil(rate*delay);i<data.length;i++){
      const t=i/rate-delay
      data[i]+=amplitude*Math.sin(2*Math.PI*freq*t)*Math.exp(-t/decay)
    }
  })
  for(let i=0;i<data.length;i++){
    data[i]*=Math.min(1,i/(rate*.00044),(data.length-1-i)/(rate*.01))
    peak=Math.max(peak,Math.abs(data[i]))
  }
  const scale=.54*mat.volume/peak
  for(let i=0;i<data.length;i++)data[i]*=scale
  return buffer
}

export function createImpactAudio(ctx,output){
  const clips=new Map()
  // Only the initial surface plays a sound. Simultaneous pellets share it.
  function playPaths(event,listener,yaw,volume,level,when){
    let point,distance=Infinity
    for(const [p] of event.paths){
      if(!p.surface)continue
      const d=Math.hypot(p.x-listener.x,p.y-listener.y-1.58,p.z-listener.z)
      if(d<distance){point=p;distance=d}
    }
    if(!point)return
    const {x,y,z,nx,ny,nz,surface}=point
    // Offset slightly into the open side to avoid muffling the near face.
    play({x:x+nx*.015,y:y+ny*.015,z:z+nz*.015,weapon:'trail',surface,strength:.78,
      projectile:Math.abs(Math.floor(x*13+y*11+z*7)),count:0},listener,yaw,volume*.6,level,when+.021)
  }
  function play(event,listener,yaw,volume,level,when=ctx.currentTime){
    if(event.paths&&volume>0&&listener)return playPaths(event,listener,yaw,volume,level,when)
    if(!listener||!(volume>0&&event.strength>0))return
    const {x,y,z,surface,weapon}=event
    const dx=x-listener.x,dz=z-listener.z,ear=listener.y+1.58
    const distance=Math.hypot(dx,y-ear,dz)
    const covered=!clearView(listener.x,ear,listener.z,x,y,z,level)
    const strength=Math.min(1,event.strength)
    const take=(event.projectile+event.count)%3
    const key=surface+'-'+weapon+'-'+take
    if(!clips.has(key))clips.set(key,makeContact(ctx,materials[surface],weapon,take))
    const source=ctx.createBufferSource()
    source.buffer=clips.get(key)
    source.playbackRate.value=.93+.035*take+.07*strength
    const tone=ctx.createBiquadFilter(),pan=ctx.createStereoPanner(),gain=ctx.createGain()
    tone.type='lowpass'
    tone.frequency.value=(covered?1490:4200+8700*strength)/(1+.055*distance)
    tone.Q.value=-4
    pan.pan.value=.88*(dx*Math.cos(yaw)-dz*Math.sin(yaw))/Math.max(1.2,distance)
    gain.gain.value=volume*(covered?.38:1)*strength**.76/(1+(distance/11)**2)
    source.connect(tone).connect(pan).connect(gain).connect(output)
    source.onended=()=>{
      source.disconnect();tone.disconnect();pan.disconnect();gain.disconnect()
    }
    source.start(when)
  }
  return play
}
