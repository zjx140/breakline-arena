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
  neon:[-16,9.4,19,0,3,-1,61]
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
