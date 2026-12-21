import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {maps} from '../../src/maps.js'

const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
try {
  const p=await browser.newPage({viewport:{width:1366,height:768}})
  p.setDefaultTimeout(12000)
  const errors=[]
  p.on('pageerror',e=>{errors.push(e);console.error(e)})
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  const shot=name=>p.screenshot({path:'.qa/map-'+name+'.jpg',quality:92})
  const pick=id=>p.click('[data-action="map-'+id+'"]')
  await p.goto(pathToFileURL('index.html').href)
  assert.equal(await p.textContent('#mapName'),'白昼港')
  for(const [i,m] of [...maps.slice(1),maps[0]].entries()){
    await p.click('#chooseMap')
    assert.equal(await p.locator('.map-card').count(),15)
    await pick(m.id)
    await p.waitForFunction(()=>[...document.querySelectorAll('#mapArt,.map-card img')].every(img=>img.complete&&img.naturalWidth>400))
    assert.equal(await p.textContent('#mapTitle'),m.name)
    if(m.floors){
      assert.equal(await p.locator('#mapFloors button').count(),m.floors.length)
      const floors=new Set()
      for(const [n,name] of m.floors.entries()){
        await p.click('[data-action=floor-'+n+']')
        assert.ok((await p.textContent('#mapCaption')).includes(name))
        floors.add(await p.locator('#mapChart').evaluate(c=>c.toDataURL()))
      }
      assert.equal(floors.size,m.floors.length)
      await p.click('[data-action=floor-0]')
    }
    await shot('choice-'+m.id)
    await p.click('[data-action=choose]')
    if(i===0)await p.reload()
    assert.equal(await p.textContent('#mapName'),m.name)
    await p.click('#start')
    await p.waitForSelector('#game:visible')
    await p.waitForFunction(text=>document.getElementById('location').textContent.includes(text),m.name)
    assert.equal(await p.getAttribute('#game','data-map'),m.id)
    await p.waitForTimeout(260)
    await shot('spawn-'+m.id)
    if(['harbor','canyon','glacier','neon'].includes(m.id)){
      await p.keyboard.down('w')
      if(m.id==='neon'){
        await p.waitForFunction(()=>document.getElementById('routeHint').textContent.includes('攀爬中'))
        await p.waitForTimeout(380)
        await p.keyboard.up('w')
        await shot('climbing')
        await p.keyboard.down('w')
      }
      const expected=m.id==='canyon'||m.id==='harbor'?'地下通道':'高处平台'
      await p.waitForFunction(text=>document.getElementById('routeHint').textContent===text,expected)
      if(m.id==='canyon')await p.waitForTimeout(1200)
      await p.keyboard.up('w')
      await p.waitForTimeout(130)
      assert.ok(await p.isVisible('#routeHint'))
      await shot('travel-'+m.id)
    }
    await p.keyboard.press('p')
    await p.click('[data-action=home]')
    console.log(m.id,'matched HUD, loaded real scene, returned to lobby')
  }
  await p.setViewportSize({width:390,height:844})
  await p.click('#chooseMap')
  await pick('garden')
  await shot('mobile')
  assert.equal(await p.evaluate(()=>document.querySelector('article').scrollWidth<=document.querySelector('article').clientWidth),true)
  await pick('foundry')
  for(const [width,height] of [[390,844],[320,568],[844,390],[658,320],[568,320],[1024,650],[1366,768]]){
    await p.setViewportSize({width,height})
    const fit=await p.evaluate(()=>{
      const el=document.querySelector('#overlay .panel')
      const labels=[...document.querySelectorAll('.map-card span')]
      return {overflow:Math.max(0,el.scrollHeight-el.clientHeight,el.scrollWidth-el.clientWidth),
        clipped:labels.filter(n=>n.scrollWidth>n.clientWidth).map(n=>n.textContent)}
    })
    assert.deepEqual(fit,{overflow:0,clipped:[]},width+'×'+height)
  }
  await p.click('button[data-action=close]')
  assert.equal(await p.textContent('#mapName'),'白昼港')
  assert.deepEqual(errors,[])
}finally{await browser.close()}
