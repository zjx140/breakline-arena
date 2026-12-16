import {HALF_X,HALF_Z,boxes,spawns} from './level.js'

// All footprints are in world coordinates. Top and bottom are absolute y
// coordinates, so a bridge can have a playable lane above and below it.
const rect=(x,z,w,d)=>({x,z,w,d})
const item=(kind,x,z,w,d,h,bottom=0)=>({...rect(x,z,w,d),kind,h,bottom})
const hall=(x,z,w,d,h=7)=>item('hall',x,z,w,d,h)
const block=(x,z,w,d,h=3.1)=>item('block',x,z,w,d,h)
const crate=(x,z,s=2.3)=>item('crate',x,z,s,s,s)
const low=(x,z,w,d)=>item('low',x,z,w,d,.92)
const deck=(x,z,w,d,h)=>item('deck',x,z,w,d,h)
const bridge=(x,z,w,d,h)=>item('walk',x,z,w,d,h,h-.55)
const ladder=(x,z,dx,dz,h)=>({x,z,dx,dz,h})
const passage=(x,z,axis,width,length,ramp,depth=3.3)=>({x,z,axis,width,length,ramp,depth})
// A pair picks independent entries when the two street fronts are asymmetric.
const bases=(...xs)=>[1,-1].map((sign,team)=>xs.map((x,i)=>({
  x:Array.isArray(x)?x[team]:x*sign,z:sign*(21.4-(i%2)*.85)
})))

export function footprint(t,length=t.length,offset=0){
  return t.axis==='x'?rect(t.x+offset,t.z,length,t.width):rect(t.x,t.z+offset,t.width,length)
}
function cut(tiles,hole){
  const out=[]
  function add(x0,z0,x1,z1){
    if(x1-x0>.0001&&z1-z0>.0001)out.push(rect((x0+x1)/2,(z0+z1)/2,x1-x0,z1-z0))
  }
  for(const b of tiles){
    const x0=b.x-b.w/2,z0=b.z-b.d/2,x1=b.x+b.w/2,z1=b.z+b.d/2
    const l=Math.max(x0,hole.x-hole.w/2),r=Math.min(x1,hole.x+hole.w/2)
    const n=Math.max(z0,hole.z-hole.d/2),s=Math.min(z1,hole.z+hole.d/2)
    if(l>=r||n>=s){out.push(b);continue}
    add(x0,z0,l,z1);add(r,z0,x1,z1);add(l,z0,r,n);add(l,s,r,z1)
  }
  return out
}
function map(spec){
  let land=[rect(0,0,HALF_X*2,HALF_Z*2)]
  const roofs=[]
  for(const t of spec.tunnels){
    land=cut(land,footprint(t))
    roofs.push({...footprint(t,t.length-2*t.ramp),bottom:-.42,h:0})
  }
  const ground=land.map(tile=>({...tile,bottom:-6,h:0}))
  return {...spec,tiles:[...land,...roofs],roofs,ground,solids:[...spec.boxes,...ground,...roofs]}
}

export const maps=[
  map({id:'harbor',name:'白昼港',code:'HARBOR',accent:'#54d8ee',tag:'港区货场',
    guide:'沿青色箭头穿过 03 控制塔下的地道，或从金色爬梯登上两侧集装箱平台。',
    boxes,spawns,tunnels:[passage(0,0,'z',3.6,20.6,5.2,3.1)],
    ladders:boxes.filter(b=>b.kind==='deck').flatMap(b=>{
      const side=Math.sign(b.z)
      return [ladder(b.x-side*2.65,b.z+side*b.d/2,0,side,b.h),
        ladder(b.x+side*2.65,b.z-side*b.d/2,0,-side,b.h)]
    })}),
  map({id:'canyon',name:'赤岩峡谷',code:'CANYON',accent:'#ff965b',tag:'三层峡谷',
    guide:'从两侧岩台爬上横跨峡谷的长桥。中央下坡通往桥下的地下矿道。',
    spawns:bases(0,-10,10,-21,21),
    tunnels:[passage(0,0,'z',4.4,30,6)],
    ladders:[ladder(-10,3.5,0,1,4.6),ladder(10,-3.5,0,-1,4.6),
      ladder(10,3.5,0,1,4.6),ladder(-10,-3.5,0,-1,4.6)],
    boxes:[
      deck(-10,0,6,7,4.6),deck(10,0,6,7,4.6),bridge(0,0,14,3.8,4.6),
      hall(-17.8,8.7,5.5,9.4,7.8),hall(18,-9.4,6.4,8.4,8.4),
      hall(17.7,6.8,4.4,4.6,6.6),hall(-18,-7.2,5.6,4.5,6.1),
      block(-5.4,13.8,3.4,5.6,3.7),block(5.2,-13.8,3.2,6,4),
      block(13.4,14.9,5.2,3.4),block(-13.2,-14.7,5.8,3.4),
      crate(5.2,8.3),crate(-5.1,-8.5),crate(22.4,1.5,2.7),crate(-22.1,-1.1),
      low(-4.6,3.9,2.6,1.2),low(4.5,-4.3,2.8,1.3),
      low(6.2,16.3,4,1.1),low(-6.2,-16,4,1.1),low(19,16,1.2,4),low(-19,-16,1.2,4)
    ]}),
  map({id:'glacier',name:'极光雪站',code:'GLACIER',accent:'#8fbfff',tag:'双线地道',
    guide:'穿过两条长度不同的地下走廊，从两翼绕过科考站。前后两座观测台各有两架梯子。',
    spawns:bases([0,-3],-13,10,-22,19),
    tunnels:[passage(-13,0,'z',4.6,34,6.6,3.6),passage(10,1,'z',4.2,28,5.6)],
    ladders:[ladder(0,10,0,1,3.6),ladder(3.5,7,1,0,3.6),
      ladder(-3,-11,0,-1,4.2),ladder(-6.5,-8,-1,0,4.2)],
    boxes:[
      deck(0,7,7,6,3.6),deck(-3,-8,7,6,4.2),
      hall(-13,2,12,7,6.8),hall(12,-1,13,8,7.5),
      hall(-7,9.75,3.2,8.5,5.4),hall(5.5,-9,3.2,8,5.7),
      block(-21,-9,4.8,7,3.5),block(21,10,4.4,8,3.5),
      block(-3.4,16.4,5,2.5,2.7),block(2,-16.4,6.4,2.8,2.7),
      low(1.4,-1.5,4.5,1.3),low(-3.8,.8,1.2,4.5),
      low(-22,5,4,1.4),low(22,-4,4,1.4),
      crate(-17.9,14.3,2.7),crate(15.8,-12.3,3.1),crate(-8.2,-16.8,2.2),
      crate(15.4,8,2.2),crate(-16.6,-5,2.2),crate(5.6,16.5,2)
    ]}),
  map({id:'garden',name:'云顶庭院',code:'GARDEN',accent:'#8de5ac',tag:'回廊院落',
    guide:'沿错开的院门进入中庭，登上对角的两座高台。东西两座庭院之间有一条地下回廊。',
    spawns:bases(0,-16,16,-7,8),
    tunnels:[passage(0,0,'x',4,37,6)],
    ladders:[ladder(-16,15,0,1,3.8),ladder(-12.5,12,1,0,3.8),
      ladder(16,-15,0,-1,3.8),ladder(12.5,-12,-1,0,3.8)],
    boxes:[
      deck(-16,12,7,6,3.8),deck(16,-12,7,6,3.8),
      hall(-7,13,6,4,5.5),hall(9,13,12,4,5.5),
      hall(7,-13,6,4,5.5),hall(-9,-13,12,4,5.5),
      block(-9,2,1.7,11,3.4),block(9,-2,1.7,11,3.4),
      block(-6.325,6.6,3.65,1.8,3.4),block(6.325,-6.6,3.65,1.8,3.4),
      block(4,6.6,5,1.8,3.4),block(-4,-6.6,5,1.8,3.4),
      hall(0,0,4.2,4.2,6.9),low(-4.5,.8,1.1,3),low(4.5,-.8,1.1,3),
      block(-21.5,-7.7,5.8,2.4,3.4),block(21.5,7.7,5.8,2.4,3.4),
      low(-15,6.4,4,1.2),low(15,-6.4,4,1.2),
      crate(20,15,2),crate(-20,-15,2),crate(-22,2,2),crate(22,-2,2)
    ]}),
  map({id:'neon',name:'霓虹街区',code:'NEON',accent:'#e996ff',tag:'折线天街',
    guide:'三座楼顶由折线天桥连成一条高空街道。西侧地下通道横穿街区，地面小巷通往不同路口。',
    spawns:bases([-8,11],[-18,18],[-3.6,5],[10,-8],[21,-21]),
    tunnels:[passage(-18,1,'z',3.8,31,6.2,3.5)],
    ladders:[ladder(-8,15,0,1,5),ladder(-11.5,12,-1,0,5),
      ladder(-11.5,-6,-1,0,5),ladder(11,-9.5,0,-1,5),ladder(14.5,-6,1,0,5)],
    boxes:[
      deck(-8,12,7,6,5),deck(-8,-6,7,7,5),deck(11,-6,7,7,5),
      bridge(-8,3.25,3.4,11.5,5),bridge(1.5,-6,12,3.4,5),
      hall(-19.2,1,8,11,10.5),hall(20,12,7.2,10,9.2),
      hall(3,8.4,6,7.2,9),hall(-13.1,-16.4,5,4.5,8),
      hall(19.5,-15,7,5,10.2),hall(1,-14,5,5.8,7.8),
      block(11,5.6,3,8.8,3.2),block(-1,-.6,8,3.4,3.6),
      block(18,.2,5,3.2,3.7),block(-.6,16.3,6,2.6,3),
      crate(-12.4,3.2,2.4),crate(-7.8,-14.5,2.6),crate(7,-17.2),crate(13.7,15.2),
      low(4.8,-4,1.4,4.2),low(-7.7,4.1,4.7,1.2),low(-21,-9.4,1.3,4.4),
      low(6,15,1.4,4.2),low(2,-8.8,4.8,1.2)
    ]})
]
export const getMap=id=>maps.find(m=>m.id===id)??maps[0]
