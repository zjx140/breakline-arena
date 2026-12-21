// Re-render gallery thumbnails from the same Three.js geometry used in matches.
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
const {outputFiles}=await build({bundle:true,write:false,stdin:{resolveDir:process.cwd(),contents:`
  import * as T from 'three'
  import {buildArena} from './src/arena.js'
  import {buildLandscape} from './src/landscape.js'
  import {buildTravel} from './src/travel.js'
  import {getMap} from './src/maps.js'
  const renderer = new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
  renderer.setSize(1024,512)
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  window.capture=(id,pose)=>{
    const scene=new T.Scene(),map=getMap(id)
    const update=id==='harbor'?buildArena(scene,map):buildLandscape(scene,map)
    buildTravel(scene,map)
    update?.(5)
    const [x,y,z,u,v,w,fov]=pose
    const camera=new T.PerspectiveCamera(fov,2,.12,210)
    camera.position.set(x,y,z)
    camera.lookAt(u,v,w)
    renderer.render(scene,camera)
    return renderer.domElement.toDataURL('image/webp',.9)
  }
`}})
const poses={
  harbor:[-5.2,8.2,21.5,1,1.2,6,60],
  canyon:[6,7.6,18,-1,2,0,58],
  glacier:[5.3,8.4,21,-2,4.7,-3,58],
  garden:[5,9.6,22,-6,2,-3,57],
  neon:[-16,9.4,19,0,3,-1,61],
  foundry:[-14,8.3,20,3,3,-1,59],
  lagoon:[14,8.8,20,-5,3,0,58],
  canopy:[13.7,10.4,19,-4,3,-1,61],
  citadel:[15,10.3,22,-2,3,0,63],
  orbital:[-9,7,20,2,5.2,-1,68],
  mall:[-7,11,6,5,8.8,-6,77],
  residence:[-19.3,6.75,10.16,-15.05,5.55,14.35,74],
  library:[-9.3,6.6,-5,4,4.9,6,70],
  hotel:[-13,7.25,-4,4,5.44,1.9,67],
  station:[-16.05,2.32,19.5,-19.6,1.62,6.4,65]
}
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  await mkdir('assets/maps',{recursive:true})
  const page=await browser.newPage()
  page.on('pageerror',e=>{throw e})
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text())})
  await page.addScriptTag({content:outputFiles[0].text})
  for(const [id,pose] of Object.entries(poses)){
    if(process.argv.length>2&&!process.argv.slice(2).includes(id))continue
    const data=await page.evaluate(([id,pose])=>window.capture(id,pose),[id,pose])
    if(!data.startsWith('data:image/webp;base64,'))throw Error('WebP unavailable')
    const buffer=Buffer.from(data.split(',')[1],'base64')
    await writeFile('assets/maps/'+id+'.webp',buffer)
    console.log(id,buffer.length)
  }
}finally{await browser.close()}
