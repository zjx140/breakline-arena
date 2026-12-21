import {chromium} from 'playwright-core'
import {build} from 'esbuild'
import assert from 'node:assert/strict'

// Read the actual colour buffer. Isolate map geometry for subpixel camera
// moves, then check stationary wall regions in a running match with bots.
const client=await build({bundle:true,write:false,stdin:{resolveDir:process.cwd(),contents:`
import * as T from 'three'
import {View} from './src/view.js'
import {Match,STEP} from './src/match.js'
import {EMPTY_SLOT} from './src/gear.js'
const v=new View({quality:1}),r=v.renderer,gl=r.getContext()
const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
const info=gl.getExtension('WEBGL_debug_renderer_info')
console.log('WebGL',info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):'WebGL2',
  'depth',gl.getParameter(gl.DEPTH_BITS),'samples',gl.getParameter(gl.SAMPLES))
function capture(){
  const data=new Uint8Array(w*h*4)
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data)
  if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL read failed')
  return data
}
function change(a,b,rect=[0,0,w,h]){
  const [x,y,W,H]=rect
  let shifted=0,large=0,rms=0
  for(let j=y;j<y+H;j++)for(let i=x;i<x+W;i++){
    const k=((h-1-j)*w+i)*4
    const d=Math.max(Math.abs(a[k]-b[k]),Math.abs(a[k+1]-b[k+1]),Math.abs(a[k+2]-b[k+2]))
    if(d)shifted++
    if(d>=50)large++
    rms+=d*d
  }
  return {shifted,large,rms:Math.sqrt(rms/W/H)}
}
window.probe=(id,pose,shadows=true)=>{
  const m=new Match(1,id,undefined,()=>.35),me=m.join({})
  v.setMap(id)
  v.reset()
  v.animate(2)
  const animate=v.animate
  v.animate=null
  r.shadowMap.enabled=shadows
  const [x,y,z,X,Y,Z]=pose
  m.players=[me]
  me.slot=EMPTY_SLOT
  Object.assign(me,{x,y:y-1.58,z})
  m.loot.length=m.stations.length=0
  const yaw=Math.atan2(x-X,z-Z),pitch=Math.atan2(Y-y,Math.hypot(X-x,Z-z))
  const draw=(dx=0,turn=0)=>{
    me.x=x+dx
    v.draw(m,me,STEP,yaw+turn,pitch)
    return capture()
  }
  const frame=draw()
  const idle=change(frame,draw())
  const moved=change(frame,draw(.0005,.00003))
  // With separate visible surfaces, a strict depth test and an inclusive
  // one should agree except for a few rasterized seams.
  const depth=new Map()
  v.scene.traverse(o=>{
    const mat=o.material
    if(o.isMesh&&mat?.depthWrite&&!mat.transparent&&!depth.has(mat)){
      depth.set(mat,mat.depthFunc)
      mat.depthFunc=T.LessDepth
    }
  })
  const tied=change(frame,draw())
  for(const [mat,func] of depth)mat.depthFunc=func
  const restored=change(frame,draw())
  // The cloud is behind the solid dock control building. Its appearance
  // must not change distant fog, colour or edge sampling on visible walls.
  let smoke,visible,clear
  if(id==='harbor'&&z===21){
    m.clouds=[{id:1,x:0,y:1.5,z:0,age:1,lo:[-1,0,-1],hi:[1,3,1]}]
    smoke=change(frame,draw())
    m.clouds=[{id:2,x:0,y:1.5,z:16,age:1,lo:[-2,0,14],hi:[2,3,18]}]
    const cloud=draw()
    visible=change(frame,cloud)
    clear=change(frame,cloud,[0,0,220,h])
    m.clouds=[]
  }
  me.blind=.00001
  const recovered=change(frame,draw())
  me.blind=0
  const after=change(frame,draw())
  v.animate=animate
  return {idle,moved,tied,restored,smoke,visible,clear,recovered,after}
}
window.live=()=>{
  let seed=45
  Math.random=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  const m=new Match(),me=m.join({})
  v.setMap('harbor')
  v.reset()
  r.shadowMap.enabled=true
  const draw=()=>{
    for(let i=0;i<4;i++)m.tick()
    for(const e of m.events)if(e.type==='shot')v.shot(m.players[e.id],e,false)
    m.events.length=0
    v.draw(m,me,STEP*4,0,0)
    return capture()
  }
  const first=draw()
  const checks=[[12,112,194,106],[432,190,96,65],[775,214,165,60]]
  let wall=0,motion=0
  for(let i=0;i<26;i++){
    const next=draw()
    motion=Math.max(motion,change(first,next).large)
    for(const rect of checks)wall=Math.max(wall,change(first,next,rect).large)
  }
  return {wall,motion}
}
`}})
const args=['--enable-unsafe-swiftshader']
if(process.argv.includes('--software'))args.push('--use-angle=swiftshader')
const browser=await chromium.launch({channel:process.argv.includes('--edge')?'msedge':'chrome',headless:true,args})
try{
  const p=await browser.newPage({viewport:{width:960,height:540},reducedMotion:'no-preference'})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{
    if(m.type()==='error'||/GL_INVALID|shader error/i.test(m.text()))errors.push(m.text())
    if(m.text().startsWith('WebGL '))console.log(m.text())
  })
  await p.setContent('<canvas id="world"></canvas><canvas id="mini" width="330" height="310"></canvas><div id="zoom"></div><div id="names"></div>')
  await p.addScriptTag({content:client.outputFiles[0].text})
  const poses=[
    ['harbor',[0,1.58,21,0,1.6,0]],
    ['harbor',[0,1.58,21,0,1.6,0],false],
    ['harbor',[-5.25,3.8,10,-5.35,1,6]],
    ['harbor',[0,-1.52,4,0,-1.9,-2]],
    ['canyon',[0,1.58,21,0,1.6,0]],
    ['canyon',[-8,5.8,0,7,4,0]],
    ['garden',[-16,5.38,12,0,3,0]],
    ['glacier',[-1,5.18,7,10,3,0]],
    ['neon',[8,1.58,0,-4,3,0]],
    ['foundry',[-9,1.58,16,-9,3,5]],
    ['foundry',[0,1.58,21,0,1.4,0]],
    ['lagoon',[0,1.58,21,-4,2.5,0]],
    ['lagoon',[-15,2.94,0,-6,3.7,0]],
    ['canopy',[1,5.58,-4,-11,5,-4]],
    ['canopy',[6,-1.77,4,6,-1,13]],
    ['citadel',[14,7.6,19,-4,2.5,0]],
    ['citadel',[0,1.58,21,0,1,0]],
    ['orbital',[6,1.58,21,3,4,0]],
    ['orbital',[0,6,4,4,6,-2]],
    ['mall',[0,1.58,18.4,0,1.6,12]],
    ['mall',[-7,11,6,5,8.8,-6]],
    ['residence',[-16.75,6.25,15.16,-16.34,5.64,8.8]],
    ['library',[0,10.78,6.01,0,1.45,-3]],
    ['hotel',[-7.4,6.5,5.3,-13,5,-6]],
    ['station',[-17.95,2.25,18.22,-19.5,1.54,3.65]]
  ]
  for(const args of poses){
    const metrics=await p.evaluate(args=>probe(...args),args)
    const {idle,moved,tied,restored,after,recovered,smoke,visible,clear}=metrics
    console.log(args[0],args[1].slice(0,3),'subpixel RMS',moved.rms.toFixed(2),'depth ties',tied.large)
    const message=JSON.stringify({args,metrics})
    assert.equal(idle.shifted+restored.shifted+after.shifted,0,message)
    assert.ok(tied.large<100&&tied.rms<1.5,message)
    assert.ok(moved.rms<4.2&&moved.large<1500,message)
    assert.ok(recovered.rms<1&&recovered.large<5,message)
    if(smoke){
      assert.equal(smoke.shifted,0,message)
      assert.ok(visible.large>5000,message)
      assert.equal(clear.shifted,0,message)
    }
  }
  const live=await p.evaluate(()=>window.live())
  assert.ok(live.motion>1000&&live.wall===0,JSON.stringify(live))
  assert.deepEqual(errors,[])
  console.log('All maps, depth seams, fixed camera, subpixel motion, shadows, smoke, recovery and live wall checks passed',live)
}finally{await browser.close()}
