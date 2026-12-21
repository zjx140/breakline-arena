import * as T from 'three'
import {createLootModel} from './models.js'
import {equipment} from './gear.js'
import {HEIGHT_RATIO,cloudRadius,flightPosition,flashVision,flashSway,previewThrow} from './utility.js'
import {BALL_RADIUS} from './bounce.js'
import {BlastView} from './blast-view.js'

// A small repeating volume provides soft curls from any viewing angle.
// Seed it locally so entering a cloud cannot change the match's random draws.
function noiseVolume(){
  const n=32,bytes=new Uint8Array(n*n*n)
  let seed=17
  for(let i=0;i<bytes.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    bytes[i]=seed>>>24
  }
  const t=new T.Data3DTexture(bytes,n,n,n)
  t.format=T.RedFormat
  t.wrapS=t.wrapT=t.wrapR=T.RepeatWrapping
  t.magFilter=t.minFilter=T.LinearFilter
  t.needsUpdate=true
  return t
}

// Sample only the segment inside the cloud and in front of the first
// opaque surface. The same volume works outside, on the edge, and inside.
const vertexShader=`
varying vec2 vUV;
void main(){
  vUV=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`
const fragmentShader=`
uniform sampler2D sceneZ;
uniform highp sampler3D field;
uniform vec4 sphere[3];
uniform vec3 lower[3], upper[3], origin;
uniform float age[3], stretch;
uniform int total;
uniform mat4 invProjection;
uniform mat3 orientation;
varying vec2 vUV;
void main(){
  vec3 color=vec3(0.);
  float opacity=0.;
  float depth=texture2D(sceneZ,vUV).r;
  vec4 viewPos=invProjection*vec4(vUV*2.-1.,depth*2.-1.,1.);
  vec3 delta=orientation*(viewPos.xyz/viewPos.w);
  float distanceToScene=length(delta);
  vec3 dir=delta/distanceToScene;
  vec3 inverseDir=1./(dir+vec3(0.000001));
  vec3 scale=vec3(1.,1./stretch,1.);
  vec3 ray=dir*scale;
  for(int i=0;i<3;i++){
    if(i>=total)break;
    vec3 center=sphere[i].xyz;
    float radius=sphere[i].w;
    vec3 rel=(origin-center)*scale;
    float a=dot(ray,ray), b=dot(rel,ray);
    float det=b*b-a*(dot(rel,rel)-radius*radius);
    if(det<=0.)continue;
    vec3 t0=(lower[i]-origin)*inverseDir,t1=(upper[i]-origin)*inverseDir;
    vec3 nearFace=min(t0,t1),farFace=max(t0,t1);
    float start=max(max(0.,(-b-sqrt(det))/a),max(max(nearFace.x,nearFace.y),nearFace.z));
    float end=min(min(distanceToScene,(-b+sqrt(det))/a),min(min(farFace.x,farFace.y),farFace.z));
    if(end<=start)continue;
    float stepSize=(end-start)/8.;
    vec3 mist=vec3(0.);
    float trans=1.;
    vec3 wind=vec3(-.09,-.3,.06)*age[i];
    for(int j=0;j<8;j++){
      vec3 p=(rel+ray*(start+(float(j)+.5)*stepSize))/radius;
      vec3 sampleAt=p*3.+wind+center;
      float swirl=texture(field,sampleAt*.036).r;
      float detail=texture(field,(sampleAt+wind)*.095).r;
      float noise=swirl*.70+detail*.30;
      float density=1.-smoothstep(.42,1.08,length(p)+(.52-noise)*.44);
      float local=1.-exp(-stepSize*density*(1.25+noise*1.95));
      float light=clamp(.51+p.y*.48+noise*.55-.27,0.,1.);
      vec3 tone=mix(vec3(.065,.105,.16),vec3(.64,.76,.84),light);
      mist+=trans*local*tone;
      trans*=1.-local;
    }
    color=mist+color*trans;
    opacity=1.-(1.-opacity)*trans;
  }
  if(opacity<.0001)discard;
  gl_FragColor=vec4(color/opacity,opacity);
  #include <colorspace_fragment>
}`

class SmokePass{
  constructor(){
    this.size=new T.Vector2()
    this.target=new T.WebGLRenderTarget(1,1,{depthTexture:new T.DepthTexture(1,1)})
    this.depth=new T.MeshDepthMaterial({colorWrite:false})
    this.hidden=[]
    this.frustum=new T.Frustum()
    this.projection=new T.Matrix4()
    this.bounds=new T.Sphere()
    const vectors=()=>Array.from({length:3},()=>new T.Vector3())
    const parameters={sceneZ:this.target.depthTexture,field:noiseVolume(),
      origin:new T.Vector3(),orientation:new T.Matrix3(),invProjection:new T.Matrix4(),
      total:0,stretch:HEIGHT_RATIO,sphere:Array.from({length:3},()=>new T.Vector4()),
      lower:vectors(),upper:vectors(),age:new Float32Array(3)}
    const uniforms=Object.fromEntries(Object.entries(parameters).map(([k,value])=>[k,{value}]))
    this.screen=new T.Scene()
    this.camera=new T.OrthographicCamera(-1,1,1,-1,0,1)
    this.material=new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,transparent:true,depthTest:false,depthWrite:false})
    const quad=new T.Mesh(new T.PlaneGeometry(2,2),this.material)
    quad.frustumCulled=false
    this.screen.add(quad)
  }
  draw(renderer,scene,camera,clouds){
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    if(!clouds.some(c=>{
      this.bounds.center.set(c.x,c.y,c.z)
      this.bounds.radius=cloudRadius(c)
      return this.frustum.intersectsSphere(this.bounds)
    }))return
    // Only read occluder depth. Rendering the world colour through a
    // different framebuffer changes MSAA and fog even outside the cloud.
    const output=renderer.getRenderTarget()
    const size=renderer.getDrawingBufferSize(this.size)
    this.target.setSize(size.x,size.y)
    const override=scene.overrideMaterial,shadows=renderer.shadowMap.autoUpdate
    try{
      scene.traverseVisible(o=>{
        if(o.material&&(!o.material.depthWrite||o.material.alphaTest>0||!o.isMesh)){
          this.hidden.push(o)
          o.visible=false
        }
      })
      scene.overrideMaterial=this.depth
      renderer.shadowMap.autoUpdate=false
      renderer.setRenderTarget(this.target)
      renderer.clearDepth()
      renderer.render(scene,camera)
    }finally{
      for(const o of this.hidden)o.visible=true
      this.hidden.length=0
      scene.overrideMaterial=override
      renderer.shadowMap.autoUpdate=shadows
      renderer.setRenderTarget(output)
    }
    const u=this.material.uniforms
    u.origin.value.copy(camera.position)
    u.orientation.value.setFromMatrix4(camera.matrixWorld)
    u.invProjection.value.copy(camera.projectionMatrixInverse)
    u.total.value=clouds.length
    for(const [i,c] of clouds.entries()){
      u.sphere.value[i].set(c.x,c.y,c.z,cloudRadius(c))
      u.lower.value[i].fromArray(c.lo)
      u.upper.value[i].fromArray(c.hi)
      u.age.value[i]=c.age
    }
    renderer.render(this.screen,this.camera)
  }
}

// Project the host's aim through the current zoom and the inverse of the
// shader's sampling transform. Only the sight moves with the primary image.
export function flashFrame(player,reduced,camera,height){
  const vision=flashVision(player,reduced)
  if(!vision.time)return vision
  const {right,up}=flashSway(vision.time)
  const phase=vision.time*7.2
  const roll=.05*vision.daze*Math.sin(phase)
  const c=Math.cos(roll),s=Math.sin(roll)
  // Reserve enough margin for every angle without pulsing the zoom on
  // each change of direction. Use CSS pixels regardless of render quality.
  const crop=1+vision.daze*(.02+.05*Math.max(camera.aspect,1/camera.aspect))
  const scale=.5*height*camera.projectionMatrix.elements[5]*crop
  return {...vision,phase,cos:c/crop,sin:s/crop,
    aimX:(c*right+s*up)*scale,aimY:(s*right-c*up)*scale}
}

// Composite the scene, smoke and held item without changing mouse input.
export class DazePass{
  constructor(){
    this.size=new T.Vector2()
    this.screen=new T.Scene()
    this.camera=new T.OrthographicCamera(-1,1,1,-1,0,1)
    this.uniforms={picture:{value:null},amount:{value:0},aspect:{value:1},phase:{value:0},turn:{value:new T.Vector2()}}
    const material=new T.ShaderMaterial({
      uniforms:this.uniforms,vertexShader,depthTest:false,depthWrite:false,
      fragmentShader:`
        varying vec2 vUV;
        uniform sampler2D picture;
        uniform float aspect,amount,phase;
        uniform vec2 turn;
        void main(){
          vec2 axes=vec2(aspect,1.);
          vec2 p=(vUV-.5)*axes;
          float edge=smoothstep(.04,.68,length(vUV-.5));
          vec2 q=mat2(turn.x,turn.y,-turn.y,turn.x)*p;
          vec2 uv=.5+q/axes;
          vec2 offset=vec2(.037*cos(phase*.73),.019*sin(phase*.89))+.030*q;
          offset*=amount/axes;
          vec2 blur=amount*(.002+.0055*edge)/axes;
          vec3 primary=texture2D(picture,uv).rgb*.40;
          primary+=.15*(texture2D(picture,uv+blur).rgb+texture2D(picture,uv-blur).rgb
                       +texture2D(picture,uv+vec2(blur.x,-blur.y)).rgb
                       +texture2D(picture,uv+vec2(-blur.x,blur.y)).rgb);
          vec3 echo=texture2D(picture,uv+offset).rgb*.74+texture2D(picture,uv-.63*offset).rgb*.26;
          vec3 color=mix(primary,echo,.50*amount);
          float grey=dot(color,vec3(.2126,.7152,.0722));
          color=mix(color,grey*vec3(.90,.98,1.08),.42*amount);
          color*=1.-.54*edge*amount;
          // The copy already contains the display-encoded canvas colours.
          gl_FragColor=vec4(color,1.);
        }`
    })
    const quad=new T.Mesh(new T.PlaneGeometry(2,2),material)
    quad.frustumCulled=false
    this.screen.add(quad)
  }
  draw(renderer,vision){
    // Sample the resolved canvas itself, so the last frame of recovery
    // has the exact same coverage and fog as a normal frame.
    const size=renderer.getDrawingBufferSize(this.size)
    const picture=this.uniforms.picture
    if(!picture.value||picture.value.image.width!==size.x||picture.value.image.height!==size.y){
      picture.value?.dispose()
      const texture=new T.FramebufferTexture(size.x,size.y)
      texture.minFilter=texture.magFilter=T.LinearFilter
      picture.value=texture
    }
    renderer.copyFramebufferToTexture(picture.value)
    this.uniforms.aspect.value=size.x/size.y
    this.uniforms.amount.value=vision.daze
    this.uniforms.phase.value=vision.phase
    this.uniforms.turn.value.set(vision.cos,vision.sin)
    renderer.render(this.screen,this.camera)
  }
}

const forward=new T.Vector3(0,0,1)
const normal=new T.Vector3()

class Flight extends T.Group{
  constructor(view,kind){
    super()
    this.name=kind
    this.body=createLootModel('orb',kind)
    // Include the orbit bands and star tips even when the sphere tumbles.
    this.body.updateMatrixWorld()
    let radius=0
    this.body.traverse(part=>{
      if(!part.isMesh)return
      const bounds=part.geometry.boundingSphere.clone().applyMatrix4(part.matrixWorld)
      radius=Math.max(radius,bounds.center.length()+bounds.radius)
    })
    this.size=BALL_RADIUS/radius
    const color=view.colors[kind]
    this.trail=Array.from({length:5},(_,i)=>{
      const bead=new T.Mesh(view.tail,color)
      bead.scale.setScalar(.062-i*.01)
      return bead
    })
    this.contact=new T.Mesh(view.ripple,new T.MeshBasicMaterial({
      color:color.color,transparent:true,depthWrite:false
    }))
    this.add(this.body,...this.trail,this.contact)
  }
  update(ball,camera){
    const {age,x,y,z,lastBounce:hit}=ball
    this.position.set(x,y,z)
    const distance=this.position.distanceTo(camera.position)
    this.body.scale.setScalar(this.size*T.MathUtils.smoothstep(distance,.18,1.12))
    if(ball.rotation)this.body.quaternion.fromArray(ball.rotation).normalize()
    for(const [i,bead] of this.trail.entries()){
      const time=age-.016*(i+1)
      bead.visible=false
      if(distance<=1.25||time<(hit?.age??0))continue
      const point=flightPosition(ball.trail,time)
      if(!point)continue
      bead.position.copy(point).sub(this.position)
      bead.visible=bead.position.lengthSq()>BALL_RADIUS*BALL_RADIUS
    }

    const ring=this.contact
    ring.visible=false
    if(!hit||camera.position.distanceTo(hit)<.6)return
    const t=(age-hit.age)/.18
    if(t<0||t>=1)return
    normal.set(hit.nx,hit.ny,hit.nz).normalize()
    ring.visible=true
    ring.position.set(hit.x-x,hit.y-y,hit.z-z).addScaledVector(normal,.009-BALL_RADIUS)
    ring.quaternion.setFromUnitVectors(forward,normal)
    ring.scale.setScalar(.11+(.1+.13*hit.strength)*t*(2-t))
    ring.material.opacity=(.32+.46*hit.strength)*(1-t)**1.5
  }
}

function removeEffect(item){
  item.removeFromParent()
  item.contact.material.dispose()
}

// Only the player lining up a throw sees this guide. World depth hides
// the path behind cover, exactly like the live projectile.
class ThrowGuide extends T.Group{
  constructor(view){
    super()
    this.name='throw-guide'
    const geometry=new T.BufferGeometry()
    this.positions=new T.BufferAttribute(new Float32Array(128*3),3)
    this.distances=new T.BufferAttribute(new Float32Array(128),1)
    geometry.setAttribute('position',this.positions)
    geometry.setAttribute('lineDistance',this.distances)
    this.line=new T.Line(geometry,new T.LineDashedMaterial({
      dashSize:.15,gapSize:.09,transparent:true,opacity:.95,depthWrite:false
    }))
    this.line.frustumCulled=false
    this.marker=new T.Mesh(new T.RingGeometry(.105,.15,40),new T.MeshBasicMaterial({
      transparent:true,opacity:.95,depthWrite:false
    }))
    this.dots=Array.from({length:6},()=>new T.Mesh(view.tail,this.marker.material))
    this.add(this.line,this.marker,...this.dots)
  }
  update(level,p,kind,request,camera){
    const key=[level.id,level.liftRevision,p.x,p.y,p.z,p.blind,kind,request.mode,request.yaw,request.pitch].join('/')
    if(this.key!==key){
      this.key=key
      const {points,contacts,end}=previewThrow(level,p,kind,request)
      let distance=0
      for(const [i,q] of points.entries()){
        if(i){
          const prev=points[i-1]
          distance+=Math.hypot(q.x-prev.x,q.y-prev.y,q.z-prev.z)
        }
        this.positions.setXYZ(i,q.x,q.y,q.z)
        this.distances.setX(i,distance)
      }
      this.positions.needsUpdate=this.distances.needsUpdate=true
      this.line.geometry.setDrawRange(0,points.length)
      this.line.material.color.set(equipment[kind].color)
      this.marker.material.color.copy(this.line.material.color)
      this.marker.position.copy(end)
      this.range=Math.hypot(end.x-p.x,end.z-p.z)
      for(const [i,dot] of this.dots.entries()){
        dot.visible=i<contacts.length
        if(dot.visible)dot.position.copy(contacts[i])
      }
    }
    this.marker.quaternion.copy(camera.quaternion)
    this.marker.scale.setScalar(Math.max(.4,this.marker.position.distanceTo(camera.position)*.13))
    for(const dot of this.dots)if(dot.visible)dot.scale.setScalar(.009*dot.position.distanceTo(camera.position))
  }
}

export class UtilityView{
  constructor(){
    this.root=new T.Group()
    this.root.name='utility-effects'
    this.items=new Map()
    this.blasts=new BlastView(this.root)
    this.tail=new T.SphereGeometry(1,8,6)
    this.ripple=new T.RingGeometry(.87,1,32)
    this.colors={}
    for(const id of ['flash','smoke'])this.colors[id]=new T.MeshBasicMaterial({color:equipment[id].color})
  }
  detach(){
    this.root.removeFromParent()
    if(this.guide)this.guide.visible=false
    this.blasts.clear()
    for(const obj of this.items.values())removeEffect(obj)
    this.items.clear()
  }
  aim(level,player,kind,request,camera){
    if(request&&!this.guide){
      this.guide=new ThrowGuide(this)
      this.root.add(this.guide)
    }
    if(!this.guide)return
    this.guide.visible=!!request
    if(request){
      this.guide.update(level,player,kind,request,camera)
      return this.guide.range
    }
  }
  render(renderer,scene,camera,state,level){
    if(this.root.parent!==scene)scene.add(this.root)
    const active=new Set()
    for(const obj of state.projectiles||[]){
      active.add(obj.id)
      let g=this.items.get(obj.id)
      if(!g||g.name!==obj.kind){
        if(g)removeEffect(g)
        g=new Flight(this,obj.kind)
        this.root.add(g)
        this.items.set(obj.id,g)
      }
      g.update(obj,camera)
    }
    this.blasts.update(state,camera,level)
    for(const [id,obj] of this.items)if(!active.has(id)){
      removeEffect(obj)
      this.items.delete(id)
    }
    renderer.clear()
    renderer.render(scene,camera)
    if(state.clouds?.length){
      this.smoke??=new SmokePass()
      this.smoke.draw(renderer,scene,camera,state.clouds)
    }
  }
}
