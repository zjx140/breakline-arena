import * as T from 'three'
import {batch,stencils,texture,randomSource} from './arena.js'
import {surface,atmosphere} from './scenerySky.js'
import {facets,roof,surroundings,tree,dome} from './sceneryLandmarks.js'
import {districts} from './district-themes.js'
import {buildDistrict} from './district-view.js'
import {buildInterior} from './interior-view.js'

const trim={
  canyon:{ink:0x413038,body:0x6f5651,rim:0xaa7156,accent:0xffad2b,pale:0xffdb9a,crate:0x166675},
  glacier:{ink:0x193053,body:0x345888,rim:0x6091b1,accent:0xff7920,pale:0xe3f6fe,crate:0xff6a18},
  garden:{ink:0x422e37,body:0x995237,rim:0xc47b46,accent:0xf3bd59,pale:0xf7e5bf,crate:0xa44e35},
  neon:{ink:0x14192e,body:0x3a3b62,rim:0x576793,accent:0x45f6ff,pale:0xbfdde8,crate:0x34548e}
}

// Local front elevation helpers let the same facade work on any of the
// four sides. Ladder bays are deliberately left flush down their center.
function elevations(world,b,fn) {
  const {x,z,w,d}=b
  for(let i=0;i<4;i++){
    const X=[0,1,0,-1][i], Z=[1,0,-1,0][i]
    const depth=(X?w:d)/2
    const panel=(u,y,f,a,h,t,color,light=false,shade)=>
      (light?world.lights:world.near).block(x+Z*u+X*(depth+f),y,z-X*u+Z*(depth+f),X?t:a,h,X?a:t,color,shade)
    const sign=(text,u,y,f,a,h,color)=>
      world.lettering.sign(x+Z*u+X*(depth+f),y,z-X*u+Z*(depth+f),a,h,i*Math.PI/2,color,world.atlas.tile(text))
    const ladder=b.kind==='deck'&&world.level.ladders.some(l=>l.dx===X&&l.dz===Z&&
      Math.abs(l.x-x-X*depth)<.01&&Math.abs(l.z-z-Z*depth)<.01)
    fn(X?d:w,panel,sign,ladder,i)
  }
}

function towerDeck(world,b) {
  const {level,near:m,colors:c,lights:e}=world
  const {x,z,w,d,h}=b
  const temple=level.id==='garden', neon=level.id==='neon', glacier=level.id==='glacier'
  const edge=neon?e:m
  // Keep the core inside the end caps. Sharing a face with a cap makes
  // different colours compete for the same depth, even along thin rims.
  m.block(x,h/2,z,w,h-.24,d,glacier?c.pale:c.body,.51)
  // Thin perimeter detailing avoids crossing the ladder rung plane.
  m.block(x,.23,z,w+.035,.46,d+.035,c.ink)
  edge.block(x,h-.32,z,w+.028,.11,d+.028,c.accent)
  m.block(x,h-.13,z,w+.046,.26,d+.046,c.ink)
  m.block(x,h+.001,z,w-.16,.01,d-.16,temple?c.rim:glacier?0xc2d4e0:c.rim)
  for(const s of [-1,1]){
    edge.block(x+s*(w/2-.22),h+.011,z,.10,.014,d-.34,c.accent)
    edge.block(x,h+.011,z+s*(d/2-.22),w-.36,.014,.10,c.accent)
  }
  const rows=Math.round(d/(temple?.43:.89))
  for(let j=1;j<rows;j++)m.block(x,h+.01,z+(j/rows-.5)*(d-.64),w-.64,.008,.026,c.ink)
  elevations(world,b,(a,p,sign,ladder)=>{
    const f=h-.96
    for(const side of [-1,1]){
      const u=side*(a/2-.23)
      p(u,h/2,.032,.42,h-.08,.123,c.ink)
      p(u,h*.51,.101,.23,h-.92,.045,glacier?0x6e87a1:c.rim)
      p(u,h*.69,.13,.20,.48,.03,c.accent,neon)
      p(side*a*.30,h*.47,.03,.092,h-.96,.09,c.ink)
      if(temple){
        p(side*(a/2-.55),f,.066,.095,.62,.05,c.accent)
        sign('◆',side*(a/2-.55),f-.46,.099,.33,.33,c.accent)
      }
    }
    if(ladder){
      if(!temple)for(const side of [-1,1]){
        p(side*1.68,h*.52,.018,1.04,1.5,.059,c.ink)
        sign('↑',side*1.68,h*.52,.056,.55,.97,c.accent)
      }
      return
    }
    const center=a*.55
    p(0,h*.5,.019,center,h-1,.053,c.ink)
    p(0,h*.5,.058,center-.15,h-1.15,.04,temple?0x702d24:c.body)
    const count=Math.ceil(center/.35)
    for(let j=1;j<count;j++)p(center*(j/count-.5),h*.5,.091,.047,h-1.17,.043,c.ink)
    if(temple){
      for(const y of [.86,h-.82])p(0,y,.118,center,.15,.056,c.rim)
      p(0,h*.51,.127,.24,h-1.11,.052,c.ink)
      for(const s of [-1,1])p(s*.3,h*.50,.142,.135,.3,.055,c.accent)
    }else{
      p(0,h*.58,.129,center-.28,1.31,.056,c.ink)
      sign(glacier?'STATION':neon?'天  街':'M I N E',0,h*.58,.16,center-.59,.56,c.pale)
      sign('hazard',0,.77,.16,center-.26,.24,c.accent)
    }
  })
}

function skywalk(world,b) {
  const {near:m,lights:e,level,colors:c}=world
  const {x,z,w,d,h,bottom}=b
  const neon=level.id==='neon'
  m.block(x,(h+bottom)/2-.025,z,w,h-bottom-.05,d,c.ink)
  m.block(x,h-.036,z,w+.02,.071,d+.02,c.rim)
  const alongX=w>d, len=Math.max(w,d)
  const n=Math.round(len/.85)
  for(let i=0;i<n;i++){
    const k=((i+.5)/n-.5)*len
    m.block(x+(alongX?k:0),h+.005,z+(alongX?0:k),alongX?.025:w-.23,.015,alongX?d-.23:.025,c.ink)
    m.block(x+(alongX?k:0),bottom-.014,z+(alongX?0:k),alongX?.1:w-.06,.09,alongX?d-.06:.1,c.body)
  }
  elevations(world,b,(a,p,sign)=>{
    if(a<5)return
    p(0,h-.15,.024,a,.096,.063,c.accent,neon)
    p(0,h-.477,.03,a,.08,.062,c.rim)
    for(let j=-6;j<=6;j++)p(j,h-.31,.065,.11,.485,.096,c.rim)
    p(0,h-.41,.11,3.16,.63,.138,c.ink)
    sign(neon?'SKY WALK':'C A N Y O N',0,h-.41,.182,2.78,.32,c.accent)
  })
  const edge=neon?e:m
  for(const s of [-1,1]){
    const X=alongX?x:x+s*(w/2-.22),Z=alongX?z+s*(d/2-.22):z
    edge.block(X,h+.016,Z,alongX?w:.11,.014,alongX?.11:d,c.accent)
    e.block(X,bottom-.073,Z,alongX?w:.062,.029,alongX?.062:d,c.accent)
  }
}

function barrier(world,b){
  const {near:m,level,colors:c}=world
  const {x,z,w,d,h,kind}=b
  const garden=level.id==='garden',ice=level.id==='glacier', neon=level.id==='neon'
  const base=kind==='crate'?c.crate:garden?0xa6a39b:ice?c.pale:c.rim
  m.block(x,h/2,z,w,h-.16,d,base,.57)
  for(const y of [.072,h-.072])m.block(x,y,z,w+.071,.144,d+.071,garden&&kind==='low'?0x546667:c.ink)
  if(ice)m.block(x,h-.025,z,w+.11,.072,d+.11,0xf9faff)
  elevations(world,b,(a,p,sign)=>{
    if(kind==='crate'){
      for(const s of [-1,1]){
        p(s*(a/2-.094),h/2,.03,.143,h-.17,.074,c.ink)
        p(s*(a/2-.38),h/2,.034,.116,h-.17,.097,garden?c.ink:c.rim)
        p(s*(a/2-.38),h-.3,.092,.12,.25,.021,c.accent,neon)
      }
      for(let j=1;j<6;j++)p(0,h*j/6,.011,a-.2,.034,.049,c.ink)
      p(0,h*.6,.057,a-.98,.60,.11,c.ink)
      sign(garden?'雲':ice?'A-6':neon?'光速':'ORE',0,h*.60,.117,garden?.42:a-1.18,.38,c.pale)
    }else if(garden){
      p(0,.59,.022,a,.14,.051,c.body)
      for(let i=-1;i<=1;i++)p(i*a*.27,.34,.022,.081,.36,.056,0x666d75)
    }else{
      p(0,.56,.021,a,.337,.056,c.ink)
      if(neon)p(0,.54,.06,a-.21,.114,.033,0xff60bb,true)
      else sign('hazard',0,.565,.055,a-.17,.27,c.accent)
    }
  })
}

function sandstone(world,b) {
  const {near:m,shapes:f,rng}=world
  const {x,z,w,d,h,kind}=b
  const hall=kind==='hall'
  const colors=[0x994120,0xca592c,0xd56c37,0x9f442d,0xe37b42,0xf39451,0xdd7136,0xffb973]
  const cuts=[0,.11,.33,.47,.51,.67,.81,.93,1]
  // Chamfered edges and offset, irregular strata preserve the AABB footprint.
  const shape=[[-1,-.7],[-.82,-1],[0,-1],[.73,-1],[1,-.83],[1,0],[1,.77],[.79,1],[0,1],[-.76,1],[-1,.68],[-1,0]]
  const corner=shape.map(()=>rng()-.5)
  let last
  for(let i=0;i<cuts.length;i++){
    const r=i===0?1.025:i===cuts.length-1?.905:.976+rng()*.051
    const ring=shape.map(([u,v],j)=>{
      const noise=(rng()-.5)*.031
      return [x+u*w*(r+noise)*.5,(cuts[i]+(i&&i<cuts.length-1?corner[j]*.056+noise*.54:0))*h,z+v*d*(r-noise)*.5]
    })
    if(last)f.join(last,ring,colors[i-1])
    last=ring
  }
  f.cap(last,0xe9965a)
  if(hall){
    const sx=x+.18*w*(rng()-.5)
    m.tube(sx,h+.24,z,.27,.36,.61,0x507547,7)
    m.tube(sx,h+.79,z,.16,.27,.49,0x97a253,6)
    for(const s of [-1,1])m.bar(sx,h+.23,z,sx+.4*s,h+.53,z+.05,.21,0x669152)
    return
  }
  elevations(world,b,(a,p,sign,_,i)=>{
    if(i%2)return
    const y=h*.55
    p(0,y,.07,a*.69,1.14,.134,0x513a37)
    p(0,y+.46,.14,a*.69-.04,.11,.045,0xffac34)
    sign(b.z>0?'C-01':'C-02',0,y-.07,.146,a*.5,.52,0xffcc72)
  })
}

function lampion(m,e,x,y,z,s=1) {
  m.tube(x,y+.48*s,z,.018,.018,.43*s,0x683729,6)
  e.tube(x,y+.175*s,z,.18*s,.32*s,.35*s,0xff5729,9)
  e.tube(x,y-.175*s,z,.32*s,.18*s,.35*s,0xfc462b,9)
  for(const side of [-1,1])m.tube(x,y+side*.362*s,z,.2*s,.2*s,.10*s,0x6b3628,8)
  m.tube(x,y-.52*s,z,.04*s,.067*s,.24*s,0xf7b343,6)
}

function pavilion(world,b,index){
  const {near:m,shapes:f,lights:e,rng}=world
  const {x,z,w,d,h,kind}=b
  const hall=kind==='hall', center=x===0&&z===0
  const beam=0x8e3527,chili=0xc5482e,dark=0x3d3440,egg=0xffebc9
  const top=hall?h-1.04:h-.34
  m.block(x,top*.5,z,w,top,d,egg,.74)
  m.block(x,.41,z,w+.062,.82,d+.062,0x79847c)
  m.block(x,.91,z,w+.09,.18,d+.09,dark)
  m.block(x,top-.28,z,w+.14,.47,d+.14,beam)
  m.block(x,top-.07,z,w+.26,.13,d+.26,0xc68846)
  elevations(world,b,(a,p,sign,unused,i)=>{
    const n=Math.ceil(a/3.9)
    for(let j=0;j<=n;j++){
      const u=(j/n-.5)*(a-.26)
      p(u,top*.5,.027,.23,top-.12,.18,chili)
      p(u,.29,.08,.27,.58,.18,dark)
      p(u,top-.53,.1,.38,.25,.23,beam)
      p(u,top-.36,.15,.49,.12,.26,0xc68846)
    }
    if(hall){
      const width=a/n-.62
      for(let j=0;j<n;j++){
        const u=((j+.5)/n-.5)*a
        const door=j===Math.floor(n/2)
        const base=door?.14:1.28,H=top-.98-base,Y=base+H/2
        p(u,Y,.026,width,H,.092,dark)
        p(u,Y,.081,width-.17,H-.18,.042,door?beam:0xe3b46d)
        if(door){
          p(u,Y,.113,.084,H,.037,dark)
          for(const s of [-1,1]){
            p(u+s*.23,Y,.123,.079,.22,.05,0xe0a03b)
            p(u,Y+s*H*.29,.132,width,.13,.062,dark)
          }
        }else{
          for(let k=-3;k<=3;k++)p(u+width*k/8,Y,.11,.047,H,.058,beam)
          for(let k=-1;k<=1;k++)p(u,Y+H*k*.25,.141,width,.051,.04,beam)
        }
      }
      p(0,top-.62,.18,2.62,.76,.088,dark)
      p(0,top-.62,.23,2.48,.65,.03,0x184443)
      sign(center?'凌 云 阁':z>0?'青 松 院':'春 华 庭',0,top-.62,.254,1.97,.45,0xffcf6c)
      if(a>4&&i%2===0)for(const s of [-1,1]){
        const u=(a*.5-.37)*s
        const side=i===0?1:-1
        lampion(m,e,x+u,top-1.01,z+side*(d*.5+.32),1.13)
      }
    }else if(a>=3){
      const n=Math.max(1,Math.floor(a/3.2))
      for(let j=0;j<n;j++){
        const u=((j+.5)/n-.5)*a
        p(u,1.76,.018,1.38,.98,.044,beam)
        p(u,1.76,.049,1.21,.84,.037,0x35535a)
        for(let k=-2;k<=2;k++)p(u+k*.21,1.76,.076,.052,.85,.046,0xa75b35)
        p(u,1.76,.11,1.21,.056,.049,0xc38047)
      }
    }
  })
  if(hall){
    roof(m,f,x,top,z,w+1,d+1,h-top)
    if(center){
      m.block(x,h+.95,z,2.96,1.84,2.96,beam)
      m.block(x,h+1,z,3.02,.78,3.02,dark)
      roof(m,f,x,h+1.94,z,4.65,4.65,1.12)
      m.tube(x,h+3.86,z,.02,.17,1.63,0xb5782b,7)
    }
  }else{
    m.block(x,h-.22,z,w+.42,.29,d+.42,0x255464)
    m.block(x,h-.034,z,w+.13,.093,d+.13,0x3c746c)
    const axis=w>d, length=Math.max(w,d)
    for(let j=.21;j<length;j+=.31){
      const u=j-length*.5
      m.block(x+(axis?u:0),h+.025,z+(axis?0:u),axis?.083:w+.17,.083,axis?d+.17:.083,0x386663)
    }
    if(length>5){
      m.tube(x,h+.22,z,.6,.46,.5,0x954436,8)
      m.tube(x,h+.46,z,.64,.64,.1,0xb97940,8)
      m.tube(x,h+.53,z,.54,.54,.07,0x56672c,8)
      tree(m,x,h+.35,z,3.24,rng,index%2===0)
    }
  }
}

function research(world,b,index){
  const {near:m,lights:e,colors:c}=world
  const {x,z,w,d,h,kind}=b
  const big=kind==='hall'
  const tint=big?0xd8ebf3:0xbcdee6
  m.block(x,h/2,z,w,h,d,tint,.81)
  const band=(y,H,color,r=.062)=>m.block(x,y,z,w+r,H,d+r,color)
  band(.5,1,c.body)
  band(1.11,.15,c.accent)
  band(h-.24,.38,c.body,.16)
  band(h-.06,.17,0xf4ffff,.32)
  elevations(world,b,(a,p,sign,_,i)=>{
    for(const s of [-1,1]){
      const u=(a/2-.16)*s
      p(u,h/2,.022,.255,h-.13,.158,c.body)
      p(u,1.58,.11,.27,.23,.043,c.accent)
    }
    const n=Math.ceil(a/1.06)
    for(let j=1;j<n;j++)p((j/n-.5)*a,h*.52,.018,.035,h*.78,.027,0x8eb3c6)
    if(big){
      const Y=h-1.51
      p(0,Y,.051,a-.66,1.49,.14,c.ink)
      const panes=Math.ceil((a-.73)/1.73)
      for(let j=0;j<panes;j++){
        const u=((j+.5)/panes-.5)*(a-.64)
        p(u,Y,.124,(a-.64)/panes-.096,1.21,.047,0x437995,false,.29)
        p(u,Y+.34,.161,(a-.64)/panes-.12,.057,.023,0x87ecff,true)
      }
      p(0,Y+.89,.12,a-.36,.14,.39,c.accent)
      const door=a>5?1.8:Math.max(1.36,a*.48), u=a>5?a*.5-1.84:0
      p(u,1.4,.056,door+.31,2.8,.12,c.ink)
      p(u,1.37,.139,door,2.62,.06,c.accent)
      p(u,1.85,.182,door-.42,.41,.04,c.ink)
      p(u,1.26,.18,.07,2.54,.05,c.body)
      p(u,2.92,.103,door+.32,.08,.083,0xeeffff,true)
      if(a>5){
        const left=-a*.5+1.8, count=z>0?'01':'02'
        p(left,2.08,.064,2.29,1.62,.067,0xeaf6ff)
        sign(count,left,2.22,.102,1.5,.96,c.body)
        sign('GLACIER',left,1.51,.103,1.61,.23,c.body)
        if(a>9){
          p(-.24,2.14,.042,3.06,1.37,.091,c.body)
          for(let j=0;j<6;j++)p(-.24,1.61+j*.21,.12,2.9,.119,.094,0x8aa8bd)
        }
      }
    }else if(a>=2.5){
      const u=-(a/2-1.17)
      p(u,h-.94,.047,1.44,.75,.06,c.body)
      sign('A-' + (index%4+1),u,h-.94,.082,1.14,.45,c.pale)
      if(a>4){
        p(-u,h-.94,.063,1.66,.9,.076,c.ink)
        for(let j=-2;j<=2;j++)p(-u,h-.94+.15*j,.11,1.51,.071,.037,c.rim)
      }
    }
  })
  if(!big)return
  if(w>9)dome(m,x,h,z,Math.min(w,d)*.37)
  const X=x+.37*w
  m.tube(X,h+1.79,z,.045,.13,3.68,c.ink)
  m.block(X,h+2.43,z,1.94,.11,.11,c.body)
  m.block(X,h+3.03,z,1.04,.09,.1,c.body)
  e.block(X,h+3.69,z,.19,.32,.19,0xff553e)
}

function market(world,b,index){
  const {near:m,lights:e,colors:c}=world
  const {x,z,w,d,h,kind}=b
  const tall=kind==='hall', short=kind==='block'
  const accent=x>0?0x45deff:0xff52bb
  const word=['光 速','夜 行','霓 虹','合 成','天 空','街 区','電 玩','星 辰'][index%8]
  const body=[0x493664,0x345973,0x485077,0x504276][index%4]
  m.block(x,h/2,z,w,h,d,body,.49)
  m.block(x,.23,z,w+.085,.46,d+.085,c.ink)
  m.block(x,h-.15,z,w+.17,.32,d+.17,c.ink)
  e.block(x,h-.33,z,w+.103,.074,d+.103,accent)
  elevations(world,b,(a,p,sign,_,i)=>{
    const alt=i%2===0, g=alt?accent:0xe3b351
    for(const s of [-1,1]){
      const u=s*(a/2-.14)
      p(u,h/2,.045,.22,h-.16,.13,c.ink)
      p(u,h*.53,.124,.042,h-.97,.043,accent,true)
    }
    const roll=(i+index)%3===0
    p(0,1.16,.038,a-.58,2.18,.097,c.ink)
    if(roll){
      for(let j=0;j<11;j++)p(0,.225+j*.17,.092,a-.8,.138,.057,body)
    }else{
      const n=Math.ceil(a/1.41)
      for(let j=0;j<n;j++){
        const u=((j+.5)/n-.5)*(a-.68)
        p(u,1.25,.1,(a-.68)/n-.089,1.55,.063,alt?0x79519f:0x4b67a1)
        p(u,1.81,.14,(a-.68)/n-.15,.14,.02,g,true)
        p(u,.92,.14,(a-.68)/n-.15,.047,.02,0x59c5ef,true)
      }
    }
    const hLabel=tall?1.35:Math.min(.91,h-2.32)
    p(0,2.18+hLabel*.5,.12,a-.46,hLabel,.142,c.ink)
    sign(alt?word:short?'M E T R O':'N I G H T',0,2.18+hLabel*.5,.195,Math.min(a-.63,tall?4.2:2.6),hLabel*.68,g)
    p(0,2.18+hLabel,.21,a-.51,.057,.113,g,true)
    if(!tall)return
    const rows=Math.floor((h-3.6)/1.65),cols=Math.ceil(a/1.7)
    for(let j=0;j<rows;j++){
      const y=4.5+j*1.65
      p(0,y,.046,a-.62,1.06,.089,c.ink)
      for(let k=0;k<cols;k++){
        const u=((k+.5)/cols-.5)*(a-.68)
        const lit=(i*11+j*5+k*2+index)%7<2
        p(u,y,.105,(a-.68)/cols-.14,.89,.04,lit?(alt?0x8850be:0xc07672):0x233856,lit)
        if(lit)p(u,y+.32,.139,(a-.68)/cols-.16,.09,.03,g,true)
      }
    }
    if(a>5&&alt){
      const u=-a*.5+.99
      p(u,h-2.65,.19,1.33,3.91,.20,0x241836)
      for(const s of [-1,1])p(u+s*.59,h-2.65,.31,.049,3.72,.033,g,true)
      for(let j=0;j<2;j++)sign(word[j*2],u,h-1.87-j*1.43,.30,.89,1.08,g)
    }
  })
  if(tall){
    m.block(x,h+.65,z,w*.58,1.33,d*.68,c.ink)
    e.block(x,h+1.15,z,w*.59,.079,d*.69,accent)
    m.tube(x+.9,h+2,z,.083,.107,3.9,c.body)
    e.tube(x+.9,h+4,z,.11,.11,.41,0xff5634)
  }
}

function border(world){
  const {near:m,level,colors:c,rng,lights:e}=world
  for(let i=0;i<4;i++){
    const X=[0,1,0,-1][i],Z=[1,0,-1,0][i]
    const half=X?24:26
    const block=(u,y,f,w,h,d,color,lit=false)=>
      (lit?e:m).block(u*Z+X*(26+f),y,-u*X+Z*(24+f),X?d:w,h,X?w:d,color)
    const count=Math.round(half/2),span=half*2/count
    if(level.id==='garden'){
      block(0,1.38,.21,half*2+.43,2.77,.42,0xffedcb)
      block(0,.38,.20,half*2+.47,.77,.46,0x628175)
      block(0,2.72,.19,half*2+.56,.32,.61,0x944530)
      block(0,2.97,.21,half*2+.87,.25,.92,0x254955)
      block(0,3.13,.21,half*2+.57,.14,.60,0x3f7569)
      for(let j=0;j<count;j++){
        const u=j*span-half
        block(u,1.52,.15,.28,3.06,.59,0xb74026)
        if(j%2===0)tree(m,Z*u+X*28.7,0,-X*u+Z*26.8,5.7+rng()*2.63,rng,j%4===0)
        else lampion(m,e,Z*u+X*25.84,2,-X*u+Z*23.84,.88)
      }
    }else if(level.id==='canyon'){
      for(let j=0;j<count;j++){
        const u=span*(j+.5)-half
        const H=.72+rng()*1.76
        // Stagger adjoining strata. Their height-dependent tints differ
        // even when the two blocks share exactly the same base colour.
        const depth=1.51+(j%2)*.045
        for(let k=0;k<3;k++)block(u+(rng()-.5)*.14,H*(k+.5)/3,depth+k*.21,span+.17,H/3+.024,3,
          [0xaa492c,0xd86936,0xffac62][k])
        block(u,1.46,.065,.17,2.92,.23,c.ink)
        for(const y of [1.46,2.11,2.56])block(u+span/2,y,.024,span,.054,.061,c.rim)
      }
    }else{
      const ice=level.id==='glacier'
      block(0,.78,.22,2*half+.44,1.56,.44,ice?0x9fbcda:c.body)
      block(0,1.55,.20,2*half+.52,.14,.55,ice?0xf2ffff:0x50ddff,!ice)
      block(0,.33,.19,2*half+.46,.36,.48,c.ink)
      for(let j=0;j<count;j++){
        const u=span*(j+.5)-half
        block(u,1.40,.18,.27,2.8,.4,c.body)
        block(u,2.45,.21,span,.11,.14,c.ink)
        block(u,2.78,.17,.17,.18,.31,ice?c.accent:0xff60e0,!ice)
        if(ice){
          const H=1.1+rng()*3
          m.tube(Z*u+X*29,H*.5,-X*u+Z*27,.08,2.1,H,0xabefff,5)
        }else{
          block(u,.93,.018,span-.63,.66,.074,c.ink)
          block(u,.93,-.026,span-.78,.07,.031,j%3===0?0xff4fb0:0x52c8ff,true)
        }
      }
    }
  }
}

export function buildLandscape(scene,level){
  if(level.floors)return buildInterior(scene,level)
  const animate=atmosphere(scene,level.id)
  surface(scene,level)
  const world={
    level,colors:districts[level.id]??trim[level.id],rng:randomSource(901),near:batch(),far:batch(),lights:batch(),
    lettering:batch(),atlas:stencils(),shapes:facets(),distant:facets()
  }
  if(districts[level.id])buildDistrict(world,elevations)
  else{
    const main={canyon:sandstone,glacier:research,garden:pavilion,neon:market}[level.id]
    level.boxes.forEach((b,i)=>{
      switch(b.kind){
        case 'deck':towerDeck(world,b);break
        case 'walk':skywalk(world,b);break
        case 'low':case 'crate':case 'post':barrier(world,b);break
        default:main(world,b,i)
      }
    })
    border(world)
    surroundings(world)
  }
  const matte=new T.MeshLambertMaterial({vertexColors:true})
  world.near.finish(scene,matte,true,true)
  world.far.finish(scene,matte)
  world.shapes.finish(scene,true)
  world.distant.finish(scene,false)
  world.lights.finish(scene,new T.MeshBasicMaterial({vertexColors:true}))
  world.lettering.finish(scene,new T.MeshBasicMaterial({
    map:texture(world.atlas.ctx),vertexColors:true,transparent:true,depthWrite:false,
    alphaTest:.067,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  }))
  return animate
}
