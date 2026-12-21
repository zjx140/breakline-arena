import * as THREE from 'three'
import { batch, stencils, texture } from './arena.js'

const black=0x111d2b, rail=0xffac1b, edge=0xffe061, blue=0x19f4ff, ice=0xd2ffff
// Baked tints keep the underground passages legible even in the night scene.
const linings={
  foundry:{wall:0x835347,deck:0x414556,frame:0x1b2635,trim:0xc65027,light:0xffb24c,tag:'FORGE'},
  lagoon:{wall:0x90c3ce,deck:0x55778d,frame:0x154271,trim:0x298ab3,light:0x8bffec,tag:'CANAL'},
  canopy:{wall:0x719782,deck:0x465d5d,frame:0x153e3a,trim:0x2c7b63,light:0xd5ff71,tag:'ROOT'},
  citadel:{wall:0xaf8574,deck:0x786562,frame:0x4a3241,trim:0x9c4435,light:0xffcf72,tag:'VAULT'},
  orbital:{wall:0x9297ba,deck:0x545984,frame:0x23234b,trim:0x685bd6,light:0xb4afff,tag:'LUNA'},
  harbor:{wall:0x668296,deck:0x465e71,frame:0x172d42,trim:0xf58133,light:0x90f5ff,tag:'DOCK'},
  canyon:{wall:0x676364,deck:0x605f61,frame:0x302e34,trim:0xac532f,light:0xffca77,tag:'MINE'},
  glacier:{wall:0x96b4cc,deck:0x64869f,frame:0x304866,trim:0xe5eff4,light:0xd7fbff,tag:'CRYO'},
  garden:{wall:0xc39972,deck:0x70686a,frame:0x3b2530,trim:0xa83d28,light:0xffd199,tag:'庭廊'},
  neon:{wall:0x443b69,deck:0x332b55,frame:0x1a1438,trim:0x682d8c,light:0xff66ed,tag:'METRO'}
}

// Work in corridor coordinates: +z runs down the long axis or away from
// the ladder. Integrate all directions and all portals into shared batches.
function axes(model,labels,atlas,x,z,dx,dz){
  const X=(u,v)=>x+dz*u+dx*v, Z=(u,v)=>z-dx*u+dz*v
  function box(u,y,v,w,h,d,color,shade=1){
    model.block(X(u,v),y,Z(u,v),dx?d:w,h,dx?w:d,color,shade)
  }
  function line(u,y,v,U,Y,V,size,color){
    model.bar(X(u,v),y,Z(u,v),X(U,V),Y,Z(U,V),size,color)
  }
  // The rendered walking surface matches the inclined collision plane.
  // Offset the bar along its normal to keep the top face exactly flush.
  function slope(u,y,v,Y,V,w,h,color){
    const pitch=(Y-y)/(V-v)
    const offset=.5*h/Math.hypot(1,pitch)
    const a=v+pitch*offset,b=V+pitch*offset
    model.bar(X(u,a),y-offset,Z(u,a),X(u,b),Y-offset,Z(u,b),dx?h:w,color,dx?w:h)
  }
  function label(u,y,v,w,h,face,text,color){
    labels.sign(X(u,v),y,Z(u,v),w,h,Math.atan2(dx,dz)+face,color,atlas.tile(text))
  }
  function chevron(u,y,v,w,height,size,color){
    for(const j of [-1,1])line(u+w*.5*j,y-height*.5,v,u,y+height*.5,v,size,color)
  }
  return {box,line,slope,label,chevron}
}

function drawLadder(ctx,l,harbor){
  const {box,line,chevron}=axes(...ctx,l.x,l.z,l.dx,l.dz)
  const H=l.h
  box(0,H/2,.037,1.47,H-.06,.075,black,.72)
  if(harbor){
    // Flush landing pads mark both approaches from the container roof.
    box(0,H+.023,-.53,1.48,.01,1.06,black)
    for(const s of [-1,1])for(const a of [.28,.65]){
      line(s*.36,H+.044,-a-.23,0,H+.044,-a,.062,edge)
    }
  }
  const count=Math.round(H/.34)
  for(const s of [-1,1]){
    // High-contrast rails and the top landing marks are visible from either side.
    box(s*.64,H/2,.115,.104,H,.144,rail,.84)
    box(s*.64,H/2,.19,.05,H-.04,.01,edge)
    box(s*.64,H+(harbor?.036:.009),harbor?-.47:-.25,.12,.017,harbor?1.1:.65,rail)
    for(let k=0;k<=count;k+=3){
      const y=.12+(H-.24)*k/count
      box(s*.64,y,.128,.17,.085,.15,0x394557)
      box(s*.64,y,.211,.077,.045,.018,ice)
    }
  }
  for(let i=0;i<count;i++){
    const y=H*(i+.5)/count
    box(0,y,.115,1.17,.075,.094,0x5a6875,.67)
    box(0,y+.025,.164,1.17,.04,.012,0xcdd5d4)
    for(const j of [-1,1]) box(.514*j,y,.17,.12,.066,.014,rail)
  }
  // Recess the climb cue so it remains readable up close.
  for(let k=2;k<count;k+=3)chevron(0,H*k/count,.096,.21,.089,.027,edge)
  // A painted double arrow at the wall indicates the direction of travel.
  box(0,.012,.88,1.37,.023,1.39,black)
  for(const s of [-1,1]){
    box(s*.65,.027,.87,.06,.015,1.35,rail)
    for(const a of [.51,1.02])line(s*.43,.043,a+.285,0,.043,a,.09,edge)
  }
}

function drawTunnel(ctx,t,id,number){
  const {box,line,slope,label,chevron}=axes(...ctx,t.x,t.z,+(t.axis==='x'),+(t.axis==='z'))
  const {width:w,length,ramp,depth}=t
  const mid=w/2,end=length/2,flat=end-ramp,floor=-depth,roof=-.42,clear=roof-floor
  const skin=linings[id]
  const harbor=id==='harbor'
  const station=harbor?'03':String(number+1).padStart(2,'0')
  const cave=id==='canyon',garden=id==='garden',neon=id==='neon'
  // Continuous retaining walls also line the two exposed ramps.
  box(0,floor-.08,0,w,.16,flat*2,skin.deck)
  box(0,roof+.207,0,w,.414,flat*2,skin.frame)
  for(const s of [-1,1]){
    // The ground tiles above the retaining wall own the y=0 surface.
    box(s*(mid+.055),floor*.5-.012,0,.11,depth-.024,length,skin.wall,.44)
    box(s*(mid-.047),floor+.22,0,.095,.44,flat*2,skin.frame)
    box(s*(mid-.102),floor+.31,0,.022,.063,flat*2,blue)
    box(s*(mid-.05),roof-.18,0,.11,.36,flat*2,skin.trim,.62)
    box(s*(mid-.155),floor+.005,0,.31,.01,flat*2,skin.frame)
    box(s*(mid-.35),floor+.007,0,.053,.014,flat*2,blue)
    box(s*(mid-.48),floor+.006,0,.054,.012,flat*2,skin.frame)
    box(s*(mid-.32),roof-.015,0,.28,.03,flat*2,skin.wall,.58)
    if(harbor){
      box(s*(mid-.12),roof-.32,0,.12,.06,flat*2,ice)
      box(s*(mid-.17),floor+.42,0,.09,.048,flat*2,skin.trim)
    }else if(cave||neon){
      for(let i=0;i<3;i++){
        box(s*(mid-.045),floor+.68+i*.111,0,.09,.071,flat*2,i===1?skin.light:skin.trim,.68)
      }
    }
  }
  // Recessed floor panels and roof ribs. The main path stays clear.
  const bays=harbor?3:Math.ceil(flat*2/3.4), span=flat*2/bays
  for(let n=0;n<bays;n++){
    const v=-flat+(n+.5)*span
    box(0,floor+.004,v,w-.99,.008,span-.042,skin.deck)
    box(0,floor+.009,v-span*.5,w-.43,.018,.035,skin.frame)
    box(0,roof-.024,v,w-.92,.048,span-.106,skin.wall,.4)
    const lamp=garden?.76:1.39
    box(0,roof-.075,v,lamp+.19,.06,.48,black)
    box(0,roof-.11,v,lamp,.061,.24,skin.light)
    box(0,roof-.145,v,lamp*.93,.01,.095,ice)
    for(const s of [-1,1]){
      box(s*(mid-.026),floor+clear*.52,v,.055,clear*.69,span-.27,skin.wall,.60)
      box(s*(mid-.092),floor+clear*.56,v,.08,.38,span-.24,skin.trim,.72)
      box(s*(mid-.152),floor+clear*.56,v,.035,.056,span-.28,skin.light)
      // Arrows point towards the nearest daylight opening from inside.
      const dir=v<0?-1:1
      const y=floor+clear*.55
      if(harbor?n!==1:v!==0)for(const a of [-1,1])
        line(s*(mid-.183),y+a*.19,v+dir*.836,s*(mid-.183),y,v+dir*1.063,.075,ice)
      if(garden){
        box(s*(mid-.128),floor+1.66,v,.127,1.34,1.22,skin.frame)
        box(s*(mid-.193),floor+1.66,v,.024,1.17,1.05,skin.light)
        for(let k=-1;k<=1;k++){
          box(s*(mid-.21),floor+1.66,v+.265*k,.02,1.21,.033,skin.frame)
          box(s*(mid-.21),floor+1.66+.29*k,v,.02,.032,1.08,skin.frame)
        }
      }else if(harbor&&n%2){
        box(s*(mid-.172),y,v,.033,.73,1.93,skin.frame)
        label(s*(mid-.194),y,v,1.65,.32,-s*Math.PI/2,'BAYLINK',ice)
        label(s*(mid-.194),y-.266,v,1.76,.095,-s*Math.PI/2,'hazard',skin.trim)
      }else if(!harbor&&n%2===0){
        box(s*(mid-.172),y,v,.033,.69,1.36,skin.frame)
        label(s*(mid-.192),y,v,1.15,.29,-s*Math.PI/2,skin.tag+' '+station,ice)
      }else{
        box(s*(mid-.139),y,v,.04,.68,1.24,skin.frame)
        for(let i=-2;i<=2;i++)box(s*(mid-.176),y+.109*i,v,.044,.053,1.03,skin.wall,.65)
      }
      box(s*(mid-.61),floor+.014,v,.095,.013,.64,skin.light)
      box(s*(mid-.61),floor+.014,v+.5,.095,.013,.21,skin.light)
    }
  }
  for(let n=0;n<=bays;n++){
    const v=-flat+span*n
    const gate=n===0||n===bays
    const color=gate?blue:skin.trim
    box(0,roof-.10,v,w,.20,.21,skin.frame,.62)
    box(0,roof-.20,v,w-.36,.04,.23,color)
    for(const s of [-1,1]){
      box(s*(mid-.11),floor+clear*.5,v,.22,clear,.22,skin.frame)
      box(s*(mid-.213),floor+clear*.5,v,.05,clear-.45,.073,color)
      if(cave||garden)line(s*(mid-.11),roof-.76,v,s*(mid-.69),roof-.06,v,.18,skin.frame)
      else line(s*(mid-.13),roof-.52,v,s*(mid-.6),roof-.10,v,.14,neon?skin.light:skin.trim)
      if(gate)box(s*(mid-.112),floor+clear*.5,v,.094,clear-.18,.267,blue)
    }
  }
  for(const s of [-1,1]){
    const face=s<0?Math.PI:0
    const y=floor/ramp, z=dist=>s*(end-dist)
    slope(0,0,z(0),floor,z(ramp),w,.14,skin.deck)
    for(let n=1;n<12;n++) {
      const a=n*ramp/12
      slope(0,y*a+.006,z(a),y*(a+.041)+.006,z(a+.041),w-.2,.02,skin.frame)
    }
    for(const j of [-1,1]){
      slope(j*(mid-.145),.011,z(0),floor+.011,z(ramp),.29,.022,skin.frame)
      slope(j*(mid-.235),.021,z(0),floor+.021,z(ramp),.067,.016,blue)
      line(j*(mid-.037),-.115,z(.26),j*(mid-.037),floor+.56,z(ramp),.077,blue)
      box(j*mid,-.05,z(ramp/2),.17,.12,ramp-.04,black)
      box(j*mid,.021,z(ramp/2),.098,.023,ramp,blue)
      for(let k=0;k<5;k++){
        const a=(k+.5)*ramp/5
        box(j*(mid-.024),-.126,z(a),.067,.068,.46,ice)
      }
      if(harbor){
        const center=z(ramp*.68)
        box(j*(mid-.032),-.81,center,.064,.69,2.09,skin.frame)
        label(j*(mid-.071),-.81,center,1.81,.34,-j*Math.PI/2,skin.tag+' '+station,ice)
        box(j*(mid-.066),-.476,center,.022,.062,2.05,skin.trim)
      }
      // Twin illuminated down-markers on low, flush edge lights.
      const u=j*(mid+.085), v=z(.58)
      box(u,.037,v,.43,.07,.38,black)
      box(u,.089,v,.36,.035,.29,blue)
      box(u,.195,v,.09,.21,.08,black)
      box(u,.63,v,.57,.71,.064,0x05334a)
      box(u,.979,v,.58,.037,.083,blue)
      for(const a of [-1,1])for(const b of [.505,.75]){
        chevron(u,b,v+.068*a,.4,-.15*s*a,.062,blue)
      }
      if(harbor){
        box(u,1.18,v,.57,.37,.068,black)
        for(const a of [-1,1])label(u,1.18,v+.04*a,.4,.23,a>0?0:Math.PI,'B1',ice)
        // Leave the middle of the lane free for a possible supply pickup.
        box(j*1.24,.008,z(-.86),.87,.015,1.66,black)
        for(const a of [-1.46,-.99,-.52])for(const k of [-1,1]){
          line(j*1.24+k*.32,.046,z(a),j*1.24,.046,z(a+.24),.09,blue)
        }
      }else for(let i=0;i<2;i++){
        const a=-1.66+i*.7
        line(j*.69,.002,z(a),0,.002,z(a+.41),.123,blue)
      }
    }
    box(0,.007,z(0),w,.014,.19,black)
    box(0,.018,z(0),w,.01,.073,blue)
    box(0,-.207,z(ramp-.012),w,.41,.06,black)
    label(0,-.208,z(ramp-.048),1.84,.27,face,number?'地下通道 '+station:'地下通道',ice)
    for(const j of [-1,1]){
      box(j*1.39,-.207,z(ramp-.061),.57,.078,.038,blue)
      chevron(j*1.39,-.088,z(ramp-.095),.24,-.074,.037,ice)
    }
  }
}

export function buildTravel(scene,level){
  if(!level.tunnels.length&&!level.ladders.length)return
  const model=batch(),labels=batch(),atlas=stencils()
  const ctx=[model,labels,atlas]
  for(const l of level.ladders)drawLadder(ctx,l,level.id==='harbor')
  level.tunnels.forEach((t,i)=>drawTunnel(ctx,t,level.id,i))
  model.finish(scene,new THREE.MeshBasicMaterial({vertexColors:true}))
  labels.finish(scene,new THREE.MeshBasicMaterial({
    vertexColors:true,map:texture(atlas.ctx),alphaTest:.32,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  }))
}
