import {LOW_HP} from './rules.js'

let layer,life,motion,age=0,pulse=0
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
  layer.innerHTML='<i class="halo"></i><strong>生命垂危</strong>'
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
