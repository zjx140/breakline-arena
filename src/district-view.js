import {dome} from './sceneryLandmarks.js'
import {skyline,parapetRoof,growingHouse,fronds,blueDome,flue,flag} from './district-skyline.js'

const sides=[-1,1]

// Place all detail in the local frame of an ascent. Vertical step faces
// and the inclined top use the same endpoints as the collision solver.
function rise(world,a){
  const {near:m,shapes:f,lights:e,colors:c,level}=world
  const {dx,dz,length:L,width:w,h:H}=a
  const X=(u,v)=>a.x+u*dz+(v-L/2)*dx,Z=(u,v)=>a.z-u*dx+(v-L/2)*dz
  const block=(u,y,v,width,h,d,tint,model=m)=>model.block(X(u,v),y,Z(u,v),dx?d:width,h,dx?width:d,tint)
  const point=(u,y,v)=>[X(u,v),y,Z(u,v)]
  const stone=a.material==='stone'
  const side=stone?c.rim:c.body,top=stone?c.body:level.id==='canopy'?0x9e794d:c.rim
  if(a.steps){
    const dh=H/a.steps,d=L/a.steps
    for(let j=0;j<a.steps;j++){
      const y=(j+1)*dh,v=(j+.5)*d
      block(0,(y-.072)/2,v,w,y-.072,d,side)
      block(0,y-.036,v,w+.024,.072,d+.009,top)
      block(0,y-.046,v-d/2-.011,w-.16,.064,.025,stone?c.pale:c.ink)
      for(const s of sides)block(s*(w*.5-.16),y+.01,v,.19,.019,d-.032,c.accent,e)
      if(j%4===0)block(0,y-.046,v-d/2-.031,1.1,.044,.022,c.accent,e)
    }
    return
  }
  const quad=(p,q,r,s,color)=>{f.tri(p,q,r,color);f.tri(p,r,s,color)}
  const patch=(u1,u2,v1,v2,lift,color)=>{
    const y1=H*v1/L+lift,y2=H*v2/L+lift
    quad(point(u1,y1,v1),point(u1,y2,v2),point(u2,y2,v2),point(u2,y1,v1),color)
  }
  patch(-w/2,w/2,0,L,0,top)
  for(const sign of sides){
    const edge=sign*w/2
    f.tri(point(edge,0,0),point(edge,H,L),point(edge,0,L),side)
    for(let i=1;i<9;i++){
      const v=L*i/9,y=H*i/9
      block(edge,y*.43,v,.048,y*.86,.105,stone?c.pale:c.ink)
    }
    patch(edge-sign*.32,edge-sign*.02,0,L,.011,c.ink)
    patch(edge-sign*.18,edge-sign*.08,0,L,.024,c.accent)
    for(let i=0;i<4;i++){
      const v=L*(.12+i*.24)
      const p=(u,v)=>point(u,H*v/L+.025,v)
      quad(p(sign*.62,v),p(0,v+.36),p(0,v+.49),p(sign*.62,v+.13),c.pale)
    }
  }
  for(let i=1;i<13;i++)patch(-w/2+.34,w/2-.34,L*i/13,L*i/13+.036,.009,c.ink)
}

function bridge(world,b){
  const {near:m,lights:e,colors:c,level}=world
  const {x,z,w,d,h,bottom}=b
  const across=w>d,L=Math.max(w,d),wide=Math.min(w,d)
  const section=(v,y,u,l,H,W,color,model=m)=>model.block(x+(across?v:u),y,z+(across?u:v),across?l:W,H,across?W:l,color)
  const stone=b.material==='stone'
  section(0,bottom+.21,0,L,.42,wide,stone?c.body:c.ink)
  section(0,h-.065,0,L,.13,wide+.028,stone?c.pale:c.rim)
  const n=Math.ceil(L/(stone?1.2:level.id==='canopy'?.38:.84))
  for(let i=0;i<n;i++){
    const v=(i+.5)*L/n-L/2
    if(level.id==='canopy')section(v,h+.008,0,L/n-.025,.016,wide-.16,i%3?0x976545:0xac7b55)
    else section(v,h+.005,0,.028,.012,wide-.39,stone?c.rim:c.body)
    if(i%2===0)section(v,bottom-.041,0,.105,.082,wide-.08,stone?c.rim:c.body)
  }
  for(const s of sides){
    section(0,h-.24,s*(wide*.5+.02),L,.24,.062,c.paint)
    section(0,h-.30,s*(wide*.5+.06),L,.052,.04,c.accent,e)
    section(0,h+.021,s*(wide*.5-.36),L,.024,.08,c.accent,e)
    for(let i=1;i<Math.ceil(L);i++)section(i*L/Math.ceil(L)-L/2,h-.29,s*(wide*.5+.08),.082,.51,.105,stone?c.rim:c.body)
  }
}

function parapet(world,b){
  const {near:m,colors:c}=world
  const {x,z,w,d,h,bottom}=b
  const len=h-bottom
  m.block(x,bottom+len*.47,z,w,len*.94,d,c.body)
  m.block(x,h-.103,z,w+.048,.132,d+.048,c.ink)
  m.block(x,h-.113,z,w+.06,.052,d+.06,c.accent)
  const east=w>d
  for(const s of sides){
    const v=s*(Math.max(w,d)/2-.09)
    m.block(x+(east?v:0),bottom+len/2,z+(east?0:v),east?.19:w+.086,len,east?d+.086:.19,c.rim)
  }
}

function arch(p,x,y,width,height,color,offset=.05){
  const r=width/2
  p(x,y+(height-r)/2,offset,width,height-r,.059,color)
  for(let i=0;i<12;i++){
    const t=(i+.5)/12
    p(x,y+height-r+t*r,offset,width*Math.sqrt(1-t*t),r/12+.0005,.059,color)
  }
}
function banner(p,sign,x,top,w,h,c){
  p(x,top,.114,w+.37,.09,.14,c.ink)
  p(x,top-h/2,.16,w,h,.047,c.paint)
  for(const s of sides)p(x+s*w*.42,top-h/2,.19,.042,h,.016,c.accent)
  sign('◆',x,top-h*.45,.20,w*.61,w*.65,c.accent)
  p(x,top-h+.1,.194,w,.054,.022,c.accent)
}

function furnace(world,b,p,sign,width,front){
  const c=world.colors,h=b.h,high=b.kind==='hall'
  const cols=Math.max(2,Math.floor(width/1.45)),span=(width-.6)/cols
  const y=high?h*.68:h*.53,size=high?h*.30:h*.45
  p(0,y,.044,width-.51,size+.37,.11,c.ink)
  for(let i=0;i<cols;i++){
    const x=(i-(cols-1)/2)*span
    if(i%3===0&&high){
      p(x,y,.12,span-.11,size+.19,.1,c.paint)
      for(let k=-2;k<=2;k++)p(x,y+k*.21,.195,span*.5,.1,.06,c.ink)
    }else{
      p(x,y,.124,span-.12,size,.054,i%3===1?0xe1571e:c.glass,true)
      p(x,y-.32*size,.155,span-.13,size*.22,.02,0xffba52,true)
      for(const j of [-1,0,1])p(x,y+size*j*.25,.17,span-.09,.064,.046,c.ink)
    }
  }
  for(const s of sides){
    p(s*(width/2-.23),h*.49,.075,.29,h-.23,.16,c.ink)
    p(s*(width/2-.23),h*.68,.174,.095,h*.51,.055,c.accent)
  }
  if(high){
    const len=Math.min(width-.9,4.2)
    p(0,1.69,.047,len,3.38,.112,c.ink)
    for(let j=1;j<=9;j++)p(0,j*.32,.127,len-.39,.294,.059,j%2?c.body:c.rim)
    p(0,3.32,.135,len+.2,.38,.097,c.ink)
    sign('hazard',0,3.32,.192,len,.25,c.accent)
  }else{
    p(0,h-.53,.18,width*.56,.71,.1,c.ink)
    sign(front%2?'F-06':'CAST',0,h-.53,.239,width*.42,.41,c.pale)
  }
}

function coast(world,b,p,sign,w,front){
  const c=world.colors,tall=b.kind==='hall',n=Math.max(1,Math.floor((w-.56)/1.85))
  const tone=front%2===0?c.paint:0x138b93
  for(let i=0;i<n;i++){
    const u=(i-(n-1)/2)*(w-.44)/n
    const y=i===Math.floor(n/2)?.09:1.02
    arch(p,u,y,1.23,2.57-y,c.ink)
    arch(p,u,y+.06,1.04,2.39-y,tone,.09)
    for(const s of sides)p(u+s*.53,1.26,.132,.09,1.42,.079,c.pale)
    for(let k=-2;k<=2;k++)p(u+k*.173,1.38,.129,.026,.98,.03,c.ink)
    if(tall){
      p(u,b.h-1.44,.06,.96,1.39,.142,c.glass)
      for(const s of sides)p(u+s*.68,b.h-1.45,.098,.34,1.44,.09,tone)
      p(u,b.h-1.44,.145,.063,1.4,.05,c.pale)
      p(u,b.h-1.52,.15,.98,.071,.051,c.pale)
      p(u,b.h-2.2,.105,1.82,.128,.24,c.paint)
    }
  }
  if(tall){
    const sections=2*n+3,a=(w-.6)/sections
    for(let i=0;i<sections;i++){
      const x=(i-(sections-1)/2)*a,t=i%2?0xffebc8:front%2?0xff8057:c.rim
      p(x,3.14,.34,a,.135,.75,t)
      p(x,3.01,.7,a,.27,.084,t)
    }
  }else{
    p(0,2.86,.105,w-.35,.133,.21,tone)
    sign('◇',0,3.12,.087,.31,.27,tone)
  }
}
function garden(world,b,p,sign,w){
  const c=world.colors,h=b.h
  const count=Math.max(2,Math.floor(w/1.3))
  const width=(w-.35)/count
  p(0,h*.53,.05,w-.16,h-.9,.113,c.ink)
  for(let i=0;i<count;i++){
    const u=(i-(count-1)/2)*width
    p(u,h*.54,.11,width-.11,h-1.3,.083,i%2?c.glass:0x2b706f)
    p(u,h-.91,.165,width-.16,.29,.042,0x8bd7bd)
    for(let n=0;n<3;n++){
      const length=.55+world.rng()*(h-.87)*.38
      p(u+(n-1)*width*.27,.53+length/2,.176,width*.24,length,.032,[0x428e58,0x76b457,0x236349][(n+i)%3])
    }
  }
  for(const y of [.46,h*.46,h-.42])p(0,y,.193,w,.135,.091,c.pale)
  for(const s of sides){
    p(s*(w/2-.19),h*.49,.18,.29,h-.17,.129,c.ink)
    p(s*(w/2-.19),h*.61,.275,.179,.59,.072,c.accent)
  }
  p(0,h*.49,.275,2.1,.73,.115,c.paint)
  sign('BIO  7',0,h*.49,.35,1.68,.37,c.pale)
}
function bastion(world,b,p,sign,w,front){
  const c=world.colors,h=b.h,high=b.kind==='hall'
  const rows=Math.ceil(h/.57)
  for(let i=1;i<rows;i++){
    const y=h*i/rows
    p(0,y,.016,w,.026,.038,c.rim)
    for(let v=-w/2+.55+(i%2)*.76;v<w/2-.12;v+=1.52)p(v,y-h/rows*.5,.02,.024,h/rows-.026,.034,c.rim)
  }
  const height=high?3.75:2.94
  arch(p,0,.05,2.42,height,0x966149,.068)
  arch(p,0,.05,2.02,height-.26,c.ink,.106)
  for(let k=-3;k<=3;k++){
    const a=height-.51-.036*Math.abs(k*k)
    p(k*.25,a*.5,.153,.225,a,.051,k%2?0x713d30:0x66342c)
  }
  for(const y of [.65,1.95])p(0,y,.192,1.94,.132,.047,c.ink)
  p(0,height,.105,.46,.46,.19,c.pale)
  sign('◆',0,1.44,.199,.44,.44,c.accent)
  if(high){
    for(const side of sides){
      p(side*w*.33,h*.7,.063,.27,1.23,.059,c.ink)
      p(side*w*.33,h*.7,.103,.083,1.06,.037,c.light,true)
    }
    banner(p,sign,0,h-.55,1.12,Math.min(h*.32,2.62),{...c,paint:front%2?0x20486a:c.paint})
  }
}
function habitat(world,b,p,sign,w,front){
  const c=world.colors,h=b.h,high=b.kind==='hall'
  const y=h*.55
  p(0,y,.047,w-.45,h-.93,.12,c.pale)
  const base=high?h*.61:.84
  p(0,base+.59,.143,w-.18,1.14,.083,c.ink)
  const n=Math.ceil(w/1.75)
  for(let i=0;i<n;i++){
    const u=(i-(n-1)/2)*(w-.38)/n
    p(u,base+.59,.198,(w-.48)/n-.081,.93,.038,c.glass)
    p(u,base+.89,.232,(w-.48)/n-.14,.068,.041,c.light,true)
  }
  for(const s of sides){
    p(s*(w/2-.23),y-.2,.11,.34,h-.15,.26,c.ink)
    p(s*(w/2-.23),h*.75,.27,.37,.617,.12,c.paint)
    p(s*(w/2-.23),h*.23,.261,.2,.81,.042,c.accent,true)
  }
  if(high){
    for(const s of sides){
      p(s*.72,1.8,.174,1.37,3.54,.21,c.ink)
      p(s*.73,1.68,.29,1.14,3.18,.049,c.rim)
      p(s*.73,1.7,.335,.88,.47,.066,c.glass)
    }
    p(0,3.39,.31,2.25,.107,.076,c.accent,true)
  }
  p(0,h-.86,.218,2.8,.81,.09,c.paint)
  sign(front%2?'LUNA':'O  9',0,h-.86,.27,1.74,.44,c.pale)
}
const facades={foundry:furnace,lagoon:coast,canopy:garden,citadel:bastion,orbital:habitat}

function house(world,b,elevations){
  const {near:m,colors:c,level:{id}}=world
  const {x,z,w,d,h}=b
  m.block(x,h/2,z,w,h-.04,d,c.body,.66)
  m.block(x,.2,z,w+.045,.4,d+.045,c.ink)
  m.block(x,h-.12,z,w+.058,.24,d+.058,c.ink)
  m.block(x,h-.29,z,w+.062,.096,d+.062,c.accent)
  elevations(world,b,(width,p,sign,ladder,front)=>{
    if(ladder){
      for(const s of sides){
        p(s*1.48,h/2,.049,.62,h-.81,.11,c.ink)
        sign('↑',s*1.48,h*.53,.115,.42,.76,c.accent)
      }
    }else facades[id](world,b,p,sign,width,front)
  })
  if(b.kind==='deck'){
    m.block(x,h+.003,z,w-.136,.015,d-.136,id==='lagoon'||id==='citadel'?c.pale:c.rim)
    for(const s of sides){
      m.block(x+s*(w/2-.2),h+.018,z,.102,.012,d-.32,c.accent)
      m.block(x,h+.018,z+s*(d/2-.2),w-.42,.012,.102,c.accent)
    }
    for(let j=-2;j<=2;j++)m.block(x,h+.016,z+j*.72,w-.68,.01,.023,id==='canopy'?c.pale:c.body)
    return
  }
  if(id==='foundry'){
    flue(world,m,x,h,z,2.6+world.rng()*3,Math.min(w,d)*.19)
    for(const s of sides)flue(world,m,x+w*.31*s,h,z+d*.29*s,1.8+world.rng()*3.6,.38)
  }else if(id==='lagoon'){
    blueDome(m,x,h,z,Math.min(w,d)*.415)
    for(const s of sides)m.block(x+w*.4*s,h+.35,z+d*.35, .57,.72,.57,c.pale)
  }else if(id==='canopy'){
    growingHouse(world,m,x,h,z,w,d)
  }else if(id==='citadel'){
    parapetRoof(m,x,h,z,w,d,c)
    flag(world,m,x,h,z,3.65,x<0?0x177299:c.paint)
  }else{
    dome(m,x,h+.14,z,Math.min(w,d)*.43)
    m.tube(x+w*.37,h+1.67,z,.08,.12,3.4,c.ink,7)
    world.lights.tube(x+w*.37,h+3.42,z,.115,.12,.3,0xf9744c,7)
  }
}
function barricade(world,b,elevations){
  const {near:m,colors:c,level:{id},rng}=world
  const {x,z,w,d,h}=b,crate=b.kind==='crate'
  const stone=id==='lagoon'||id==='citadel',tone=crate?c.crate:c.body
  m.block(x,h/2,z,w,h-.1,d,tone,.68)
  m.block(x,.1,z,w+.052,.2,d+.052,c.ink)
  m.block(x,h-.08,z,w+.075,.16,d+.075,stone?c.pale:c.ink)
  elevations(world,b,(len,p,sign,ladder,front)=>{
    if(crate){
      for(const s of sides){
        p(s*(len/2-.14),h/2,.038,.18,h,.096,c.ink)
        p(s*(len/2-.42),h/2,.016,.1,h-.31,.064,c.rim)
      }
      p(0,h*.56,.04,len-.85,.56,.083,c.ink)
      sign(c.tag,0,h*.56,.095,len-1.02,.265,c.pale)
      sign('hazard',0,h*.24,.077,len-.94,.126,c.accent)
    }else if(len>1.7){
      if(stone){
        p(0,h-.28,.034,len,.12,.096,c.rim)
        for(let u=.32;u<len;u+=1.14){
          p(u-len/2,h*.48,.03,.061,h-.58,.078,id==='lagoon'?c.paint:c.rim)
        }
        if(h>2.3&&len>3.4){
          if(id==='citadel')banner(p,sign,0,h-.24,.85,1.81,c)
          else{
            p(0,h*.53,.07,1.41,.75,.09,c.paint)
            sign(front%2?'◈':'AZUL',0,h*.53,.121,1.14,.36,c.pale)
          }
        }
      }else{
        for(const s of sides)p(s*(len/2-.21),h*.5,.045,.29,h-.12,.14,c.rim)
        p(0,h*.57,.066,len-.66,.38,.096,c.ink)
        if(id==='foundry')sign('hazard',0,h*.57,.118,len-.85,.24,c.accent)
        else p(0,h*.58,.127,len-.96,.077,.032,c.accent,true)
        if(h>1.5)for(const s of sides)p(s*(len*.25),h-.41,.067,len*.34,.17,.1,c.paint)
      }
    }
  })
  if(!crate&&id==='canopy'&&h>1.5){
    const length=Math.max(w,d)
    for(let i=0;i<length/1.32;i++){
      const t=-length/2+.47+i*1.32
      fronds(world,m,x+(w>d?t:0),h,z+(w>d?0:t),.54+rng()*.35)
    }
  }
}

export function buildDistrict(world,elevations){
  for(const b of world.level.boxes){
    switch(b.kind){
      case 'walk':bridge(world,b);break
      case 'parapet':parapet(world,b);break
      case 'deck':case 'hall':house(world,b,elevations);break
      default:barricade(world,b,elevations)
    }
  }
  for(const a of world.level.ascents)rise(world,a)
  skyline(world)
}
