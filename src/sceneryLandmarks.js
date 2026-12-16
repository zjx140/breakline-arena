import * as T from 'three'
import {randomSource} from './arena.js'
const tau=Math.PI*2

// Ring lofts produce flared tile roofs, broken cliffs and snowy peaks.
// Use one triangle stream per shadow pass; color changes need no extra draws.
export function facets(){
  const positions=[],colors=[],tint=new T.Color()
  function tri(a,b,c,color){
    positions.push(...a,...b,...c)
    tint.set(color)
    for(let i=0;i<3;i++)colors.push(tint.r,tint.g,tint.b)
  }
  function join(bottom,top,color){
    for(let i=0;i<bottom.length;i++){
      const j=(i+1)%bottom.length
      tri(bottom[i],top[i],bottom[j],color)
      tri(bottom[j],top[i],top[j],color)
    }
  }
  function cap(ring,color){
    for(let i=1;i<ring.length-1;i++)tri(ring[0],ring[i+1],ring[i],color)
  }
  function finish(scene,cast){
    if(!positions.length)return
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
    geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    geometry.computeVertexNormals()
    const mesh=new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}))
    mesh.castShadow=cast; mesh.receiveShadow=cast
    scene.add(mesh)
  }
  return {tri,join,cap,finish}
}

export function roof(m,f,x,y,z,w,d,h,detail=true){
  const ring=(u,v,rise,bend)=>{
    const loop=[]
    for(const [xx,zz] of [[1,0],[0,1],[-1,0],[0,-1]]){
      for(let j=-4;j<4;j++){
        const t=j/4
        loop.push([x+(xx-zz*t)*u/2,y+rise+bend*t**4,z+(zz+xx*t)*v/2])
      }
    }
    return loop
  }
  const peakW=Math.max(.12,w-d),peakD=Math.max(.12,d-w)
  const fascia=ring(w,d,-.14,.36), lip=ring(w,d,0,.36),panels=ring(w*.76,d*.76,h*.21,.24)
  const ridge=ring(peakW+.15,peakD+.15,h,.05)
  f.join(fascia,lip,0x8c5839)
  f.join(lip,panels,0x207473)
  f.join(panels,ridge,0x214f5c)
  f.cap(ridge,0x153946)
  const underside=ring(Math.max(.3,w-1.2),Math.max(.3,d-1.2),-.30,0)
  f.join(fascia,underside,0x612b24)
  for(let i=0;i<32;i+=detail?1:8){
    const width=i%8===0?.135:.044
    const color=i%8===0?0xeba84a:0x4c8c84
    m.bar(...lip[i],...panels[i],width,color)
    m.bar(...panels[i],...ridge[i],width,color)
    if(detail)m.bar(...lip[i],...lip[(i+1)%32],.058,0xf9b947)
  }
  m.block(x,y+h+.06,z,peakW+.56,.19,peakD+.56,0x205365)
  m.block(x,y+h+.17,z,peakW+.54,.045,peakD+.54,0xfcb151)
}

function mountain(f,x,z,h,r,cold,rng){
  const profile=Array.from({length:10},(_,i)=>{
    const a=(i+rng()*.3)*tau/10
    return [Math.cos(a)*r,Math.sin(a)*r,rng()]
  })
  const dx=r*(rng()-.5)*.7
  const ring=(height,width,rough)=>profile.map(([u,v,n])=>
    [x+dx*height+u*width,h*(height+n*rough),z+v*width*(.8+n*.2)])
  const lower=ring(-.36,1,0),ledge=ring(.42,cold?.57:.83,.18),peak=ring(.96,cold?.008:.51,.043)
  f.join(lower,ledge,cold?0x436a9a:0x429384)
  if(cold){
    const line=ring(.54,.45,.23)
    f.join(ledge,line,0x7194ca)
    f.join(line,peak,0xfffcf7)
  }else{
    const grass=ring(.90,.55,.05)
    f.join(ledge,grass,0x2b776d)
    f.join(grass,peak,0x8cc95e)
  }
  f.cap(peak,cold?0xf5ffff:0x8cc95e)
}

function mesa(m,x,z,h,r,rng){
  const beds=[0x8a3928,0xdd692b,0xb94f24,0xf09041,0xffbd78]
  const cuts=[-.33,.22,.52,.69,.91,1]
  for(let i=0;i<5;i++){
    m.tube(x,h*(cuts[i]+cuts[i+1])*.5,z,
      r*(.81-.094*i+(.5-rng())*.06),r*(.97-.11*i),h*(cuts[i+1]-cuts[i])+.02,beds[i],8)
  }
  for(const s of [-1,1]){
    const H=h*(.45+.39*rng())
    m.tube(x+s*r*.54,H*.25,z+r*.24,r*.23,r*.43,H*1.5,0xc95a2d,7)
    m.tube(x+s*r*.54,H,z+r*.24,r*.225,r*.27,.68,0xffad61,7)
  }
}

function mineTower(m,x,z,h){
  const iron=0x513c39,steel=0x6a5446,paint=0xe66c2c
  for(const s of [-1,1]){
    for(const i of [-1,1]){
      m.bar(x+s*3,0,z+i*2.35,x+s*1.45,h,z+i*1.34,.39,steel)
      for(let k=0;k<4;k++){
        const x1=3-.39*k,x2=x1-.39
        m.bar(x+s*x1,k*h/4,z+i*(2.35-k*.25),x-s*x2,(k+1)*h/4,z+i*(2.1-k*.25),.16,iron)
      }
    }
    m.block(x+s*2.1,h-2,z,.19,3,3.4,paint)
  }
  for(let i=1;i<=4;i++)m.block(x,h*i/4,z,7.1-i*.70,.23,5.54-i*.44,iron)
  m.block(x,h+.9,z,4.2,1.8,3.6,paint)
  m.block(x,h+1,z,4.28,.75,3.68,0x2f4756)
  m.block(x,h+1.98,z,4.85,.32,4.13,steel)
  m.tube(x,h+3.15,z,.08,.12,2.42,iron)
  m.block(x+.76,h+4.12,z,1.42,.75,.12,0xff4025)
}

function pine(m,x,z,h){
  m.tube(x,h*.28,z,.12,.29,h*.56,0x3d3a4c,6)
  for(let i=0;i<3;i++){
    const r=h*(.23-.036*i)
    m.tube(x,h*(.44+i*.21),z,r*.05,r,.41*h,0x185569,7)
    m.tube(x,h*(.50+i*.21),z,.03,r*.93,.39*h,0xe4f5ff,7)
  }
}

export function dome(m,x,y,z,r){
  for(let i=0;i<6;i++){
    const a=i*Math.PI/12,b=a+Math.PI/12
    const h=r*(Math.sin(b)-Math.sin(a))
    m.tube(x,y+r*Math.sin(a)+h*.5,z,Math.cos(b)*r,Math.cos(a)*r,h+.001,i===2?0xb3d5e9:0xf1faff,14)
  }
  m.tube(x,y,z,r*1.04,r*1.04,.26,0x15283e)
}

function antenna(m,x,z){
  m.tube(x,4,z,1.7,2.4,9,0x456688)
  for(let i=0;i<3;i++)m.tube(x,i*2.35+2,z,2.36-.18*i,2.41-.18*i,.64,0xfb662d)
  m.tube(x,8.6,z,2.34,2.34,.8,0x2a4565)
  m.tube(x,11,z,7.56,1.32,4.4,0xb7d7ec,20)
  m.tube(x,13.27,z,7.62,7.62,.26,0xeffbff,20)
  for(let i=0;i<20;i++){
    const a=i*tau/20
    const u=x+7.42*Math.cos(a),v=z+7.42*Math.sin(a)
    m.bar(x,8,z,u,13.2,v,.2,0xfaffff)
    if(i%5===0)m.bar(x,17,z,u,13.32,v,.12,0x28446f)
  }
  m.tube(x,17,z,.5,.5,1.61,0xf26c33)
}

export function tree(m,x,y,z,h,rng,pink=false){
  const bark=0x4e3435
  const tones=pink?[0xce5b77,0xf790ab,0xffb4c2,0xffd5db]:[0x157056,0x49a354,0x81c94f,0xb2d866]
  const lean=(rng()-.5)*h*.31,X=x+lean
  m.bar(x,y,z,X,y+h*.54,z,.083*h,bark)
  for(let i=0;i<6;i++){
    const a=i*2.4,s=(.09+.10*rng())*h
    const u=X+s*Math.cos(a),v=z+s*Math.sin(a),height=y+h*(.56+.063*i)
    m.bar(X,y+h*.52,z,u,height,v,h*.039,bark)
    const r=h*(.145+rng()*.09)
    m.tube(u,height,v,r,r*.71,r*.46,tones[0],7)
    m.tube(u,height+r*.42,v,r*.72,r*1.08,r*.45,tones[1+i%2],7)
    m.tube(u+r*.035,height+r*.74,v,r*.39,r*.78,r*.28,tones[2+i%2],7)
  }
}

function pagoda(m,f,x,z,stories){
  for(let i=0;i<stories;i++){
    const y=i*4, w=9-.83*i
    m.block(x,y+1.5,z,w,3.5,w,0xa83d25)
    m.block(x,y+2,z,w+.17,1.24,w+.17,0x313545)
    m.block(x,y,z,w+1.24,.34,w+1.24,0xd0af74)
    roof(m,f,x,y+2.95,z,w+3.6,w+3.6,2.23,false)
  }
  const h=4*stories
  m.tube(x,h+3,z,.024,.38,6,0x4d4835)
  for(let i=0;i<6;i++)m.tube(x,h+1.5+i*.49,z,.16,.84-i*.093,.38,0xfac962)
}

function tower(m,e,x,z,w,d,h,rand){
  const wall=rand()>.45?0x252244:0x213757
  const light=[0xff8cc7,0x4eeaff,0xffb360,0x907aff][Math.floor(rand()*4)]
  m.block(x,h*.5-1,z,w,h+2,d,wall)
  m.block(x,h+.81,z,w*.71,1.67,d*.68,0x162237)
  m.tube(x,h+3,z,.071,.17,4.8,0x224977)
  e.block(x,h+5.44,z,.23,.29,.23,0xff4656)
  const strip=rand()>.68
  if(strip)e.block(x,h-.5,z,w+.08,.33,d+.08,light)
  // Only the elevations facing the arena need windows.
  const front=Math.abs(z)>Math.abs(x)
  const breadth=front?w:d
  const ax=front?0:-Math.sign(x), az=front?-Math.sign(z):0
  const depth=(front?d:w)*.5+.026
  const n=Math.max(2,Math.floor(breadth/2))
  for(let k=0;k<n;k++){
    const u=(k+.5)/n*breadth-breadth/2
    const X=x+ax*depth+az*u,Z=z+az*depth-ax*u
    if(strip&&k===0){e.block(X,h*.55,Z,front?.14:.08,h*.88,front?.08:.14,light);continue}
    for(let y=6;y<h-2;y+=2.15){
      if(rand()>.49)continue
      e.block(X,y,Z,front?1.15:.08,front?.54:.49,front?.08:1.15,rand()>.65?light:0x8179bf)
    }
  }
}

export function surroundings({level,far:m,lights:e,distant:f}){
  const id=level.id,rng=randomSource(662)
  // A skirt under the surrounding scenery, kept outside the playable floor.
  const apron={garden:0x558567,canyon:0xd58043,glacier:0xc0ddee,neon:0x1c203c}[id]
  for(const side of [-1,1]){
    m.block(side*75,-.55,0,98,1,248,apron)
    m.block(0,-.55,side*74,52,1,100,apron)
  }
  if(id==='neon'){
    for(let i=0;i<53;i++){
      const a=tau*i/53, r=48+rng()*21
      tower(m,e,Math.cos(a)*r,Math.sin(a)*r,5+rng()*8,5+rng()*6,16+rng()*29,rng)
    }
    for(const s of [-1,1]){
      // An elevated, illuminated transit line links neighboring districts.
      m.block(0,8.8,s*32,89,1.32,4.36,0x1a2540)
      e.block(0,8.95,s*32,88.9,.16,4.42,0x21f5fa)
      for(let x=-40;x<40;x+=12)m.block(x,3.7,s*32,2.15,9,3,0x1a2540)
      for(let i=0;i<4;i++){
        const x=s*(i*8.7-7)
        m.block(x,10.96,s*32,8.52,2.93,3.1,0x5c6fab)
        m.block(x,11.15,s*32,8.53,1.28,3.11,0x151933)
        for(let j=-3;j<=3;j++)e.block(x+j*1.05,11.15,s*32,.87,.91,3.15,0xf9cc90)
        e.block(x,10.23,s*32,8.54,.22,3.18,0xff3b90)
      }
    }
  }else if(id==='canyon'){
    for(let i=0;i<38;i++){
      const a=tau*i/38,r=46+rng()*30
      mesa(m,Math.cos(a)*r,Math.sin(a)*r,11+rng()*25,6+rng()*11,rng)
    }
    for(const s of [-1,1]){
      mineTower(m,-9*s,31*s,15.5)
      mineTower(m,-31*s,13*s,11.4)
      for(const q of [-1,1]){
        m.bar(-9*s,16.5,31*s+q*.6,-31*s,12.5,13*s+q*.6,.057,0x302b2e)
      }
      m.bar(-9*s,16.5,31*s,31*s,12,-13*s,.07,0x302b2e)
      for(let i=1;i<5;i++){
        const u=i/5,x=(-9+40*u)*s,z=(31-44*u)*s,y=16.5-4.5*u
        m.bar(x,y,z,x,y-1.55,z,.083,0x533738)
        m.block(x,y-1.92,z,2.2,1.27,1.94,0x8f4631)
        m.block(x,y-1.48,z,2.32,.31,2.06,0x493f3e)
      }
    }
  }else{
    const snow=id==='glacier'
    for(let i=0;i<37;i++){
      const a=tau*i/37,r=54+rng()*44
      mountain(f,Math.cos(a)*r,Math.sin(a)*r,9+rng()*31,11+rng()*16,snow,rng)
    }
    for(const s of [-1,1]){
      if(snow){
        antenna(m,-11*s,38*s)
        m.tube(s*32,5,-s*10,3.92,4.36,10,0x366285)
        dome(m,s*32,10,-s*10,4.1)
      }else{
        pagoda(m,f,-12*s,36*s,5)
        pagoda(m,f,39*s,-7*s,4)
      }
    }
    const n=snow?78:43
    for(let i=0;i<n;i++){
      const a=tau*i/n,r=32+rng()*6
      let x=Math.cos(a)*r,z=Math.sin(a)*r
      if(Math.abs(x)<31&&Math.abs(z)<29)continue
      if(snow)pine(m,x,z,3+rng()*6)
      else tree(m,x,0,z,5+rng()*8,rng,i%3===0)
    }
  }
}
