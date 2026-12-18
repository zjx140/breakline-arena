import * as T from 'three'
import {clearView} from './terrain.js'
import {EXPLOSION_SECONDS,PULSE_RADIUS} from './utility.js'

const palette={
  flash:{tone:0xffd951,core:0xfffee1,radius:2.45},
  smoke:{tone:0xe5f9ff,core:0xc6e2ea,radius:1.86},
  orb:{tone:0x28efff,core:0xecffff,radius:PULSE_RADIUS}
}

// A set of tapered streaks radiating in three dimensions. All clients use
// the same pattern and the host's effect ID determines its orientation.
function spokes(){
  const positions=[]
  for(let i=0;i<38;i++){
    const h=1-2*(i+.5)/38,r=Math.sqrt(1-h*h),theta=i*2.399963
    const v=new T.Vector3(r*Math.cos(theta),h,r*Math.sin(theta))
    const tangent=new T.Vector3(-v.z,0,v.x).normalize().multiplyScalar(.012+(i%4)*.003)
    const p=v.clone().multiplyScalar(.25+.08*(i%3))
    const tip=v.clone().multiplyScalar(.64+.055*(i%7))
    const inner=v.multiplyScalar(.08)
    for(const q of [inner,p.clone().add(tangent),tip,tip,p.sub(tangent),inner])positions.push(q.x,q.y,q.z)
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  return geometry
}

function part(group,geo,color,opts={}){
  const material=new T.MeshBasicMaterial({color,transparent:true,depthWrite:false,...opts})
  material.forceSinglePass=true
  const mesh=new T.Mesh(geo,material)
  group.add(mesh)
  return mesh
}

class Pulse extends T.Group{
  constructor(geo){
    super()
    this.name='pulse-flight'
    this.head=part(this,geo.ball,0xf3ffff)
    this.shell=part(this,geo.shell,0x00eaff,{wireframe:true})
    this.beam=part(this,geo.beam,0x52efff)
    this.tail=new T.Vector3()
  }
  update(p){
    this.position.set(p.x,p.y,p.z)
    this.head.scale.setScalar(.107)
    this.shell.scale.setScalar(.16+.03*Math.sin(34*p.age))
    this.shell.rotation.set(8*p.age,p.age*11,0)
    const v=this.tail.fromArray(p.origin).sub(this.position)
    const length=Math.min(2.3,v.length())
    this.beam.visible=length>.001
    if(!this.beam.visible)return
    this.beam.position.copy(v.setLength(length*.5))
    this.beam.quaternion.setFromUnitVectors(forward,v.normalize())
    this.beam.scale.set(.032,.032,length)
    this.beam.material.opacity=.75
  }
}
const forward=new T.Vector3(0,0,1)
const direction=new T.Vector3()

class Blast extends T.Group{
  constructor(geo,kind){
    super()
    this.name='blast-'+kind
    const {tone,core}=palette[kind]
    this.center=part(this,geo.ball,core)
    this.shards=part(this,geo.spokes,tone,{side:T.DoubleSide})
    this.ring=part(this,geo.ring,tone,{side:T.DoubleSide})
    if(kind==='orb')this.wave=part(this,geo.shell,tone,{wireframe:true})
    if(kind==='smoke'){
      // Short-lived puffs at the actual release point bridge the space
      // between the moving canister and the rising volume above it.
      this.puffs=Array.from({length:12},(_,i)=>part(this,geo.ball,i%2?0xe9f5fc:0xadc3d1))
    }
  }
  update(e,camera,level){
    const {x,y,z,kind,id}=e
    this.position.set(x,y,z)
    const eye=camera.position
    direction.copy(this.position).applyMatrix4(camera.matrixWorldInverse)
    // The actual depth buffer clips the visible parts. A separate sight
    // check prevents a large shell from protruding through a solid wall.
    this.visible=direction.z<=0&&clearView(eye.x,eye.y,eye.z,x,y,z,level)
    if(!this.visible)return
    const t=T.MathUtils.clamp(e.age/EXPLOSION_SECONDS[kind],0,1)
    const {radius}=palette[kind],fade=1-t,spread=1-fade**3
    this.center.scale.setScalar((kind==='flash'?.62:.45)*(.38+spread)*fade)
    this.center.material.opacity=Math.min(1,fade*2)
    this.shards.rotation.set(id*.71+t*.28,id*1.26,id*.43)
    this.shards.scale.setScalar(radius*(.22+.78*spread))
    this.shards.material.opacity=fade**1.6
    this.ring.quaternion.copy(camera.quaternion)
    this.ring.scale.setScalar(radius*(.12+.88*spread))
    this.ring.material.opacity=fade**1.35
    if(this.wave){
      this.wave.scale.setScalar(radius*spread+.035)
      this.wave.rotation.set(.15*t,id+t*.52,0)
      this.wave.material.opacity=.86*fade**1.5
    }
    if(this.puffs){
      // The initial jets spread below the growing smoke volume, then curl
      // into it. They remain legible even if the centre is already opaque.
      const jet=1-Math.max(0,1-3.6*t)**2
      this.ring.rotation.set(-Math.PI/2,0,0)
      this.ring.scale.setScalar(.18+radius*jet)
      this.ring.material.opacity=fade**5
      this.shards.rotation.set(0,id,0)
      this.shards.scale.set(2.2*jet,.4*spread,2.2*jet)
      this.shards.material.opacity=fade**4
      for(const [i,puff] of this.puffs.entries()){
        const a=id+i*Math.PI/6+t*.4,r=(.81+.113*(i%4))*jet
        const size=.1+(.33+.048*(i%3))*jet
        puff.position.set(r*Math.cos(a),(.28+.072*i)*t,r*Math.sin(a))
        puff.scale.set(size,.78*size,size)
        puff.material.opacity=fade**2*.85
      }
    }
  }
}

export class BlastView{
  constructor(parent){
    this.root=new T.Group()
    this.root.name='shared-blasts'
    parent.add(this.root)
    this.geometry={ball:new T.IcosahedronGeometry(1,1),shell:new T.IcosahedronGeometry(1,2),
      beam:new T.BoxGeometry(1,1,1),ring:new T.RingGeometry(.971,1,64),spokes:spokes()}
    this.items=new Map()
    this.spare=new Map()
  }
  create(phase){
    const group=phase==='flight'?new Pulse(this.geometry):new Blast(this.geometry,phase)
    group.phase=phase
    return group
  }
  warm(renderer,world){
    if(this.warmed)return
    // Build both wireframe buffers and transparent shader variants during
    // map loading. Keep one of each group ready for the first live frame.
    const stage=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,10)
    camera.position.z=4
    stage.fog=world.fog
    for(const phase of ['flight',...Object.keys(palette)]){
      const group=this.create(phase)
      this.spare.set(phase,group)
      stage.add(group)
    }
    const box=renderer.getScissor(new T.Vector4()),enabled=renderer.getScissorTest()
    try{
      renderer.setScissor(0,0,1,1)
      renderer.setScissorTest(true)
      renderer.render(stage,camera)
      this.warmed=true
    }finally{
      stage.clear()
      renderer.setScissor(box)
      renderer.setScissorTest(enabled)
    }
  }
  remove(id,group){
    this.items.delete(id)
    group.removeFromParent()
    if(!this.spare.has(group.phase))this.spare.set(group.phase,group)
    else for(const mesh of group.children)mesh.material.dispose()
  }
  clear(){
    for(const [id,group] of this.items)this.remove(id,group)
  }
  update(state,camera,level){
    const active=new Set()
    const add=(e,pulse)=>{
      active.add(e.id)
      let group=this.items.get(e.id)
      const phase=pulse?'flight':e.kind
      if(group?.phase!==phase){
        if(group)this.remove(e.id,group)
        group=this.spare.get(phase)??this.create(phase)
        this.spare.delete(phase)
        this.root.add(group)
        this.items.set(e.id,group)
      }
      group.update(e,camera,level)
    }
    for(const pulse of state.pulses||[])add(pulse,true)
    for(const e of state.explosions??state.bursts??[])add(e.kind?e:{...e,kind:'flash'},false)
    for(const [id,group] of this.items)if(!active.has(id))this.remove(id,group)
  }
}
