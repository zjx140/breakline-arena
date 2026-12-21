import * as T from 'three'
import {canvas,texture,randomSource} from './arena.js'
import {districts,planet,paving} from './district-themes.js'

const tau=Math.PI*2
const palettes={
  ...districts,
  canyon:  {sky:['#ffdc97','#78cbda','#276399'],fog:0xffcca0,density:.011,ambient:[0xfff4dd,0xffcbaf,1.78],sun:[0xffebc9,2.81,26,29,15]},
  glacier: {sky:['#d8efff','#407ac0','#262267'],fog:0xb9e4ff,density:.010,ambient:[0xc5dcff,0xabcaf5,2.14],sun:[0xffe4ec,2.05,-24,24,15]},
  garden:  {sky:['#fff7db','#72d2f0','#338edc'],fog:0xb0ded2,density:.013,ambient:[0xfffeed,0xffe9be,1.68],sun:[0xffedc9,2.63,24,35,14]},
  neon:    {sky:['#ff7aa0','#553894','#08132d'],fog:0x764b96,density:.013,ambient:[0xbbbfff,0xa189d3,1.59],sun:[0x72ddff,1.34,-20,32,7]}
}

function panorama(id){
  const rand=randomSource(424), w=3072,h=768
  const ctx=canvas(w,h)
  const sky=palettes[id].sky
  const grad=ctx.createLinearGradient(0,h,0,0)
  grad.addColorStop(0,sky[0]); grad.addColorStop(id==='neon'?.22:.29,sky[1]); grad.addColorStop(.90,sky[2])
  ctx.fillStyle=grad;ctx.fillRect(0,0,w,h)
  if(id==='glacier'||id==='neon'||id==='orbital'){
    for(let i=0;i<1250;i++){
      ctx.fillStyle='rgba(225,253,255,'+(.15+rand()*.65)+')'
      const r=rand()*2
      ctx.fillRect(rand()*w,rand()*h*.77,r,r)
    }
    if(id==='orbital')planet(ctx,w,h)
    if(id==='glacier'){
      ctx.globalCompositeOperation='screen'
      for(let band=0;band<3;band++){
        // Continuous ribbon of aurora light, mapped around the horizon.
        for(let i=0;i<w;i++){
          const a=i/w*tau
          const y=h*(.68-.13*band+.1*Math.cos(6*a+band)+.042*Math.sin(18*a+band*4))
          const g=ctx.createLinearGradient(i,y+18,i,y-240+60*rand())
          const rgb=band===1?'52,188,255':'10,255,179'
          g.addColorStop(0,'rgba('+rgb+',0)')
          g.addColorStop(.12,'rgba('+rgb+','+(.29+rand()*.10+.11*Math.sin(11*a))+')')
          g.addColorStop(1,'rgba('+rgb+',0)')
          ctx.fillStyle=g;ctx.fillRect(i,0,1,h)
        }
      }
      ctx.globalCompositeOperation='source-over'
    }
  }else{
    for(let i=0;i<32;i++){
      const u=rand()*w,y=h*(.50+rand()*.43)
      for(let j=0;j<12;j++){
        const x=u+(rand()-.5)*275
        const radius=rand()*38+22, height=radius*(id==='canyon'?.36:.91)
        const g=ctx.createLinearGradient(0,y-height*1.7,0,y+height*.5)
        g.addColorStop(0,'#fffdf1ed');g.addColorStop(1,'#fbf0d949')
        ctx.fillStyle=g
        for(const offset of [-w,0,w]){
          if(x+offset+radius<0||x+offset-radius>w)continue
          ctx.beginPath();ctx.ellipse(x+offset,y-height*.55,radius,height,0,0,tau);ctx.fill()
        }
      }
    }
  }
  const map=texture(ctx)
  map.wrapS=T.RepeatWrapping
  return map
}

export function atmosphere(scene,id){
  const p=palettes[id], [tint,intensity,x,y,z]=p.sun
  scene.background=new T.Color(p.fog)
  scene.fog=new T.FogExp2(p.fog,p.density)
  scene.add(new T.HemisphereLight(...p.ambient))
  const sun=new T.DirectionalLight(tint,intensity)
  sun.position.set(x,y,z);sun.castShadow=true
  sun.shadow.mapSize.set(2048,2048)
  Object.assign(sun.shadow.camera,{left:-37,right:37,top:36,bottom:-36,near:.3,far:94})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias=.035;sun.shadow.bias=-.00019
  scene.add(sun)
  const sky=new T.Mesh(new T.SphereGeometry(1,32,16),new T.ShaderMaterial({
    depthWrite:false,side:T.BackSide,
    uniforms:{pano:{value:panorama(id)},scroll:{value:0},disc:{value:new T.Vector3(.62,id==='neon'?.68:.52,id==='orbital'?1:-1).normalize()}},
    vertexShader:`
      varying vec3 d;
      void main(){
        d=position;
        vec4 v=projectionMatrix * vec4(mat3(viewMatrix)*position,1.);
        gl_Position=v.xyww;
      }`,
    fragmentShader:`
      varying vec3 d;
      uniform sampler2D pano;
      uniform vec3 disc;
      uniform float scroll;
      void main(){
        vec3 n=normalize(d);
        vec3 c=texture2D(pano,vec2(.5+atan(n.z,n.x)*.15915494+scroll,clamp(n.y,0.,1.))).rgb;
        float v=max(dot(n,disc),0.);
        c+=vec3(1.,.9,.68)*(.38*pow(v,64.)+.22*pow(v,330.)+.96*smoothstep(.9979,.9983,v));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  }))
  sky.frustumCulled=false; sky.renderOrder=-100
  scene.add(sky)
  const rand=randomSource(711)
  const count={canyon:160,garden:155,glacier:620,neon:210,lagoon:55,orbital:75,canopy:240}[id]??145
  const rgb=p.dust??{canyon:0xffd384,garden:0xff9dbc,glacier:0xedfaff,neon:0xef96ff}[id]
  const geom=new T.BufferGeometry()
  const pts=new T.BufferAttribute(new Float32Array(count*3),3)
  geom.setAttribute('position',pts)
  const motes=new T.Points(geom,new T.PointsMaterial({
    color:rgb,size:id==='garden'?.071:.047,transparent:true,opacity:id==='canyon'?.51:.77,depthWrite:false
  }))
  motes.frustumCulled=false
  scene.add(motes)
  const origins=Array.from({length:count},()=>[rand()*55-27.5,rand()*14,rand()*52-26,.56+rand()*.72])
  return seconds=>{
    sky.material.uniforms.scroll.value=seconds*(id==='orbital'?0:id==='glacier'?.002:.00049)
    const t=seconds*(id==='glacier'?1.13:.77)
    for(let i=0;i<count;i++){
      const [x,y,z,speed]=origins[i]
      const high=(y+t*speed)%14
      pts.setXYZ(i,x+1.6*Math.sin(i+t*speed),id==='foundry'?high:14-high,z+.76*Math.cos(t+i))
    }
    pts.needsUpdate=true
  }
}

function paint(level){
  const ctx=canvas(2048,2048),rand=randomSource(67)
  const {id}=level
  ctx.translate(1024,1024)
  ctx.scale(2048/52,2048/48)
  const rect=(x,z,w,d,c)=>{ctx.fillStyle=c;ctx.fillRect(x,z,w,d)}
  const circle=(x,z,r,c,ry=r)=>{
    ctx.fillStyle=c;ctx.beginPath();ctx.ellipse(x,z,r,ry,0,0,tau);ctx.fill()
  }
  function bloom(x,z,r,c){
    const g=ctx.createRadialGradient(x,z,0,x,z,r)
    g.addColorStop(0,c);g.addColorStop(1,c.slice(0,7)+'00')
    circle(x,z,r,g)
  }
  function line(x,z,X,Z,c,w){
    ctx.strokeStyle=c;ctx.lineWidth=w;ctx.beginPath();ctx.moveTo(x,z);ctx.lineTo(X,Z);ctx.stroke()
  }
  if(districts[id]){
    paving(level,ctx,rand,districts[id])
  }else if(id==='canyon'){
    rect(-26,-24,52,48,'#e9ac73')
    for(let j=0;j<180;j++)bloom(rand()*52-26,rand()*48-24,2+rand()*6,rand()>.5?'#ffdc9944':'#a55d3d31')
    for(let j=0;j<8000;j++){
      const r=.011+rand()**7*.11
      circle(rand()*52-26,rand()*48-24,r,rand()>.6?'#ffe5ba88':'#ae543b57',r*.79)
    }
    for(const x of [-9.9,9.9,-23.4,23.4])for(const side of [-1,1]){
      const u=x+side*.91
      rect(u-.2,-24,.4,48,'#af685826')
      for(let z=-24;z<24;z+=.17)line(u-.16,z,u+.16,z+.092,'#883d3239',.075)
    }
    for(let z=-24;z<24;z+=.55)rect(-1.22,z,2.44,.18,'#745042')
    for(const side of [-1,1]){
      rect(.85*side,-24,.14,48,'#55464a')
      rect(.85*side,-24,.038,48,'#cda677')
    }
  }else if(id==='glacier'){
    rect(-26,-24,52,48,'#bedbea')
    for(let i=0;i<280;i++)bloom(rand()*52-26,rand()*48-24,rand()*5+2,rand()>.5?'#fcffff88':'#7bb4ee43')
    for(const x of [-13,10]){
      rect(x-2.2,-24,4.4,48,'#73869a')
      for(let z=-24;z<24;z+=1.5)rect(x-2.2,z,4.4,.05,'#45586c')
      for(const s of [-1,1])for(let z=-24;z<24;z+=.8)rect(x+s*2,z,.18,.54,'#ffac42')
    }
    for(const x of [-22,-2,2,22])for(let z=-24;z<24;z+=.25){
      rect(x,z,.39,.18,'#95b8ce59');rect(x+.46,z,.12,.18,'#748ebe38')
    }
    for(let i=0;i<3000;i++)circle(rand()*52-26,rand()*48-24,.014+rand()*.095,'#ffffff70')
  }else if(id==='garden'){
    rect(-26,-24,52,48,'#617264')
    for(let j=0;j<48;j++)for(let x=-27-j%2;x<26;x+=2){
      const z=j-24
      const side=Math.abs(x+1)>11&&Math.abs(z) > 3
      const color=side?'#bcac8f':Math.abs(x+1)<4||Math.abs(z)<3?'#dbc59f':'#9fa9a3'
      rect(x+.01,z+.01,1.975,.973,color)
      rect(x+.01,z+.01,1.975,.973,'rgba(60,45,31,'+(rand()*.12)+')')
      rect(x+.01,z+.01,1.975,.035,'#fff7dc7a')
    }
    for(const s of [-1,1]){
      for(const [w,c] of [[.28,'#5d645a'],[.07,'#eed58a']]){
        line(4*s,-24,4*s,24,c,w);line(-26,3*s,26,3*s,c,w)
      }
    }
    for(let j=0;j<54;j++){
      const x=rand()*52-26,z=rand()*48-24
      for(let i=0;i<27;i++){
        const X=x+rand()*4-2,Z=z+rand()*3-1.5
        circle(X,Z,.06,'#80624a78',.044)
        circle(X,Z-.025,.067,rand()>.5?'#ffe7e3':'#f89899',.033)
      }
    }
  }else{
    rect(-26,-24,52,48,'#232939')
    for(let i=0;i<60;i++)bloom(rand()*52-26,rand()*48-24,rand()*6+3,rand()>.5?'#594ba547':'#32559954')
    for(const x of [-18,-4,13]){
      for(const s of [-1,1])rect(x+2.62*s,-24,.07,48,'#adb0be')
      for(let z=-24;z<24;z+=2.4)rect(x,z,.17,1.2,'#ffb850')
    }
    for(const z of [-18,0,18]){
      for(let i=0;i<11;i++)rect(-5.5+i,z,.52,2.7,'#8e97a4')
      rect(-26,z-2,52,.10,'#8d9aad')
      rect(-26,z+2,52,.10,'#8d9aad')
    }
    for(const {x,z,w,d,kind} of level.boxes){
      if(kind!=='hall'&&kind!=='deck')continue
      const color=x>0?'#16ccff':'#ff2193'
      for(const s of [-1,1]){
        bloom(x,z+s*d/2,5,color+'a8')
        for(let j=0;j<130;j++)rect(x+rand()*w-w*.5,z+s*(d/2+rand()**2*5),rand()*.75,.04,color+'52')
      }
    }
  }
  for(const {x,z,w,d,bottom} of level.boxes.concat(level.ascents)){
    if(bottom>0)continue
    for(let i=0;i<24;i++){
      const r=i*i*.002
      ctx.beginPath()
      ctx.roundRect(x-w/2-r,z-d/2-r,w+2*r,d+2*r,r)
      ctx.fillStyle='rgba(24,21,34,.034)';ctx.fill()
    }
  }
  const pixels=ctx.getImageData(0,0,2048,2048)
  for(let i=0;i<pixels.data.length;i+=4){
    const n=(rand()-.5)*(id==='glacier'?11:20)
    for(let j=0;j<3;j++)pixels.data[i+j]+=n
  }
  ctx.putImageData(pixels,0,0)
  return texture(ctx)
}

// Split, world-space UVs leave the tunnel entrances genuinely open.
export function surface(scene,level){
  const pos=[],uv=[],index=[]
  for(const {x,z,w,d} of level.tiles){
    const n=pos.length/3
    for(const [i,j] of [[-1,-1],[-1,1],[1,1],[1,-1]]){
      const X=x+i*w*.5,Z=z+j*d*.5
      pos.push(X,0,Z);uv.push(X/52+.5,.5-Z/48)
    }
    index.push(n,n+1,n+2,n,n+2,n+3)
  }
  const geom=new T.BufferGeometry()
  geom.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geom.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geom.setIndex(index);geom.computeVertexNormals()
  const floor=new T.Mesh(geom,new T.MeshLambertMaterial({map:paint(level)}))
  floor.receiveShadow=true
  scene.add(floor)
}
