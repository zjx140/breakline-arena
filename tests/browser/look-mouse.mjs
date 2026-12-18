import {fixturePage} from '../fixture-page.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {Match} from '../../src/match.js'
import {EventEmitter,once} from 'node:events'

// Read the actual view direction sent to the local room without exposing
// test hooks in production or letting AI, camera kick or death move the view.
const room=new Match(),me=room.join({})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
const errors=[]
try{
  const p=await browser.newPage({viewport:{width:1280,height:720}})
  p.setDefaultTimeout(8000)
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  await p.addInitScript(()=>{
    localStorage.setItem('breakline-v1',JSON.stringify({muted:true,music:false,quality:0}))
  })
  let peer,lastInput,serial=0
  const input=new EventEmitter()
  await p.route('http://127.0.0.1/',async r=>r.fulfill({body:await fixturePage(),contentType:'text/html; charset=utf-8'}))
  await p.routeWebSocket('ws://127.0.0.1/play',socket=>{
    peer=socket
    socket.onMessage(raw=>{
      const data=JSON.parse(raw)
      if(data.type==='input'){
        lastInput=data
        serial++
        input.emit('input')
      }
      if(data.type!=='join')return
      socket.send(JSON.stringify({type:'ready',id:me.id}))
      socket.send(JSON.stringify(room.snapshot()))
    })
  })
  await p.goto('http://127.0.0.1/')
  for(const selector of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(selector)
  await p.waitForSelector('#game:visible')
  const locked=()=>p.waitForFunction(()=>document.pointerLockElement===document.getElementById('world'))
  await locked()
  const read=()=>[lastInput.yaw,lastInput.pitch]
  const wait=async ()=>{
    const target=serial+2,signal=AbortSignal.timeout(8000)
    while(serial<target)await once(input,'input',{signal})
    return read()
  }
  const sendMoves=async moves=>{
    await p.evaluate(moves=>{
      const canvas=document.getElementById('world')
      for(const [movementX,movementY] of moves){
        canvas.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,movementX,movementY}))
      }
    },moves)
    return wait()
  }
  const compare=(a,b,dx,dy)=>{
    for(const [i,d] of [dx,dy].entries())assert.ok(Math.abs(a[i]-b[i]-.0021*d)<1e-6,
      JSON.stringify({before:a,after:b,expectedDelta:[dx,dy]}))
  }
  const base=await wait()
  const normal=await sendMoves([[7,-3],[3,1]])
  compare(base,normal,10,-2)
  const spike=await sendMoves([[4,-2],[960,-540],[3,1]])
  console.log('Desktop view before/after normal motion containing one isolated spike (degrees):',normal.map((n,i)=>(spike[i]-n)*180/Math.PI))
  compare(normal,spike,7,-1)
  const vertical=await sendMoves([[0,3],[0,900],[-5,1]])
  compare(spike,vertical,-5,4)
  const pair=await sendMoves([[4,1],[960,-540],[960,-540],[3,1]])
  compare(vertical,pair,7,2)
  const burst=await sendMoves(Array.from({length:32},()=>[640,0]))
  compare(pair,burst,0,0)
  const repeated=await sendMoves([[3,-1],...Array.from({length:32},()=>[180,-120]),[-4,1]])
  compare(burst,repeated,-1,0)
  await p.waitForTimeout(180)
  compare(repeated,await wait(),0,0)
  const fast=await sendMoves([[12,0],[48,0],[94,1],[150,1],[180,0],[119,0],[25,0]])
  compare(repeated,fast,628,2)
  // A regular same-life room update cannot replace the local camera angles.
  Object.assign(me,{yaw:2.1,pitch:.9})
  peer.send(JSON.stringify(room.snapshot()))
  compare(fast,await wait(),0,0)
  const stale=await p.evaluate(()=>performance.now())
  await p.keyboard.press('p')
  await p.waitForSelector('[data-action=resume]')
  await p.click('[data-action=resume]')
  await locked()
  await p.evaluate(stale=>{
    const e=new MouseEvent('mousemove',{bubbles:true,movementX:55,movementY:35})
    Object.defineProperty(e,'timeStamp',{value:stale})
    document.getElementById('world').dispatchEvent(e)
  },stale)
  const resumed=await sendMoves([[-640,360],[-6,3]])
  compare(fast,resumed,-6,3)
  // Real Chromium mouse events must not be doubled by compatible event streams.
  await p.evaluate(()=>{
    window.motion=[0,0]
    document.addEventListener('mousemove',e=>{
      if(e.isTrusted){window.motion[0]+=e.movementX;window.motion[1]+=e.movementY}
    })
  })
  const before=await read()
  await p.mouse.move(655,365,{steps:12})
  await p.mouse.move(735,389,{steps:12})
  const after=await wait()
  const motion=await p.evaluate(()=>window.motion)
  assert.ok(Math.abs(motion[0])>10)
  compare(before,after,...motion)
  assert.deepEqual(errors,[])
  console.log('Desktop lock, normal look, spike rejection, quick turns, same-life LAN and resume passed',motion)
}finally{await browser.close()}
