// Optional offline render. The checked-in silent reel needs no encoder at runtime.
// Set FFMPEG to an FFmpeg executable, then run node scripts/render-loading.mjs.
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'

const frames=90,folder='.qa/flight'
const sample=process.argv.includes('--sample')
const shots=['harbor','neon','canyon','glacier']
const {outputFiles}=await build({bundle:true,write:false,stdin:{resolveDir:process.cwd(),contents:`
  import * as T from 'three'
  import {buildArena} from './src/arena.js'
  import {buildLandscape} from './src/landscape.js'
  import {buildTravel} from './src/travel.js'
  import {getMap} from './src/maps.js'
  import {createActor} from './src/models.js'
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
  renderer.setSize(1152,648)
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  const camera=new T.PerspectiveCamera(48,16/9,.06,260)
  window.setup=id=>{
    let seed=6491
    Math.random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
    const scene=new T.Scene(),level=getMap(id)
    const animate=id==='harbor'?buildArena(scene,level):buildLandscape(scene,level)
    buildTravel(scene,level)
    const squad=id==='harbor'||id==='canyon'?[0,1,2].map(i=>{
      const actor=createActor(id==='harbor'?0:1)
      scene.add(actor)
      return actor
    }):[]
    window.capture=f=>{
      const u=f/90,t=3*u
      animate?.(t+7)
      for(let i=0;i<squad.length;i++){
        // Keep the runners on the quay and out of the central underpass.
        const a=squad[i],port=id==='harbor'
        const z=port?20.4-u*8.7-[0,2.25,2.8][i]:22.1-u*6.4-[0,1.4,2.3][i]
        a.position.set((port?[-2.5,2.65,-4.7]:[-.4,2.85,-2.85])[i]+.07*Math.sin(1.7*t+i),0,z)
        a.rotation.y=.04*Math.sin(t*.7+i)
        a.userData.update({time:t*.89+i*.69,moving:.9,kind:'rifle',itemId:i===1?'m4':'ak',aim:true,armorTier:3+i})
      }
      if(id==='harbor'){
        camera.position.set(-3.9+u*5.4,1.65+u*u*3,23.6-u*7.4)
        camera.lookAt(-1.65+u,1.3,16.8-u*10)
      }else if(id==='neon'){
        camera.position.set(-17+u*8,10.2-u*3,19.4-u*5)
        camera.lookAt(2-u*3,2.6,-2)
      }else if(id==='canyon'){
        camera.position.set(1.3-u*3.7,.84+.3*Math.sin(u*2),14.9-u*5.9)
        camera.lookAt(-.25,1.1,21-u*6.4)
        camera.fov=40
        camera.updateProjectionMatrix()
      }else{
        camera.position.set(6.9-u*6,8+u*5,21-u*6.2)
        camera.lookAt(-2,3.1-u,-4)
      }
      renderer.render(scene,camera)
      return renderer.domElement.toDataURL('image/jpeg',.97).split(',')[1]
    }
  }
`}})
await mkdir(folder,{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try{
  for(const [n,id] of shots.entries()){
    const page=await browser.newPage()
    await page.addScriptTag({content:outputFiles[0].text})
    await page.evaluate(id=>window.setup(id),id)
    for(let i=0;i<frames;i++){
      if(sample&&![0,45,89].includes(i))continue
      const raw=await page.evaluate(i=>window.capture(i),i)
      await writeFile(folder+'/'+String(n*frames+i).padStart(4,'0')+'.jpg',Buffer.from(raw,'base64'))
    }
    console.log('Captured',id)
    await page.close()
  }
}finally{await browser.close()}
if(!sample)execFileSync(process.env.FFMPEG||'ffmpeg',['-y','-hide_banner','-loglevel','error','-framerate','30',
  '-i',folder+'/%04d.jpg','-frames:v',String(frames*shots.length),'-an','-c:v','libx264','-preset','slow',
  '-crf','21','-maxrate','820k','-bufsize','1250k','-g','60','-pix_fmt','yuv420p',
  '-movflags','+faststart','-map_metadata','-1','assets/loading.mp4'],{stdio:'inherit',windowsHide:true})
