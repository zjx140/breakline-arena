// Shared art direction for the arena surfaces, architecture and skyline.
export const districts={
  foundry:{
    ink:0x283241,body:0x465469,rim:0x68788a,pale:0xffe9ca,accent:0xffb33b,paint:0xd94e1f,
    glass:0xfe8033,light:0xffce65,crate:0x007f8e,tag:'CAST',base:'#736e6c',paver:'#303649',
    sky:['#ffbf73','#bd6d62','#334678'],fog:0xd1907a,density:.0115,
    ambient:[0xbccffb,0xffb980,1.51],sun:[0xffdfac,2.66,29,21,-15],dust:0xffb158
  },
  lagoon:{
    ink:0x15416b,body:0xfaf0d4,rim:0x2788b6,pale:0xfffaec,accent:0xffbc48,paint:0x1167b6,
    glass:0x1b6789,light:0xffe6a2,crate:0xe66a50,tag:'MIRA',base:'#e9d4af',paver:'#867d7c',
    sky:['#fffbd6','#5ddcef','#1778d6'],fog:0xb6e9ef,density:.0105,
    ambient:[0xe3f4ff,0xfce8cb,1.64],sun:[0xfff7db,2.72,-22,33,18],dust:0xffffff
  },
  canopy:{
    ink:0x183f41,body:0x578b72,rim:0x85b477,pale:0xf3ebbd,accent:0xffc337,paint:0x207668,
    glass:0x238487,light:0xbbff87,crate:0xd88733,tag:'FERN',base:'#899783',paver:'#344e44',
    sky:['#f6eda2','#71ccbb','#226f98'],fog:0x90cead,density:.014,
    ambient:[0xc8ecff,0xc5df96,1.51],sun:[0xfff4b2,2.71,21,36,9],dust:0xe5ffad
  },
  citadel:{
    ink:0x54333b,body:0xdca975,rim:0xbf7549,pale:0xffda9a,accent:0xffbf49,paint:0xa12639,
    glass:0x22485b,light:0xffcb68,crate:0x46717d,tag:'KEEP',base:'#c79471',paver:'#74524c',
    sky:['#ffe99f','#ffa678','#7954a3'],fog:0xecab8b,density:.0108,
    ambient:[0xffe3da,0xe4b9a0,1.74],sun:[0xffdf96,2.49,-27,21,14],dust:0xffe099
  },
  orbital:{
    ink:0x202949,body:0x919ec4,rim:0x52628a,pale:0xf1f2ff,accent:0x6ceaff,paint:0x6458d2,
    glass:0x293873,light:0x8afcff,crate:0xff843d,tag:'ORBIT',base:'#697197',paver:'#2a3451',
    sky:['#685fbb','#222862','#060d2a'],fog:0x6d70b7,density:.007,
    ambient:[0xbaccff,0xdbc0fc,1.76],sun:[0xcbe9ff,2.28,26,32,12],dust:0x9eabff
  }
}

export function planet(ctx,w,h){
  // Draw the ring in two halves, occulting the rear arc with the planet.
  ctx.save()
  ctx.translate(w*.283,h*.691)
  ctx.rotate(-.34)
  const r=121
  const ring=front=>{
    for(const [radius,size,c] of [[247,21,'#bfb2f36b'],[227,10,'#fdd89ac7'],[211,5,'#ffdac4ca'],[267,2,'#fff3e8bb']]){
      ctx.strokeStyle=c;ctx.lineWidth=size
      ctx.beginPath();ctx.ellipse(0,0,radius,radius*.21,0,front?0:Math.PI,front?Math.PI:2*Math.PI);ctx.stroke()
    }
  }
  const halo=ctx.createRadialGradient(0,0,91,0,0,250)
  halo.addColorStop(0,'#9387ff77');halo.addColorStop(1,'#6768ff00')
  ctx.fillStyle=halo;ctx.fillRect(-260,-260,520,520)
  ring(false)
  ctx.save()
  ctx.beginPath();ctx.arc(0,0,r,0,2*Math.PI);ctx.clip()
  const fill=ctx.createLinearGradient(0,-r,0,r)
  for(const [v,tint] of [[0,'#fcf1cd'],[.25,'#eeb2a7'],[.55,'#b778ce'],[.85,'#7150b1'],[1,'#34296f']])fill.addColorStop(v,tint)
  ctx.fillStyle=fill;ctx.fillRect(-r,-r,2*r,2*r)
  for(let i=-16;i<16;i++){
    ctx.beginPath();ctx.ellipse(0,i*9,r+35,34-i*.5,0,0,Math.PI)
    ctx.lineWidth=i%4?2:7;ctx.strokeStyle=i%3?'#fff8cb3c':'#60257b44';ctx.stroke()
  }
  const shade=ctx.createRadialGradient(-90,-65,5,-85,-78,260)
  shade.addColorStop(.24,'#28105800');shade.addColorStop(.81,'#232364b0');shade.addColorStop(1,'#231f60ca')
  ctx.fillStyle=shade;ctx.fillRect(-r,-r,2*r,2*r)
  ctx.restore()
  ring(true)
  ctx.restore()
}

export function paving(level,ctx,rng,c){
  const {id}=level
  const tiles=id==='citadel'||id==='lagoon',steel=id==='foundry'||id==='orbital'
  const w=tiles?1.6:steel?4:2.5,d=tiles?.86:steel?2.75:1.6
  ctx.fillStyle=c.paver;ctx.fillRect(-26,-24,52,48)
  const line=(x,y,X,Y,paint,weight)=>{
    ctx.strokeStyle=paint;ctx.lineWidth=weight
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(X,Y);ctx.stroke()
  }
  for(let i=0;i<48/d;i++)for(let j=-1;j<52/w+1;j++){
    const x=-26+(j+(tiles?i%2*.5:0))*w,z=-24+i*d
    ctx.fillStyle=c.base
    ctx.fillRect(x,z,w-.03,d-.03)
    ctx.fillStyle='rgba(40,35,51,'+rng()*.092+')'
    ctx.fillRect(x,z,w-.04,d-.04)
    line(x,z,x+w-.03,z,'#fff6c746',.035)
    if(steel){
      for(const X of [x+.12,x+w-.16])for(const Z of [z+.12,z+d-.16]){
        ctx.fillStyle='#202c424f';ctx.fillRect(X-.04,Z-.04,.08,.08)
      }
      if(id==='orbital')line(x+.25,z+d-.24,x+1.05,z+d-.24,'#acd9ff77',.052)
    }
  }
  if(id==='canopy'||id==='lagoon'){
    for(let i=0;i<180;i++){
      const x=rng()*52-26,z=rng()*48-24
      const water=id==='lagoon'
      const g=ctx.createRadialGradient(x,z,0,x,z,rng()*3+.9)
      g.addColorStop(0,water?'#fff4c968':'#385e3079');g.addColorStop(1,'#f7fbdd00')
      ctx.fillStyle=g;ctx.fillRect(x-4,z-4,8,8)
      if(!water)for(let k=0;k<9;k++){
        ctx.beginPath();ctx.ellipse(x+rng()*1.6,z+rng()*1.6,.12,.04,rng()*3,0,Math.PI*2)
        ctx.fillStyle=rng()>.5?'#b7ce52ba':'#5a863cbc';ctx.fill()
      }
    }
  }
  for(const s of [-1,1]){
    const ink=steel?'#f4c663bd':id==='canopy'?'#2a7456ac':'#6b554462'
    for(const z of [18.9,19.16])line(-26,z*s,26,z*s,ink,z>19?.045:.108)
    if(steel){
      for(let x=-25;x<26;x+=1.6)line(x,19.5*s,x+.7,19.5*s,'#fffced96',.077)
      for(const x of [4.4,4.61])line(x*s,-19,x*s,19,ink,.065)
    }
    if(tiles){
      for(const x of [2.52,2.75,22.7,22.84])line(x*s,-24,x*s,24,ink,.07)
      for(let z=-19;z<=19;z+=1.16){
        ctx.fillStyle=id==='lagoon'?'#2b84ae9a':'#92333499'
        ctx.fillRect(2.65*s-.11,z,.22,.32)
      }
    }
  }
  // Painted entry marks are baked into the floor to avoid coplanar layers.
  for(const a of level.ascents){
    ctx.save()
    ctx.translate(a.x-a.dx*a.length/2,a.z-a.dz*a.length/2)
    ctx.rotate(Math.atan2(a.dx,-a.dz))
    ctx.fillStyle=steel?'#192538ac':'#47363099'
    ctx.fillRect(-a.width/2,0,a.width,.22)
    for(const s of [-1,1]){
      line(s*a.width*.35,.12,s*a.width*.49,.12,'#ffd873',.13)
      for(const z of [.45,.9])line(s*.54,z+.32,0,z,'#fff0a8',.12)
    }
    ctx.restore()
  }
}
