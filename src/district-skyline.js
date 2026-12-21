import {tree,dome} from './sceneryLandmarks.js'
const sides=[-1,1],tau=Math.PI*2
const arc=(x,y,z,r,a)=>[x+r*Math.cos(a),y,z+r*Math.sin(a)]
const loft=(m,profile,x,y,z,colors,sides=12)=>{
  for(let i=1;i<profile.length;i++){
    const [r,b]=profile[i-1],[t,h]=profile[i]
    m.tube(x,y+(b+h)/2,z,t,r,h-b,colors[(i-1)%colors.length],sides)
  }
}

export function blueDome(m,x,y,z,r){
  loft(m,[[1.06,0],[1.04,.16],[.99,.26],[.92,.54],[.72,.82],[.44,1.03],[.08,1.16]]
    .map(([a,b])=>[a*r,b*r]),x,y,z,[0x164f82,0x248fc2,0x127fc2,0x168bd1,0x28a6dd,0x56c7f6],18)
  m.tube(x,y+r*1.25,z,.04,.095,r*.25,0xffbd42,6)
}

export function fronds(world,m,x,y,z,r){
  const f=m===world.far?world.distant:world.shapes
  for(let i=0;i<9;i++){
    const a=i*2.4+x,h=y+(.23+world.rng()*.43)*r
    const p=arc(x,h,z,r*.45,a),tip=arc(x,h-r*(.15+world.rng()*.62),z,r*(.7+world.rng()*.45),a)
    const base=[x,y,z],shade=i%3===0?0x398658:0x6aa539
    for(const side of sides){
      const mid=arc(...p,r*.12,a+side*Math.PI/2)
      mid[1]-=r*.125
      f.tri(base,p,mid,side<0?0x236d41:shade)
      f.tri(mid,p,tip,side<0?shade:i%2?0xa8cc4c:0x79b845)
    }
  }
}

export function growingHouse(world,m,x,y,z,w,d){
  const f=m===world.far?world.distant:world.shapes
  const point=(i,u)=>[x+w*.493*Math.cos(i*Math.PI/12),y+.08+w*.305*Math.sin(i*Math.PI/12),z+u]
  const ribs=Math.ceil(d/1.18)
  for(let i=0;i<12;i++){
    const r=point(i,d/2),s=point(i+1,d/2),u=point(i,-d/2),v=point(i+1,-d/2)
    const col=[0x185e64,0x30948e,0x5fbdad,0x8ad7b4][Math.min(3,Math.floor(Math.min(i,11-i)*.75))]
    f.tri(r,u,s,col);f.tri(u,v,s,col)
    for(const k of sides)f.tri([x,y,z+k*d/2],point(i,k*d/2),point(i+1,k*d/2),0x288785)
    for(let j=0;j<=ribs;j++){
      const b=d*(j/ribs-.5)
      m.bar(...point(i,b),...point(i+1,b),.104,0xe3edc2)
    }
    if(i%3===0)m.bar(...r,...u,.107,0x194544)
  }
  m.block(x,y+.032,z,w+.1,.193,d+.16,0x174340)
  for(const side of sides){
    const Z=z+side*(d*.5+.044)
    m.bar(x,y,Z,x,y+w*.30,Z,.122,0xf1edc5)
    m.bar(x-w*.433,y+w*.15,Z,x+w*.433,y+w*.15,Z,.118,0x204643)
  }
}

export function parapetRoof(m,x,y,z,w,d,c){
  m.block(x,y+.086,z,w+.3,.185,d+.3,c.rim)
  for(const s of sides){
    const n=Math.ceil(w/1.26)
    for(let i=0;i<n;i++)m.block(x+((i+.5)/n-.5)*w,y+.54,z+s*(d/2-.15),w*.58/n,.79,.49,c.body)
    const k=Math.ceil(d/1.24)
    for(let i=1;i<k-1;i++)m.block(x+s*(w/2-.15),y+.53,z+((i+.5)/k-.5)*d,.48,.78,d*.6/k,c.body)
  }
}
export function flag(world,m,x,y,z,h,color){
  const f=m===world.far?world.distant:world.shapes
  m.tube(x,y+h/2,z,.065,.083,h,0x512d32,7)
  m.tube(x,y+h,z,.012,.17,.45,0xffcb69,7)
  const pt=(t,j)=>[x+h*.61*t,y+h*(.94-.05*t-.035*Math.sin(3*t)-j*.32*(t>.8?1-(t-.8)*2:1)),z+Math.sin(t*6.8)*h*.081]
  for(let i=0;i<8;i++){
    const a=i/8,b=a+.125
    f.tri(pt(a,0),pt(b,0),pt(a,1),color);f.tri(pt(a,1),pt(b,0),pt(b,1),color)
    m.bar(...pt(a,0),...pt(b,0),.036,0xffbd5a)
  }
}

export function flue(world,m,x,y,z,h,r){
  const c=world.colors
  loft(m,[[r*1.28,0],[r*1.18,h*.16],[r,h*.22],[r*.92,h*.68],[r*.89,h*.77],[r*.86,h*.94],[r,h]],
    x,y,z,[c.ink,c.rim,c.body,c.paint,c.body,c.ink],12)
  world.lights.tube(x,y+h-.02,z,r*1.01,r,.091,c.light,14)
  m.tube(x,y+h+.034,z,r*.82,r*.82,.05,c.ink,12)
  for(let i=0;i<6;i++){
    const a=i*tau/6
    m.tube(...arc(x,y+h*.48,z,r*1.03,a),.079,.079,h*.56,c.ink,5)
  }
}

function cranes(world){
  const {far:m,lights:e,colors:c,rng}=world
  for(const s of sides){
    const z=s*31
    for(const x of [-23,23]){
      for(const i of sides){
        m.block(x+i*1.3,7.8,z,.52,15.7,2.1,c.paint)
        for(let j=0;j<4;j++)m.bar(x+i*1.3,j*4,z,x-i*1.3,(j+1)*4,z,.25,c.rim)
      }
    }
    for(const y of [15.7,18.3])m.block(0,y,z,51,.53,2.17,c.paint)
    for(let i=-8;i<8;i++){
      const x=i*3.12
      m.bar(x,i%2?15.7:18.3,z,x+3.12,i%2?18.3:15.7,z,.3,c.paint)
      e.block(x,15.36,z,1.4,.16,1.25,c.light)
    }
    const x=8.3*s
    m.block(x,14.73,z,4.42,1.77,3.6,c.ink)
    m.block(x,14.98,z,3.54,.46,3.71,c.accent)
    for(const q of sides)m.bar(x+q,14,z,x+q,10,z,.075,c.ink)
    m.tube(x,9.65,z,1.76,1.19,2.1,c.body)
    e.tube(x,10.55,z,1.77,1.77,.33,0xff8a21)
    for(let i=-3;i<=3;i++){
      const h=3+rng()*8
      m.block(i*8,h/2,z+s*5,7.8,h,9,c.body)
      flue(world,m,i*8,h,z+s*5,4+rng()*13,1.6+rng())
    }
    for(const q of sides){
      const X=42*s,Z=q*15
      loft(m,[[9,0],[6,8],[4.8,16],[4.65,19],[5.1,24],[5.3,25]],X,0,Z,[0x545c73,0x768394,0xb54d39,0x868a97,0x273b50],24)
      for(let i=0;i<8;i++)e.tube(...arc(X,25.3,Z,5,i*tau/8),.115,.115,.39,0xff452b,6)
    }
    for(let i=-4;i<=4;i++)flue(world,m,30*s,0,i*6,6+rng()*10,1+rng()*.95)
  }
}
function village(world){
  const {far:m,colors:c,rng,distant:f}=world
  for(const s of sides){
    // The harbour-facing edge is kept low to expose the horizon and sails.
    for(let i=0;i<28;i++){
      const x=s*(32+(i%4)*5.9+(rng()-.5)),z=(Math.floor(i/4)-3)*7.2
      const h=1.25+i%4*2.38+rng()*4,w=4.4+rng()*.86,d=4.6+rng()*2
      const stripe=i%3===0?0x20a2a3:i%3===1?0x2870ae:0xf08553
      m.block(x,h/2,z,w,h,d,c.body)
      m.block(x,h,z,w+.095,.16,d+.1,stripe)
      for(let j=-1;j<=1;j++){
        m.block(x-w*.51*s,h-1.31,z+j*1.33,.21,1.39,.76,stripe)
        m.block(x-w*.534*s,h-1.31,z+j*1.33,.068,1.18,.47,c.ink)
      }
      if(i%5===0)blueDome(m,x,h,z,w*.433)
    }
    const X=-s*15,Z=s*38
    loft(m,[[3,0],[2.5,5],[2.25,7],[1.86,12],[1.91,12.6],[2.26,12.8],[2.28,13]],X,0,Z,
      [c.body,c.paint,c.pale,c.rim,c.body,c.ink])
    world.lights.tube(X,14,Z,1.59,1.7,2.09,0xffda7a,10)
    blueDome(m,X,15,Z,1.86)
    for(let j=0;j<8;j++)m.tube(...arc(X,14,Z,1.65,j*tau/8),.09,.11,2.2,c.ink,6)
    for(const q of sides){
      const x=q*4+s*5,z=s*(42+q*4)
      m.tube(x,3,z,.055,.11,7,c.ink,6)
      m.tube(x,-.35,z,2.27,1.39,.7,c.paint,7)
      f.tri([x-.12,6.4,z],[x-3.85,.5,z],[x-.12,.5,z],c.pale)
      f.tri([x+.12,5.9,z],[x+2.2,.55,z],[x+.12,.55,z],0xff7951)
    }
    for(let i=0;i<62;i++){
      const x=rng()*51-25.5,z=s*(25+rng()*32)
      world.lights.block(x,-.68,z,.3+rng()*2,.016,.041,0x82fafa)
    }
    for(let i=-1;i<2;i++){
      const x=s*28,z=i*14
      m.bar(x,0,z,x+s*.95,6.2,z+.4,.32,0x906448)
      fronds(world,m,x+s*.95,6.2,z+.4,4.2)
    }
  }
}

function jungle(world){
  const {far:m,lights:e,rng,colors:c}=world
  for(const s of sides){
    growingHouse(world,m,12*s,2,34*s,21,11)
    m.block(12*s,1,34*s,21,2,11,c.ink)
    for(let i=-1;i<=1;i++){
      const x=-s*(9+5*i),z=s*(35+i*1.6)
      m.tube(x,5,z,2.17,2.4,11,c.body,12)
      for(let j=0;j<3;j++)m.tube(x,1+j*3.45,z,2.5,2.51,.53,c.pale,12)
      e.tube(x,9.6,z,2.39,2.38,.2,c.light,12)
      fronds(world,m,x,10.5,z,3.7)
    }
    for(let i=-3;i<=3;i++){
      const z=i*7.5
      m.tube(s*30,6,z,.2,.4,12.2,c.ink,7)
      if(i<3){
        m.bar(s*30,12,z,s*30,12,z+7.5,.31,c.pale)
        m.bar(s*30,11.75,z,s*30,9.7,z+3.75,.077,c.ink)
        m.bar(s*30,9.7,z+3.75,s*30,11.75,z+7.5,.077,c.ink)
      }
      fronds(world,m,s*27.6,1.3,z,3.1)
    }
  }
  for(let i=0;i<57;i++){
    const [x,_,z]=arc(0,0,0,34+rng()*18,i*tau/57)
    if(Math.abs(x)<29&&Math.abs(z)<27)continue
    const h=7+rng()*16
    tree(m,x,0,z,h,rng)
    if(i%4===0)fronds(world,m,x,h*.62,z,h*.32)
  }
}
function castle(world){
  const {far:m,colors:c,lights:e}=world
  for(let i=0;i<16;i++){
    const a=tau*i/16,r=i%2?50:42,H=i%2?10:i%4?16:20
    const [x,_,z]=arc(0,0,0,r,a),[X,,Z]=arc(0,0,0,i%2?42:50,a+tau/16)
    const shade=i%2?0x9c6250:0xba7952
    m.bar(x,3,z,X,3,Z,1.1,c.rim,6.1)
    m.tube(x,H*.5,z,3.2,4.4,H,shade,10)
    for(const y of [.17,.64,.87])m.tube(x,H*y,z,4.31-y,4.45-y,.43,c.pale,10)
    m.tube(x,H,z,3.9,3.81,1.85,c.body,10)
    if(i%2===0){
      m.tube(x,H+4.6,z,.17,4.5,7.5,i%4?0x365268:0x35626d,10)
      flag(world,m,x,H+8,z,4.6,i%4?c.paint:0x154471)
    }
    for(let j=0;j<10;j++){
      const angle=tau*j/10
      m.block(...arc(x,H+1.33,z,3.46,angle),1.2,1.03,1.2,c.pale)
      e.tube(...arc(x,H*.76,z,3.495,angle),.225,.236,1.32,c.light,5)
    }
  }
}
function spaceport(world){
  const {far:m,colors:c,lights:e,rng}=world
  for(const s of sides){
    // The twin segmented orbit rings stand beyond the playable side walls.
    const point=(a,r=16)=>[s*36+Math.sin(a)*3,10+Math.sin(a)*r,Math.cos(a)*r]
    for(let i=0;i<44;i++){
      const a=tau*i/44,b=a+tau/44
      m.bar(...point(a),...point(b),1.23,c.ink)
      m.bar(...point(a,17),...point(b,17),.64,c.body)
      e.bar(...point(a+.013,15.23),...point(b-.013,15.23),.182,i%4?c.accent:0xff9c40)
      if(i%3===0){
        m.bar(...point(a,14.5),...point(a,18.4),1.78,c.pale)
        e.bar(...point(a,15.1),...point(a,17.9),1.84,c.paint)
      }
    }
    const X=17*s,Z=34*s
    loft(m,[[2.5,0],[2.2,4],[1.84,4.7],[1.84,15],[1.89,16],[1.89,20],[.49,23],[.03,24.8]],
      X,0,Z,[c.ink,c.paint,c.pale,c.ink,c.body,c.pale,c.accent])
    for(const q of sides){
      m.tube(X+2.65*q,5.4,Z,.75,1.16,12,c.rim)
      m.tube(X+2.65*q,12.4,Z,.06,.77,2.13,0xff8438)
    }
    for(let j=0;j<3;j++)m.block(X,2+j*5,Z,3.83,.72,3.94,c.ink)
    for(let i=0;i<4;i++){
      const x=s*(-19+i*6),z=34*s
      dome(m,x,1.06,z,4.35)
      m.block(x,1,z,6,2,6,c.body)
      m.tube(x,5,z,.086,.17,10,c.rim)
      e.tube(x,10.05,z,.127,.127,.39,c.accent)
    }
    for(let j=0;j<18;j++){
      const x=rng()*46-23,z=s*(28+rng()*42)
      m.tube(x,0,z,1.2,2.3,.33+rng()*2,0x484e76,6)
    }
  }
}

export function skyline(world){
  const {far:m,near:front,lights:e,colors:c,level:{id},rng}=world
  const ocean=id==='lagoon',ground=ocean?0x21afc3:id==='canopy'?0x386d3b:id==='citadel'?0xaa7050:c.rim
  for(const s of sides){
    const y=ocean?-1.21:-.56
    m.block(s*75,y,0,98,1,248,ground)
    m.block(0,y,s*74,52,1,100,ground)
  }
  for(let i=0;i<4;i++){
    const x=[0,1,0,-1][i],z=[1,0,-1,0][i],half=x?24:26
    const bar=(u,y,v,len,h,w,tint,model=front)=>model.block(x*(26+v)+z*u,y,z*(24+v)-x*u,x?w:len,h,x?len:w,tint)
    bar(0,.74,.2,half*2+.38,1.48,.4,c.body)
    bar(0,1.53,.2,half*2+.46,.18,.48,ocean?c.paint:c.ink)
    for(let j=-half+2;j<half;j+=4){
      bar(j,.8,.14,.27,1.61,.5,c.rim)
      bar(j,1.58,.14,.37,.16,.62,c.pale)
      if(id==='orbital'||id==='foundry'){
        bar(j,1.24,-.011,3.28,.13,.052,c.light,e)
        bar(j,.54,-.008,3.24,.45,.053,c.ink)
      }else if(id==='canopy')fronds(world,m,x*27+z*j,1.35,z*25-x*j,1.46)
      else if(ocean)bar(j,.7,-.014,3.64,.126,.044,c.rim)
      else{
        bar(j,1.85,.18,.57,.54,.64,c.body)
        if(j%3===0)flag(world,m,x*26.42+z*j,1.64,z*24.42-x*j,3.06,i%2?0x236487:c.paint)
      }
    }
  }
  if(!ocean)for(let i=0;i<42;i++){
    const a=i*tau/42,[x,,z]=arc(0,0,0,65+rng()*27,a),h=5+rng()*(id==='orbital'?11:24)
    const color=id==='canopy'?0x307963:id==='citadel'?0xb16f61:id==='orbital'?0x444b80:0x5b5160
    m.tube(x,h*.33,z,h*.11,13+rng()*16,h,color,7)
  }
  const build={foundry:cranes,lagoon:village,canopy:jungle,citadel:castle,orbital:spaceport}
  build[id](world)
}
