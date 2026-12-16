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
