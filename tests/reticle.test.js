import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {PerspectiveCamera,Vector3} from 'three'
import {weapons,current} from '../src/gear.js'
import {flashFrame} from '../src/utility-view.js'
import {flashAim,flashSway} from '../src/utility.js'
import {reticleGap,reticlePath} from '../src/reticle.js'

function setup(w,mods=[]){
  const game=new Match()
  const slot=+(w.kind==='pistol')
  const p=game.join({[slot?'secondary':'primary']:w.id,mods:{[w.id]:mods}})
  game.players=[p]
  p.slot=slot
  const tick=(n,input={})=>{
    const i=inputFor(p,input)
    for(let j=0;j<n;j++)game.step(p,i,STEP)
  }
  return {p,tick}
}

const guns=Object.values(weapons).filter(w=>w.mode)
test('the moving sight follows the actual shot through zoom, recoil, steep views and screen roll',()=>{
  const match=new Match(),p=match.join({})
  match.players=[p]
  Object.assign(p,{x:8.4,y:0,z:5,yaw:.64})
  for(const [width,height,fov] of [[1280,720,70],[1024,600,70/3.4],[390,844,84]]){
    const camera=new PerspectiveCamera(fov,width/height,.12,210)
    for(const pitch of [-1.48,-.31,0,.72,1.48])for(const blind of [2.8,2.4,1,.1,0]){
      Object.assign(p,{pitch,blind,recoilX:.008,recoilY:.015})
      camera.rotation.set(pitch+p.recoilY,p.yaw+p.recoilX,0,'YXZ')
      camera.position.set(p.x,p.y+1.58,p.z)
      camera.updateMatrixWorld()
      // Exclude random spread only, keeping the production ray and its hit record.
      match.shoot(p,{...current(p),spread:0})
      const end=match.events.at(-1).end
      const actual=new Vector3(...end).project(camera)
      for(const reduced of [false,true]){
        const {aimX=0,aimY=0,cos=1,sin=0}=flashFrame(p,reduced,camera,height)
        // Apply the same screen-to-texture lookup as the fragment shader.
        assert.ok(Math.abs(aimX*cos+aimY*sin-actual.x*width/2)<.001)
        assert.ok(Math.abs(aimX*sin-aimY*cos-actual.y*height/2)<.001)
      }
      assert.equal(p.yaw,.64)
      assert.equal(p.pitch,pitch)
    }
  }
  p.blind=3;p.hp=0
  assert.deepEqual(flashAim(p),{yaw:p.yaw,pitch:p.pitch})
})

test('flash sway changes which target is hit and leaves no drift when it ends',()=>{
  const match=new Match(),p=match.join({}),q=match.join({})
  match.players=[p,q]
  Object.assign(p,{x:8.4,y:0,z:5,yaw:0,pitch:0})
  function fire(blind,x){
    Object.assign(p,{blind,recoilX:0,recoilY:0})
    Object.assign(q,{x,y:0,z:-6,hp:100,armor:50,shield:0})
    match.shoot(p,{...current(p),spread:0})
    return q.hp
  }
  const hit=fire(0,p.x)
  assert.ok(hit<100)
  assert.equal(fire(2.8,p.x),100)
  assert.equal(fire(2.8,p.x+11*flashSway(2.8).right),hit)
  assert.equal(fire(0,p.x),hit)
})

test('all 34 reticles expand on confirmed fire and return to their exact resting geometry',()=>{
  assert.equal(guns.length,34)
  for(const w of guns){
    const {p,tick}=setup(w)
    const start=reticleGap(p)
    const path=reticlePath(w.kind,start)
    tick(1,{fire:true})
    let last=reticleGap(p)
    assert.ok(last>start,w.id)
    assert.notEqual(reticlePath(w.kind,last),path,w.id)
    for(let i=0;i<150;i++){
      tick(1)
      const gap=reticleGap(p)
      assert.ok(gap<=last,w.id+' should not expand without new shots')
      last=gap
    }
    assert.equal(last,start)
    assert.equal(reticlePath(w.kind,last),path)
  }
})
test('first-frame expansion tracks both recoil axes and distinguishes variants in one family',()=>{
  for(const w of guns){
    const {p,tick}=setup(w)
    const base=reticleGap(p)
    tick(1,{fire:true})
    const actual=reticleGap(p)-base
    const expected=Math.hypot(p.recoilX,p.recoilY)*320+3*p.heat
    assert.ok(Math.abs(expected-actual)<.051,w.id)
  }
  for(const ids of [['m4s','m4','ak'],['p90','mp7','ump'],['cz','usp','deagle','r8']]){
    const sizes=ids.map(id=>{
      const {p,tick}=setup(weapons[id])
      tick(1,{fire:true})
      return reticleGap(p)
    })
    assert.ok(sizes.every((v,i)=>!i||v>sizes[i-1]),ids.join(' '))
  }
})
test('aim and stability reduce bloom and the focus module only affects aimed display',()=>{
  for(const w of guns){
    function gap(mods,aim=false,scope=false){
      const {p,tick}=setup(w,mods)
      tick(1,{fire:true,aim})
      return reticleGap(p,w,scope)
    }
    assert.ok(gap(['steady'])<gap([]),w.id)
    assert.ok(gap([],true)<gap([]),w.id)
    assert.equal(gap(['focus']),gap([]),w.id)
    assert.ok(gap(['focus'],true)<gap([],true),w.id)
    if(w.kind==='sniper'){
      const {p,tick}=setup(w)
      tick(1,{aim:true})
      const scoped=reticleGap(p,w,true)
      assert.ok(gap([],true,true)>scoped)
      assert.ok(gap(['steady'],true,true)<gap([],true,true))
      assert.notEqual(reticlePath('sniper',scoped,true),reticlePath('sniper',scoped,false))
    }
  }
})
test('sustained fire expands more, empty trigger does not bloom, and changing slot clears recoil',()=>{
  for(const kind of ['rifle','smg','heavy']){
    const w=guns.find(g=>g.kind===kind)
    const {p,tick}=setup(w)
    const base=reticleGap(p)
    tick(1,{fire:true})
    const first=reticleGap(p)
    tick(30,{fire:true})
    assert.ok(reticleGap(p)>first,w.id)
    tick(1,{slot:1})
    const idle=setup(weapons.usp)
    assert.equal(reticleGap(p),reticleGap(idle.p))
    tick(1,{slot:0})
    p.ammo[0]=0
    tick(30,{fire:true})
    assert.equal(reticleGap(p),base)
  }
})
