// Each zone supplies exactly one random location. The first two are near
// opposite bases; the remaining four cover different lanes and elevations.
// All coordinates are [x,z]; the optional third field names a support layer.
const opposite=points=>points.map(([x,z,layer])=>[0-x,0-z,layer])
const harborBase=[[-4.5,18],[4.5,18],[0,12],[-4,12.5]]
const harborWest=[[-18,8],[-21,11],[-8,7],[-6,0],[0,3.2,'below']]
const harborEast=[[9,7],[15,9],[12,10],[13,4],[10,14.25,'top']]
const canyonBase=[[5,19],[-5,19],[4,13],[-9,18]]
const gardenBase=[[-5,18],[5,18],[0,12],[-9,18]]
const gardenDeck=[[-16,12,'top'],[-17.5,10.5,'top'],[-14.5,10.5,'top']]

const layouts={
  harbor:{
    stations:[[0,17.5],[0,-17.5],[-17,0],[17,0]],
    zones:[harborBase,opposite(harborBase),harborWest,opposite(harborWest),
      harborEast,opposite(harborEast)]
  },
  canyon:{
    stations:[[0,18],[0,-18],[-17,0],[17,0]],
    zones:[
      canyonBase,opposite(canyonBase),
      [[-10,0,'top'],[-5,0,'top'],[5,0,'top'],[10,0,'top']],
      [[0,-6,'below'],[0,0,'below'],[0,6,'below']],
      [[-22,10],[-12,6.5],[-17.8,-12],[-23,-9]],
      [[22,7],[15,11],[23,14],[12,-10]]
    ]
  },
  glacier:{
    stations:[[1,18],[-3,-18],[-22,0],[22,0]],
    zones:[
      [[6,19],[-8,17],[-5,19.5],[5,14]],
      [[2,-19.5],[-7.5,-14],[-8.5,-19.5],[6,-19]],
      [[-13,-7,'below'],[-13,0,'below'],[-13,7,'below']],
      [[10,-4,'below'],[10,1,'below'],[10,6,'below']],
      [[0,7,'top'],[-1.5,6,'top'],[.5,12.9],[-2,12.8]],
      [[-3,-8,'top'],[-1,-7,'top'],[1.8,-9],[2.4,-5]]
    ]
  },
  garden:{
    stations:[[0,17.8],[0,-17.8],[-21,-2],[21,2]],
    zones:[
      gardenBase,opposite(gardenBase),gardenDeck,opposite(gardenDeck),
      [[-8,0,'below'],[0,0,'below'],[8,0,'below']],
      [[0,4.7],[0,-4.7],[-14,-8],[14,8]]
    ]
  },
  neon:{
    stations:[[-8,18],[11,-18],[-13.5,-1],[21,-5.5]],
    zones:[
      [[-2,19.5],[-13,17],[1,19],[-14,14]],
      [[2,-19],[14,-14],[8,-12],[15.3,-20]],
      [[-8,12,'top'],[-8,6,'top'],[-8,1,'top']],
      [[11,-6,'top'],[5,-6,'top'],[-1,-6,'top'],[-8,-6,'top']],
      [[-18,-5,'below'],[-18,0,'below'],[-18,6,'below']],
      [[6.5,1.5],[12,-1],[21,4],[14,9]]
    ]
  }
}

// These zones are separate from the reusable supply/item pools. Every
// alternative remains available regardless of the current equipment roll.
const harborEntry=[[0,14.75],[4.5,13.5]]
const gardenEntry=[[-2.5,15],[1.5,15]]
const utilities={
  harbor:[
    harborEntry,opposite(harborEntry),
    [[-13,7.5],[-23,3]],[[13,-7.5],[23,-3]],
    [[3.5,5.5],[17.5,14]],[[-3.5,-5.5],[-17.5,-14]]
  ],
  canyon:[
    [[3,16.5],[-2.5,16.5]],[[-3,-16.5],[2.4,-16.5]],
    [[-6,9.5],[-13.5,13]],[[8,7],[13.5,5]],
    [[-10.5,-8],[-6,-5.5]],[[5.5,-9.5],[23,-8]]
  ],
  glacier:[
    [[2.5,15.5],[-2,19]],[[-1.5,-13],[-4,-14.5]],
    [[-13,3.5,'below'],[-19,11.5]],[[17.5,5.5],[13.5,11.5]],
    [[-13,-3.5,'below'],[-19,-4]],[[18.5,-9.5],[13,-14.5]]
  ],
  garden:[
    gardenEntry,opposite(gardenEntry),
    [[-4,0,'below'],[-7,9]],[[4,0,'below'],[7,-9]],
    [[16,3.5],[20,10.5]],[[-16,-3.5],[-20,-10.5]]
  ],
  neon:[
    [[-5,16.5],[-17,18]],[[10.5,-14.5],[16,-10.5]],
    [[-2,9],[-13,8.5]],[[7.5,8],[15.5,3.5]],
    [[-13.5,-12.5],[-5,-14]],[[2,-6,'top'],[16,-4]]
  ]
}

function position(level,[x,z,layer]){
  let y=0
  if(layer==='top'){
    const platform=level.boxes.find(b=>(b.kind==='deck'||b.kind==='walk')&&
      Math.abs(x-b.x)<b.w/2&&Math.abs(z-b.z)<b.d/2)
    y=platform.h
  }else if(layer==='below'){
    const tunnel=level.tunnels.find(t=>Math.abs(t[t.axis]-(t.axis==='x'?x:z))<t.length/2-t.ramp&&
      Math.abs(t.axis==='x'?z-t.z:x-t.x)<t.width/2)
    y=-tunnel.depth
  }
  return {x,y,z}
}

export function utilityZones(level){
  return utilities[level.id].map(zone=>zone.map(p=>position(level,p)))
}

export function supplyLayout(level){
  const layout=layouts[level.id]
  return {
    stations:layout.stations.map((p,id)=>({id,...position(level,p)})),
    zones:layout.zones.map(zone=>zone.map(p=>position(level,p)))
  }
}
