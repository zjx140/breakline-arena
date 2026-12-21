import {item,rect,bases} from './map-kit.js'
import {ascent} from './ascents.js'
import {FLOOR,shaftWalls} from './lifts.js'

const sides=[-1,1]
const both=fn=>sides.flatMap(fn)
const shaft=(x,z,dx,dz)=>({x,z,dx,dz})
const stair=(x,z,dx,dz)=>({x,z,dx,dz})
const riseLength=8.6
const gap=.34
const high=FLOOR-gap
const ground=(x,z,w,d,kind='partition',h=high)=>item(kind,x,z,w,d,h)
const pil=(x,z,size=1.05)=>ground(x,z,size,size,'column')
const bench=(x,z,w,d)=>ground(x,z,w,d,'bench',.86)
const desk=(x,z,w,d)=>ground(x,z,w,d,'desk',1.18)
const shop=(x,z,w,d)=>ground(x,z,w,d,'shop')
const pot=(x,z,w,d)=>ground(x,z,w,d,'planter',1.09)
const book=(x,z,w,d)=>ground(x,z,w,d,'stack',2.62)
const opening=(x,z,w,d,cross,lanes)=>({...rect(x,z,w,d),cross,lanes})

const mall={
  id:'mall',name:'晴穹商场',code:'GALLERIA',accent:'#ffb569',tag:'四层购物中心',
  floors:['琉光广场','潮流街区','空中食集','天光长廊'],
  guide:'四层中庭完全挑空，可从环廊俯击一楼。南北客梯和西侧货梯通往各层，两翼还有独立楼梯。',
  spawns:bases(0,-7,7,-17,17),
  shafts:[shaft(0,12.35,0,1),shaft(0,-12.35,0,-1),shaft(-13,0,1,0)],
  stairs:[stair(-20,0,0,-1),stair(20,0,0,1)],
  courts:()=>[opening(0,0,16,13.6,'x',[])],
  plan:n=>[
    ...both(s=>[
      shop(-16*s,11.8*s,7.6,4.5),shop(17*s,11.9*s,6.6,4.2),
      ground(23.5*s,11*s,1.15,6.8),pil(-8.9*s,7.65*s,1.32),pil(8.9*s,7.65*s,1.32),
      ground(6.6*s,12.65*s,4.6,.7,'display',2.75),
      n===2?desk(-7.6*s,12.2*s,5.4,1.5):pot(-7.5*s,12.35*s,4.25,1.46),
      bench(12.65*s,6.25*s,3.6,1.02),desk(12.85*s,16.68*s,3.1,1.13)
    ]),
    shop(12.9,0,3.15,6.6),
    ...both(s=>[pil(-3.25*s,9.72*s,1.1),pil(3.25*s,9.72*s,1.1),
      pil(7.54*s,9.52*s,1.26),pil(-7.54*s,9.52*s,1.26)])
  ]
}

const residence={
  id:'residence',name:'梧桐公寓',code:'RESIDENCE',accent:'#abe099',tag:'四层住宅楼',
  floors:['社区会客厅','梧桐邻里','公寓套间','屋顶花房'],
  guide:'从南北梯厅进入四层住宅。沿两座采光井之间的走廊推进，或穿过客厅和卧室换到侧翼。',
  spawns:bases(-6.5,0,7,-16,17),
  shafts:[shaft(-6.5,12,0,1),shaft(6.5,-12,0,-1)],
  stairs:[stair(-20,0,0,1),stair(20,0,0,-1)],
  courts:n=>both(s=>[opening(s*7.4,0,6.5,7.2,'x',n===2?[0]:[])]),
  plan:n=>[
    ...both(s=>[
      // Enter each apartment from either its inner hallway or the rear.
      ground(-11.8*s,10.9*s,.46,8.4),ground(-16.25*s,6.95*s,8.44,.5),
      ground(-21.2*s,13.6*s,.46,5.6),ground(-18.68*s,16.2*s,4.58,.4),
      ground(-13.15*s,16.2*s,2.5,.4),ground(-13.2*s,10.85*s,2.34,.43),
      n?ground(-17.7*s,8.4*s,3.05,2.31,'bed',.94):bench(-17.55*s,8.47*s,3.45,1.25),
      desk(-16.9*s,13.4*s,3.1,1.43),ground(-1.4*s,10.1*s,.45,7.9),
      ground(1.85*s,6.37*s,6.05,.44),ground(9.8*s,6.37*s,4.58,.44),
      ground(12.3*s,11.17*s,.42,10.05),ground(9.8*s,16*s,4.58,.43),
      ground(1.25*s,16*s,4.9,.43),ground(7.1*s,13.65*s,.46,4.23),
      bench(1.2*s,10.5*s,1.25,4.25),desk(4.3*s,10*s,2.16,1.42),
      n?ground(10.35*s,12.5*s,2.76,2.18,'bed',1):pot(10*s,11.8*s,1.35,3.02),
      ground(22.45*s,12.7*s,4.5,.76,'display',2.45),ground(-13.6*s,.9*s,1.45,4.5,'display',2.2),
      pil(-1.34*s,2*s,1.24)
    ]),
    ...(n?[]:[desk(0,0,3.8,1.7),...both(s=>[pot(7*s,0,4.8,1.6),bench(7*s,3.4*s,4.1,1)])])
  ]
}

const library={
  id:'library',name:'蔚蓝书馆',code:'ARCHIVE',accent:'#95d8ff',tag:'三层阅览馆',
  floors:['借阅大厅','典藏书廊','星图阅览室'],
  guide:'三层阅览廊环绕完全挑空的大厅。书架区通往两端电梯，南北两组楼梯可绕到上层射击位。',
  spawns:bases(11,0,-11,-19,19),
  shafts:[shaft(11,12.15,0,1),shaft(-11,-12.15,0,-1)],
  stairs:[stair(0,11.2,-1,0),stair(0,-11.2,1,0)],
  courts:()=>[opening(0,0,21.6,10.8,'z',[])],
  plan:n=>[
    ...both(s=>[
      book(21.7*s,9.6*s,1.52,10),book(17.3*s,11.1*s,1.42,9.5),
      book(-20.5*s,11.8*s,5.8,1.45),book(-16.1*s,7.4*s,6.15,1.4),
      book(-10*s,12.2*s,5,1.5),ground(-7*s,9.8*s,.65,5.65,'partition',3.65),
      book(14.2*s,1.15*s,1.55,8.8),book(21.8*s,-1.5*s,5.2,1.56),
      pil(7.4*s,6.9*s,1.15),pil(-14.8*s,15.4*s,1.2),
      desk(17.7*s,-5.3*s,3.98,1.35),desk(-1*s,16.3*s,4.25,1.27),
      bench(-10*s,7.6*s,3,1.15)
    ]),
    ...both(s=>[pil(3.35*s,6.54*s,1.04),pil(-3.35*s,6.54*s,1.04)])
  ]
}

const hotel={
  id:'hotel',name:'金曜酒店',code:'GRAND HOTEL',accent:'#ffcb76',tag:'四层双庭酒店',
  floors:['酒店大堂','宴会前厅','客房长廊','空中酒廊'],
  guide:'大堂两侧挑空，穿过连桥进入客房区。南北客梯直达各层，中央的第三部电梯紧邻两个中庭。',
  spawns:bases(-4.35,3,10,-12,19),
  shafts:[shaft(-4.35,12.45,0,1),shaft(4.35,-12.45,0,-1),shaft(0,0,1,0)],
  stairs:[stair(-20,-2.2,0,1),stair(20,2.2,0,-1)],
  courts:n=>both(s=>[opening(10*s,0,7,10.6,'x',n===2?[]:[(n===1?1.83:-1.83)*s])]),
  plan:n=>[
    ...both(s=>[
      ground(-16.15*s,11.2*s,.48,9.6),ground(-20.55*s,6.62*s,8.32,.43),
      ground(-22.1*s,15.8*s,6.35,.44),ground(-14.655*s,15.8*s,2.51,.44),
      ...(n>1?[ground(-21.45*s,10.1*s,3.6,2.6,'bed',.96)]:[bench(-20.6*s,10.9*s,4.4,1.36)]),
      ground(-10.8*s,8.6*s,6.6,.75,'display',3.1),desk(-11*s,13.05*s,4.5,1.43),
      ground(5.9*s,9*s,.52,5.8),ground(9.92*s,11.68*s,7.52,.46),
      ground(15.45*s,13.32*s,.45,6.2),ground(12.68*s,16.2*s,5.09,.45),
      ground(21.25*s,12.65*s,5.65,1.04,'display',2.67),
      n===2?ground(10.52*s,14.13*s,3,1.98,'bed',1.1):desk(10.4*s,14.35*s,4.3,1.42),
      pot(1.85*s,13.35*s,3.35,1.25),bench(1.47*s,8.04*s,4.1,1.24),
      ground(4.95*s,-3.2*s,2.35,.65,'display',2.6),pil(4.6*s,5.75*s,1.23),pil(-3.6*s,6.1*s,1.45),pil(14.5*s,-5.52*s,1.12)
    ]),
    ...(n?[]:both(s=>[bench(10*s,-3.1*s,4,1.1),pot(11.8*s,2*s,1.65,2.98),desk(8.5*s,1.4*s,1.1,3.25)]))
  ]
}

const station={
  id:'station',name:'环城总站',code:'CENTRAL',accent:'#64f0dd',tag:'三层换乘站',
  floors:['城际站台','换乘大厅','候车长廊'],
  guide:'四部电梯分列南北两端。沿站台两侧的列车寻找掩护，也可走侧翼楼梯登上换乘层，从中庭上方包抄。',
  spawns:bases(-4.5,4.5,-12,12,19),
  shafts:[shaft(-4.5,12.35,0,1),shaft(4.5,-12.35,0,-1),shaft(4.5,12.35,0,1),shaft(-4.5,-12.35,0,-1)],
  stairs:[stair(-13.25,0,-1,0),stair(13.25,0,1,0)],
  courts:n=>[opening(0,0,11.8,14.4,'x',n===1?[0]:[-3.65,3.65])],
  plan:n=>[
    ...both(s=>[
      ...(n===0?[ground(22.4*s,0,4.05,30,'train',3.6)]:[
        shop(22.55*s,9.55*s,4.3,11.35),shop(22.55*s,-9.55*s,4.3,11.35),
        n===1?desk(22.1*s,.6*s,1.5,4.52):pot(22.1*s,0,1.5,4.2)
      ]),
      pil(9.4*s,-10.1*s,1.44),pil(17*s,14.25*s,1.5),pil(-17.15*s,6.2*s,1.36),
      desk(-12.84*s,14.35*s,5.3,1.36),bench(13.34*s,6.65*s,5.35,1.08),
      ground(13.25*s,11.2*s,5.85,1.22,'ticket',2.52),ground(-11.9*s,8.52*s,4.65,1.22,'ticket',2.52),
      ground(.61*s,8.36*s,4.82,.58,'display',2.61)
    ]),
    ...(n?[]:[ground(0,0,1.95,6.5,'ticket',2.8),...both(s=>[
      pil(5.4*s,2.6*s,1.32),bench(4.8*s,-2.65*s,1.1,4.3),desk(-1.55*s,5.35*s,4.05,1.24)
    ])])
  ]
}

function guard(rails,hole,y){
  const {x,z,w,d,cross,lanes}=hole
  for(const s of sides)for(const east of [true,false]){
    const length=east?w:d
    const cuts=(cross==='z')===east?lanes:[]
    let edge=-length/2
    const add=to=>{
      if(to-edge<.2)return
      const u=(to+edge)/2,L=to-edge
      rails.push(item('balcony',x+(east?u:s*(w/2+.11)),z+(east?s*(d/2+.11):u),
        east?L:.22,east?.22:L,y+(w>=16?.39:.95),y))
    }
    for(const lane of cuts){add(lane-1.68);edge=lane+1.68}
    add(length/2)
  }
}

function build(spec,cut){
  const {stairs,shafts,courts,plan,...meta}=spec
  const ceiling=spec.floors.length*FLOOR
  const boxes=shafts.flatMap(s=>shaftWalls(s,spec.floors.length))
  const ascents=[],galleries=[],openings=[]
  const floorTemplate=shafts.reduce((tiles,s)=>cut(tiles,rect(s.x,s.z,4.08,4.08)),[rect(0,0,52,48)])
  for(const s of sides){
    boxes.push(item('shell',26.16*s,0,.32,48,ceiling),item('shell',0,24.16*s,52.64,.32,ceiling))
  }
  boxes.push(item('ceiling',0,0,52,48,ceiling,ceiling-gap))
  for(let n=0;n<spec.floors.length;n++){
    const y=n*FLOOR
    let plates=floorTemplate
    const holes=n?courts(n):[]
    openings.push(holes)
    if(n>0){
      for(const hole of holes){
        plates=cut(plates,hole)
        guard(boxes,hole,y)
        for(const lane of hole.lanes){
          const east=hole.cross==='x'
          boxes.push(item('walk',hole.x+(east?0:lane),hole.z+(east?lane:0),east?hole.w:3.36,east?3.36:hole.d,y,y-gap))
        }
      }
      for(const a of ascents.filter(a=>a.floor===n-1)){
        plates=cut(plates,a)
        for(const s of sides){
          const x=a.x+a.dz*s*(a.width/2+.105),z=a.z-a.dx*s*(a.width/2+.105)
          boxes.push(item('stairRail',x,z,a.dx?a.length:.21,a.dz?a.length:.21,y+.92,y))
        }
      }
      for(const p of plates)boxes.push({...p,kind:'slab',h:y,bottom:y-gap})
    }
    galleries.push(plates)
    if(n<spec.floors.length-1)for(const [id,flight] of stairs.entries()){
      const {x,z,dx,dz}=flight,dir=n%2?-1:1
      const X=x+dir*(dx*riseLength/2+dz*1.96),Z=z+dir*(dz*riseLength/2-dx*1.96)
      const a=ascent('stairs',X,Z,dx*dir,dz*dir,FLOOR,riseLength,3.28,spec.id==='station'?'metal':'stone')
      ascents.push({...a,bottom:y,floor:n,stairwell:id})
    }
    boxes.push(...plan(n).map(b=>({...b,h:b.h+y,bottom:y,storey:n})))
  }
  return {...meta,shafts,ascents,boxes,galleries,openings,tunnels:[],ladders:[]}
}

export const indoorMaps=cut=>[mall,residence,library,hotel,station].map(spec=>build(spec,cut))
