import test from 'node:test'
import assert from 'node:assert/strict'
import {MouseLook} from '../src/look-input.js'

function fixture(){
  const applied=[]
  const mouse=new MouseLook((x,y)=>applied.push([x,y]))
  return {mouse,applied}
}

test('ordinary mouse samples are immediate; single horizontal, vertical and diagonal warps are ignored',()=>{
  const {mouse,applied}=fixture()
  for(const [x,y] of [[1024,0],[0,-540],[-640,360],[160,280],[0,NaN],[Infinity,0]]){
    mouse.reset()
    applied.length=0
    mouse.sample(4,1,1)
    assert.deepEqual(applied,[[4,1]])
    mouse.sample(x,y,4)
    assert.deepEqual(applied,[[4,1]])
    mouse.sample(7,-2,9)
    assert.deepEqual(applied,[[4,1],[7,-2]])
  }
})

test('sustained quick turns retain their full displacement without replaying stale input',()=>{
  const {mouse,applied}=fixture()
  mouse.sample(225,5,3)
  assert.deepEqual(applied,[])
  mouse.sample(200,10,10)
  mouse.sample(154,4,19)
  mouse.sample(2,1,25)
  assert.deepEqual(applied,[[225,5],[200,10],[154,4],[2,1]])
  mouse.sample(0,600,37)
  mouse.sample(0,580,500)
  mouse.reset()
  mouse.sample(0,590,505)
  mouse.sample(12,0,512)
  assert.deepEqual(applied.slice(4),[[12,0]])
})

test('coalesced mouse packets keep real samples exactly once and suppress isolated jumps within them',()=>{
  const {mouse,applied}=fixture()
  const send=(xs,time)=>{
    const samples=xs.map((x,i)=>({movementX:x,movementY:0,timeStamp:time-xs.length+i}))
    mouse.collect({pointerType:'mouse',timeStamp:time,getCoalescedEvents:()=>samples})
    mouse.lockedMove({movementX:xs.reduce((a,b)=>a+b,0),movementY:0,timeStamp:time})
  }
  send([22,31,65,62,44,40],30)
  send([4,6,-840,5],39)
  assert.deepEqual(applied.map(([x])=>x),[22,31,65,62,44,40,4,6,5])
  mouse.collect({pointerType:'touch',timeStamp:42})
  mouse.lockedMove({movementX:6,movementY:0,timeStamp:42})
  assert.deepEqual(applied.at(-1),[6,0])
})

test('unlocked dragging tracks only a press on the play surface and stops after release',()=>{
  const {mouse,applied}=fixture()
  const move=(x,y,buttons=1)=>mouse.dragMove({clientX:x,clientY:y,timeStamp:5,buttons,movementX:900,movementY:-600})
  move(400,500)
  mouse.beginDrag({clientX:425,clientY:300})
  move(432,297)
  move(460,235,0)
  move(490,261)
  mouse.beginDrag({clientX:95,clientY:112})
  move(101,113,2)
  mouse.reset()
  move(450,120)
  assert.deepEqual(applied,[[7,-3],[6,1]])
})

test('consecutive screen jumps and repeating discontinuities never validate each other',()=>{
  for(const gap of [0,1,4,8,16,33])for(const [x,y] of [
    [960,-540],[639,361],[-512,0],[0,-320],[32767,32767],[240,0],[0,160],[-96,0],[64,1]
  ]){
    const {mouse,applied}=fixture()
    mouse.sample(4,-1,0)
    for(let n=1;n<=32;n++)mouse.sample(x+(n%2),y,n*gap)
    mouse.sample(3,-2,33*gap)
    assert.deepEqual(applied,[[4,-1],[3,-2]],JSON.stringify([gap,x,y]))
  }
})

test('a succession of growing discontinuities cannot bypass the limit or replay after a reset',()=>{
  const {mouse,applied}=fixture()
  mouse.sample(5,1,1)
  for(const [time,x] of [210,550,1380,3400].entries())mouse.sample(x,0,time+2)
  mouse.sample(4,2,9)
  mouse.sample(240,0,10)
  mouse.reset(11)
  mouse.sample(218,1,10.5)
  mouse.sample(3,-4,12)
  mouse.sample(35,49,11)
  assert.deepEqual(applied,[[5,1],[4,2],[3,-4]])
})

test('coalesced rapid turns use their small reports, including valid movement around multiple warps',()=>{
  const {mouse,applied}=fixture()
  const xs=[5,960,960,-800,-802,6,...Array(36).fill(15)]
  const samples=xs.map((movementX,timeStamp)=>({movementX,movementY:0,timeStamp}))
  mouse.collect({pointerType:'mouse',timeStamp:50,getCoalescedEvents:()=>samples})
  mouse.lockedMove({movementX:xs.reduce((a,b)=>a+b,0),movementY:0,timeStamp:50})
  assert.deepEqual(applied.map(([x])=>x),[5,6,...Array(36).fill(15)])
})

test('ordinary tracking and a controlled 180 degree sweep retain their displacement at 125 to 8000 Hz',()=>{
  for(const hz of [125,250,500,1000,2000,4000,8000]){
    const {mouse,applied}=fixture()
    const n=hz*.2
    for(let i=0;i<n;i++){
      const x=Math.round(750*(1-Math.cos(Math.PI*(i+1)/n)))-Math.round(750*(1-Math.cos(Math.PI*i/n)))
      mouse.sample(x,0,1000*i/hz)
    }
    assert.equal(applied.reduce((n,[x])=>n+x,0),1500,'polling rate '+hz)
  }
})

test('excessive accumulated input stops immediately and cannot delay a fine correction',()=>{
  const {mouse,applied}=fixture()
  for(let i=0;i<500;i++)mouse.sample(48+i%3,1,i*.1)
  assert.ok(applied.reduce((n,[x])=>n+x,0)<820)
  const end=applied.length
  mouse.sample(-3,1,51)
  mouse.sample(2,4,52)
  assert.deepEqual(applied.slice(end),[[-3,1],[2,4]])
})

test('dragging ignores coordinate jumps and stale events, then uses the new origin immediately',()=>{
  const {mouse,applied}=fixture()
  const move=(clientX,clientY,timeStamp)=>mouse.dragMove({clientX,clientY,timeStamp,buttons:1})
  mouse.beginDrag({clientX:180,clientY:200,timeStamp:10})
  move(190,196,11)
  move(2000,1500,12)
  move(3800,2850,13)
  move(180,200,10)
  move(3804,2853,14)
  assert.deepEqual(applied,[[10,-4],[4,3]])
})

test('a verified fast packet can exceed a single report, but a compressed burst cannot move the camera',()=>{
  const {mouse,applied}=fixture()
  const deliver=(count,step,start)=>{
    const samples=Array.from({length:count},(_,n)=>({movementX:15,movementY:0,timeStamp:start+step*n}))
    const timeStamp=samples.at(-1).timeStamp
    mouse.collect({pointerType:'mouse',timeStamp,getCoalescedEvents:()=>samples})
    mouse.lockedMove({timeStamp:timeStamp+.1,movementX:15*count,movementY:0})
  }
  deliver(100,1,10)
  assert.equal(applied.length,100)
  deliver(100,.02,130)
  assert.equal(applied.length,100)
  mouse.sample(3,1,133)
  assert.deepEqual(applied.at(-1),[3,1])
})

test('a lock boundary invalidates old input even when bundled with fresh motion',()=>{
  const {mouse,applied}=fixture()
  mouse.sample(210,0,5)
  mouse.reset(25)
  const samples=[{movementX:200,movementY:0,timeStamp:10},{movementX:5,movementY:-2,timeStamp:27}]
  mouse.collect({timeStamp:27,pointerType:'mouse',getCoalescedEvents:()=>samples})
  mouse.lockedMove({movementX:205,movementY:-2,timeStamp:27})
  mouse.lockedMove({movementX:32,movementY:0,timeStamp:22})
  assert.deepEqual(applied,[[5,-2]])
})
