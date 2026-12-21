import {hall,block,low,wall,crate,deck,bridge,ladder,passage,bases,item} from './map-kit.js'
import {ascent} from './ascents.js'

// High edges meet the deck exactly. Flat approaches stay on the street
// graph, separate from the sloping mouths of the underground passages.
const sides=[-1,1]
const both=build=>sides.flatMap(build)
const stairs=(...args)=>ascent('stairs',...args)
const ramp=(...args)=>ascent('ramp',...args)

const foundry={
  id:'foundry',name:'焰心铸造厂',code:'FOUNDRY',accent:'#ff9952',tag:'双轨钢桥',
  guide:'踏上黄色钢梯，沿两座长桥从中段换线。三条南北地道分别通向铸炉两侧和中央工棚。',
  spawns:bases(0,-9,9,-21,21),
  tunnels:[passage(-18,0,'z',4.2,32,6.2),passage(18,0,'z',4.2,32,6.2),passage(0,0,'z',3.8,27.8,5.4)],
  ladders:both(s=>[ladder(11.5*s,5,s,0,3.8),ladder(11.5*s,-5,s,0,3.8)]),
  ascents:both(s=>[stairs(-9*s,7.5*s,0,-s,3.8,7,3.6),ramp(9*s,7.5*s,0,-s,3.8,7.6,3.6)]),
  boxes:[
    bridge(0,0,3.1,5.4,3.8),
    ...both(s=>[
      deck(0,s*5,4.2,4.6,3.8),deck(-9,s*5,5,5,3.8),deck(9,s*5,5,5,3.8),
      bridge(-4.3,5*s,4.4,3.2,3.8),bridge(4.3,5*s,4.4,3.2,3.8),
      hall(18.5*s,0,7,8,8.8),hall(-23.6*s,11*s,4.8,7.6,6.7),
      wall(4.4*s,0,1.3,5.2,2.65),wall(-4.35*s,10.7*s,1.25,6.2),
      wall(13*s,14.8*s,2.9,1.2,2.45),block(22.8*s,9.3*s,3.4,5.4,3.5),
      crate(13.9*s,9.8*s,2.3),crate(-13.35*s,12.1*s,2.45),
      low(4.55*s,10*s,3.1,1.25),low(-9*s,0,4,1.05),low(-22.4*s,5.45*s,3.6,1.15)
    ])
  ]
}

const lagoon={
  id:'lagoon',name:'碧湾水城',code:'LAGOON',accent:'#55e6d9',tag:'折桥水巷',
  guide:'白石阶梯通向折线天桥，东西长坡直达桥心。两条地下水廊横穿街区，可绕到对岸市集。',
  spawns:bases(0,-9,10,-17,20),
  tunnels:both(s=>[passage(0,9*s,'x',4,39,6.5,3.5)]),
  ladders:both(s=>[ladder(-4*s,9*s,s,0,3.6),ladder(-7*s,-2.5*s,0,-s,3.6)]),
  ascents:both(s=>[stairs(-7*s,11.5*s,0,-s,3.6,6.2,3.4,'stone'),ramp(10*s,0,-s,0,3.6,7.6,3.5,'stone')]),
  boxes:[
    bridge(0,0,8,3.2,3.6),
    ...both(s=>[
      deck(-7*s,9*s,6,5,3.6),deck(-7*s,0,6,5,3.6),bridge(-7*s,4.5*s,2.9,4,3.6),
      hall(7*s,9*s,6.6,5.6,7.1),hall(-19*s,15.45*s,6.4,5.5,6.3),
      hall(15.25*s,4.2*s,7.4,3.2,5.8),hall(-22*s,1.5*s,4,7,7.6),
      wall(-.65*s,6.6*s,1.05,7.2),wall(1.25*s,10.71*s,4.9,1.02,2.55),
      wall(-12.45*s,14.95*s,1.2,6.1,2.45),block(20.6*s,15.3*s,4.5,3.3,3.2),
      crate(-12.4*s,5*s,2.1),crate(13.5*s,15.5*s,2.45),low(7.4*s,14.5*s,5.1,1.05),
      low(1.9*s,2.4*s,2.5,1.1),low(-22*s,8.95*s,1.1,4.5)
    ])
  ]
}

const canopy={
  id:'canopy',name:'雨林温室',code:'CANOPY',accent:'#a5ee74',tag:'林冠栈道',
  guide:'沿温室两侧的阶梯和长坡上到树冠，北侧栈桥连通两翼。地面沿花墙推进，或走两条错位的地下灌溉道。',
  spawns:bases(0,-12,12,-21,21),
  tunnels:both(s=>[passage(6*s,1.4*s,'z',3.8,30,5.8,3.35)]),
  ladders:both(s=>[ladder(14.7*s,-4,s,0,4),ladder(14.7*s,5,s,0,4)]),
  ascents:[
    stairs(-12,7.7,0,-1,4,7.2),stairs(12,-6.7,0,1,4,7.2),
    ramp(12,7.7,0,-1,4,8),ramp(-12,-6.7,0,1,4,8)
  ],
  boxes:[
    bridge(0,-4,18.6,3.35,4),hall(0,3.6,6.3,6.5,7.2),hall(0,-11.3,5.6,5,5.7),
    wall(-.6,10.1,4.55,1.25),wall(1.3,-7.15,3.65,1,2.55),
    ...both(s=>[
      deck(12*s,-4,5.4,5.4,4),deck(12*s,5,5.4,5.4,4),bridge(12*s,.5,3,3.6,4),
      hall(-20.1*s,10.9*s,6.3,7.4,8.2),block(19*s,12*s,4.3,5.8,3.45),
      wall(19.6*s,1.8*s,1.25,7.4),wall(6.1*s,3.65*s,3.6,1.25,2.55),
      crate(22.6*s,-4.6*s,2.7),crate(15.85*s,17*s,2.2),low(-17*s,1.3*s,1.7,1.1),
      low(-5*s,5.5*s,1.15,2.3),low(23.2*s,6.65*s,3,1.2)
    ])
  ]
}

const citadel={
  id:'citadel',name:'暮金要塞',code:'CITADEL',accent:'#ffd066',tag:'环形城垛',
  guide:'从四角登上环形城墙，沿城垛迂回包抄。两翼有南北密道，中央横道从主塔下方穿过。',
  spawns:bases(0,-9,9,-19,19),
  tunnels:[passage(-17,0,'z',4,32,6,3.45),passage(17,0,'z',4,32,6,3.45),passage(0,0,'x',3.8,22,5.2,3.3)],
  ladders:both(s=>[ladder(9.5*s,6.5,s,0,4.2),ladder(9.5*s,-6.5,s,0,4.2)]),
  ascents:both(s=>[stairs(-7*s,9*s,0,-s,4.2,7.4,3.6,'stone'),ramp(7*s,9*s,0,-s,4.2,8,3.6,'stone')]),
  boxes:[
    hall(0,0,5.2,5.2,9.1),
    ...both(s=>[
      deck(-7*s,6.5*s,5,5,4.2),deck(7*s,6.5*s,5,5,4.2),
      bridge(0,6.5*s,9,3.3,4.2),bridge(7*s,0,3.3,8,4.2),
      hall(17*s,4.5*s,5.7,7.4,7.3),hall(-22.8*s,12.4*s,4.7,6.4,6.6),
      wall(-16.4*s,5.2*s,1.3,7.3,3.1),wall(-13.8*s,8.35*s,3.9,1,3.1),
      wall(12.1*s,13.8*s,1.25,7,2.95),wall(1.65*s,11.2*s,4.8,1.35),
      wall(22.2*s,3*s,1.15,7,2.45),low(-1.6*s,8.8*s,3.45,1.15),low(11.8*s,3.55*s,2.5,1.1),
      crate(22.3*s,11*s,2.4),crate(-12.7*s,14.9*s,2.15),crate(-21.35*s,3.8*s,2.5)
    ])
  ]
}

const orbital={
  id:'orbital',name:'星环基地',code:'ORBITAL',accent:'#b8b2ff',tag:'十字航桥',
  guide:'南北阶梯和东西斜坡汇入十字航桥。西侧长隧道贯通两端，另两条横向地道通往东侧舱区。',
  spawns:bases([6,6],[-6,-6],[14,14],[-16,-16],[21,21]),
  tunnels:[passage(-15,0,'z',4.6,33,6.4,3.65),passage(6.5,10,'x',3.8,32,5.8,3.5),passage(6.5,-10,'x',3.8,32,5.8,3.5)],
  ladders:both(s=>[ladder(3.25,10*s,1,0,4.4),ladder(12.5,3.25*s,0,s,4.4),ladder(-12.5,3.25*s,0,s,4.4)]),
  ascents:both(s=>[stairs(0,12.4*s,0,-s,4.4,7.6,3.6),ramp(15.25*s,0,-s,0,4.4,8.4,3.6)]),
  boxes:[
    deck(0,0,6,6,4.4),
    ...both(s=>[
      deck(0,10*s,6.5,4.8,4.4),deck(12.5*s,0,5.5,6.5,4.4),
      bridge(0,5.3*s,3.25,4.6,4.4),bridge(6.375*s,0,6.75,3.5,4.4),
      hall(11.7,10.65*s,6.8,5.95,7.2),hall(-21.15,10*s,5.2,8.4,7.9),
      wall(6.5,5.7*s,1.25,6.4,2.8),wall(-6.35,4.85*s,4.75,1.15),
      wall(-10.4,15.35*s,1.25,4.5),wall(18.8,14.2*s,5.1,1.4,2.7),
      block(21.5,5.2*s,4.9,3.65,3.1),block(-6.5,14.95*s,4.1,3.25,3.4),
      low(-14.9,6.95*s,3.85,1.1),low(13.8,16*s,1.2,3.2),
      crate(-22,17.4*s,2.45),crate(-18,3.8*s,2.15),crate(9.45,5.35*s,2.05)
    ])
  ]
}

// Stagger short sections of waist-high cover along the bridges. These are
// solid on the upper floor only. Both long edges still have gaps to drop off.
function fortify(level){
  const material=level.ascents[0].material
  const parapets=[]
  for(const b of level.boxes){
    if(b.kind==='deck'||b.kind==='walk')b.material=material
    if(b.kind!=='walk')continue
    const east=b.w>b.d,len=Math.max(b.w,b.d),edge=Math.min(b.w,b.d)/2-.15
    const span=Math.min(len*.48,4.4)
    for(const s of sides){
      const u=len*.125*s,v=edge*s
      parapets.push({...item('parapet',b.x+(east?u:v),b.z+(east?v:u),east?span:.28,east?.28:span,b.h+.94,b.h),material})
    }
  }
  return {...level,boxes:[...level.boxes,...parapets]}
}

export const newArenas=[foundry,lagoon,canopy,citadel,orbital].map(fortify)
