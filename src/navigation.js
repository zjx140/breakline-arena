import { HALF_X, HALF_Z } from './level.js'
import { footprint } from './maps.js'
import { along, overlaps, tunnelAt } from './terrain.js'
import { pointOn } from './ascents.js'
import { indoorNavigation } from './indoor-navigation.js'

const cache=new WeakMap()
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)

// Ground visibility graph. Underpasses are open on this layer; the two
// sloping mouths of each tunnel are reserved for explicit level transitions.
function groundGraph(level) {
  const obstacles=level.boxes.filter(b=>!(b.bottom>=1.86))
  obstacles.push(...level.ascents)
  for(const t of level.tunnels)for(const side of [-1,1])
    obstacles.push(footprint(t,t.ramp,side*(t.length-t.ramp)/2))
  function clear(a,b,radius,overLow=false) {
    if(Math.abs(b.x)>HALF_X-radius||Math.abs(b.z)>HALF_Z-radius)return false
    const dx=(b.x-a.x)/2, dz=(b.z-a.z)/2
    const ax=Math.abs(dx), az=Math.abs(dz)
    for(const box of obstacles){
      if(overLow&&box.h<=1)continue
      const w=box.w/2+radius,d=box.d/2+radius
      const x=a.x+dx-box.x,z=a.z+dz-box.z
      if(Math.abs(x)<w+ax&&Math.abs(z)<d+az&&
        Math.abs(x*dz-z*dx)<=w*az+d*ax)return false
    }
    return true
  }
  const nodes=[]
  for(const b of obstacles)for(const i of [-1,1])for(const j of [-1,1]){
    const n={x:b.x+i*(b.w/2+.67),z:b.z+j*(b.d/2+.67)}
    if(clear(n,n,.48))nodes.push(n)
  }
  const costs=nodes.map(a=>nodes.map(b=>clear(a,b,.42)?distance(a,b):Infinity))
  for(let k=0;k<nodes.length;k++)for(let i=0;i<nodes.length;i++){
    if(!Number.isFinite(costs[i][k]))continue
    for(let j=0;j<nodes.length;j++)
      costs[i][j]=Math.min(costs[i][j],costs[i][k]+costs[k][j])
  }
  function waypoint(p,goal){
    // A destination edge must remain usable once the agent reaches its
    // corner. With two different margins a near-tangent ray can cause the
    // shortest path to keep returning the agent's own position forever.
    const clearance=.36
    if(clear(p,goal,clearance))return goal
    const ends=nodes.map(n=>clear(goal,n,clearance)?distance(goal,n):Infinity)
    let best=Infinity,next=goal
    for(let i=0;i<nodes.length;i++){
      if(!clear(p,nodes[i],.349))continue
      const start=distance(p,nodes[i])
      if(start<.05)continue
      for(let j=0;j<nodes.length;j++){
        const cost=start+costs[i][j]+ends[j]
        if(cost<best){best=cost;next=nodes[i]}
      }
    }
    return next
  }
  return {clear,waypoint}
}

const landing=l=>({x:l.x+l.dx*1.1,z:l.z+l.dz*1.1})
function mouth(t,side,lane=0) {
  const point=footprint(t,0,side*(t.length/2+1))
  point[t.axis==='x'?'z':'x']+=lane
  return point
}

// A sky route starts at a ladder and follows a connected chain of platforms.
// Only the movement controller changes elevation; these are ordinary inputs.
function skyRoute(level,ladder) {
  const decks=level.boxes.filter(b=>b.kind==='deck')
  const deckAt=l=>decks.find(d=>overlaps(d,l.x,l.z,.01))
  const linked=(a,b)=>a.h===b.h&&Math.abs(a.x-b.x)<=(a.w+b.w)/2+.01&&Math.abs(a.z-b.z)<=(a.d+b.d)/2+.01
  const route=[landing(ladder)]
  let deck=deckAt(ladder)
  const visited=new Set()
  while(deck){
    visited.add(deck)
    route.push(deck)
    const next=level.boxes.find(w=>w.kind==='walk'&&!visited.has(w)&&linked(deck,w))
    if(!next)break
    visited.add(next)
    const shift=next.w>next.d?'z':'x'
    const sign=next.w>next.d?Math.sign(deck.x-next.x):Math.sign(next.z-deck.z)
    route.push({...next,[shift]:next[shift]+sign*.65})
    deck=decks.find(d=>!visited.has(d)&&linked(d,next))
  }
  const end=level.ladders.find(l=>deckAt(l)===deck&&l!==ladder)??ladder
  route.push(landing(end))
  return route
}

// On branching bridges, connect deck centres across actual spans. Search
// once per entrance, then leave by a different staircase, ramp or ladder.
function elevatedPaths(level){
  const decks=level.boxes.filter(b=>b.kind==='deck')
  const links=new Map(decks.map(d=>[d,[]]))
  for(const span of level.boxes.filter(b=>b.kind==='walk')){
    const [a,b]=decks.filter(d=>d.h===span.h&&Math.abs(span.x-d.x)<(span.w+d.w)/2+.01&&
      Math.abs(span.z-d.z)<(span.d+d.d)/2+.01)
    links.get(a).push([span,b])
    links.get(b).push([span,a])
  }
  const find=({x,z})=>decks.find(b=>overlaps(b,x,z,.01))
  const entries=[
    ...level.ladders.map(l=>({deck:find(l),foot:landing(l)})),
    ...level.ascents.map(a=>({deck:find(pointOn(a,a.length)),foot:pointOn(a,-1.1)}))
  ]
  return entries.map(start=>{
    const route=new Map([[start.deck,[start.foot,start.deck]]])
    for(const [deck,steps] of route){
      for(const [span,other] of links.get(deck))if(!route.has(other))
        route.set(other,[...steps,span,other])
    }
    const exits=entries.filter(e=>route.has(e.deck)&&e.deck!==start.deck)
    const best=exits.sort((a,b)=>distance(start.foot,b.foot)-distance(start.foot,a.foot))[0]
    return [...route.get(best.deck),best.foot]
  })
}

export function navigation(level){
  if(level.floors)return indoorNavigation(level)
  if(cache.has(level))return cache.get(level)
  const graph=groundGraph(level)
  const paths=level.ascents.length?elevatedPaths(level):level.ladders.map(l=>skyRoute(level,l))
  const lanes=[]
  for(const x of [-22,-17,-12,-8,-4,0,4,8,12,17,22])for(const z of [-8,-4,4,8]){
    const node={x,z}
    if(graph.clear(node,node,.55))lanes.push(node)
  }
  // Rotate who takes the passages. Even with a human in slot zero, the
  // squad splits among streets, tunnels and high ground on the first life.
  function route(p,turn){
    if(level.id==='harbor'&&p.life===1){
      // The quay has a single container deck on each side. The two outer
      // spawns should use their own side lanes rather than queue for it.
      const slot=p.id%5,side=p.team?-1:1
      if(turn===0){
        if(slot===2)return paths.find(path=>path[0].z*side>0)
        if(slot!==1)return [{x:[4.6,0,0,-17.2,17.2][slot]*side,z:-side*3}]
      }
      if(slot===2&&turn===1)return [{x:10*side,z:-side*3}]
    }
    const role=(p.id%5+p.life-1+turn)%5
    const tunnel=level.tunnels[role-1]
    if(tunnel){
      const side=Math.sign(p[tunnel.axis]-tunnel[tunnel.axis])||(p.team?-1:1)
      const lane=side*.61
      return [mouth(tunnel,side,lane),mouth(tunnel,-side,lane)]
    }
    if(paths.length&&role>=3){
      const nearby=paths.slice().sort((a,b)=>distance(p,a[0])-distance(p,b[0]))
      if(level.ascents.length){
        const walk=role===4&&turn%3!==2
        const options=nearby.filter(path=>(paths.indexOf(path)>=level.ladders.length)===walk)
        return options[turn%Math.min(2,options.length)]
      }
      return nearby[role===4&&nearby.length>1?1:0]
    }
    const opposite=lanes.filter(n=>n.z*p.z<=0&&distance(p,n)>7)
    const options=opposite.length?opposite:lanes
    return [options[Math.floor(Math.random()*options.length)]]
  }
  const nav={...graph,route,paths}
  cache.set(level,nav)
  return nav
}

// The approach to the first marker uses the street graph. Afterwards the
// route has an explicit vertical context: climb, cross the roof, drop down,
// or descend and follow the tunnel axis. Never steer through the roof.
export function followRoute(p,b,dt){
  // Recover from opportunistic transitions at the end of a strafe. Once
  // inside a tube a street waypoint must not pull the actor into a sidewall.
  if(p.climbing){
    const id=p.climbing-1,ladder=b.level.ladders[id]
    b.route=b.nav.paths[id]
    b.index=1
    return {x:-ladder.dx,z:-ladder.dz,jump:false}
  }
  if(p.y<0&&!(b.route?.length===2&&b.index===1)){
    const t=tunnelAt(b.level,p.x,p.z)
    if(t){
      const side=Math.sign(along(t,p.x,p.z))||1
      b.route=[mouth(t,-side),mouth(t,side)]
      b.index=1
    }
  }
  // A new life can begin halfway across a bridge without a ladder entry.
  // Pick up the nearest connected route at this height, then descend.
  if(!b.route&&p.grounded&&p.y>0){
    let nearest=Infinity
    for(const path of b.nav.paths)for(let i=1;i<path.length-1;i++){
      const node=path[i]
      if(node.h!==p.y)continue
      const d=distance(p,node)
      if(d<nearest){nearest=d;b.route=path;b.index=i}
    }
  }
  if(!b.route||b.index===b.route.length){
    b.route=b.nav.route(p,b.turn++)
    b.plan=0
    b.index=0
  }
  let goal=b.route[b.index]
  if(distance(p,goal)<.17&&p.grounded){
    b.index++
    b.plan=0
    if(b.index===b.route.length)return {x:0,z:0,jump:false}
    goal=b.route[b.index]
  }
  if(!b.index){
    if((b.plan-=dt)<=0||distance(p,b.next)<.18){
      b.next=b.nav.waypoint(p,goal)
      b.plan=.15
    }
    goal=b.next
  }
  const d=Math.max(.05,distance(p,goal))
  return {x:.72*(goal.x-p.x)/d,z:.72*(goal.z-p.z)/d,jump:false}
}
