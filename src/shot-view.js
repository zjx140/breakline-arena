import * as T from 'three'

const teamColors=[new T.Color(0x68fdff),new T.Color(0xffb443)]
const reflected=new T.Color(0xffe45b)
const surfaces={
  stone:{colors:[0xffc66b,0x887f75,0xe6d5bb],counts:[4,3,2],mark:0x293240},
  metal:{colors:[0xffb23c,0xb5d2e3,0xb6c4ce],counts:[7,1,1],mark:0x1c2334},
  wood: {colors:[0xff9f48,0xc57d42,0xedba87],counts:[2,4,2],mark:0x382121},
  snow: {colors:[0x8edfff,0xf2ffff,0xd6f7ff],counts:[1,4,3],mark:0x52769c}
}

// All three effects transform the same unit quad. Each ring buffer holds
// one row per instance: origin/time, vector/parameter, tint/intensity.
const vertex=`
  uniform float clock;
  attribute vec4 source, axis, shade;
  varying vec2 p;
  varying float age, mode;
  varying vec4 tint;
  void main(){
    age=clock-source.w;
    if(age<0. || age>=LIFE){
      gl_Position=vec4(2.,2.,2.,1.);
      return;
    }
    mode=axis.w;
    tint=shade;
    p=position.xy;
    vec4 center=modelViewMatrix*vec4(source.xyz,1.);
`
const fragment=`
  varying vec2 p;
  varying float age, mode;
  varying vec4 tint;
  void main(){
`
const finish=`
    #include <colorspace_fragment>
  }
`

// Extrude in the camera plane. A small distance term keeps the core legible
// across the arena without making the near end fill a first-person view.
const beamVertex=`
    vec4 goal=modelViewMatrix*vec4(axis.xyz,1.);
    vec2 line=center.xy*goal.z-goal.xy*center.z;
    vec2 side=normalize(vec2(-line.y,line.x)+vec2(1.e-7,0.));
    p.x=p.x*.5+.5;
    center=mix(center,goal,p.x);
    center.xy+=side*p.y*clamp(.0025-.0064*center.z,.003,.19)*sqrt(tint.a);
    gl_Position=projectionMatrix*center;
    // Interpolate the cross-section in screen space even at grazing angles.
    p.y*=gl_Position.w;
  }
`
const beamFragment=`
    float pulse=1.-smoothstep(.01,.13,abs(p.x-age*13.));
    float y=abs(p.y)*gl_FragCoord.w/(1.+pulse*(mode>.5?.55:.25));
    float core=1.-smoothstep(.09,.41,y);
    float glow=1.-smoothstep(.15,1.,y);
    float opacity=(core*.69+glow*.31+pulse*.28*glow);
    opacity*=1.-smoothstep(.28+age*46.,.46+age*46.,p.x);
    if(mode>.5){
      opacity*=.80*(1.-smoothstep(.03,.095,age))*(1.-smoothstep(.42,1.,p.x));
    }else{
      opacity*=1.-smoothstep(.04,LIFE,age);
    }
    vec3 color=mix(tint.rgb,vec3(1.),core*(.25+.55*pulse));
    gl_FragColor=vec4(color,min(1.,opacity)*tint.a);
`

// Sparks follow their velocity. Chips fall and turn, powder drifts upwards.
const particleVertex=`
    float t=age/(mode<.5?.21:mode<1.5?.32:LIFE);
    if(t>=1.){
      gl_Position=vec4(2.,2.,2.,1.);
      return;
    }
    vec3 velocity=axis.xyz;
    vec3 shift=velocity*age*(1.-.38*t);
    float pull=mode>1.5?-.55:4.8;
    shift.y-=pull*age*age;
    center.xyz+=mat3(modelViewMatrix)*shift;
    float w=clamp(.013-.0012*center.z,.013,.052)*shade.a;
    if(mode<.5){
      velocity.y-=2.*pull*age;
      vec3 dir=mat3(modelViewMatrix)*velocity;
      vec2 along=normalize(dir.xy*(-center.z)+center.xy*dir.z+vec2(1.e-6));
      center.xy+=w*(along*(p.x-.75)*(4.5-3.*t)+vec2(-along.y,along.x)*p.y);
    }else{
      float a=velocity.x*3.+age*9.;
      vec2 turn=mat2(cos(a),sin(a),-sin(a),cos(a))*p;
      center.xy+=mode<1.5?turn*vec2(1.25,.76)*w:turn*(.055+.13*t)*shade.a;
    }
    tint.a*=1.-smoothstep(.08,1.,t);
    gl_Position=projectionMatrix*center;
  }
`
const particleFragment=`
    float r=length(p);
    vec4 color=tint;
    if(mode<.5){
      color.rgb=mix(color.rgb,vec3(1.,1.,.87),.75*max(0.,1.-r));
      color.a*=1.-smoothstep(.28,1.,r);
    }else if(mode<1.5){
      color.a*=1.-smoothstep(.8,1.1,r);
    }else{
      color.a*=.36*(1.-smoothstep(.04,1.,r));
    }
    gl_FragColor=color;
`

// A front-facing patch along the supplied surface normal. A short expanding
// ring cools into an irregular, much smaller stain and then fades away.
const markVertex=`
    vec3 n=axis.xyz;
    vec3 right=normalize(cross(abs(n.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.),n));
    vec3 up=cross(n,right);
    vec2 q=mat2(cos(mode),sin(mode),-sin(mode),cos(mode))*p;
    vec3 offset=n*.007+.21*shade.a*(q.x*right+q.y*up);
    center.xyz+=mat3(modelViewMatrix)*offset;
    // The rock strata and bridge ribs project up to several centimetres
    // beyond the contact plane. Bias depth along the eye ray so the mark
    // stays registered to that plane. Limit the bias and retain depth tests.
    float facing=abs(dot(normalize(center.xyz),mat3(modelViewMatrix)*n));
    float relief=n.y>.5?.014:.07;
    float bias=min(.14,relief/max(.1,facing));
    center.xyz*=1.-min(.25,bias/length(center.xyz));
    gl_Position=projectionMatrix*center;
  }
`
const markFragment=`
    float a=atan(p.y,p.x);
    float r=length(p);
    float edge=r*(1.+.10*sin(a*6.)+.07*cos(a*11.));
    float ash=.78*(1.-smoothstep(.15,.32,edge))+.22*(1.-smoothstep(.2,.61,edge));
    float heat=(1.-smoothstep(.035,.33,age))*(1.-smoothstep(.10,.34,edge));
    float wave=min(1.,age/.145);
    float rim=(1.-smoothstep(.015,.09,abs(r-.16-.72*wave)))*(1.-wave);
    float alpha=max(ash,rim)*(1.-smoothstep(.55,LIFE,age));
    vec3 hot=mix(vec3(1.,.37,.04),vec3(1.,.98,.72),1.-smoothstep(.08,.27,r));
    gl_FragColor=vec4(mix(tint.rgb,hot,max(heat,rim)),alpha*tint.a);
`

class Layer{
  constructor(root,clock,name,limit,life,vs,fs){
    this.limit=limit
    this.life=life
    const quad=new T.PlaneGeometry(2,2)
    const geometry=new T.InstancedBufferGeometry()
    geometry.setIndex(quad.index)
    geometry.setAttribute('position',quad.attributes.position)
    this.data=new T.InstancedInterleavedBuffer(new Float32Array(limit*12),12)
    this.data.setUsage(T.DynamicDrawUsage)
    for(const [i,key] of ['source','axis','shade'].entries()){
      geometry.setAttribute(key,new T.InterleavedBufferAttribute(this.data,4,4*i))
    }
    const material=new T.ShaderMaterial({
      uniforms:{clock},defines:{LIFE:life},transparent:true,depthWrite:false,
      vertexShader:vertex+vs,fragmentShader:fragment+fs+finish
    })
    this.mesh=new T.Mesh(geometry,material)
    this.mesh.name=name
    this.mesh.frustumCulled=false
    this.mesh.renderOrder=root.children.length
    root.add(this.mesh)
    this.clear()
  }
  write(start,time,vector,mode,color,gain){
    const data=this.data.array,offset=this.cursor*12
    data[offset]=start.x;data[offset+1]=start.y;data[offset+2]=start.z;data[offset+3]=time
    data[offset+4]=vector.x;data[offset+5]=vector.y;data[offset+6]=vector.z;data[offset+7]=mode
    color.toArray(data,offset+8)
    data[offset+11]=gain
    this.cursor=(this.cursor+1)%this.limit
    this.pending=Math.min(this.limit,this.pending+1)
    this.until=Math.max(this.until,time+this.life)
  }
  update(now,dt){
    if(this.pending){
      // A slow frame should show the new paths at full brightness at least once.
      const shift=dt>.08&&dt<=.25?dt-.08:0
      if(shift){
        for(let i=1;i<=this.pending;i++){
          const row=(this.cursor+this.limit-i)%this.limit
          this.data.array[row*12+3]+=shift
        }
        this.until+=shift
      }
      const g=this.mesh.geometry
      g.instanceCount=Math.min(this.limit,g.instanceCount+this.pending)
      this.data.needsUpdate=true
      this.mesh.visible=true
      this.pending=0
    }
    if(this.mesh.visible&&this.until<=now)this.clear()
  }
  clear(){
    this.until=this.cursor=this.pending=this.mesh.geometry.instanceCount=0
    this.mesh.visible=false
  }
  dispose(){
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

export class ShotView{
  constructor(scene){
    this.root=new T.Group()
    this.root.name='shot-effects'
    scene.add(this.root)
    this.clock={value:0}
    // Ten simultaneous nine-path shots can draw 180 segments before
    // particles and longer-lived impact marks are counted.
    this.marks=new Layer(this.root,this.clock,'marks',768,3.1,markVertex,markFragment)
    this.beams=new Layer(this.root,this.clock,'beams',256,.18,beamVertex,beamFragment)
    this.particles=new Layer(this.root,this.clock,'flecks',1024,.42,particleVertex,particleFragment)
    this.seed=61
    this.velocity=new T.Vector3()
    this.normal=new T.Vector3()
    this.color=new T.Color()
  }
  random(){
    // Visual variation must not consume draws from the match simulation.
    this.seed=(Math.imul(1664525,this.seed)+1013904223)>>>0
    return this.seed/4294967296
  }
  impact(point,time,gain){
    const surface=surfaces[point.surface]||surfaces.stone
    const n=this.normal.set(point.nx,point.ny,point.nz).normalize()
    this.marks.write(point,time,n,this.random()*Math.PI*2,this.color.set(surface.mark),gain)
    for(let mode=0;mode<3;mode++){
      const count=Math.max(1,Math.round(surface.counts[mode]*gain*gain))
      this.color.set(surface.colors[mode])
      for(let i=0;i<count;i++){
        const v=this.velocity.set(this.random()-.5,this.random()-.5,this.random()-.5)
        v.addScaledVector(n,.17-v.dot(n)+this.random()*.42).normalize()
        v.multiplyScalar((mode===0?2.6:mode===1?1.85:.82)*(.55+this.random()*.55))
        this.particles.write(point,time,v,mode,this.color,gain*(.75+this.random()*.45))
      }
    }
  }
  shot(origin,paths,team,start=this.clock.value,sequence){
    // Rebuild the same impacts even if this observer joined mid-round.
    if(sequence!==undefined)this.seed=(Math.imul(sequence,2654435761)+61)>>>0
    const gain=.48+.52/Math.sqrt(paths.length||1)
    for(const [point,tip] of paths){
      this.beams.write(origin,start,point,0,teamColors[team],gain)
      if(!point.surface)continue
      const time=start+.021
      this.impact(point,time,gain)
      if(tip)this.beams.write(point,time,tip,1,reflected,gain)
    }
  }
  update(dt,roomTime){
    const now=this.clock.value=roomTime??this.clock.value+dt
    if(roomTime!==undefined)dt=0
    this.beams.update(now,dt)
    this.particles.update(now,dt)
    this.marks.update(now,dt)
  }
  clear(){
    this.clock.value=0
    this.beams.clear()
    this.particles.clear()
    this.marks.clear()
  }
  dispose(){
    this.root.removeFromParent()
    this.beams.dispose()
    this.particles.dispose()
    this.marks.dispose()
  }
}
