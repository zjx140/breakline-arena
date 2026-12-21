import {weapons,equipment,limitedIds,gearList,current,modules,cleanMods,modsOf,hasSlot,firstSlot} from './gear.js'
import {supplyLayout,utilityZones} from './supply-layout.js'
import {HALF_X,HALF_Z} from './level.js'
import {floorAt,clearView,overlaps} from './terrain.js'

export const REFILL_DELAY=10, LOOT_DELAY=20, DROP_LIFE=60, MAX_DROPS=36
const slots=['primary','secondary']
const catalog=Object.values(weapons).filter(w=>w.mode)
const modIds=Object.keys(modules)
export const slotOf=w=>w.limited?w.slot:w.kind==='orb'?3:w.kind==='blade'?2:w.kind==='pistol'?1:0

// Interaction must be both nearby and physically reachable, including when
// the same minimap position contains a bridge, a street and a tunnel.
export function reachable(p,item,level){
  return p.hp>0&&Math.abs(p.y-item.y)<=1.35&&
    Math.hypot(p.x-item.x,p.z-item.z)<=2.2&&
    clearView(p.x,p.y+1.18,p.z,item.x,item.y+.45,item.z,level)
}
export function nearby(p,items,level){
  let best=null,cost=Infinity
  const sx=Math.sin(p.yaw),cz=Math.cos(p.yaw)
  for(const obj of items){
    if(!reachable(p,obj,level))continue
    const x=obj.x-p.x,z=obj.z-p.z
    // A freshly discarded item must not steal the prompt from the weapon
    // that the player just approached. It can still be reclaimed immediately.
    const justDropped=obj.droppedBy===p.id&&obj.remaining>DROP_LIFE-2
    const blocked=obj.source==='mod'?!!modIssue(p,obj.mod):
      obj.weapon&&slotOf(equipment[obj.weapon])>=2&&hasSlot(p,slotOf(equipment[obj.weapon]))
    const score=Math.hypot(x,z)+.36*(x*sx+z*cz)+(justDropped?4:0)+(blocked?8:0)
    if(score<cost){best=obj;cost=score}
  }
  return best
}
export function modIssue(p,mod){
  if(!p.primary&&!p.secondary)return '请先拾取主武器或副武器'
  if(!current(p).mode)return '请切换到主武器或副武器'
  if(modsOf(p).includes(mod))return '当前武器已装配'
  return ''
}
export const needsAmmo=p=>[0,1].some(i=>{
  const w=weapons[p[slots[i]]]
  return w&&(p.ammo[i]<w.clip||p.reserve[i]<w.reserve)
})

function randomItem(items,random){
  return items[Math.floor(random()*items.length)]
}
function placeDrop(level,p,items){
  // Prefer a landing just in front, retaining a clear path back to the
  // owner. Near a ledge or wall, try the sides before falling back to feet.
  const floor=floorAt(level,p.x,p.z,p.y)
  let best={x:p.x,y:floor,z:p.z},clearance=-1
  for(const offset of [0,.85,-.85,1.6,-1.6,Math.PI]){
    const x=p.x-1.3*Math.sin(p.yaw+offset), z=p.z-1.3*Math.cos(p.yaw+offset)
    const y=floorAt(level,x,z,p.y,0)
    if(Math.abs(x)>HALF_X-.5||Math.abs(z)>HALF_Z-.5||Math.abs(y-floor)>1||
      level.boxes.some(b=>b.h>y+.01&&(b.bottom||0)<y+.45&&overlaps(b,x,z,.28))||
      !clearView(p.x,floor+.6,p.z,x,y+.45,z,level))continue
    const space=Math.min(...items.map(item=>Math.hypot(x-item.x,z-item.z,y-item.y)))
    if(space>1.6)return {x,y,z}
    if(space>clearance){best={x,y,z};clearance=space}
  }
  return best
}

function equipSlot(p,slot){
  p.slot=slot
  p.swap=.24
  p.reload=p.heat=p.recoilX=p.recoilY=0
  p.aim=p.single=p.held=p.queuedThrow=false
  p.inventoryVersion++
}

export class Supplies {
  constructor(level,random=Math.random){
    this.level=level
    this.random=random
    const {stations,zones}=supplyLayout(level)
    this.stations=stations
    this.zones=zones
    this.loot=[]
    this.nextId=1
    this.waiting=[]
    // Guarantee both slots have something to find, without predetermining
    // which two zones will contain secondary items.
    const indices=zones.map((_,i)=>i)
    const pistols=new Set()
    for(let i=0;i<2;i++)pistols.add(indices.splice(Math.floor(random()*indices.length),1)[0])
    zones.forEach((_,i)=>this.stock(i,+pistols.has(i)))
    // Two copies of each module, with no fixed type tied to either base.
    const bag=[...modIds,...modIds]
    zones.forEach((_,i)=>this.stockMod(i,bag.splice(Math.floor(random()*bag.length),1)[0]))
    // Each storey draws from its own bag to guarantee both types are
    // available. Transfers, deaths and seat changes never refill a bag.
    const bags=new Map()
    utilityZones(level).forEach((points,zone)=>{
      const key=level.floors?points[0].y:0
      if(!bags.has(key))bags.set(key,limitedIds.flatMap(id=>Array(level.floors?2:3).fill(id)))
      const pool=bags.get(key)
      const weapon=pool.splice(Math.floor(random()*pool.length),1)[0]
      const where=randomItem(points,random)
      this.loot.push({id:this.nextId++,source:'limited',zone,...where,weapon,ammo:1,reserve:0,mods:[]})
    })
  }
  location(zone,previous){
    // Each zone has at least three tested positions. Reserve one for each
    // pickup type and never refresh on the type's previous position.
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)
    const positions=this.zones[zone].filter(pt=>(!previous||distance(pt,previous)>0)&&
      !this.loot.some(d=>d.source!=='limited'&&d.zone===zone&&distance(pt,d)<1.6))
    const clear=r=>positions.filter(pt=>!this.loot.some(d=>distance(pt,d)<r))
    const far=clear(3.6)
    const free=far.length?far:clear(1.6)
    return randomItem(free.length?free:positions,this.random)
  }
  stock(zone,slot,previous){
    const where=this.location(zone,previous)
    const pool=catalog.filter(w=>slotOf(w)===slot&&w.id!==previous?.weapon&&
      !this.loot.some(d=>d.source==='map'&&d.weapon===w.id))
    const w=randomItem(pool,this.random)
    this.loot.push({id:this.nextId++,source:'map',zone,...where,weapon:w.id,ammo:w.clip,reserve:w.reserve,mods:[]})
  }
  stockMod(zone,mod,previous){
    if(!mod){
      const missing=modIds.filter(id=>!this.loot.some(d=>d.mod===id))
      mod=randomItem(missing.length?missing:modIds.filter(id=>id!==previous.mod),this.random)
    }
    this.loot.push({id:this.nextId++,source:'mod',zone,...this.location(zone,previous),mod})
  }
  advance(dt){
    for(let i=this.loot.length-1;i>=0;i--){
      const item=this.loot[i]
      if(item.source==='drop'&&item.remaining>0&&(item.remaining-=dt)<1e-8){
        if(equipment[item.weapon].limited)item.remaining=0
        else this.loot.splice(i,1)
      }
    }
    for(let i=this.waiting.length-1;i>=0;i--){
      const job=this.waiting[i]
      if((job.remaining-=dt)>1e-8)continue
      this.waiting.splice(i,1)
      const {item}=job
      if(item.source==='mod')this.stockMod(item.zone,null,item)
      else this.stock(item.zone,slotOf(weapons[item.weapon]),item)
    }
  }
  release(p,slot){
    const w=equipment[gearList(p)[slot]]
    const at=placeDrop(this.level,p,[...this.stations,...this.loot])
    const item={id:this.nextId++,source:'drop',droppedBy:p.id,...at,weapon:w.id,ammo:p.ammo[slot],
      reserve:p.reserve[slot],mods:[...modsOf(p,w)],remaining:DROP_LIFE}
    const drops=this.loot.filter(d=>d.source==='drop'&&!equipment[d.weapon].limited)
    if(!w.limited&&drops.length>=MAX_DROPS)this.loot.splice(this.loot.indexOf(drops[0]),1)
    this.loot.push(item)
    if(slot<2)p[slots[slot]]=null
    if(p.mods)delete p.mods[w.id]
    p.ammo[slot]=p.reserve[slot]=0
    return item
  }
  releaseLimited(p){
    for(const id of limitedIds){
      const {slot}=equipment[id]
      if(hasSlot(p,slot))this.release(p,slot)
    }
  }
  drop(p){
    if(!hasSlot(p,p.slot))return '当前没有可丢弃的装备'
    const item=this.release(p,p.slot)
    equipSlot(p,firstSlot(p))
    return '已丢弃 '+equipment[item.weapon].name
  }
  take(p,id,slotAtRequest){
    const i=this.loot.findIndex(d=>d.id===id)
    if(i<0)return '物品已被取走'
    const item=this.loot[i]
    if(!reachable(p,item,this.level))return '请靠近装备'
    if(item.source==='mod'){
      if(slotAtRequest!==p.slot)return '正在切换装备，请稍后再试'
      const issue=modIssue(p,item.mod)
      if(issue)return issue
      const w=current(p)
      // Build a new array so the selected respawn kit stays untouched.
      p.mods=cleanMods({...p.mods,[w.id]:[...modsOf(p,w),item.mod]},[p.primary,p.secondary])
      p.inventoryVersion++
      this.loot.splice(i,1)
      this.waiting.push({item,remaining:LOOT_DELAY})
      return w.name+' 已装配'+modules[item.mod].name
    }
    const w=equipment[item.weapon],slot=slotOf(w)
    if(slot>=2&&hasSlot(p,slot))return '已携带'+w.name
    // Remove by authoritative instance ID before releasing the old item:
    // another player pressing E on the same tick cannot take it again.
    this.loot.splice(i,1)
    if(item.source==='map')this.waiting.push({item,remaining:LOOT_DELAY})
    const old=hasSlot(p,slot)?this.release(p,slot):null
    if(slot<2)p[slots[slot]]=w.id
    p.ammo[slot]=item.ammo
    p.reserve[slot]=item.reserve
    if(item.mods.length)(p.mods??={})[w.id]=[...item.mods]
    equipSlot(p,slot)
    return '已拾取 '+w.name+(old?'　已放下 '+weapons[old.weapon].name:'')
  }
  refill(p,id){
    const station=this.stations.find(s=>s.id===id)
    if(!station||!reachable(p,station,this.level))return '请靠近补给站'
    if(p.refillDelay>0)return '补给冷却中'
    if(!p.primary&&!p.secondary)return '请先拾取主武器或副武器'
    if(!needsAmmo(p))return '弹药已满'
    for(const [i,key] of slots.entries()){
      const w=weapons[p[key]]
      if(!w)continue
      p.ammo[i]=w.clip
      p.reserve[i]=w.reserve
    }
    p.reload=0
    p.refillDelay=REFILL_DELAY
    return '已补满弹药'
  }
}
