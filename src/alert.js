import {LOW_HP} from './rules.js'

let layer,life,motion,age=0,pulse=0

// Rasterize each fixed warning once at map load. The hit frame only changes
// opacity, even when a single blast hits an entire team at the same time.
function warning(danger){
  const group=document.createElement('div')
  group.className=danger?'critical':'normal'
  group.setAttribute('aria-hidden','true')
  function context(size,name){
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=size
    canvas.className=name
    group.append(canvas)
    return canvas.getContext('2d',{willReadFrequently:true})
  }
  const edges=context(256,'edges')
  const shade=edges.createRadialGradient(128,128,0,128,128,200)
  const stops=danger?[[.27,'#fd291b00'],[.65,'#fd291b30'],[1.02,'#d9110b9c'],[1.51,'#7c0002ed']]:
    [[.55,'#ff070000'],[.99,'#ef190e33'],[1.45,'#de110994']]
  for(const [radius,color] of stops)shade.addColorStop(radius*128/200,color)
  edges.fillStyle=shade
  edges.fillRect(0,0,256,256)
  const ring=context(512,'halo')
  ring.translate(256,256)
  ring.shadowColor='#ff0000'
  ring.shadowBlur=19
  function arcs(angle,span,radius,width,color){
    ring.strokeStyle=color
    ring.lineWidth=width
    ring.beginPath()
    for(let i=0;i<4;i++){
      const center=(angle+i*90)*Math.PI/180,half=span*Math.PI/360
      ring.moveTo(radius*Math.cos(center-half),radius*Math.sin(center-half))
      ring.arc(0,0,radius,center-half,center+half)
    }
    ring.stroke()
  }
  const span=danger?66:46
  arcs(0,span,205,41,'#ff31224d')
  arcs(0,span,211,28,'#ff31228c')
  arcs(0,span,220,12,danger?'#ff2e16':'#ff3122')
  arcs(45,46,215,9,'#ff312288')
  return group
}
function clear(p) {
  life=p?.life
  age=pulse=0
  layer.classList.remove('danger','hurt')
  layer.style.opacity=0
  layer.querySelector('strong').hidden=true
}
export function resetAlert(){
  layer=document.getElementById('damage')
  motion??=window.matchMedia('(prefers-reduced-motion: reduce)')
  if(!layer.childElementCount){
    const text=document.createElement('strong')
    text.textContent='生命垂危'
    layer.append(warning(false),warning(true),text)
  }
  clear()
}
export function triggerAlert(event,p){
  if(life!==p.life)clear(p)
  if(event.amount||event.absorbed)pulse=.68
}
export function updateAlert(p,dt){
  if(p.life!==life)clear(p)
  const danger=p.hp>0&&p.hp<=LOW_HP
  if(!p.hp)pulse=0
  age=danger?age+dt:0
  const reduced=motion.matches
  const phase=Math.sin(Math.PI*age*1.25)**2
  const warn=danger?(reduced?.60:.38+.47*phase):0
  const flash=pulse>0?(reduced?.56:(.6+.4*Math.cos((.68-pulse)*Math.PI*4)))*Math.min(1,pulse*3.5):0
  layer.classList.toggle('danger',danger)
  layer.classList.toggle('hurt',pulse>0)
  layer.querySelector('strong').hidden=!danger
  layer.style.opacity=Math.max(warn,flash)
  pulse=Math.max(0,pulse-dt)
}
