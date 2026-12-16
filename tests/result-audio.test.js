import test from 'node:test'
import assert from 'node:assert/strict'
import {renderResult} from '../src/result-audio.js'

const context={
  createBuffer(channels,length,sampleRate){
    const data=Array.from({length:channels},()=>new Float32Array(length))
    return {numberOfChannels:channels,length,sampleRate,getChannelData:i=>data[i]}
  }
}

test('each non-looping result has a distinct, finite stereo transient with a clean tail',()=>{
  const lengths=new Set()
  for(const kind of ['win','loss','draw']){
    const clip=renderResult(context,kind)
    assert.equal(clip.numberOfChannels,2)
    const left=clip.getChannelData(0),right=clip.getChannelData(1)
    assert.ok(clip.length/clip.sampleRate<2)
    lengths.add(clip.length)
    let peak=0,side=0,energy=0
    for(let i=0;i<clip.length;i++){
      peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]))
      energy+=left[i]**2+right[i]**2
      side+=(left[i]-right[i])**2
    }
    assert.ok(peak>.25&&peak<.7)
    assert.ok(side>0&&side<energy)
    for(const channel of [left,right]){
      assert.ok(Math.abs(channel[0])<1e-6)
      assert.ok(Math.abs(channel.at(-1))<1e-6)
      const late=channel.slice(-Math.floor(clip.sampleRate*.04))
      assert.ok(Math.max(...late.map(Math.abs))<.02)
    }
  }
  assert.equal(lengths.size,3)
})
