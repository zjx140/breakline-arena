import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const server=spawn(process.execPath,['tests/signal-host.mjs'],{env:{...process.env,PORT:55173},windowsHide:true})
server.stderr.pipe(process.stderr)
await once(server.stdout,'data')
const b=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const errors=[]
async function join(name,quiet=false) {
 const p=await b.newPage({viewport:{width:1080,height:630}})
 p.setDefaultTimeout(12000)
 p.on('pageerror',e=>{errors.push(e); console.log(e)})
 await p.addInitScript(()=>{
   window.quietShots=0
   const start=AudioBufferSourceNode.prototype.start
   AudioBufferSourceNode.prototype.start=function(...args){
     if(Math.abs(this.buffer.duration-.1188)<.0001)window.quietShots++
     return start.apply(this,args)
   }
 })
 await p.goto('http://127.0.0.1:55173/')
 await p.click('[data-page=armor]')
 await p.click(quiet?'[data-action=tier1]':'[data-action=tier5]')
 await p.click('#suitSave')
 if(quiet){
   await p.click('#equipped')
   await p.click('[data-action=quiet]')
   await p.click('[data-action=drift]')
   await p.click('[data-action=equip]')
 }
 await p.click('#profile')
 await p.fill('#name',name)
 await p.keyboard.press('Enter')
 await p.click('#mode')
 await p.click('[data-action=m1]')
 await p.fill('#room','HARBOR')
 if(!quiet){
   await p.click('[data-action=maps]')
   await p.click('[data-action=map-canyon]')
   await p.click('[data-action=choose]')
   assert.equal(await p.inputValue('#room'),'HARBOR')
 }
 await p.click('[data-action=confirm]')
 assert.equal(await p.textContent('#mapName'),quiet?'白昼港':'赤岩峡谷')
 await p.click('#start')
 await p.waitForSelector('#waitingRoom:visible')
 return p
}
async function verify(p,quiet=false){
 await p.waitForSelector('#game:visible')
 await p.waitForTimeout(650)
 assert.equal(await p.getAttribute('#game','data-map'),'canyon')
 assert.match(await p.textContent('#location'),/赤岩峡谷/)
 assert.equal(await p.textContent('#armorName'),quiet?'超轻甲':'堡垒甲')
 assert.equal(await p.textContent('#armor'),quiet?'20':'80')
 console.log(await p.textContent('#nickname'),await p.textContent('#location'),await p.textContent('#time'))
}
try{
 const a=await join('曙光')
 const p=await join('日落',true)
 await a.click('#startRoom')
 await Promise.all([verify(a),verify(p,true)])
 assert.equal(await a.textContent('#itemDamage'),'伤害 36')
 assert.equal(await p.textContent('#modList'),'消音 · 流光')
 assert.equal(await p.textContent('#itemDamage'),'伤害 32')
 await p.keyboard.down('Tab')
 await p.waitForSelector('#scores:visible')
 const board=await p.textContent('#board')
 console.log(board)
 assert.ok(board.includes('曙光')&&board.includes('日落'))
 assert.equal((board.match(/AI/g)||[]).length,8)
 await p.keyboard.up('Tab')
 await p.keyboard.press('g')
 await p.waitForFunction(()=>document.querySelector('#weapon').textContent==='USP-S'&&document.querySelector('#lootName').textContent==='拾取 AK-47')
 assert.match(await p.textContent('#lootDetail'),/1 配件.*流光/)
 await p.keyboard.press('e')
 await p.waitForFunction(()=>document.querySelector('#weapon').textContent==='AK-47'&&document.querySelector('#modList').textContent==='消音 · 流光')
 console.log('LAN drop and reclaim preserved the loadout')
 await p.keyboard.down('w')
 await p.mouse.down()
 await p.waitForTimeout(1100)
 await p.keyboard.up('w')
 await p.mouse.up()
 console.log('AMMO',await p.textContent('#ammo'))
 assert.ok(Number(await p.textContent('#ammo'))<30)
 await Promise.all([a,p].map(page=>page.waitForFunction(()=>window.quietShots>=2)))
 console.log('Both clients played the quiet effect')
 await p.waitForTimeout(2200)
 await p.screenshot({path:'.qa/network.jpg',quality:90})
 const left=Date.now()
 await a.close()
 await p.waitForFunction(()=>document.getElementById('game').dataset.referee==='5')
 await p.keyboard.down('Tab')
 await p.waitForSelector('#scores:visible')
 await p.waitForSelector('#board .stand-in')
 assert.equal(((await p.textContent('#board')).match(/AI/g)||[]).length,9)
 console.log('Referee transfer and AI takeover in',Date.now()-left,'ms')
 assert.equal(errors.length,0)
 console.log('online ok')
}finally{
 server.kill()
 await b.close()
}
