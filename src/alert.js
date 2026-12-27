import {LOW_HP} from './rules.js'

const lifetime=.68
const active=new Map(),pool=[]
let layer,warning,life,seat,motion,age=0

// Three.js faces -Z at zero yaw. Screen bearings start at twelve o'clock
// and increase clockwise. Directly overhead / below has no compass bearing.
export function hitBearing([x,y,z],yaw){
  if(Math.hypot(x,z)<.001)return y<0?Math.PI:0
  const a=Math.atan2(x,-z)+yaw
  return Math.atan2(Math.sin(a),Math.cos(a))
}

// Keep one reusable arc per active attacker. The tip, soft red body and
// edge light are rotated together without repainting the canvas each frame.
function indicator(){
  const group=document.createElement('div')
  group.className='incoming'
  group.setAttribute('aria-hidden','true')
  const edge=document.createElement('i'),arc=document.createElement('canvas')
  edge.className='edge'
  arc.className='halo'
  arc.width=arc.height=384
  group.append(edge,arc)
  const ctx=arc.getContext('2d')
  ctx.translate(192,192)
  ctx.shadowColor='#ed0800'
  function stroke(radius,half,width,blur,color){
    const span=radius*Math.sin(half)
    const light=ctx.createLinearGradient(-span,0,span,0)
    for(const [at,c] of [[0,'#ff180000'],[.3,color],[.7,color],[1,'#ff180000']])light.addColorStop(at,c)
    ctx.shadowBlur=blur
    ctx.lineWidth=width
    ctx.strokeStyle=light
    ctx.beginPath()
    ctx.arc(0,0,radius,-Math.PI/2-half,-Math.PI/2+half)
    ctx.stroke()
  }
  stroke(147,.59,35,21,'#ff120046')
  stroke(147,.53,19,16,'#ff1600ad')
  stroke(151,.48,9,9,'#ff311e')
  stroke(154,.34,3,3,'#ffa387')
  layer.insertBefore(group,warning)
  return group
}

function discard(id,hit){
  hit.node.hidden=true
  pool.push(hit.node)
  active.delete(id)
}
function clear(p){
  life=p?.life
  seat=p?.seat
  age=0
  for(const [id,hit] of active)discard(id,hit)
  layer.classList.remove('danger','hurt')
  layer.style.opacity=0
  warning.hidden=true
}
export function resetAlert(){
  layer=document.getElementById('damage')
  motion??=window.matchMedia('(prefers-reduced-motion: reduce)')
  if(!warning){
    warning=document.createElement('strong')
    warning.textContent='生命垂危'
    layer.append(warning)
    for(let i=0;i<5;i++){
      const node=indicator()
      node.hidden=true
      pool.push(node)
    }
  }
  clear()
}
export function triggerAlert(event,p,from,elapsed=0){
  if(life!==p.life||seat!==p.seat)clear(p)
  if(!p.hp||!(event.amount||event.absorbed)||elapsed>=lifetime)return
  if(!Number.isFinite(elapsed))elapsed=0
  // Older snapshots may not have a hit direction. Use only the matching
  // occupant for the fallback and never turn an unknown hit into a full ring.
  const vector=event.incoming??(from&&[from.x-p.x,from.y-p.y,from.z-p.z])
  if(!Array.isArray(vector)||vector.length!==3||!vector.every(Number.isFinite))return
  const key=[event.id,event.seat??from?.seat,event.life??from?.life].join('/')
  const prior=active.get(key)
  const node=prior?.node??pool.pop()??indicator()
  node.hidden=false
  active.set(key,{node,vector,elapsed})
}
export function updateAlert(p,dt,yaw=p.yaw+p.recoilX){
  if(p.life!==life||seat!==p.seat||!p.hp){clear(p);return}
  const danger=p.hp<=LOW_HP
  age=danger?age+dt:0
  const reduced=motion.matches
  const warn=danger?(reduced?.6:.38+.47*Math.sin(Math.PI*age*1.25)**2):0
  let flash=0
  for(const [id,hit] of active){
    if(hit.elapsed>=lifetime){discard(id,hit);continue}
    const a=hitBearing(hit.vector,yaw)
    const x=Math.sin(a),y=-Math.cos(a)
    // Intersect the ray with the actual viewport, not a stretched circle.
    const reach=.5/Math.max(Math.abs(x)/innerWidth,Math.abs(y)/innerHeight)
    const style=hit.node.style
    style.setProperty('--a',a+'rad')
    style.setProperty('--x',x*reach+'px')
    style.setProperty('--y',y*reach+'px')
    const fade=Math.min(1,(lifetime-hit.elapsed)/.52)
    hit.alpha=(reduced?.63:1)*fade*fade*(3-2*fade)
    flash=Math.max(flash,hit.alpha)
    hit.elapsed+=dt
  }
  // Independent opacity prevents a new hit from reviving an older arc.
  const opacity=Math.max(warn,flash)
  for(const hit of active.values())hit.node.style.opacity=hit.alpha/opacity
  warning.hidden=!danger
  if(danger)warning.style.opacity=warn/opacity
  layer.classList.toggle('danger',danger)
  layer.classList.toggle('hurt',active.size>0)
  layer.style.opacity=opacity
}
