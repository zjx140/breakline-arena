import {current,focusScale,kinds,modsOf,EMPTY_SLOT} from './gear.js'

// Sizes are CSS pixels around the current aim point. The outer marks
// react to recoil independently of the entire sight drifting under flash.
const styles={
  rifle:  {gap:5, width:2, name:'分段十字'},
  smg:    {gap:7, width:2, name:'四角框'},
  heavy:  {gap:10,width:2.3,name:'双侧括框'},
  pistol: {gap:4, width:2, name:'开口三线'},
  shotgun:{gap:16,width:2, name:'分段圆环'},
  sniper: {gap:6, width:1.6,name:'精细菱形'},
  blade:  {gap:5, width:2, name:'短折线'},
  orb:    {gap:10,width:2, name:'点状圆环'}
}
export const feedbackColors={hit:'#ffdc50',kill:'#ff4545'}
const tenth=n=>Math.round(n*10)/10
const stroke=(x,y,X,Y)=>`M${x} ${y}L${X} ${Y}`
const four=fn=>[-1,1].flatMap(x=>[-1,1].map(y=>fn(x,y))).join('')
const cross=(gap,end)=>[-1,1].map(s=>stroke(gap*s,0,end*s,0)+stroke(0,gap*s,0,end*s)).join('')

export function reticlePath(kind,g,scoped=false){
  switch(kind){
    case 'rifle':return cross(g,g+8)
    case 'smg':{
      const end=Math.max(1.7,g-4)
      return four((x,y)=>`M${x*g} ${y*end}V${y*g}H${x*end}`)
    }
    case 'pistol':return `M${-g-5} 0h5M${g} 0h5M0 ${g}v6`
    case 'heavy':return [-1,1].map(s=>
      `M${s*(g-3)} -7l${s*3} 3v8l${-s*3} 3M${s*(g+4)} 0h${s*5}`
    ).join('')+`M-4 ${g-2}l4 4 4 -4`
    case 'shotgun':{
      const a=tenth(.22*g),b=tenth(.9755*g)
      return four((x,y)=>`M${x*a} ${y*b}A${g} ${g} 0 0 ${x===y?0:1} ${x*b} ${y*a}`)+cross(g-2,g+2)
    }
    case 'sniper':
      if(scoped)return cross(g,44)+four((x,y)=>
        stroke(25*x,0,25*x,3*y)+stroke(0,25*y,3*x,25*y))
      return `M0 ${-g}L${g} 0 0 ${g} ${-g} 0Z`+cross(g+4,g+8)
    case 'blade':return `M-5 ${g}l5 4 5 -4`
    case 'orb':return `M${-g} 0a${g} ${g} 0 1 0 ${2*g} 0a${g} ${g} 0 1 0 ${-2*g} 0`
    default:return ''
  }
}

// Read accumulated recoil (already adjusted for gear and aiming) instead
// of reimplementing the shot logic or assuming that a held key means fire.
export function reticleGap(p,w=current(p),scoped=false){
  const base=styles[w.kind].gap
  if(!w.mode)return base
  const recoil=Math.hypot(p.recoilX,p.recoilY)
  const bloom=Math.min(23,recoil*320+3*p.heat)
  const movement=p.moving*2+(p.grounded?0:3)
  const rest=scoped ? 3.5 : base*(p.aim ? .82 : 1)
  const focus=focusScale(modsOf(p,w),p.aim)
  return tenth(Math.max(2.8,(rest+movement+bloom)*focus))
}

function svg(kind,small=false,scoped=false){
  const {width,name,gap}=styles[kind]
  const line=scoped?1.5:width
  const path=reticlePath(kind,gap,scoped)
  const dash=kind==='orb'?'stroke-dasharray="2 3"':''
  return `<svg viewBox="${small?'-23 -23 46 46':'-50 -50 100 100'}" aria-hidden="true">
    <title>${name}</title>
    <g fill="none" stroke-linejoin="round" stroke-linecap="round" ${dash}>
      <path class="sight-edge" d="${path}" stroke="#06121e" stroke-opacity=".86" stroke-width="${line+1.9}"/>
      <path class="sight-line" d="${path}" stroke="currentColor" stroke-width="${line}"/>
    </g>
    <circle r="${scoped?1.35:kind==='pistol'?2.2:1.65}" fill="currentColor" stroke="#041321" stroke-width="1"/>
    ${small?'':'<path class="confirm-mark" fill="none" stroke="currentColor" stroke-linecap="round" d="M8 8l5 5M-8 8l-5 5M8 -8l5 -5M-8 -8l-5 -5"/>'}
  </svg>`
}

export function reticleGallery(color){
  const samples=Object.keys(styles).filter(k=>!['blade','orb'].includes(k)).map(kind=>
    `<div title="${styles[kind].name}">${svg(kind,true)}<span>${kinds[kind]}</span></div>`
  ).join('')
  return `<div class="sight-samples" style="color:${color}">${samples}</div>
    <div class="sight-legend"><span style="color:${feedbackColors.hit}">● 命中</span><span style="color:${feedbackColors.kill}">✕ 击杀</span></div>`
}

export class Reticle {
  constructor(target,zoom){
    this.target=target
    this.zoom=zoom
    target.style.setProperty('--hit-color',feedbackColors.hit)
    target.style.setProperty('--kill-color',feedbackColors.kill)
    this.reset()
  }
  reset(){
    this.position()
    this.life=null
    this.weapon=null
    this.queued=null
    this.remaining=0
    this.target.hidden=true
    this.target.dataset.state='idle'
  }
  position(vision){
    const offset=vision?.time?tenth(vision.aimX)+'px '+tenth(vision.aimY)+'px':''
    if(this.offset===offset)return
    this.offset=offset
    this.target.style.translate=offset
    this.zoom.style.setProperty('--sway',offset)
  }
  bind(p,w){
    if(this.life===p.life&&this.weapon===w.id)return
    this.life=p.life
    this.weapon=w.id
    this.queued=null
    this.remaining=0
    this.target.dataset.state='idle'
  }
  confirm(p,kill){
    if(p.hp<=0)return
    this.bind(p,current(p))
    // A later pellet or another target in the same frame cannot demote a kill.
    if(this.queued!=='kill')this.queued=kill?'kill':'hit'
  }
  update(p,dt,scoped,vision){
    if(p.hp<=0||p.slot===EMPTY_SLOT){
      if(!this.target.hidden||this.life!==null)this.reset()
      return
    }
    const w=current(p), el=this.target
    this.bind(p,w)
    this.position(vision)
    if(el.hidden)el.hidden=false
    const scope=String(!!scoped)
    if(el.dataset.kind!==w.kind||el.dataset.scoped!==scope){
      el.dataset.kind=w.kind
      el.dataset.scoped=scope
      el.innerHTML=svg(w.kind,false,scoped)
      this.lines=el.querySelectorAll('.sight-line,.sight-edge')
      this.gap=null
    }
    const gap=reticleGap(p,w,scoped)
    if(gap!==this.gap){
      this.gap=gap
      el.dataset.gap=String(gap)
      const path=reticlePath(w.kind,gap,scoped)
      for(const line of this.lines)line.setAttribute('d',path)
    }
    if(this.queued){
      el.dataset.state=this.queued
      this.remaining=this.queued==='kill' ? .48 : .26
      this.queued=null
    }else if(this.remaining>0){
      this.remaining=Math.max(0,this.remaining-dt)
      if(!this.remaining)el.dataset.state='idle'
    }
  }
}
