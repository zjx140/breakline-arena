import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {weapons} from '../src/gear.js'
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
