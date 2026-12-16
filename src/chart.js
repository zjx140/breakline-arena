import {footprint} from './maps.js'
import {HALF_X,HALF_Z} from './level.js'
import {supplyLayout} from './supply-layout.js'
import {equipment} from './gear.js'
import {cloudRadius} from './utility.js'

const rect=(c,b)=>c.fillRect(b.x-b.w/2,b.z-b.d/2,b.w,b.d)
function arrow(c,x,z,angle,color,size){
  c.save()
  c.translate(x,z)
  c.rotate(angle)
  c.beginPath()
  c.moveTo(-size*.72,size*.58)
  c.lineTo(0,-size*.54)
  c.lineTo(size*.72,size*.58)
  c.lineCap='round'
  c.lineJoin='round'
  for(const [style,line] of [['#04152a',size*.78],[color,size*.44]]){
    c.strokeStyle=style;c.lineWidth=line;c.stroke()
  }
  c.restore()
}
// The lobby and HUD use the same geometry as the simulation. Coordinates
// stay in world space so the caller can draw live positions over this layer.
export function chart(c,level,detail=false,underground=false){
  const scale=Math.min(c.canvas.width/(2*HALF_X+3),c.canvas.height/(2*HALF_Z+3))
  const w=c.canvas.width/2,h=c.canvas.height/2
  c.setTransform(scale,0,0,scale,w,h)
  c.clearRect(-w/scale,-h/scale,2*w/scale,2*h/scale)
  if(detail){
    c.fillStyle='#07192d';c.fillRect(-w/scale,-h/scale,2*w/scale,2*h/scale)
    c.lineWidth=.1;c.strokeStyle='#193650'
    for(let i=-25;i<=25;i+=5){
      c.beginPath();c.moveTo(-26,i);c.lineTo(26,i);c.moveTo(i,-24);c.lineTo(i,24);c.stroke()
    }
  }
  c.strokeStyle='#b6d5ff88';c.lineWidth=.25
  c.strokeRect(-HALF_X,-HALF_Z,2*HALF_X,2*HALF_Z)
  c.globalAlpha=underground?.28:1
  for(const b of level.boxes){
    const high=b.kind==='walk'||b.kind==='deck'
    c.fillStyle=high?'#c68c39':b.h<1?'#546f86':b.h<4?'#7592a5':'#a3b9c6'
    if(b.kind==='walk')c.globalAlpha=underground?.12:.58
    rect(c,b)
    if(high){
      c.lineWidth=.25;c.strokeStyle='#ffc75b'
      c.strokeRect(b.x-b.w/2,b.z-b.d/2,b.w,b.d)
      c.globalAlpha=underground?.28:1
    }
  }
  c.globalAlpha=1
  for(const t of level.tunnels){
    c.fillStyle=underground?'#0a7086':'#07324277'
    rect(c,footprint(t))
    c.strokeStyle='#6df7ff';c.lineWidth=detail?.34:.46;c.setLineDash([1,.72])
    c.beginPath()
    const d=t.length/2-t.ramp/2
    const angle=t.axis==='z'?0:Math.PI/2
    const x=d*Math.sin(angle),z=d*Math.cos(angle)
    c.moveTo(t.x-x,t.z-z);c.lineTo(t.x+x,t.z+z);c.stroke();c.setLineDash([])
    for(const s of [1,-1]){
      c.fillStyle='#21bcca'
      rect(c,footprint(t,t.ramp,s*d))
      arrow(c,t.x+s*x,t.z+s*z,(s===1?0:Math.PI)-angle,'#afffff',1.25)
    }
  }
  for(const l of level.ladders){
    arrow(c,l.x+l.dx*.75,l.z+l.dz*.75,Math.atan2(-l.dx,l.dz),'#ffda62',1.32)
  }
  if(detail){
    drawSupplies(c,supplyLayout(level).stations)
    for(const [i,base] of level.spawns.entries()){
      c.fillStyle=i?'#ff7550':'#51bcff'
      for(const p of base){
        c.beginPath();c.arc(p.x,p.z,.81,0,2*Math.PI);c.fill()
      }
    }
  }
}

// Distinct silhouettes keep stations and items readable on the small radar.
export function drawSupplies(c,stations=[],loot=[],y=0,clouds=[]){
  c.save()
  for(const cloud of clouds){
    if(Math.abs(y+1.58-cloud.y)>2.2)continue
    c.fillStyle='#c4ebff99';c.strokeStyle='#ceeeff';c.lineWidth=.24
    c.beginPath();c.arc(cloud.x,cloud.z,cloudRadius(cloud),0,Math.PI*2);c.fill();c.stroke()
  }
  for(const s of stations){
    c.fillStyle='#061527'
    c.fillRect(s.x-1.62,s.z-1.32,3.24,2.64)
    c.lineWidth=.35;c.strokeStyle='#4affb2'
    c.strokeRect(s.x-1.5,s.z-1.2,3,2.4)
    c.fillStyle='#4affb2'
    for(const d of [-.72,0,.72])c.fillRect(s.x+d-.22,s.z-.62,.44,1.24)
  }
  for(const item of loot){
    const dropped=item.source==='drop'
    const mod=item.source==='mod'
    const limited=equipment[item.weapon]?.limited
    c.save()
    c.translate(item.x,item.z)
    c.fillStyle=limited?equipment[item.weapon].color:dropped?'#ffca50':mod?'#ff779c':'#e398ff'
    c.strokeStyle='#100b26';c.lineWidth=.46
    c.beginPath()
    if(limited&&item.weapon==='smoke')c.arc(0,0,1.42,0,Math.PI*2)
    else if(limited){
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4,r=i%2?.85:1.95
        c.lineTo(r*Math.cos(a),r*Math.sin(a))
      }
      c.closePath()
    }
    else if(dropped)c.arc(0,0,.97,0,Math.PI*2)
    else if(mod){
      c.moveTo(-1.48,0);c.lineTo(-.74,-1.25);c.lineTo(.74,-1.25);c.lineTo(1.48,0)
      c.lineTo(.74,1.25);c.lineTo(-.74,1.25);c.closePath()
    }
    else {c.moveTo(0,-1.7);c.lineTo(1.55,0);c.lineTo(0,1.7);c.lineTo(-1.55,0);c.closePath()}
    c.fill();c.stroke()
    if(item.weapon==='smoke'){c.fillStyle='#122644';c.fillRect(-.84,-.24,1.68,.48)}
    if(mod){c.fillStyle='#33152b';c.fillRect(-.47,-.47,.94,.94)}
    if(Math.abs(y-item.y)>2)arrow(c,1.9,0,item.y>y?0:Math.PI,'#fce5ff',.93)
    c.restore()
  }
  c.restore()
}
