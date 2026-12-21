import * as T from 'three'
import {batch,canvas,randomSource,stencils,texture} from './arena.js'
import {buildLifts} from './lift-view.js'
import {FLOOR,liftPoint,liftName} from './lifts.js'

const tau=Math.PI*2
const sides=[-1,1]
const themes={
  mall:{wall:0xffeed5,metal:0xb0c5cb,trim:0x18465e,tile:0x587080,accent:0xf59242,light:0xffdc95,glass:0x348499,
    shade:0xc5e4ed,ground:'#e3d1bc',line:'#918982',stripe:'#b87d48',signal:'#196177',names:['MINT','ARCO','柚 巷','VIA','NOVA','岛 屿']},
  residence:{wall:0xefe4c9,metal:0x9cae9f,trim:0x24463f,tile:0x966848,accent:0xc18b4d,light:0xffe6a4,glass:0x63928e,
    shade:0xc7dac6,ground:'#b1805b',line:'#593e32',stripe:'#d7b584',signal:'#275450',names:['客 厅','会所','茶 室','书 吧']},
  library:{wall:0xe2c296,metal:0x94adc4,trim:0x13364b,tile:0x446480,accent:0xb6733a,light:0xffd481,glass:0x387699,
    shade:0xaccfe8,ground:'#91aebc',line:'#566378',stripe:'#c89b59',signal:'#103c59',names:['阅 览','SCIENCE','藏 书','ARCHIVE']},
  hotel:{wall:0xeed8ae,metal:0xc5a777,trim:0x1d2e42,tile:0x433248,accent:0xc99544,light:0xffd591,glass:0x315269,
    shade:0xefd2b6,ground:'#c4ad95',line:'#624740',stripe:'#efb75c',signal:'#712642',names:['LOUNGE','云 庭','ROYAL','酒 廊']},
  station:{wall:0xbed1d7,metal:0x9eaeba,trim:0x143344,tile:0x486271,accent:0x0c9e99,light:0x91fcf4,glass:0x22516d,
    shade:0xb4d9ee,ground:'#8d9ea9',line:'#425661',stripe:'#f8cd54',signal:'#116968',names:['出口 EXIT','换 乘','CENTRAL','环 线']}
}

// Inlaid floor plans are drawn into a single texture per storey. Wide
// contact shadows and light pools keep the interior readable on low settings.
function floorMap(level,n,c){
  const ctx=canvas(1536,1536),rng=randomSource(601+n)
  const {id}=level
  const wood=id==='residence',hotel=id==='hotel',train=id==='station'
  ctx.translate(768,768);ctx.scale(1536/52,1536/48)
  const rect=(x,z,w,d,tint)=>{ctx.fillStyle=tint;ctx.fillRect(x-w/2,z-d/2,w,d)}
  rect(0,0,52,48,c.line)
  const W=wood?2.7:train?1:2,D=wood?.4:train?1:2
  for(let i=0;i<48/D;i++)for(let x=-27+(wood&&i%2?1.35:0);x<28;x+=W){
    const z=-24+(i+.5)*D
    rect(x,z,W-.021,D-.021,c.ground)
    rect(x,z,W-.03,D-.03,'rgba(43,29,44,'+rng()*.107+')')
    if(wood)rect(x,z+.13,W-.08,.028,'#5136282b')
    else rect(x,z+D*.5-.045,W-.08,.04,'#ffffed57')
  }
  if(train){
    for(const s of sides){
      for(const k of [18.95,19.35])rect(k*s,0,.14,46,c.stripe)
      for(let i=-22;i<22;i+=.5)rect(19.13*s,i,.14,.22,'#fbd35e')
      rect(0,s*16.7,37.9,.22,c.stripe)
      rect(0,s*17.04,37.9,.12,'#fef7cd')
    }
  }else{
    for(const s of sides){
      if(hotel||wood){
        rect(0,18.8*s,51,2.88,c.signal)
        for(const q of sides)rect(0,s*18.8+q*1.25,51,.085,c.stripe)
      }else for(const u of [17.5,17.87]){
        rect(0,s*u,52,.095,c.signal)
        rect(u*s,0,.095,35,c.stripe)
      }
    }
    if(!n){
      const r=id==='library'?4.6:id==='mall'?5.45:3.8
      for(let k=0;k<5;k++){
        ctx.beginPath();ctx.arc(0,0,r-[0,.22,.45,.58,1.14][k],0,tau)
        ctx.strokeStyle=k%2?c.stripe:c.signal;ctx.lineWidth=k===1?.23:.07;ctx.stroke()
      }
      ctx.save()
      for(let i=0;i<32;i++){
        ctx.rotate(tau/32)
        rect(0,r-.85,i%4?.08:.2,.47,i%4?c.signal:c.stripe)
        if(i%4===0&&id!=='library'){
          ctx.fillStyle=i%8===0?c.signal:c.stripe
          ctx.beginPath();ctx.moveTo(0,.28);ctx.lineTo(.42,r*.38);ctx.lineTo(0,r*.73)
          ctx.lineTo(-.42,r*.38);ctx.fill()
        }
      }
      ctx.restore()
      if(id==='library'){
        for(const s of sides){
          ctx.fillStyle=c.signal
          ctx.beginPath();ctx.moveTo(.08*s,-1.48);ctx.lineTo(2.6*s,-2.05);ctx.lineTo(2.6*s,1.3)
          ctx.lineTo(.08*s,1.91);ctx.closePath();ctx.fill()
          ctx.fillStyle=c.stripe
          for(let j=0;j<5;j++){
            const z=j*.46-1
            ctx.beginPath();ctx.moveTo(s*.46,z);ctx.lineTo(s*2.13,z-.37);ctx.lineTo(s*2.13,z-.3)
            ctx.lineTo(s*.46,z+.07);ctx.fill()
          }
        }
      }
    }
    if(wood||hotel)for(const b of level.boxes){
      if(b.storey!==n||!['desk','bed'].includes(b.kind))continue
      const w=b.w+1.32,d=b.d+1.29
      for(const [margin,paint] of [[0,'#55332c'],[.08,c.stripe],[.16,c.signal],[.28,c.stripe],[.33,c.signal]])
        rect(b.x,b.z,w-margin*2,d-margin*2,paint)
    }
  }
  for(const s of sides){
    const g=ctx.createLinearGradient(0,s*20,0,s*24)
    g.addColorStop(0,'#11162600');g.addColorStop(1,'#15253963')
    rect(0,s*22,52,4,g)
  }
  for(const [i,s] of level.shafts.entries()){
    const pt=liftPoint(s,0,3.08)
    ctx.save();ctx.translate(pt.x,pt.z)
    ctx.rotate(Math.atan2(s.dx,s.dz))
    rect(0,0,3.98,1.47,c.signal)
    rect(0,.64,3.96,.086,c.stripe)
    ctx.font='bold .79px Arial'
    ctx.fillStyle='#fff4df';ctx.textAlign='center'
    ctx.fillText('LIFT  '+liftName(i),0,.22)
    ctx.restore()
  }
  for(const b of level.boxes){
    if(b.storey!==n)continue
    for(let i=0;i<13;i++){
      const r=.015+i*i*.006
      ctx.beginPath();ctx.roundRect(b.x-b.w/2-r,b.z-b.d/2-r,b.w+2*r,b.d+2*r,r)
      ctx.fillStyle='rgba(15,21,34,.058)';ctx.fill()
    }
  }
  for(const s of level.shafts){
    for(let i=0;i<7;i++)rect(s.x,s.z,4.6+i*.094,4.6+i*.094,'#1820330e')
  }
  for(const b of level.ascents)if(b.floor===n){
    ctx.save()
    ctx.translate(b.x-b.dx*b.length/2,b.z-b.dz*b.length/2)
    ctx.rotate(Math.atan2(b.dx,-b.dz))
    rect(0,.54,b.width,1.06,'#12283ae3')
    for(const q of sides){
      ctx.beginPath();ctx.moveTo(q*.73,.8);ctx.lineTo(0,.22);ctx.lineWidth=.148;ctx.strokeStyle='#ffcf6c';ctx.stroke()
    }
    ctx.restore()
  }
  const pixels=ctx.getImageData(0,0,1536,1536)
  for(let i=0;i<pixels.data.length;i+=4){
    const d=(rng()-.5)*10
    for(let j=0;j<3;j++)pixels.data[i+j]+=d
  }
  ctx.putImageData(pixels,0,0)
  return texture(ctx)
}

function floorSurface(world,n){
  const {level,scene,c}=world
  const positions=[],uv=[],index=[]
  for(const {x,z,w,d} of level.galleries[n]){
    const i=positions.length/3
    for(const [s,t] of [[-1,-1],[-1,1],[1,1],[1,-1]]){
      const X=x+s*w/2,Z=z+t*d/2
      positions.push(X,FLOOR*n,Z)
      uv.push(X/52+.5,.5-Z/48)
    }
    index.push(i,i+1,i+2,i,i+2,i+3)
  }
  const geom=new T.BufferGeometry()
  geom.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geom.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geom.setIndex(index);geom.computeVertexNormals()
  const floor=new T.Mesh(geom,new T.MeshLambertMaterial({map:floorMap(level,n,c)}))
  floor.receiveShadow=true
  scene.add(floor)
}

// Short rail bases leave a clear downward line of fire across open atria.
function balustrade(world,b){
  const {m,e,c}=world
  const {x,z,w,d,h,bottom}=b,len=Math.max(w,d)
  if(len<.08)return
  const east=w>d,height=h-bottom
  m.block(x,bottom+height*.47,z,w,height*.94,d,c.trim)
  m.block(x,h-.046,z,w+.051,.092,d+.051,c.accent)
  if(b.kind!=='stairRail')e.block(x,h-.127,z,w+.038,.036,d+.038,c.light)
  if(b.kind==='balcony'){
    const count=Math.max(1,Math.round(len/2.3))
    for(let j=0;j<count;j++){
      const u=len*((j+.5)/count-.5)
      m.block(x+(east?u:0),bottom+height*.445,z+(east?0:u),east?.078:w+.066,height*.89,east?d+.066:.078,c.metal)
    }
  }
}

function stairway(world,a){
  const {m,e,c}=world
  const {h:H,bottom:Y,width:w,steps:N,length:L,dx,dz,x,z}=a
  const p=(u,v,h)=>[x+dz*u+dx*(v-L/2),Y+h,z-dx*u+dz*(v-L/2)]
  const W=L/N,D=H/N
  for(let j=0;j<N;j++){
    const h=(j+1)*D,v=(j+.5)*W
    m.block(...p(0,v,(h-.062)/2),dx?W:w,h-.062,dz?W:w,c.trim)
    m.block(...p(0,v,h-.031),dx?W+.012:w+.04,.062,dz?W+.012:w+.04,c.tile)
    m.block(...p(0,v-W*.5-.008,h-.058),dx?.03:w-.15,.043,dz?.03:w-.15,c.wall)
    for(const side of sides)e.block(...p(side*(w/2-.14),v,h+.007),dx?W-.035:.155,.012,dz?W-.035:.155,0xffc560)
  }
  for(const s of sides){
    const u=s*(w/2-.048)
    for(let i=0;i<=4;i++){
      const v=L*i/4
      m.bar(...p(u,v,H*i/4+.022),...p(u,v,H*i/4+.92),.061,c.trim)
    }
    m.bar(...p(u,0,.92),...p(u,L,H+.92),.088,c.accent)
  }
}

function architecture(world){
  const {m,e,c,level}=world
  for(const b of level.boxes){
    const {x,z,w,d,bottom:y,h}=b
    if(b.kind==='walk'||b.kind==='slab'){
      const cap=b.kind==='walk'?.034:.024
      m.block(x,(y+h-cap)/2,z,w,h-y-cap,d,c.wall)
      if(b.kind==='walk'){
        m.block(x,h-.017,z,w,.034,d,c.tile)
        const along=w>d
        for(const side of sides){
          const u=side*(Math.min(w,d)*.5-.12)
          m.block(x+(along?0:u),h+.012,z+(along?u:0),along?w:.14,.02,along?.14:d,c.accent)
        }
      }
    }
    if(b.kind==='ceiling')m.block(x,(y+h)/2,z,w,h-y,d,c.wall)
    if(b.kind==='balcony'||b.kind==='stairRail')balustrade(world,b)
  }
  for(const a of level.ascents)stairway(world,a)
  for(let n=0;n<level.floors.length;n++){
    floorSurface(world,n)
    const y=(n+1)*FLOOR-.34
    const dark=level.id==='hotel',rail=level.id==='station',books=level.id==='library'
    // Ceiling lights are clipped to real slabs. The atrium centre stays
    // empty all the way through the rooms above, up to the skylight.
    for(let x=-24;x<=24;x+=4)for(let z=-22;z<=22;z+=4){
      if(n+1<level.floors.length&&!level.galleries[n+1].some(q=>Math.abs(q.x-x)<q.w/2-.28&&Math.abs(q.z-z)<q.d/2-1.45))continue
      if(n===level.floors.length-1&&Math.abs(x)<13&&Math.abs(z)<9)continue
      const length=rail?3.64:books?2.67:dark?.62:1.89
      m.block(x,y-.039,z,.57,.077,length+.14,c.trim)
      e.block(x,y-.089,z,.42,.034,length,dark?c.light:rail?0xdafaff:0xfff6d9)
      if(rail)m.block(x,y-.107,z,.048,.052,length+.02,c.trim)
    }
    if(dark||level.id==='residence')for(const b of level.boxes){
      if(b.storey!==n||b.kind!=='desk')continue
      const {x,z}=b
      m.tube(x,y-.2,z,.038,.038,.39,c.trim,6)
      m.tube(x,y-.48,z,.15,dark?.71:.44,.23,c.accent,12)
      e.tube(x,y-.631,z,dark?.61:.38,dark?.64:.39,.11,c.light,12)
      if(dark)for(let i=0;i<12;i++){
        const angle=tau*i/12
        e.tube(x+Math.sin(angle)*.53,y-.78,z+Math.cos(angle)*.53,.054,.032,i%2?.32:.22,0xffffd7,6)
      }
    }
    if(rail){
      for(const s of sides){
        const x=s*17,z=-s*8.5
        m.block(x,y-.76,z,4.4,.83,.21,c.trim)
        for(const k of sides){
          m.block(x+k*1.55,y-.21,z,.08,.43,.08,c.trim)
          e.block(x,y-1.128,z+k*.116,4.34,.059,.027,c.light)
          world.labels.sign(x,y-.73,z+k*.12,3.8,.45,k>0?0:Math.PI,0xecffd5,
            world.atlas.tile(n?'出口  ↑  EXIT':s===1?'02   环城线  →':'←  环城线   01'))
        }
      }
    }
  }
  skylight(world,level.floors.length*FLOOR-.34)
}

function skylight({m,e,c,level},y){
  const {id}=level
  if(id==='hotel'){
    m.block(0,y-.065,0,26,.133,17,c.trim)
    for(let i=0;i<7;i++){
      const w=24-i*2.42,d=15-i*1.84
      for(const s of sides){
        e.block(s*w/2,y-.15,0,.084,.041,d,c.light)
        e.block(0,y-.15,s*d/2,w,.041,.084,c.light)
      }
    }
    return
  }
  const rail=id==='station',wood=id==='residence'
  const width=26,depth=17.5
  m.block(0,y-.046,0,width+.7,.099,depth+.6,c.trim)
  for(let i=0;i<10;i++)for(let j=0;j<6;j++){
    const x=width*((i+.5)/10-.5),z=depth*((j+.5)/6-.5)
    e.block(x,y-.103,z,width/10-.14,.032,depth/6-.14,rail?(i%2?0xcafafa:0xa0d8e5):
      wood?(j%2?0xfbe3bd:0xffefc7):(j+i)%3?0xbbebfa:0xd5f5ff)
  }
  for(let i=-2;i<=2;i++){
    const x=i*5.2
    m.block(x,y-.244,0,.16,.32,depth+.6,wood?c.tile:c.trim)
    if(!wood)for(const s of sides)m.bar(x,y-.21,0,x+s*2.5,y-.21,8.5,.084,c.metal)
  }
}

function perimeter(world,n){
  const {m,e,c,level,labels,atlas}=world
  const {id}=level,y=n*FLOOR
  for(let i=0;i<4;i++){
    const X=[0,1,0,-1][i],Z=[1,0,-1,0][i],L=X?48:52
    const pos=(u,h,v)=>[Z*u+X*(26-v),y+h,-X*u+Z*(24-v)]
    const panel=(u,h,v,w,H,d,tint,glow=false)=>(glow?e:m).block(...pos(u,h,v),X?d:w,H,X?w:d,tint)
    const count=Math.round(L/4.9)
    panel(0,2.12,-.16,L,4.32,.32,c.wall)
    panel(0,.41,.018,L,.82,.049,c.trim)
    panel(0,.86,.026,L,.07,.061,c.accent)
    panel(0,3.91,.052,L,.53,.115,c.trim)
    panel(0,3.73,.127,L,.063,.063,c.light,true)
    for(let k=0;k<count;k++){
      const u=(k+.5)*L/count-L/2
      const span=L/count
      panel(u+span/2,2.12,.088,.2,4.22,.195,c.trim)
      if(id==='station'){
        panel(u,1.95,.05,span-.28,1.91,.077,c.metal)
        panel(u,2.61,.114,span-.3,.4,.089,n===1?0xe39a35:c.accent)
        if(k%2===0)labels.sign(...pos(u,1.88,.11),span*.64,.5,Math.PI+i*Math.PI/2,c.trim,atlas.tile('环 城 总 站'))
      }else if(id==='residence'||id==='hotel'){
        if(k%2===0){
          panel(u,1.56,.067,1.86,3.12,.16,c.trim)
          panel(u,1.48,.165,1.58,2.94,.076,id==='hotel'?0x704439:0x935535)
          for(const s of sides)panel(u+s*.64,1.47,.212,.042,2.63,.032,c.accent)
          panel(u+.48,1.12,.247,.23,.08,.06,c.light)
          panel(u,2.25,.215,.85,.35,.04,c.trim)
          labels.sign(...pos(u,2.25,.24),.63,.24,Math.PI+i*Math.PI/2,c.light,atlas.tile(String(101+100*n+(k/2)%4)))
        }else{
          panel(u,2.06,.048,2.87,1.91,.105,c.accent)
          panel(u,2.06,.112,2.72,1.78,.038,c.glass)
          for(const s of sides){
            panel(u+s*1.76,2.17,.093,.21,.86,.197,c.light,true)
            panel(u+s*1.76,1.64,.075,.28,.32,.167,c.trim)
          }
          panel(u,1.52,.145,2.62,.56,.033,id==='hotel'?0x4d3442:0x32735b)
          panel(u-.62,2.44,.16,.56,.56,.027,0xffd183)
        }
      }else{
        const tinted=id==='library'
        panel(u,2.18,.05,span-.81,2.54,.11,c.trim)
        panel(u,2.15,.12,span-.97,2.29,.05,tinted?0x6e9cad:0x9ed4e4,true)
        panel(u,1.46,.151,span-1.02,.83,.041,c.glass)
        for(let j=-2;j<=2;j++)panel(u+j*.65,2.11,.181,.082,2.41,.089,c.trim)
        panel(u,2.49,.179,span-.88,.102,.081,c.trim)
        panel(u,.935,.159,span-.64,.14,.31,c.accent)
      }
    }
  }
}
function faces(world,b,fn){
  const {m,e,labels,atlas}=world
  for(let i=0;i<4;i++){
    const X=[0,1,0,-1][i],Z=[1,0,-1,0][i]
    const boundary=(X?b.w:b.d)*.5
    const pos=(u,y,v)=>[b.x+Z*u+X*(boundary+v),b.bottom+y,b.z-X*u+Z*(boundary+v)]
    const draw=(u,y,v,w,h,d,color,glow=false)=>(glow?e:m).block(...pos(u,y,v),X?d:w,h,X?w:d,color)
    const sign=(u,y,v,w,h,name,color)=>labels.sign(...pos(u,y,v),w,h,i*Math.PI/2,color,atlas.tile(name))
    fn(draw,sign,X?b.d:b.w,b.h-b.bottom,i)
  }
}

function living({m,c,rng},x,y,z,size){
  m.tube(x,y+.33*size,z,.36*size,.26*size,.66*size,c.trim,8)
  for(let i=0;i<5;i++){
    const a=tau*i/5,h=size*(.58+rng()*.2)
    m.tube(x+.23*size*Math.cos(a),y+.66*size,z+.23*size*Math.sin(a),.12*size,.29*size,h,
      [0x409453,0x68b45b,0x236242,0x78b746,0x599952][i],6)
  }
}

function shop(world,b,id){
  const {m,c,level}=world,h=b.h-b.bottom
  const tint=level.id==='mall'?[0x207c78,0xdc6645,0x27628b,0x843e63,0x426d57][(id+b.storey)%5]:c.accent
  m.block(b.x,b.bottom+h/2,b.z,b.w,h,b.d,c.trim)
  faces(world,b,(p,sign,w,H,i)=>{
    p(0,H-.81,.044,w,.98,.11,tint)
    p(0,H-1.28,.117,w-.13,.069,.067,c.light,true)
    const text=c.names[(id+b.storey+i)%c.names.length]
    sign(0,H-.8,.129,Math.min(w*.68,3.41),.49,text,0xfff4cf)
    const count=Math.max(2,Math.floor(w/1.48)),span=(w-.21)/count
    for(let j=0;j<count;j++){
      const u=(j+.5-count/2)*span
      p(u,1.52,.039,span-.106,2.55,.094,c.glass)
      p(u,2.58,.099,span-.145,.26,.033,0x7bc6ce)
      p(u,.53,.106,span-.16,.53,.064,tint)
      if((i+j)%2){
        p(u,1.47,.115,span*.66,1.03,.042,c.wall)
        p(u,1.64,.148,span*.4,.49,.039,tint)
        p(u,1.107,.154,span*.39,.072,.031,c.trim)
      }else{
        p(u,.91,.127,span-.135,.064,.096,c.light,true)
        for(let k=-1;k<=1;k++)p(u+k*span*.23,1.16,.136,span*.18,.45,.074,k?0xe69953:c.wall)
      }
      p(u+span*.48,1.52,.121,.083,2.87,.169,c.trim)
    }
    p(0,.12,.065,w,.24,.16,c.metal)
  })
}

function shelves(world,b){
  const {m,c,rng}=world,H=b.h-b.bottom
  m.block(b.x,b.bottom+H/2,b.z,b.w,H,b.d,0x4c352b)
  const palette=[0x1a4561,0x3d8079,0xc59549,0x854946,0xdbd6a5,0xb95637,0x598eb0,0x774257]
  faces(world,b,(p,sign,w,h)=>{
    if(w<2){
      p(0,h*.5,.035,w-.12,h-.16,.08,c.accent)
      p(0,h*.66,.084,.78,.61,.034,c.trim)
      sign(0,h*.66,.111,.49,.31,'0'+(b.storey+1),c.light)
      return
    }
    for(let j=0;j<=4;j++){
      const y=.09+j*(h-.18)/4
      p(0,y,.045,w,.135,.15,c.accent)
      if(j===4)continue
      const count=Math.floor((w-.15)/.21),span=(w-.15)/count
      for(let k=0;k<count;k++){
        const u=(k+.5-count/2)*span,s=.26+rng()*.18
        p(u,y+.07+s*.5,.032,span-.018,s,.071,palette[Math.floor(rng()*8)])
        if(k%3===0)p(u,y+s-.032,.076,span-.035,.035,.02,0xf6cf9c)
      }
    }
    for(const s of sides)p(s*(w/2-.07),h/2,.137,.135,h,.087,0x694333)
  })
}

function train(world,b){
  const {m,c}=world
  m.block(b.x,1.83,b.z,b.w,b.h-.09,b.d,0xf3eddb)
  m.block(b.x,3.55,b.z,b.w+.04,.16,b.d+.093,c.metal)
  faces(world,b,(p,sign,w,h)=>{
    p(0,.46,.038,w,.94,.122,c.trim)
    p(0,1.25,.053,w,.43,.15,0xd74533)
    p(0,2.32,.053,w,1.41,.134,c.glass)
    if(w<6){
      p(0,3.06,.139,w*.64,.44,.17,c.trim)
      sign(0,3.06,.242,1.94,.25,'环 城 线',0xffcc62)
      for(const s of sides)p(s*w*.32,.79,.144,.68,.2,.115,0xfef8c5,true)
      p(0,2.16,.143,.105,1.21,.047,c.trim)
      p(0,1.79,.159,2.24,.057,.047,c.metal)
      p(0,.49,.161,1.22,.22,.17,c.metal)
      return
    }
    const count=15,span=w/count
    for(let i=0;i<count;i++){
      const u=span*(i+.5-count/2)
      p(u-span*.48,2.36,.151,.24,1.66,.114,c.wall)
      if(i%4===1){
        p(u,1.58,.14,1.83,3.12,.177,c.metal)
        for(const s of sides)p(u+s*.413,2.16,.249,.58,1.24,.062,c.trim)
        p(u,1.58,.244,.057,3.1,.061,c.trim)
      }else p(u,2.71,.172,1.53,.096,.048,c.light,true)
    }
  })
}

function furnishing(world,b,id){
  const {m,c,level}=world,{x,z,w,d,bottom:y}=b,H=b.h-y
  if(b.kind==='shop')return shop(world,b,id)
  if(b.kind==='stack')return shelves(world,b)
  if(b.kind==='train')return train(world,b)
  if(b.kind==='column'){
    m.block(x,y+H/2,z,w,H,d,c.wall,.6)
    for(const [a,f,t] of [[.21,.42,c.trim],[H-.3,.58,c.trim],[H-.65,.12,c.accent]]){
      m.block(x,y+a,z,w+.078,f,d+.078,t)
    }
    faces(world,b,(p,sign,len)=>{
      p(0,2.01,.045,len-.12,1.13,.093,c.trim)
      p(0,2.53,.101,len-.23,.068,.035,c.light,true)
      sign(0,2.02,.114,len*.61,.45,(b.storey+1)+'F',c.light)
    })
    return
  }
  if(b.kind==='bed'){
    m.block(x,y+H*.24,z,w-.06,H*.48,d-.06,0x613c30)
    m.block(x,y+H*.65,z,w,H*.34,d,c.wall)
    m.block(x+w*.11,y+H*.81,z,w*.74,H*.23,d+.021,level.id==='hotel'?0x8d3551:0x589584)
    m.block(x+w*.32,y+H*.94,z,w*.084,.022,d+.029,c.accent)
    for(const s of sides)m.block(x-w*.393,y+H*.9,z+d*s*.231,w*.19,H*.2,d*.36,0xfff6dd)
    return
  }
  if(b.kind==='planter'){
    m.block(x,y+H*.34,z,w,H*.68,d,c.tile)
    m.block(x,y+H*.66,z,w+.056,.13,d+.056,c.accent)
    const count=Math.ceil(Math.max(w,d)/.66)
    for(let j=0;j<count;j++){
      const u=(j+.5)/count-.5
      living(world,x+(w>d?w*u:0),y+.46,z+(w>d?0:d*u),.71)
    }
    return
  }
  if(b.kind==='bench'){
    const east=w>d
    const upholstery=level.id==='hotel'?0x922849:level.id==='station'?0x237c88:0x357871
    m.block(x,y+.22,z,w,.45,d,c.trim)
    m.block(x,y+.486,z,w+.036,.17,d+.036,upholstery)
    m.block(x+(east?0:w*.37),y+.67,z+(east?d*.37:0),east?w:.234,.44,east?.234:d,upholstery)
    for(const s of sides)m.block(x+(east?(w/2-.077)*s:0),y+.59,z+(east?0:(d/2-.077)*s),east?.154:w,.27,east?d:.154,c.metal)
    return
  }
  if(b.kind==='partition'){
    m.block(x,y+H/2,z,w,H,d,c.wall,.67)
    m.block(x,y+.3,z,w+.037,.6,d+.034,c.tile)
    m.block(x,y+.68,z,w+.06,.074,d+.066,c.accent)
    m.block(x,y+H-.216,z,w+.051,.43,d+.05,c.trim)
    faces(world,b,(p,sign,len,h,face)=>{
      if(len<3)return
      if(level.id==='residence'&&(id+face)%3===0){
        p(0,1.88,.066,2.36,1.43,.139,0x17212b)
        p(0,1.88,.145,2.26,1.32,.037,0x234557)
        for(let j=0;j<4;j++)p((j-1.5)*.5,1.79,.176,.41,.73,.024,[0x5e9499,0x8ea8bc,0xd68854,0x507761][j])
        p(0,2.34,.176,1.96,.082,.024,0xffe5af)
        p(0,.83,.101,2.61,.108,.25,c.tile)
        return
      }
      if(level.id==='hotel'){
        for(const s of sides){
          p(s*(len/2-.39),2.14,.052,.079,3.39,.061,c.accent)
          p(s*1.18,2.12,.116,.157,.79,.175,c.light,true)
        }
        p(0,2.07,.042,len-.75,2.91,.051,0x73444a)
      }
      p(0,2.03,.04,1.58,1.05,.09,c.accent)
      p(0,2.03,.102,1.42,.91,.052,c.glass)
      p(0,1.84,.136,1.42,.51,.025,0x467455)
      p(.24,2.26,.144,.293,.29,.021,0xffb64d)
    })
    return
  }
  const desk=b.kind==='desk'
  if(desk&&level.id==='residence'){
    living(world,x-w*.31,y+H,z,.47)
    for(let i=0;i<3;i++)m.block(x+w*.23,y+H+.063+i*.105,z,.51,.093,.362,[0x397079,0xbb7343,0xd2b17a][i])
  }
  m.block(x,y+(H-.12)/2,z,w,H-.12,d,c.trim)
  m.block(x,y+.15,z,w+.04,.3,d+.04,c.metal)
  m.block(x,y+H-.061,z,w+.065,.122,d+.065,desk?c.wall:c.accent)
  faces(world,b,(p,sign,len)=>{
    if(len<1.24)return
    if(desk){
      p(0,.62,.042,len-.24,.66,.091,c.tile)
      p(0,.91,.105,len-.26,.055,.056,c.light,true)
    }else if(b.kind==='ticket'){
      const k=Math.max(1,Math.floor(len/1.23))
      for(let j=0;j<k;j++){
        const u=(j+.5-k/2)*(len-.07)/k
        p(u,H*.52,.06,(len-.2)/k-.072,H-.32,.142,c.metal)
        p(u,H*.64,.139,(len-.38)/k-.24,.62,.034,c.glass)
        p(u,H*.68,.162,.44,.088,.027,c.light,true)
        p(u,.84,.156,.48,.116,.067,c.trim)
      }
    }else{
      const label=c.names[(id+b.storey)%c.names.length]
      p(0,H*.52,.057,len-.27,H-.41,.131,id%2?c.glass:c.tile)
      p(0,H*.82,.142,len-.52,.057,.05,c.light,true)
      sign(0,H*.6,.151,Math.min(len-.64,2.34),.46,label,c.light)
      p(0,.79,.145,len*.51,.064,.044,c.accent)
    }
  })
}

export function buildInterior(scene,level){
  const c=themes[level.id]
  scene.background=new T.Color(c.shade)
  scene.fog=new T.FogExp2(c.shade,.0084)
  scene.add(new T.HemisphereLight(0xfffcf2,c.shade,2.54))
  const key=new T.DirectionalLight(level.id==='hotel'?0xffdfae:0xe4f4ff,1.4)
  key.position.set(-14,24,18)
  scene.add(key)
  const world={scene,level,c,m:batch(),e:batch(),labels:batch(),atlas:stencils(),rng:randomSource(501)}
  architecture(world)
  for(const n of level.floors.keys())perimeter(world,n)
  level.boxes.forEach((b,i)=>{if(b.storey!==undefined)furnishing(world,b,i)})
  world.m.finish(scene,new T.MeshLambertMaterial({vertexColors:true}),false,true)
  world.e.finish(scene,new T.MeshBasicMaterial({vertexColors:true}))
  world.labels.finish(scene,new T.MeshBasicMaterial({map:texture(world.atlas.ctx),alphaTest:.32,vertexColors:true}))
  const update=buildLifts(scene,level,c)
  update(level.cars)
  return (t,state)=>update(state?.lifts)
}
