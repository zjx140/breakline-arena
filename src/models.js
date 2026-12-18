import * as THREE from 'three'
import {coreOf} from './gear.js'
import {armorFor} from './rules.js'

// Static faces are batched by joint. Different players share the immutable
// geometry, but never share transforms or animation state.
const graphite = 0x242f43, ink = 0x101c2e, rubber = 0x151f2a, steel = 0x516178
const slate = 0x35445b, frost = 0xa9c2ce, ivory = 0xeef1eb, gold = 0xffb72f
const glow = new THREE.Color(0.3, 2.9, 3.7)
const whiteHot = new THREE.Color(4, 4, 3)
const material = new THREE.MeshPhongMaterial({
  vertexColors: true, shininess: 26, specular: 0x222633, emissive: 0x040710, flatShading: true,
})
const colorCache = new Map()
const meshes = new Map()
const tau = Math.PI * 2
const zAxis = new THREE.Vector3(0, 0, 1)
const v = a => new THREE.Vector3(...a)
const clamp = (n, low, high) => Math.max(low, Math.min(n, high))

function group(parent, x = 0, y = 0, z = 0) {
  const g = new THREE.Group()
  g.position.set(x, y, z)
  parent?.add(g)
  return g
}

class Batch {
  positions = []
  colors = []

  face(c, points) {
    if (!colorCache.has(c)) colorCache.set(c, new THREE.Color(c).toArray())
    const rgb = colorCache.get(c)
    for (let i = 2; i < points.length; ++i) {
      this.positions.push(...points[0], ...points[i - 1], ...points[i])
      this.colors.push(...rgb, ...rgb, ...rgb)
    }
  }

  // Connect successive cross sections; the first ring faces away from +Z.
  loft(c, rings) {
    this.face(c, [...rings[0]].reverse())
    for (let k = 1; k < rings.length; ++k) {
      const a = rings[k - 1], b = rings[k]
      for (let i = 0; i < a.length; ++i) {
        const j = (i + 1) % a.length
        this.face(c, [a[i], a[j], b[j], b[i]])
      }
    }
    this.face(c, rings.at(-1))
  }

  box(c, x, y, z, w, h, d, round = 0.17, rx = 0, ry = 0, rz = 0) {
    const t = Math.min(w, h, d) * round
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz))
    const ring = (offset, inset) => {
      const a = w / 2 - inset, b = h / 2 - inset
      const r = Math.max(0.00001, t - inset * 0.55)
      const xy = t > 0 ? [[a, r-b], [a, b-r], [a-r,b], [r-a,b], [-a,b-r], [-a,r-b], [r-a,-b], [a-r,-b]]
        : [[a,-b],[a,b],[-a,b],[-a,-b]]
      return xy.map(([u, s]) => new THREE.Vector3(u,s,offset).applyQuaternion(q).add(v([x,y,z])).toArray())
    }
    const half = d / 2
    this.loft(c, t ? [ring(-half,t),ring(t-half,0),ring(half-t,0),ring(half,t)] : [ring(-half,0),ring(half,0)])
  }

  tube(c, a, b, r1, r2 = r1, n = 8) {
    const q = new THREE.Quaternion().setFromUnitVectors(zAxis, v(b).sub(v(a)).normalize())
    const ring = (p, r) => Array.from({ length:n }, (_,i) => {
      const angle = (i + 0.5) * tau / n
      return v([Math.cos(angle)*r, Math.sin(angle)*r, 0]).applyQuaternion(q).add(v(p)).toArray()
    })
    this.loft(c, [ring(a, r1), ring(b, r2)])
  }

  // Raised graphic on the visible side of a shell, in its local Z/Y plane.
  badge(c, x, z, y, d, h, lean = 0, flip = false) {
    const corners = [[x,y-h/2,z-d/2-lean],[x,y-h/2,z+d/2-lean],
      [x,y+h/2,z+d/2+lean],[x,y+h/2,z-d/2+lean]]
    this.face(c, flip ? corners.reverse() : corners)
  }

  finish() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions,3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors,3))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
}

function geometryFor(name, build) {
  if (!meshes.has(name)) {
    const batch = new Batch()
    build(batch)
    meshes.set(name, batch.finish())
  }
  return meshes.get(name)
}

function part(parent, name, build, cast = true, mat = material) {
  const m = new THREE.Mesh(geometryFor(name,build),mat)
  m.name = name
  m.castShadow = cast
  m.receiveShadow = cast
  parent.add(m)
  return m
}

// One shared palette and silhouette definition per arcade class.
const styles = {
  rifle:   { accent:0xff5825, length:0.72, width:0.124, core:0.22 },
  smg:     { accent:0xd4ed34, length:0.52, width:0.116, core:0.19 },
  sniper:  { accent:0x04cabc, length:0.96, width:0.113, core:0.24 },
  heavy:   { accent:0xfdb31d, length:0.69, width:0.161, core:0.27 },
  shotgun: { accent:0xf63d59, length:0.66, width:0.134, core:0.23 },
  pistol:  { accent:0x997aff, length:0.29, width:0.099, core:0.115 },
  blade:   { accent:0x0fe8ea, length:0.32, width:0.075, core:0.09 },
  orb:     { accent:0xffd22b, length:0.085, width:0.13, core:0.06 },
}

// IDs absent here use their family's default finish.
const finishes = {
  m4:[0x148cff,0xd7e3ea], m4s:[0x12d1d1,0x35475b], aug:[0x86d63d,0xc3d0ad],
  sg:[0xffb022,0x605044], galil:[0xb77cff,0x433c68], famas:[0xff4169,ivory],
  mac:[0xff5726,0x513a34], mp7:[0x3295ff,0xc1d1e3], mp5:[0x17cfb7,0x364859],
  ump:[0x9f6fff,ivory], p90:[0xffb217,0x37394a], bizon:[0xfc4966,0x573651],
  scout:[0xff7f35,0xffe3b1], scar:[0xae70ff,0x443b5f], g3:[0xb4ed32,0x384e43],
  mag:[0xff9b22,0x5a4137], xm:[0x9970ff,0xdac6ff], saw:[0x2fe0db,0x3d5167],
  m249:[0xaacb30,0x485344],
  glock:[0xff6027,0x414960], deagle:[0xffb424,0xdeaa52], p250:[0xff2947,0xcecad2],
  p2k:[0x369eff,0x354570], five:[0x71d446,ivory], tec:[0x08ddce,0x29595e],
  cz:[0xe73279,0x522f47], dual:[0xd1f02a,0x52574b], r8:[0xbecfd6,0x726052],
}

function sharedShape(source) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position',source.getAttribute('position'))
  g.setAttribute('normal',source.getAttribute('normal'))
  g.setAttribute('color',source.getAttribute('color'))
  g.boundingSphere = source.boundingSphere
  return g
}

function setFinish(mesh, kind, id) {
  if (!Object.hasOwn(finishes,id)) return
  const key = mesh.name+'-'+id
  if (!meshes.has(key)) {
    // Allocate only the changed color channel. The common shell and all
    // additional joint geometry remain shared between finishes.
    const g = sharedShape(mesh.geometry)
    const color = g.getAttribute('color').clone()
    const a = color.array
    const [accent, shell] = finishes[id]
    for (const [source,target] of [[styles[kind].accent,accent],[ivory,shell]]) {
      if (source===target) continue
      const rgb = new THREE.Color(source).toArray(new Float32Array(3))
      const replacement = new THREE.Color(target).toArray()
      for(let i=0; i<a.length; i+=3) {
        if(a[i]===rgb[0] && a[i+1]===rgb[1] && a[i+2]===rgb[2]) a.set(replacement,i)
      }
    }
    g.setAttribute('color',color)
    meshes.set(key,g)
  }
  mesh.geometry = meshes.get(key)
}

function dimensions(kind) {
  return {
    height:kind==='pistol'?0.093:kind==='heavy'?0.17:0.132,
    rear:kind==='pistol'?0.049:kind==='smg'?0.15:0.21,
  }
}

function meter(parent, kind) {
  const {height,rear} = dimensions(kind)
  const x = styles[kind].width*0.13, y = height/2+0.023
  const bars = part(parent,'meter-'+kind,b=>{
    for(let i=0;i<4;i++) {
      const z = rear-0.056-i*0.015
      b.face(glow,[[-x,y,z],[x,y,z],[x,y,z-0.008],[-x,y,z-0.008]])
    }
  },false)
  // Each view can display a different amount using the same GPU buffers.
  bars.geometry = sharedShape(bars.geometry)
  return bars
}

function insignia(b, x, center, step, accent) {
  const graphic = (c,points) => b.face(c,points.map(([u,v])=>[x,(20-v)*step,center+(u-27)*step]))
  graphic(accent,[[0,38],[11,38],[25,11],[14.25,11]])
  graphic(accent,[[14.25,11],[49,11],[54,2],[19,2]])
  graphic(ivory,[[16,38],[27.5,38],[35,23.7],[23.77,23.7]])
  graphic(ivory,[[23.77,23.7],[42.9,23.7],[47.5,15],[28.5,15]])
}

function blade(b) {
  b.tube(ink,[0,-0.185,0],[0,0.068,0],0.028,0.035)
  b.box(slate,0,0.049,0,0.077,0.052,0.184,0.22,-0.1)
  b.box(gold,0,0.068,0,0.06,0.025,0.19,0.2,-0.1)
  const a = [0,0.08,-0.07], p = [0,0.48,-0.185], e = [0,0.31,0.004], f = [0,0.08,0.068]
  for (const side of [-1,1]) {
    const center = [0.024*side,0.113,0], tip = [0.011*side,0.31,-0.047]
    const face = (c,points) => b.face(c, side < 0 ? points : points.reverse())
    face(glow,[a,center,tip,p])
    face(frost,[tip,e,p])
    face(0x16899b,[center,f,e,tip])
    face(ivory,[a,f,center])
    b.tube(whiteHot,a,p,0.003,0.001,4)
    for (let i=0; i<3; i++) b.badge(ink,side*0.025,0.023,0.134+i*0.017,0.04,0.008,0.003,side>0)
  }
}

// Both limited pickups use the same hand pose but carry distinct effects,
// so their geometry keys must stay separate even when swapping in one slot.
function itemShape(kind,id){
  return kind==='orb'&&(id==='smoke'||id==='flash')?id:kind
}

function energyGlobe(b,mist){
  const color=mist?0x50e3ff:0xfff277
  const glow=mist?new THREE.Color(.17,2.1,3):new THREE.Color(2.3,1.85,.14)
  const shade=mist?0x1486b7:0xffaf23
  const point=(x,y,z)=>[x,.021+y,z]
  for(let i=0;i<10;i++){
    const at=j=>Math.PI*(j/10-.5)
    const a=at(i),c=at(i+1)
    b.tube(i===4||i===5?glow:i%3===0?shade:color,
      point(0,.082*Math.sin(a),0),point(0,.082*Math.sin(c),0),
      .082*Math.cos(a),.082*Math.cos(c),12)
  }
  // The two sides carry matching aqua ripples or a lemon starburst.
  for(const s of [1,-1]){
    const at=(x,y)=>point(x,y,.094*s)
    b.tube(ink,point(0,0,.06*s),point(0,0,.084*s),.067,.06,12)
    b.tube(glow,point(0,0,.084*s),point(0,0,.087*s),.057,.057,12)
    b.tube(graphite,point(0,0,.087*s),point(0,0,.09*s),.051,.051,12)
    if(mist){
      for(const h of [-.021,0,.021]){
        const wave=i=>at((i-3)*.011,h+.005*Math.sin(i*tau/6))
        for(let j=0;j<6;j++)b.tube(glow,wave(j),wave(j+1),.0045,.0045,5)
      }
    }else{
      for(let j=0;j<8;j++){
        const a=j*tau/8,r=j%2?.03:.046
        b.tube(glow,at(0,0),at(r*Math.sin(a),r*Math.cos(a)),.012,.001,5)
      }
      b.tube(whiteHot,at(0,0),point(0,0,.109*s),.012,.006,8)
    }
  }
  if(mist){
    for(const s of [1,-1]){
      const orbit=a=>point(.095*Math.sin(a),s*(.025+.025*Math.sin(a)),.086*Math.cos(a))
      for(let i=0;i<20;i++)b.tube(i%5?glow:ivory,orbit(i*tau/20),orbit((i+1)*tau/20),.004)
    }
  }else{
    for(let i=0;i<12;i++){
      const a=i*tau/12
      const ray=r=>point(r*Math.sin(a),r*Math.cos(a),0)
      b.tube(shade,ray(.073),ray(.091),.016,.014,6)
      b.tube(glow,ray(.091),ray(i%3?.104:.118),.013,.002,6)
    }
  }
}

function blaster(b, kind, detailed) {
  if(kind==='smoke'||kind==='flash')return energyGlobe(b,kind==='smoke')
  if (kind === 'blade') return blade(b)
  if (kind === 'orb') {
    for(let i=0; i<8; i++) {
      const a = -Math.PI/2 + tau*i/16, e = a+tau/16
      b.tube(i === 4 || i === 2 ? glow : i % 3 === 0 ? gold : slate,
        [0,0.081*Math.sin(a),0],[0,0.081*Math.sin(e),0],0.081*Math.cos(a),0.081*Math.cos(e),10)
    }
    b.box(ivory,0,0.074,0,0.067,0.042,0.087)
    b.box(gold,0,0.098,0,0.045,0.016,0.045)
    return
  }
  const {accent, length:L, width:w, core:c} = styles[kind]
  const small = kind === 'pistol', large = kind === 'heavy', long = kind === 'sniper'
  const {height:h,rear} = dimensions(kind)
  const mid = (rear-c)/2
  const x = -w/2
  const top = h/2
  b.box(ink,0,-0.007,mid,w*0.96,h,rear+c+0.02)
  b.box(slate,0,0,mid,w,h*0.92,rear+c)
  b.box(graphite,0,-0.013,0,w*0.79,0.095,0.13)
  b.box(ink,0,-0.086,-0.008,0.064,0.149,0.071,0.15,-0.24)
  b.box(large ? accent : ivory,0,0.006,mid-0.022,w+0.014,h*0.87,rear+c-0.01,0.23)
  b.box(ink,0,top-0.002,mid,w*0.56,0.022,rear+c-0.016,0.16)
  b.box(accent,0,0,-c+0.034,w+0.018,h*0.99,0.07,0.19)
  // The emitter is an illuminated energy ribbon suspended in a split shell.
  const bridge = long ? c+0.286 : L-0.119
  b.tube(graphite,[0,0,-L],[0,0,-c],w*0.248,w*0.342,10)
  b.tube(glow,[0,0,-L+0.02],[0,0,-L+0.081],w*0.35,w*0.35,10)
  b.tube(ink,[0,0,-L-0.005],[0,0,-L+0.046],w*0.32,w*0.4,10)
  b.tube(steel,[0,0,-L+0.041],[0,0,-L+0.05],w*0.41,w*0.41,10)
  b.box(ink,0,0,-(c+bridge)/2,w*0.79,h*0.78,bridge-c+0.06)
  for (const s of [-1,1]) {
    b.box(large ? steel : graphite,s*w*0.35,-0.005,-(c+bridge)/2,w*0.23,h*0.89,bridge-c+0.025,0.14)
    b.box(accent,s*w*0.40,0.009,-(c+bridge)/2,w*0.17,h*0.55,bridge-c-0.006)
    if (kind === 'shotgun') {
      b.box(ivory,s*w*0.35,0.012,-L+0.125,w*0.36,h*0.72,0.273)
      b.box(ink,s*w*0.36,0.034,-L+0.072,w*0.27,h*0.67,0.13)
    }
  }
  if (kind === 'shotgun') {
    b.box(slate,0,0.056,-0.198,0.062,0.053,0.383)
    b.box(ink,0,0.077,-0.217,0.05,0.032,0.27)
    b.box(accent,0,0.095,-0.234,0.026,0.006,0.168,0)
    for(const s of [-1,1]) {
      b.box(graphite,s*0.058,0.074,-0.014,0.035,0.056,0.16,0.16,0.04,0,s*0.24)
      b.box(ivory,s*0.061,0.086,-0.013,0.038,0.017,0.108,0.12,0.04,0,s*0.24)
    }
  }
  if (long) {
    b.box(accent,0,0.003,-L+0.15,w*0.63,h*0.52,0.26)
    b.box(graphite,0,0.087,-0.052,0.067,0.062,0.21)
    const a = 0.134
    b.tube(ink,[0,a,-0.302],[0,a,0.06],0.061,0.048,12)
    b.tube(ivory,[0,a,-0.302],[0,a,-0.207],0.075,0.069,12)
    b.tube(slate,[0,a,-0.025],[0,a,0.079],0.051,0.066,12)
    b.tube(accent,[0,a,0.041],[0,a,0.056],0.064,0.067,12)
    b.tube(ink,[0,a,0.072],[0,a,0.081],0.063,0.062,12)
    b.tube(0x113655,[0,a,0.081],[0,a,0.082],0.054,0.054,12)
    b.tube(0x16718a,[0,a,0.082],[0,a,0.083],0.047,0.047,12)
    b.tube(0x123147,[0,a,0.083],[0,a,0.087],0.044,0.042,12)
    b.box(glow,-0.023,a+0.024,0.088,0.02,0.004,0.002,0,0,0,-0.64)
    b.box(0x4299be,-0.014,a+0.014,0.088,0.042,0.008,0.002,0,0,0,-0.64)
    b.box(glow,0.015,a-0.019,0.088,0.004,0.004,0.002,0)
  }
  if (large || kind === 'smg') {
    const r = large ? 0.096 : 0.053
    b.tube(graphite,[-w*0.63,-top,-0.122],[w*0.63,-top,-0.122],r,r,12)
    b.tube(steel,[-w*0.66,-top,-0.122],[-w*0.62,-top,-0.122],r*0.78,r*0.78,12)
    b.tube(accent,[-w*0.67,-top,-0.122],[-w*0.66,-top,-0.122],r*0.45,r*0.45)
  }
  if (!detailed) return

  // Layered plates, insulated seams, lit power meter and team chevrons.
  b.box(graphite,0,0,rear-0.015,w+0.012,h*1.04,0.075,0.24)
  b.box(ink,0,0,rear+0.022,w*0.72,h*0.76,0.014,0.17)
  b.box(accent,0,0,rear-0.028,w+0.017,h*1.05,0.018,0.2)
  b.box(slate,0,top+0.004,mid,w*0.49,0.024,rear+c-0.028)
  b.box(ink,0,top+0.016,mid,w*0.41,0.009,rear+c-0.04)
  for (let i=0; i<4; ++i) {
    b.box(steel,0,top+0.021,rear-0.06-i*0.015,w*0.26,0.003,0.008,0)
  }
  b.box(ink,x-0.009,0,mid-0.009,0.008,h*0.54,(rear+c)*0.56,0.18)
  b.box(steel,x-0.014,0,mid-0.018,0.006,h*0.38,(rear+c)*0.44,0.16)
  b.box(graphite,x-0.018,0,mid-0.01,0.004,h*0.36,(rear+c)*0.47,0.15)
  insignia(b,x-0.0206,mid-0.012,h*0.0078,accent)
  if(!small) {
    b.badge(glow,x-0.0205,mid+0.041,0,0.009,h*0.22,-0.007)
    b.badge(steel,x-0.0205,mid+0.057,0,0.009,h*0.22,-0.007)
  }
  for (let i=0; i<(small?2:4); ++i) {
    b.badge(ink,-w*0.494,-bridge+0.022+i*(bridge-c-0.036)/(small?2:4),0.009,0.012,h*0.37,-0.006)
  }
  b.box(ink,0,top-0.012,-(c+bridge)/2,w*0.48,0.018,bridge-c,0.18)
  for (let i=0; i<(small?2:5); ++i) b.box(steel,0,top,-c-0.018-i*0.02,w*0.47,0.009,0.012,0.15)
  if (large) {
    b.box(steel,0,top+0.023,-0.042,0.132,0.033,0.194)
    b.box(ink,0,top+0.035,-0.044,0.112,0.027,0.178)
    for (const s of [-1,1]) {
      b.box(graphite,s*0.058,top+0.049,-0.067,0.024,0.062,0.16,0.2,0.12,0,-s*0.24)
      b.box(accent,s*0.058,top+0.051,0.013,0.016,0.036,0.008,0.2,0.12,0,-s*0.24)
    }
    b.box(frost,0,top+0.049,-0.064,0.084,0.009,0.084)
    b.box(ink,0,top+0.056,-0.061,0.074,0.016,0.077)
    for(let i=0;i<3;i++) b.box(glow,0,top+0.065,-0.04-i*0.016,0.048-i*0.01,0.004,0.007,0)
  } else if (kind === 'smg') {
    b.box(graphite,0,top+0.009,-0.106,0.092,0.053,0.122,0.17,0.17)
    b.box(ink,0,top+0.029,-0.117,0.056,0.041,0.091,0.16,0.22)
    b.box(accent,0,top+0.03,-0.084,0.043,0.047,0.011,0.11,0.22)
  } else if (!long && kind !== 'shotgun') {
    const z = small ? -0.042 : -0.076
    const y = top+(small?0.008:0.023)
    b.box(steel,0,y,z,0.087,0.022,0.08)
    for (const s of [-1,1]) {
      b.box(ink,s*0.037,y+0.026,z,0.013,small?0.034:0.056,0.044,0.17,-0.14,0,s*0.18)
      b.box(glow,s*0.037,y+0.026,z+0.022,0.006,0.014,0.004,0.14)
    }
    if (!small) b.box(ink,0,y+0.052,z-0.004,0.076,0.012,0.044)
  }
  for (const i of [-1,1]) {
    b.box(i<0 ? glow : accent,0,i*0.014,rear+0.03,0.044,0.007,0.003,0)
    b.box(steel,i*w*0.41,top-0.005,mid-0.027,0.013,0.007,(rear+c)*0.34,0.1)
    if (!small) {
      for (let j=0;j<3;j++) {
        b.box(j===0?ink:accent,i*w*0.34,0.006+h*0.435,rear-0.086-0.014*j,w*0.168,0.002,0.008,0,0,i*0.43)
      }
      for (let j=0;j<2;j++) {
        const z = j ? -c+0.114 : rear-0.092
        b.tube(steel,[i*(w/2+0.008),0.034,z],[i*(w/2+0.011),0.034,z],0.0075)
        b.tube(ink,[i*(w/2+0.011),0.034,z],[i*(w/2+0.013),0.034,z],0.0036,0.0036,6)
      }
    }
  }
}

function sleeve(b, wrist, elbow) {
  const point = t => v(wrist).lerp(v(elbow),t).toArray()
  b.tube(graphite,wrist,point(1.36),0.055,0.084)
  b.tube(ink,point(0.03),point(0.18),0.061,0.064)
  b.tube(gold,point(0.15),point(0.18),0.065)
  b.tube(steel,point(0.18),point(0.22),0.065)
  b.tube(0x146997,point(0.22),point(0.87),0.067,0.084)
  b.tube(frost,point(0.28),point(0.35),0.071,0.072)
  b.tube(ink,point(0.63),point(0.77),0.081,0.083)
}

function hand(b, kind, support) {
  const { width, core } = styles[kind]
  const w = width/2, z = -core-0.118
  if (support) {
    sleeve(b,[-w-0.031,-0.125,z+0.067],[-0.337,-0.36,-0.023])
    b.box(graphite,-w-0.004,-0.082,z,0.094,0.088,0.133,0.21,0.23,0,-0.38)
    b.box(slate,-w-0.033,-0.068,z,0.038,0.054,0.096,0.17,0.09,0,-0.48)
    for (let i=0; i<4; ++i) {
      const fz = z-0.046+i*0.029
      b.box(rubber,-0.011,-0.078,fz,width+0.012,0.038,0.028,0.24)
      b.box(ink,w,-0.051,fz,0.038,0.068,0.028,0.21)
      b.box(slate,-w-0.036,-0.073,fz,0.037,0.042,0.022,0.21,0,0,-0.41)
    }
    b.tube(ink,[-w-0.037,-0.055,z+0.047],[-w-0.026,-0.003,z-0.005],0.033,0.024)
    b.tube(rubber,[-w-0.026,-0.003,z-0.005],[-w-0.015,0.009,z-0.041],0.026,0.018)
    b.tube(steel,[-w-0.029,-0.01,z+0.003],[-w-0.022,0.002,z-0.016],0.027,0.025)
    b.box(ink,-w-0.07,-0.116,z+0.088,0.066,0.035,0.071,0.16,0.23,-0.4,-0.55)
    b.box(glow,-w-0.08,-0.1,z+0.095,0.032,0.009,0.032,0.1,0.23,-0.4,-0.55)
  } else {
    sleeve(b,[0.044,-0.111,0.078],[0.147,-0.33,0.34])
    b.box(graphite,0.041,-0.091,0.027,0.087,0.125,0.101,0.2,-0.25,0,-0.22)
    for (let i=0; i<4; ++i) {
      const y = -0.046-i*0.028
      b.box(ink,0,y,-0.036+i*0.005,0.117,0.028,0.046,0.2)
      b.box(graphite,-0.042,y,-0.009+i*0.004,0.032,0.027,0.058,0.22)
      b.box(slate,-0.051,y,-0.022+i*0.004,0.019,0.015,0.026)
    }
    b.tube(ink,[0.026,-0.086,0.069],[-0.034,-0.058,0.044],0.038,0.028)
    b.tube(graphite,[-0.034,-0.058,0.044],[-0.045,-0.029,-0.017],0.03,0.021)
  }
}

const sparkMat = new THREE.MeshBasicMaterial({
  vertexColors:true, transparent:true, depthWrite:false,
  blending:THREE.AdditiveBlending, side:THREE.DoubleSide, toneMapped:false,
})
function makeSpark(parent) {
  const spark = part(parent, 'burst', b => {
    b.tube(whiteHot,[0,0,0.01],[0,0,-0.13],0.044,0.001)
    for(let i=0; i<11; ++i) {
      const a = tau*i/11
      const r = i%2 ? 0.106 : 0.059
      b.face(i%2 ? 0xffba28 : 0xffee91,[[0,0,-0.125],
        [r*Math.cos(a),r*Math.sin(a),-0.071],[0,0,0]])
    }
  },false,sparkMat)
  spark.visible = false
  return spark
}
function pulse(spark, time, flash) {
  spark.visible = flash > 0.01
  if (spark.visible) {
    spark.rotation.z = time*80
    spark.scale.setScalar(Math.sqrt(flash))
  }
}

// A single cached draw for the illuminated upgrade glyphs, independent of
// the shell's paint. The same selection can arrive in any order over LAN.
function moduleMask(kind, mods) {
  if (kind==='blade' || kind==='orb' || !Array.isArray(mods)) return 0
  const core=coreOf(mods)
  return (mods.includes('focus') ? 1 : 0) |
    (mods.includes('steady') ? 2 : 0) |
    (mods.includes('quiet') ? 4 : 0) |
    (core==='flare' ? 8 : core==='drift' ? 16 : 0)
}

const amber = new THREE.Color(2.9,.81,.045)
const lilac = new THREE.Color(1.42,.47,2.93)
const ember = new THREE.Color(3.8,.15,.025)
const mint = new THREE.Color(.12,3.6,1.45)

// Iridescent sigils float on the visible side of the avatar's equipment.
// Project the same art into both the inventory and first-person cameras.
function coreGlyph(b,side,small,flare) {
  const size=small?.034:.043
  const point=(u,v,d=0)=>[
    side-(small?.079:.086)+size*(.67*u-.74*d),
    .022+size*v,
    (small?-.063:-.045)+size*(.74*u+.67*d)
  ]
  const glow=flare?ember:mint
  const edge=flare?0xc82712:0x01766d
  const at=(angle,r,d)=>point(Math.cos(angle)*r,Math.sin(angle)*r,d)
  const arc=(r,start,count,color,width,d)=>{
    for(let i=start;i<start+count;i++){
      b.tube(color,at(tau*i/16,r,d),at(tau*(i+1)/16,r,d),size*width,size*width,6)
    }
  }
  b.tube(ink,point(0,0,-1.4),point(0,0,-.19),size*.74,size*1.08,8)
  b.tube(edge,point(0,0,-.19),point(0,0,0),size*1.08,size*1.08,8)
  b.tube(graphite,point(0,0,0),point(0,0,.06),size*.94,size*.94,8)
  if(flare){
    const gem=[point(0,.99,.18),point(-.58,0,.18),point(0,-.99,.18),point(.58,0,.18)]
    const tints=[amber,ember,0xdb2905,ember]
    for(let i=0;i<4;i++)b.face(tints[i],[gem[i],gem[(i+1)%4],point(0,.09,.62)])
    for(const s of [-1,1]){
      const end=point(.89*s,0,.15)
      for(const y of [-1,1])b.tube(glow,end,point(.55*s,.49*y,.15),.0032)
    }
  }else{
    arc(.62,0,16,glow,.094,.22)
    for(const i of [1,9])arc(.96,i,6,glow,.056,.12)
    b.tube(whiteHot,point(0,0,.18),point(0,0,.39),size*.24,size*.17,8)
  }
}

function addModules(parent,kind,mask) {
  if (!mask) return
  part(parent,'modules-'+kind+'-'+mask,b=>{
    const { width, core } = styles[kind]
    const { height, rear } = dimensions(kind)
    const small = kind==='pistol', side=-width/2, top=height/2
    if(mask & 24)coreGlyph(b,side,small,!!(mask & 8))
    if (mask & 1) {
      // A cyan diamond floating over a bifurcated prism.
      const x=side-.017, z=small?-.084:-.127
      b.box(ink,x+.01,top-.012,z,.064,.053,.102,.22)
      b.box(0x008fa6,x+.005,top+.012,z,.051,.018,.084)
      b.box(glow,x+.003,top+.022,z,.036,.005,.057)
      const cy=top+.056
      const diamond=[[0,1],[1,0],[0,-1],[-1,0]].map(([u,v])=>
        [x+u*.019,cy+v*.028,z+u*.022])
      for(let i=0;i<4;i++) b.tube(glow,diamond[i],diamond[(i+1)%4],.0036,.0036,6)
      b.box(whiteHot,x,cy,z,.012,.012,.012,0,0,-.86,Math.PI/4)
    }
    if (mask & 2) {
      // Amber charge blocks with slanted illuminated stripes.
      const x=side-.025, y=top*.55, z=rear-(small?.04:.106)
      const step=small?.029:.041
      b.box(ink,x+.009,y,z,.067,.076,step*3.1,.2)
      for (const i of [-1,1]) {
        const p=z+i*step*.64
        b.box(0xff7924,x-.012,y+.002,p,.049,.085,step*1.02,.17,-.15)
        b.box(amber,x-.039,y+.004,p,.009,.059,step*.49,.08,-.15)
        b.box(amber,x-.009,y+.046,p-.005,.028,.005,step*.59,0)
      }
    }
    if (mask & 4) {
      // A five-column violet waveform on a dark, faceted display.
      const x=side-.039, y=top*.62, z=small?-.19:-core-.079
      const step=small?.014:.02, angle=.71
      // Cant the display toward the viewer to keep the wave legible in both views.
      const panel=(color,u,v,w,sx,sy,sz)=>
        b.box(color,x+u*Math.cos(angle)+w*Math.sin(angle),y+v,
          z-u*Math.sin(angle)+w*Math.cos(angle),sx,sy,sz,.2,0,angle)
      b.box(ink,x+.04,y,z,.081,.064,step*6)
      panel(0x5329a2,.014,0,0,.069,.089,step*6.4)
      panel(0x231748,-.013,0,0,.031,.077,step*5.87)
      panel(0xc577ff,.007,.043,0,.033,.009,step*5.5)
      const levels=[.019,.045,.064,.036,.018]
      levels.forEach((h,i)=>panel(lilac,-.032,0,(i-2)*step,.01,h,step*.61))
    }
  },false)
}

// A single renderer serves the inventory cards. Cache the small previews so
// re-opening a category doesn't upload its meshes again.
let studio
const previews = new Map()
function inventoryStudio(width,height) {
  if (studio === false) return false
  if (!studio) {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('webgl2', {alpha:true,antialias:true})
    if (!context) {studio=false;return false}
    const renderer=new THREE.WebGLRenderer({canvas,context,alpha:true})
    const scene=new THREE.Scene()
    const camera=new THREE.OrthographicCamera(-1,1,.45,-.45,.1,10)
    camera.position.z=3
    const key=new THREE.DirectionalLight(0xfff3dc,2.4)
    key.position.set(-2,5,3)
    scene.add(key,new THREE.HemisphereLight(0xe4f9ff,0xa1b8d2,2.4))
    studio={renderer,scene,camera}
  }
  const {renderer}=studio
  if (renderer.domElement.width!==width || renderer.domElement.height!==height)
    renderer.setSize(width,height,false)
  return studio
}

export function preview(kind, id, mods=[]) {
  const mask=moduleMask(kind,mods)
  const cacheKey=kind+':'+id+':'+mask
  if (previews.has(cacheKey)) return previews.get(cacheKey)
  if (!inventoryStudio(320,144)) return ''
  const {scene,renderer,camera}=studio
  const holder=group(scene)
  const shape=itemShape(kind,id)
  const mesh=part(holder,'view-'+shape,b=>blaster(b,shape,true),false)
  setFinish(mesh,kind,id)
  addModules(holder,kind,mask)
  holder.rotation.set(.2,shape===kind?1.15:.38,-.075,'ZXY')
  const bounds=new THREE.Box3().setFromObject(holder,true)
  const size=bounds.getSize(new THREE.Vector3())
  const scale=Math.min(1.93/size.x,.8/size.y)
  holder.scale.setScalar(scale)
  holder.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-scale)
  renderer.render(scene,camera)
  const url=renderer.domElement.toDataURL()
  scene.remove(holder)
  previews.set(cacheKey,url)
  return url
}

export function createViewModel(kind = 'rifle', id, mods=[]) {
  if (!Object.hasOwn(styles,kind)) kind = 'rifle'
  const root = group()
  const pivot = group(root)
  const small = kind === 'pistol', melee = kind === 'blade', toss = kind === 'orb'
  const muzzle = group(pivot,0,0,-styles[kind].length)
  const spark = makeSpark(muzzle)
  const shape=itemShape(kind,id)
  const shell = part(pivot,'view-'+shape,b=>blaster(b,shape,true),false)
  setFinish(shell,kind,id)
  addModules(pivot,kind,moduleMask(kind,mods))
  const bars = !melee && !toss ? meter(pivot,kind) : null
  part(pivot,'glove',b=>hand(b,kind,false),false)
  const support = !small && !melee && !toss
    ? part(pivot,'support-'+kind,b=>hand(b,kind,true),false) : null
  root.userData.muzzle = muzzle
  root.userData.update = ({
    time:t=0, moving=0, flash=0, kick=0, reload=0, swap=0, aim=0, ammoFraction=1,
  } = {}) => {
    const walk = moving*(1-0.8*aim)
    const swing = Math.sin(t*9)*walk
    const bob = Math.cos(t*18)*walk
    const rise = Math.sin(Math.PI*reload)
    const turn = Math.sin(t*1.74)*0.0025
    const x = melee ? 0.267 : small || toss ? 0.174 : kind==='sniper'?0.234:0.207
    const y = melee || toss ? -0.118 : small ? -0.143 : -0.191
    const z = toss ? -0.386 : -0.476
    if (bars) {
      const fraction = reload>0 ? reload : ammoFraction
      bars.geometry.setDrawRange(0,6*Math.ceil(clamp(fraction,0,1)*4))
    }
    pivot.position.set(
      x-aim*(kind==='sniper'?0.048:0.084) + 0.013*swing + 0.05*rise - (melee ? 0.32*kick : 0),
      y + turn + bob*0.007 - 0.35*swap + 0.046*rise + kick*0.019,
      z + 0.046*kick - turn*1.5 - 0.04*rise - 0.081*aim)
    pivot.rotation.set(
      (melee ? -0.48 : 0.068) + (small ? 0.2 : 0.068)*kick + 0.4*rise - swap*0.92 + 0.01*bob,
      (melee ? 0.78 : 0.081) - 0.043*aim + 0.008*swing - 0.31*rise,
      (melee ? -0.049+1.46*kick : -0.032) - 0.025*swing + 0.93*rise - 0.28*swap)
    if (support) {
      support.position.set(-0.14*rise,-0.34*rise,0.12*rise)
      support.rotation.x = -0.5*rise
    }
    pulse(spark,t,melee || toss ? 0 : flash)
  }
  root.userData.update()
  return root
}

const teams = [
  { armor:0x0884f9, stripe:0x0de4ec, light:glow, under:0x1651a6 },
  { armor:0xff3525, stripe:0xff8717, light:new THREE.Color(4,1.13,0.09), under:0xad1828 },
]

function helmet(b, {armor,light, stripe}) {
  b.box(ink,0,0,0,0.322,0.337,0.316,0.29)
  b.box(armor,0,0.081,0.005,0.352,0.208,0.352,0.27)
  b.box(slate,0,-0.024,-0.11,0.351,0.182,0.174,0.28,0.1)
  b.box(0x041427,0,-0.016,-0.145,0.328,0.142,0.136,0.25,0.1)
  b.box(0x153b54,0,0.005,-0.179,0.298,0.073,0.081,0.24,0.1)
  b.box(light,0,-0.015,-0.223,0.203,0.018,0.008,0)
  b.box(armor,0,0.076,-0.151,0.35,0.074,0.174,0.26,-0.13)
  b.box(stripe,0,0.174,0.02,0.064,0.029,0.223)
  b.box(graphite,0,-0.119,-0.114,0.182,0.139,0.167,0.25,-0.2)
  for (const i of [-1,1]) {
    b.box(light,i*0.104,-0.008,-0.211,0.056,0.018,0.009,0.15,0,-i*0.34,i*0.25)
    b.box(armor,i*0.109,-0.109,-0.105,0.08,0.112,0.147,0.24,0,0,i*0.56)
    b.box(frost,i*0.125,-0.02,0.087,0.091,0.109,0.132,0.19)
    b.tube(ink,[i*0.14,-0.034,0],[i*0.192,-0.034,0],0.084,0.082)
    b.tube(stripe,[i*0.192,-0.034,0],[i*0.198,-0.034,0],0.056,0.056)
    b.tube(slate,[i*0.198,-0.034,0],[i*0.205,-0.034,0],0.041,0.041)
  }
  for (const i of [-1,0,1]) b.box(ink,i*0.032,-0.106,-0.203,0.016,0.047,0.013,0,-0.18)
  b.box(ink,0,0.027,0.18,0.218,0.064,0.016)
  b.box(light,0,0.024,0.19,0.148,0.019,0.008)
}

// Lighter shells reveal the dark undersuit. Heavier shells carry stacked
// team-coloured panels and illuminated glyphs on both sides of the avatar.
function lightShell(b,{armor,stripe,light,under},tier){
  const second=tier===2
  b.box(under,0,.296,0,.42,.29,.294,.25)
  b.box(armor,0,.34,0,.44,second?.21:.125,.303,.21)
  for(const s of [-1,1]){
    b.box(armor,s*.178,.27,-.115,.063,.31,.098,.16,0,0,s*.13)
    b.box(under,s*.18,.24,.127,.059,.30,.079,.17,0,0,s*.13)
    b.box(stripe,s*.163,.285,-.166,.037,.086,.014,.11,0,0,s*.13)
    b.box(armor,s*.094,.322,.14,.206,.072,.048,.18,0,0,s*.46)
    if(second){
      b.box(armor,s*.083,.266,-.137,.142,.188,.083,.21,0,0,s*.22)
      b.box(frost,s*.077,.302,-.18,.135,.03,.012,.15,0,0,s*.37)
    }
  }
  b.box(ink,0,.317,-.159,.099,.107,.056,.15)
  b.box(light,0,.328,-.19,.061,.016,.009,.12)
  b.box(light,0,.286,.17,.094,.018,.01,.15)
  if(second)b.box(armor,0,.228,.142,.246,.138,.058,.16)
}

function heavyShell(b,{armor,stripe,light,under},tier){
  const max=tier===5
  for(const s of [-1,1]){
    b.box(under,s*.115,.311,-.143,.235,.268,.084,.23,0,0,s*.16)
    b.box(max?ivory:armor,s*.125,.353,-.168,.224,.15,.073,.24,0,0,s*.22)
    b.box(max?armor:stripe,s*.133,.357,-.207,.129,.037,.013,.15,0,0,s*.22)
    b.box(armor,s*.125,.227,-.16,.162,.096,.067,.16,0,0,s*.36)
    b.box(max?frost:under,s*.173,.335,.179,.124,.25,.074,.24,0,0,s*.15)
    if(max){
      b.box(armor,s*.167,.416,.014,.132,.145,.368,.22,0,0,s*.15)
      b.box(under,s*.126,.153,-.128,.195,.122,.097,.21,0,0,s*.16)
      b.box(armor,s*.119,.143,-.165,.174,.066,.069,.23,0,0,s*.16)
      b.box(light,s*.076,.304,.253,.022,.095,.014,.13)
    }
  }
  if(max){
    b.tube(ink,[0,.293,-.176],[0,.293,-.211],.119,.094,6)
    b.tube(gold,[0,.293,-.213],[0,.293,-.217],.082,.082,6)
    b.tube(graphite,[0,.293,-.218],[0,.293,-.226],.069,.064,6)
    b.tube(light,[0,.293,-.227],[0,.293,-.232],.048,.045,6)
  }else{
    b.box(ink,0,.291,-.197,.119,.139,.034,.19)
    for(const i of [-1,0,1])b.box(light,0,.291+i*.032,-.216,.078,.016,.01,.15)
  }
}

function torso(b, palette, tier) {
  const {armor, stripe, light, under}=palette
  b.box(graphite,0,0.158,0,0.37,0.483,0.263,0.24)
  b.box(ink,0,-0.078,0,0.426,0.174,0.268,0.24)
  b.box(graphite,0,-0.087,-0.064,0.208,0.193,0.172,0.32)
  b.box(ink,0,0.319,0,0.51,0.197,0.236)
  b.box(under,0,0.141,0,0.42,0.267,0.28,0.25)
  if(tier>=3)b.box(armor,0,0.306,0,0.471,0.303,0.317,0.22,-0.045)
  b.tube(ink,[0,0.434,0],[0,0.531,0],0.217,0.154,10)
  b.tube(steel,[0,0.46,0],[0,0.48,0],0.2,0.197,10)
  b.box(ink,0,0.038,0,0.427,0.105,0.312,0.2)
  b.box(frost,0,0.042,-0.159,0.131,0.071,0.036)
  if(tier<3)return lightShell(b,palette,tier)
  b.box(steel,0,0.29,0.167,0.308,0.34,0.124)
  b.box(armor,0,0.32,0.212,0.241,0.239,0.078)
  for (const i of [-1,1]) {
    b.box(ink,i*0.201,0.041,-0.003,0.101,0.154,0.211)
    b.box(slate,i*0.181,0.049,-0.076,0.102,0.093,0.122)
    b.box(ivory,i*0.099,0.293,-0.159,0.229,0.064,0.034,0.13,0,0,i*0.33)
    b.box(stripe,i*0.084,0.26,0.253,0.186,0.069,0.014,0.1,0,0,i*0.39)
    b.box(graphite,i*0.186,0.355,-0.063,0.066,0.258,0.184,0.26,0,0,i*0.125)
    b.box(ink,i*0.162,0.39,-0.154,0.058,0.104,0.062)
    b.box(under,i*0.152,0.285,0.17,0.069,0.343,0.128)
    b.box(ivory,i*0.132,0.4,0.185,0.075,0.029,0.134)
  }
  b.box(ink,0,0.3,-0.18,0.084,0.084,0.025,0.16,0,0,Math.PI/4)
  b.box(light,0,0.3,-0.194,0.039,0.039,0.008,0.1,0,0,Math.PI/4)
  b.box(ink,0,0.376,0.251,0.146,0.046,0.021)
  b.box(light,0,0.376,0.266,0.093,0.016,0.012)
  if(tier>3)heavyShell(b,palette,tier)
}

function shoulderCaps(b,{armor,stripe,under,light},tier) {
  for(const s of [-1,1]){
    if(tier<=2){
      const second=tier===2
      b.box(second?armor:under,s*.258,0,-.035,.156,second?.19:.16,.218,.26,.33,0,s*.32)
      b.box(second?stripe:armor,s*.268,-.043,-.053,.16,second?.032:.061,.208,.16,.33,0,s*.32)
      if(second)b.box(ink,s*.271,.032,-.15,.074,.029,.023,.12,0,0,s*.25)
    }else{
      b.box(armor,s*0.266,0,-0.04,0.184,0.215,0.257,0.23,0.33,0,s*0.34)
      b.box(stripe,s*0.282,-0.048,-0.074,0.184,0.038,0.219,0.11,0.33,0,s*0.34)
    }
    if(tier>=4){
      b.box(under,s*.266,.029,-.033,.196,.218,.285,.24,.11,0,s*.23)
      b.box(armor,s*.271,.072,-.032,.206,.146,.308,.24,.12,0,s*.15)
      b.box(light,s*.303,.066,-.19,.105,.024,.014,.15,0,0,s*.15)
    }
    if(tier===5){
      b.box(ivory,s*.269,.119,-.044,.205,.111,.33,.22,.065,0,-s*.19)
      b.box(armor,s*.321,.165,-.034,.09,.043,.31,.2,.065,0,-s*.19)
      b.box(armor,s*.318,-.054,-.045,.104,.177,.279,.22,.19,0,s*.13)
      b.box(gold,s*.332,-.079,-.189,.054,.031,.019,.16,0,0,s*.13)
    }
  }
}

export function armorPreview(tier=3){
  tier=armorFor(tier).tier
  const key='bust:'+tier
  if(previews.has(key))return previews.get(key)
  const tools=inventoryStudio(288,288)
  if(!tools)return ''
  const {scene,renderer}=tools
  const holder=group(scene), palette=teams[0]
  const camera=new THREE.OrthographicCamera(-.47,.47,.47,-.47,.1,6)
  camera.position.z=3
  const body=group(holder,0,-.425,0)
  part(body,'body0:'+tier,b=>torso(b,palette,tier))
  part(body,'helmet0',b=>helmet(b,palette)).position.set(0,.679,-.034)
  const shoulders=part(body,'portrait:'+tier,b=>{
    for(const s of [-1,1]){
      b.tube(graphite,[s*.249,0,0],[s*.317,-.279,.004],.09,.082)
      b.tube(ink,[s*.317,-.279,.004],[s*.303,-.473,-.072],.094,.074)
    }
    shoulderCaps(b,palette,tier)
  })
  shoulders.position.y=.341
  holder.rotation.set(.13,Math.PI-.36,0)
  renderer.render(scene,camera)
  const url=renderer.domElement.toDataURL()
  scene.remove(holder)
  previews.set(key,url)
  return url
}

function arms(b, palette, compact, tier) {
  const {armor}=palette
  shoulderCaps(b,palette,tier)
  for(const s of [-1,1]) {
    const left = s<0
    const elbow = [s*0.296,left?-0.218:-0.174,left?-0.178:-0.052]
    const wrist = [left?-0.03:0.128,-0.074,left && !compact ? -0.589 : -0.331]
    b.tube(ink,[s*0.212,0,0],elbow,0.098,0.089)
    b.tube(graphite,elbow,wrist,0.096,0.055)
    b.tube(ivory,v(elbow).lerp(v(wrist),0.18).toArray(),v(elbow).lerp(v(wrist),0.72).toArray(),0.095,0.078)
    b.tube(armor,v(elbow).lerp(v(wrist),0.6).toArray(),v(elbow).lerp(v(wrist),0.79).toArray(),0.088,0.081)
    b.box(ink,...wrist,0.139,0.146,0.153,0.22)
  }
}

function thigh(b,{under}) {
  b.tube(graphite,[0,0,0],[0,-0.405,0],0.123,0.088)
  b.box(under,0,-0.156,-0.035,0.211,0.251,0.203,0.19)
  b.box(ink,0,-0.163,0,0.225,0.077,0.248)
  b.box(slate,0,-0.347,0,0.177,0.128,0.181)
}

function boot(b,{armor, stripe}) {
  b.tube(ink,[0,0,0],[0,-0.377,0],0.094,0.084)
  b.box(steel,0,-0.199,0,0.174,0.24,0.176)
  b.box(armor,0,-0.158,-0.059,0.162,0.199,0.117,0.23,0.09)
  b.box(ivory,0,-0.021,-0.071,0.178,0.165,0.143,0.24,-0.086)
  b.box(graphite,0,-0.025,-0.124,0.121,0.089,0.06)
  b.box(stripe,0,-0.24,0.012,0.177,0.033,0.174)
  b.box(ink,0,-0.338,0,0.177,0.165,0.197)
  b.box(rubber,0,-0.397,-0.056,0.192,0.129,0.318,0.21)
  b.box(slate,0,-0.428,-0.056,0.198,0.059,0.328)
  b.box(graphite,0,-0.374,-0.137,0.182,0.078,0.167)
}

const shade = new THREE.MeshBasicMaterial({
  vertexColors:true, transparent:true, depthWrite:false, side:THREE.DoubleSide,
  toneMapped:false, forceSinglePass:true,
})
function contact(parent) {
  const key = 'shadow'
  if (!meshes.has(key)) {
    const g = new THREE.CircleGeometry(1,20)
    g.rotateX(-Math.PI/2)
    const colors = new Float32Array(g.attributes.position.count*4)
    for(let i=0; i<colors.length; i+=4) colors.set([0.002,0.006,0.016,i===0 ? 0.62 : 0], i)
    g.setAttribute('color',new THREE.BufferAttribute(colors,4))
    meshes.set(key,g)
  }
  const shadow = new THREE.Mesh(meshes.get(key),shade)
  shadow.scale.set(0.57,1,0.414)
  shadow.position.y = 0.016
  parent.add(shadow)
  return shadow
}

const ease = (t,a,b)=>THREE.MathUtils.smoothstep(t,a,b)

// The pelvis follows the leg hinges until the back of the armor meets the
// floor. Each leg compresses independently and the helmet settles last.
function collapse(age, side, hip, chest, head, shoulders, legs, shadow) {
  const brace=ease(age,.025,.25), bend=ease(age,.05,.53)
  const drop=ease(age,.24,.71), settle=ease(age,.71,.94)
  const bounce=Math.sin(Math.PI*settle)*(1-settle)
  const tilt=.16*brace+1.39*drop*drop-.16*bounce
  const u=1.12*bend+.73*drop, l=-.55*bend+1.48*drop
  const heel=.397*Math.cos(u)+.458*Math.cos(l)+Math.max(.108*Math.sin(l),-.22*Math.sin(l))
  hip.position.y=THREE.MathUtils.lerp(hip.position.y,Math.max(.267,heel),brace)+.038*bounce
  hip.position.z=.397*(Math.sin(u)+Math.sin(l))
  hip.rotation.x=tilt
  chest.rotation.set(chest.rotation.x*(1-brace),chest.rotation.y*(1-brace)+side*.08*drop,
    side*(.2*brace-.16*drop))
  shoulders.position.z=-.044*drop
  shoulders.rotation.set(shoulders.rotation.x*(1-brace)-.48*bend-.8*drop,
    side*.27*drop,side*.14*drop)
  head.position.z=-.034+.057*drop
  head.rotation.set(head.rotation.x*(1-brace)-.24*brace+.32*settle,side*.53*drop,-side*.14*drop)
  for(const {upper,lower,s} of legs){
    const flex=s===side?.32*drop:0
    upper.rotation.x=upper.rotation.x*(1-brace)+u+flex-tilt
    upper.rotation.z=s*(.102+.16*drop)
    lower.rotation.x=lower.rotation.x*(1-brace)+l-u-2*flex
  }
  shadow.position.z=hip.position.z
  shadow.scale.set(.57+.06*drop,1,.414+drop*.79)
}

// Reuse one scan plane and one small point cloud per player. The same clip
// plane also removes the fallen figure from the sun's shadow pass.
function makeDissolve(actor, hip, shadow, palette) {
  const plane=new THREE.Plane(new THREE.Vector3(0,1,0),0)
  const scan=material.clone()
  scan.clippingPlanes=[plane]
  scan.clipShadows=true
  shadow.material=shade.clone()
  const geometry=new THREE.BufferGeometry()
  const points=new THREE.BufferAttribute(new Float32Array(48*3),3)
  geometry.setAttribute('position',points)
  const dust=new THREE.Points(geometry,new THREE.PointsMaterial({
    color:palette.light,size:.045,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending
  }))
  dust.frustumCulled=false
  actor.add(dust)
  let active=false
  return age=>{
    const fade=ease(age,1.9,2.68)
    if(active!==(fade>0)){
      active=fade>0
      hip.traverse(o=>{if(o.isMesh&&o.material!==sparkMat)o.material=active?scan:material})
    }
    shadow.material.opacity=1-fade
    dust.visible=active&&age<2.89
    if(!active)return
    plane.constant=-actor.position.y+.03-.97*fade
    scan.emissive.setHex(palette.stripe).multiplyScalar(Math.sin(fade*Math.PI)*1.45)
    dust.material.opacity=ease(age,1.9,2.18)*(1-ease(age,2.39,2.89))
    for(let i=0;i<points.count;i++){
      const t=(age-1.9)*(1+.33*Math.cos(i*7))
      points.setXYZ(i,.286*Math.sin(i*19+t),.02+t*(.47+.68*Math.sin(i*9)**2),.71+.80*Math.cos(i*3.7))
    }
    points.needsUpdate=true
  }
}

export function createActor(team = 0) {
  const palette = teams[team] || teams[0]
  const actor = group()
  const shadow = contact(actor)
  const hip = group(actor,0,0.86)
  const chest = group(hip,0,0.105)
  const body=part(chest,'body'+team+':3',b=>torso(b,palette,3))
  body.name='body'+team
  const head = part(chest,'helmet'+team,b=>helmet(b,palette))
  head.position.set(0,0.679,-0.034)
  const shoulders = group(chest,0,0.341)
  const legs = [-1,1].map(s=>{
    const upper = part(hip,'thigh'+team,b=>thigh(b,palette))
    upper.position.x = s*0.129
    upper.rotation.z = s*0.102
    const lower = part(upper,'shin'+team,b=>boot(b,palette))
    lower.position.y = -0.397
    return {upper,lower,s}
  })
  // Muzzle light shares the weapon transform, including the wrist angle.
  const muzzle = group()
  const spark = makeSpark(muzzle)
  actor.userData.muzzle = muzzle
  const direction = new THREE.Quaternion()
  const angles = new THREE.Euler(0,0,0,'YXZ')
  const dissolve=makeDissolve(actor,hip,shadow,palette)
  let equipped, equippedMask, equipment, sleeves, held, wearing=3
  actor.userData.update = ({
    time:t=0, moving=0, pitch=0, aimYaw=0, aim=false, flash=0, reload=0, kind='rifle', airborne=false, mods, fall=-1, side=1, climbing=0, armorTier=3,itemId,
  } = {}) => {
    if (kind!=='empty'&&!Object.hasOwn(styles,kind)) kind='rifle'
    const mask=kind==='empty'?0:moduleMask(kind,mods)
    const tier=armorFor(armorTier).tier
    const compact=kind==='empty'||kind==='blade'||kind==='pistol'||kind==='orb'
    const gun=kind!=='empty'&&kind!=='blade'&&kind!=='orb'
    const shape=itemShape(kind,itemId)
    if (equipped !== shape || equippedMask !== mask) {
      if (equipment) shoulders.remove(equipment)
      muzzle.removeFromParent()
      held=null
      equipment = group(shoulders)
      sleeves=part(equipment,'arms'+team+compact+':'+tier,b=>arms(b,palette,compact,tier))
      sleeves.name='arms'+team+compact
      if(kind!=='empty'){
        held = part(equipment,'held-'+shape,b=>blaster(b,shape,false))
        addModules(held,kind,mask)
        held.position.set(gun?.058:.081,-0.002,-0.353)
        if (kind === 'blade') held.rotation.x = -0.25
        if(!gun)held.rotation.y=.092
        held.scale.setScalar(0.926)
        held.add(muzzle)
        muzzle.position.set(0,0,-styles[kind].length)
      }
      equipped = shape
      equippedMask = mask
    }
    if(wearing!==tier){
      // Swap only batched geometry, preserving the active joint and dissolve state.
      body.geometry=geometryFor('body'+team+':'+tier,b=>torso(b,palette,tier))
      sleeves.geometry=geometryFor(sleeves.name+':'+tier,b=>arms(b,palette,compact,tier))
      wearing=tier
    }
    const gait = Math.sin(t*11)
    const stride = airborne ? 0.37 : moving*gait
    shadow.visible = !airborne
    shadow.position.z=0
    shadow.scale.set(.57,1,.414)
    hip.position.z=hip.rotation.x=0
    shoulders.position.set(0,.341,0)
    equipment.position.z=0
    head.position.z=-.034
    chest.rotation.z=shoulders.rotation.z=head.rotation.z=head.rotation.y=0
    hip.position.y = 0.854 + 0.004*Math.sin(3*t) - 0.056*moving*gait*gait
    chest.rotation.x = clamp(pitch*0.19,-0.144,0.144) - 0.073*moving
    chest.rotation.y = stride*0.115
    head.rotation.x = clamp(pitch,-0.72,0.72)-chest.rotation.x
    if(gun&&fall<0){
      // Cancel torso sway in actor space. Let the wrists take the remaining
      // pitch at steep angles so the barrel stays clear of the visor.
      const armPitch=clamp(pitch,-1.05,1.04)
      const reach=ease(Math.abs(pitch),.62,1.22)
      shoulders.position.y+=aim?.055:0
      shoulders.position.z=-.12*reach
      head.quaternion.copy(chest.quaternion).invert()
        .multiply(direction.setFromEuler(angles.set(clamp(pitch,-.72,.72),0,0)))
      shoulders.quaternion.copy(chest.quaternion).invert()
        .multiply(direction.setFromEuler(angles.set(armPitch,aimYaw,0)))
      const wrist=pitch-armPitch
      const pivot=compact?0:.13
      held.rotation.x=wrist
      held.position.y=-.002-pivot*Math.sin(wrist)
      held.position.z=-.353+pivot*(Math.cos(wrist)-1)
      // Recoil has already moved the sight. Animate only a backward kick.
      equipment.position.z=.026*flash
    }else{
      if(gun){
        held.rotation.x=0
        held.position.set(.058,-.002,-.353)
      }
      const upperLimit=kind==='blade'?.35:.73
      shoulders.rotation.x=(kind==='empty'?-.9:clamp(pitch,-.95,upperLimit))-chest.rotation.x
      shoulders.rotation.y=-chest.rotation.y
    }
    if(reload>0&&fall<0){
      // The shared reload progress drives the arms and weapon together.
      const rise=Math.sin(Math.PI*reload)
      shoulders.rotation.x+=.25*rise
      shoulders.rotation.y-=.32*rise
      shoulders.rotation.z=.56*rise
      shoulders.position.z=.08*rise
    }
    for(const {upper,lower,s} of legs) {
      const tuck = airborne ? 0.74 : 0.3*moving*(1+s*Math.cos(t*11))
      upper.rotation.z=s*.102
      upper.rotation.x = s*stride*0.59 + 0.078 + tuck*0.49
      lower.rotation.x = -0.15 - tuck
      if(climbing){
        const lift=.5+.5*s*Math.sin(climbing*9.2)
        upper.rotation.x=.28+.72*lift
        lower.rotation.x=-.52-.91*lift
      }
    }
    if(fall>=0)collapse(fall,side,hip,chest,head,shoulders,legs,shadow)
    dissolve(fall)
    pulse(spark,t,fall>=0||kind==='empty'||kind==='blade'||kind==='orb'?0:flash)
  }
  actor.userData.update()
  return actor
}

// World pickups share the preview shell, finish and module geometry. The
// centering transform belongs to the instance, never the cached buffers.
export function createLootModel(kind,id,mods=[]){
  const root=group()
  const shape=group(root)
  const form=itemShape(kind,id)
  const mesh=part(shape,'view-'+form,b=>blaster(b,form,true),false)
  setFinish(mesh,kind,id)
  addModules(shape,kind,moduleMask(kind,mods))
  const box=new THREE.Box3().setFromObject(shape,true)
  const size=box.getSize(new THREE.Vector3())
  const span=form===kind?({orb:.4,pistol:.75,blade:.95})[kind]||1.24:.52
  shape.scale.setScalar(span/Math.max(size.x,size.y,size.z))
  shape.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-shape.scale.x)
  return root
}
