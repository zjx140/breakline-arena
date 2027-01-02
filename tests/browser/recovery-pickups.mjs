import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {readFile,mkdir,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {qaEnv} from '../../scripts/qa-env.mjs'

// Stage actual, randomly issued items within reach of the real E/touch
// handlers. No hooks are shipped in the standalone game or on the server.
function scenario(){
  window.placePacks=(kind,hp=86,armor=8)=>{
    const s=sim.supplies
    for(const p of sim.players)if(p!==me)Object.assign(p,{bot:false,x:p.id*2-10,z:-22})
    Object.assign(me,{x:0,y:0,z:21.5,armorTier:3,hp,armor,shield:0})
    yaw=0;pitch=-.36;age=12
    s.loot.length=s.stations.length=0
    s.advance(s.recoveryIn,sim.players)
    const portrait=innerWidth<innerHeight
    const distance=portrait?.97:1.45
    for(const item of s.loot){
      Object.assign(item,{x:item.source===kind?-.18:item.source==='health'?-distance:distance,
        y:0,z:item.source===kind?19.8:portrait?17:18.15})
    }
    return s.loot.map(d=>d.source).sort()
  }
  window.hasPack=type=>sim.loot.some(d=>d.source===type)
  window.packInfo=()=>[...view.pickups.items.values()].map(d=>{
    const canvas=document.getElementById('mini'),c=canvas.getContext('2d')
    const point=d.group.position,scale=Math.hypot(c.getTransform().a,c.getTransform().b)
    const [r,g,b]=c.getImageData(canvas.width/2+point.x*scale,canvas.height/2+(point.z-.56)*scale,1,1).data
    return {lit:d.sign.visible&&d.sign.material.depthTest,model:!!d.model,
      color:d.sign.material.map.image.getContext('2d').getImageData(66,34,1,1).data[3],
      radar:point.x<0?g>r+70&&g>b+60:b>r+70&&b>g+40}
  })
  window.switchToMod=()=>{
    sim.loot.length=0
    sim.supplies.stockMod(0,'steady')
    Object.assign(sim.loot[0],{x:me.x,y:me.y,z:me.z-1.5})
  }
}

const root='.qa/output/playwright/recovery'
await mkdir(root,{recursive:true})
const game=await readFile('src/game.js','utf8')
const bundle=await build({stdin:{resolveDir:resolve('src'),contents:game+'\n;('+scenario.toString()+')()'},
  bundle:true,write:false,target:'es2020',format:'iife',minify:true,loader:{'.webp':'dataurl'}})
const styles=(await readdir('src')).filter(n=>n.endsWith('.css')&&n!=='game.css')
const style=(await Promise.all(['game.css',...styles].map(n=>readFile('src/'+n,'utf8')))).join('\n')
const art=await readFile('assets/harbor.png','base64')
const html=(await readFile('src/template.html','utf8'))
  .replace('/*STYLE*/',()=>style.replace('harbor.png','data:image/png;base64,'+art))
  .replace('/*FILM*/','')
  .replace('/*GAME*/',()=>bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'))
const browser=await chromium.launch({channel:'chrome',env:qaEnv(),headless:true,args:['--enable-unsafe-swiftshader']})
try{
  for(const [device,width,height] of [['desktop',1280,720],['touch',844,390],['portrait',390,844]]){
    const touch=device!=='desktop',errors=[]
    const page=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch})
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(10000)
    await page.route('http://127.0.0.1/',r=>r.fulfill({body:html,contentType:'text/html; charset=utf-8'}))
    await page.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({quality:0,mapId:'harbor',muted:true,music:false,matchMode:0})))
    await page.goto('http://127.0.0.1/')
    await page.click('#start')
    await page.waitForSelector('#game:visible')
    const shot=state=>page.screenshot({path:root+'/'+device+'-'+state+'.png'})
    const take=()=>touch?page.tap('#lootAction'):page.keyboard.press('e')
    const place=async(type,hp,armor)=>{
      assert.deepEqual(await page.evaluate(args=>window.placePacks(...args),[type,hp,armor]),['armor','health'])
      if(type)await page.waitForSelector('#lootAction[data-recovery="'+type+'"]:visible')
    }
    await place(null,86,8)
    await page.waitForFunction(()=>window.packInfo().length===2)
    assert.ok((await page.evaluate(()=>window.packInfo())).every(d=>d.lit&&d.model&&d.radar&&d.color===255))
    await shot('models')
    for(const [kind,name,text,hp,armor,after] of [
      ['health','补血包','生命值 +14',86,8,100],['armor','护甲补给','护甲 +30',100,8,38],
      ['health','补血包','生命值 +35',40,38,75],['armor','护甲补给','护甲 +2',75,48,50],
      ['health','补血包','生命值已满',100,50,100],['armor','护甲补给','护甲已满',100,50,50]
    ]){
      await place(kind,hp,armor)
      const full=text.endsWith('已满')
      assert.equal(await page.textContent('#lootName'),(full?'':'使用 ')+name)
      assert.equal(await page.textContent('#lootDetail'),text)
      const box=await page.locator('#lootAction').boundingBox()
      assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width+1&&box.y+box.height<=height+1)
      if(text==='生命值 +14'||text==='护甲 +30'){
        await page.waitForSelector('#inventoryNotice',{state:'hidden'})
        await shot(kind)
      }
      await take()
      await page.waitForFunction(([msg,id,value])=>document.getElementById('inventoryNotice').innerText===msg&&
        document.getElementById(id).innerText===String(value),[text,kind==='health'?'hp':'armor',after])
      assert.equal(await page.evaluate(type=>window.hasPack(type),kind),full)
    }
    await page.evaluate(()=>window.switchToMod())
    await page.waitForSelector('#lootAction.module:visible')
    assert.equal(await page.getAttribute('#lootAction','data-recovery'),'')
    assert.match(await page.textContent('#lootName'),/稳定芯片/)
    assert.deepEqual(errors,[])
    console.log('PASS',device,'health and armor, equipped cap, full reserves and pickup labels')
    await page.close()
  }
}finally{await browser.close()}
