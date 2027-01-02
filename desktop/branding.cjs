const fs=require('node:fs'),path=require('node:path')
const output=process.argv[2]||__dirname
const colors=[[9,26,49],[255,118,47],[248,252,255]]
const paths=[[[0,38],[19,2],[54,2],[49,11],[25,11],[11,38]],[[16,38],[28.5,15],[47.5,15],[42.9,23.7],[35,23.7],[27.5,38]]]
function inside(points,x,y){
  let yes=false
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [u,v]=points[i],[a,b]=points[j]
    if((v>y)!==(b>y)&&x<(a-u)*(y-v)/(b-v)+u)yes=!yes
  }
  return yes
}
const mark=(x,y)=>inside(paths[0],x,y)?1:inside(paths[1],x,y)?2:0
const sizes=[16,24,32,48,64,128,256]
const dir=Buffer.alloc(6+sizes.length*16)
dir.writeUInt16LE(1,2);dir.writeUInt16LE(sizes.length,4)
let offset=dir.length
const images=sizes.map((s,i)=>{
  const mask=Math.ceil(s/32)*4,rgba=4*s*s
  const d=Buffer.alloc(40+rgba+mask*s)
  d.writeUInt32LE(40,0);d.writeUInt32LE(s,4);d.writeUInt32LE(s*2,8);d.writeUInt16LE(1,12);d.writeUInt16LE(32,14);d.writeUInt32LE(rgba,20)
  for(let i=0;i<s;i++)for(let j=0;j<s;j++){
    let r=0,g=0,b=0,n=0
    for(let a=0;a<4;a++)for(let q=0;q<4;q++){
      const x=(i+(a+.5)/4)/s,y=(j+(q+.5)/4)/s
      if(Math.hypot(Math.max(0,Math.abs(x-.5)-.31),Math.max(0,Math.abs(y-.5)-.31))>.187)continue
      const c=colors[mark((x-.5)*66+27,(y-.5)*66+20)]
      n++;r+=c[0];g+=c[1];b+=c[2]
    }
    const p=40+((s-j-1)*s+i)*4
    if(n){d[p]=b/n;d[p+1]=g/n;d[p+2]=r/n;d[p+3]=Math.round(255*n/16)}
    else d[40+rgba+(s-j-1)*mask+(i>>3)]|=128>>(i%8)
  }
  const p=6+i*16
  dir[p]=dir[p+1]=s%256;dir.writeUInt16LE(1,p+4);dir.writeUInt16LE(32,p+6)
  dir.writeUInt32LE(d.length,p+8);dir.writeUInt32LE(offset,p+12);offset+=d.length
  return d
})
fs.writeFileSync(path.join(output,'icon.ico'),Buffer.concat([dir,...images]))
const w=164,h=314,stride=w*3
const bmp=Buffer.alloc(54+stride*h)
bmp.write('BM');bmp.writeUInt32LE(bmp.length,2);bmp.writeUInt32LE(54,10);bmp.writeUInt32LE(40,14)
bmp.writeUInt32LE(w,18);bmp.writeUInt32LE(h,22);bmp.writeUInt16LE(1,26);bmp.writeUInt16LE(24,28)
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const k=mark((x-82)/2.36+27,(y-138)/2.36+20)
  const t=x*.49+y,glow=Math.max(0,1-Math.hypot(x-110,y-86)/185)
  const c=k?colors[k]:y>h-6||t>333&&t<343||t>349&&t<353?colors[1]:
    (t<52||t>320?[20,53,80]:[7+12*glow,21+30*glow,43+48*glow])
  let p=54+(h-1-y)*stride+3*x
  bmp[p]=c[2];bmp[p+1]=c[1];bmp[p+2]=c[0]
}
fs.writeFileSync(path.join(output,'wizard.bmp'),bmp)
