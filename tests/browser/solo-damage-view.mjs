import {chromium} from 'playwright-core'
import {build} from 'esbuild'
import {readFile,mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {INTERMISSION,KILL_SHOT_SECONDS} from '../../src/rounds.js'
import {qaEnv} from '../../scripts/qa-env.mjs'

// A local Match has a tick() method, unlike a network frame's numeric tick.
// Use the actual game loop's sync, renderer and HUD, including the solo clock.
function hooks(){
  window.checkHits=()=>{
    cancelAnimationFrame(frame)
    const m=sim
    const bots=m.players.map(p=>p.bot)
    m.inputs={}
    m.events=[]
    for(const p of m.players){
      Object.assign(p,{life:p.life+1,hp:100,armor:0,shield:0,x:8.4,y:0,z:6.5,bot:false,grounded:true,
        yaw:0,pitch:0,blind:0,recoilX:0,recoilY:0,held:false,vy:0,aim:false,moving:0,fall:null,spawnIn:0})
    }
    for(const [i,x,z] of [[5,8.4,-5],[6,16,6.5],[7,3,6.5],[8,8.4,11.5],[9,13,1.9]]){
      Object.assign(m.players[i],{x,z,yaw:Math.atan2(x-me.x,z-me.z)})
    }
    for(const friend of m.players.slice(1,5))Object.assign(friend,{x:-12+friend.id,z:20})
    resetHud()
    view.reset()
    sync()
    const hit=(id,amount)=>m.applyHits(m.players[id],'ak',new Map([[me,{core:amount}]]))
    const draw=dt=>{
      const v=view.draw(m,me,dt,yaw,pitch)
      hud(m,me,dt,false,10,navigator.maxTouchPoints>0,v)
      const layer=$('damage')
      const arcs=Array.from(layer.querySelectorAll('.incoming:not([hidden])'),node=>{
        const a=node.querySelector('.halo'),edge=node.querySelector('.edge').getBoundingClientRect()
        const x=(edge.x+edge.width/2-innerWidth/2)/(innerWidth/2)
        const y=(edge.y+edge.height/2-innerHeight/2)/(innerHeight/2)
        const angle=Math.round(parseFloat(node.style.getPropertyValue('--a'))*180/Math.PI+360)%360
        const alpha=Number(getComputedStyle(layer).opacity)*Number(getComputedStyle(node).opacity)
        if(!(alpha>0)||Math.abs(Math.max(Math.abs(x),Math.abs(y))-1)>.001)throw Error('Invisible or misplaced red light')
        const ctx=a.getContext('2d')
        for(const [x,y,filled] of [[192,41,true],[192,192,false],[192,343,false],[41,192,false],[343,192,false]]){
          if(!!ctx.getImageData(x,y,1,1).data[3]!==filled)throw Error('Arc is not directional')
        }
        return angle
      }).sort((a,b)=>a-b)
      return {arcs,critical:!layer.querySelector('strong').hidden,opacity:Number(layer.style.opacity)}
    }
    const samples=[draw(1/60)]
    for(const id of [5,6,7,8,9])hit(id,4)
    sync()
    samples.push(draw(.1))
    yaw=-Math.PI/2
    samples.push(draw(.3))
    hit(6,60);sync()
    draw(.32)
    samples.push(draw(.08))
    draw(.35)
    samples.push(draw(.1))
    hit(5,3);hit(6,50)
    sync()
    const life=me.life
    samples.push(draw(.016))
    const shot=[],layout=[]
    for(let i=1;i<=180;i++){
      m.tick();sync()
      if(i%15)continue
      draw(.25)
      if(i===120){
        for(const id of ['respawn','respawnShop']){
          if($(id).hidden)continue
          const box=$(id).getBoundingClientRect()
          layout.push({id,left:box.left,right:box.right,top:box.top,bottom:box.bottom})
        }
      }
      const cam=view.camera
      const pos=cam.position.clone().set(16,1.1,6.5).project(cam)
      shot.push([i,cam.position.x,pos.x,pos.y,view.killCamera?.killer.id??null])
    }
    const revived=me.life===life+1&&me.hp===100&&$('respawn').hidden&&
      view.camera.position.x===me.x&&view.camera.position.z===me.z&&!view.killCamera
    // The last point can fall in the same tick as a death. The frozen
    // scene finishes before the full three-minute equipment clock starts.
    Object.assign(me,{x:8.4,y:0,z:6.5,hp:1,armor:0,shield:0})
    yaw=0
    draw(1/60)
    m.score[0]=1
    hit(6,80)
    m.tick()
    // The shot fixture disabled AI above. Restore the actual one-human
    // roster before the intermission panel counts confirmations.
    m.players.forEach((p,i)=>p.bot=bots[i])
    sync()
    const closing=[view.closingShot?.shot.killer.id,$('roundBreak').hidden,m.intermission,m.breakIntro]
    for(let n=1;n<=300;n++){
      m.tick()
      sync()
      if(n===90&&view.closingShot){
        view.drawClosingShot(KILL_SHOT_SECONDS-m.breakIntro)
        const center=view.camera.position.clone().set(16,1.1,6.5).project(view.camera)
        closing.push(Math.hypot(center.x,center.y))
      }
      if(n===110)closing.push(!view.closingShot,!$('roundBreak').hidden,$('roundSeconds').textContent)
    }
    closing.push(m.round,$('roundBreak').hidden)
    $('roundReady').click()
    m.tick();sync()
    closing.push(m.round,m.intermission,$('roundBreak').hidden)
    return {samples,shot,revived,closing,layout}
  }
}
await mkdir('.qa',{recursive:true})
const html=await readFile('index.html','utf8'),game=await readFile('src/game.js','utf8')
const bundle=await build({stdin:{contents:game+'\n;('+hooks.toString()+')()',resolveDir:resolve('src')},
  bundle:true,write:false,target:'es2020',format:'iife',minify:true,loader:{'.webp':'dataurl'}})
const body=html.slice(0,html.indexOf('<script>'))+'<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
const browser=await chromium.launch({channel:'chrome',env:qaEnv(),headless:true,args:['--enable-unsafe-swiftshader']})
try{
 for(const [width,height] of [[740,360],[1280,720],[420,800]]){
   const errors=[]
   const page=await browser.newPage({viewport:{width,height},hasTouch:width<1000})
   page.on('pageerror',e=>errors.push(e.message))
   await page.route('http://127.0.0.1/',r=>r.fulfill({body,contentType:'text/html;charset=utf-8'}))
   await page.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({quality:0,music:false,muted:true,matchMode:0,roundCount:2})))
   await page.goto('http://127.0.0.1/')
   await page.click('#start')
   await page.waitForSelector('#game:visible')
   const r=await page.evaluate(()=>window.checkHits())
   assert.equal(r.layout.length,width<1000?2:1)
   for(const rect of r.layout)assert.ok(rect.top>height*.62&&rect.bottom<=height&&rect.left>=0&&rect.right<=width,JSON.stringify(rect))
   if(r.layout.length===2){
     const [label,button]=r.layout
     assert.ok(label.right<=button.left||label.bottom<=button.top,'death notice covers the touch button')
   }
   assert.deepEqual(r.samples.map(s=>s.arcs),[[],[0,45,90,180,270],[0,90,180,270,315],[0],[],[]])
   assert.ok(r.samples[4].critical&&r.samples[4].opacity>0)
   assert.equal(r.samples[5].opacity,0)
   const before=r.shot.slice(0,-1)
   assert.ok(before.every(([tick,x,u,v,id])=>id===6&&(tick<45||Math.hypot(u,v)<.00001)))
   assert.ok(before[0][1]>8.4&&before[1][1]>before[0][1]&&before[4][1]>12)
   assert.ok(r.revived)
   assert.deepEqual(r.closing.slice(0,4),[6,true,INTERMISSION,KILL_SHOT_SECONDS])
   assert.ok(r.closing[4]<1e-6)
   assert.deepEqual(r.closing.slice(5),[true,true,'03:00',1,false,2,0,true])
   assert.deepEqual(errors,[])
   console.log('PASS solo',width,height,'five arcs, camera-relative turn, decay, low HP, fatal hit, tracking, respawn, round-ending kill')
   await page.close()
 }
}finally{await browser.close()}
