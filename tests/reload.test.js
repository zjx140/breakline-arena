import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {weapons} from '../src/gear.js'

const guns=Object.values(weapons).filter(w=>w.mode)

test('reload timing separates quick and slow classes with per-item variation',()=>{
  const quick=['pistol','smg','rifle'], slow=['shotgun','sniper','heavy']
  const times=classes=>guns.filter(w=>classes.includes(w.kind)).map(w=>w.load)
  assert.equal(guns.length,34)
  assert.ok(Math.max(...times(quick))<Math.min(...times(slow)))
  for(const kind of [...quick,...slow]){
    const values=times([kind])
    assert.ok(values.length>=2)
    assert.equal(new Set(values).size,values.length,kind)
  }
})

for(const manual of [true,false]){
  test((manual?'manual':'automatic')+' reload completes at the configured tick for all 34 items',()=>{
    for(const w of guns){
      const m=new Match()
      const slot=Number(w.kind==='pistol')
      const p=m.join({[slot?'secondary':'primary']:w.id})
      p.slot=slot
      const initial=manual?w.clip-1:0
      p.ammo[slot]=initial
      const frames=Math.round(w.load/STEP)
      m.step(p,inputFor(p,{reload:manual}),STEP)
      assert.equal(p.reload,w.load,w.id)
      const idle=inputFor(p)
      for(let frame=1;frame<frames;frame++){
        m.step(p,idle,STEP)
        assert.ok(p.reload>0,w.id)
        assert.equal(p.ammo[slot],initial,w.id)
        assert.equal(p.reserve[slot],w.reserve,w.id)
      }
      m.step(p,idle,STEP)
      assert.equal(p.reload,0,w.id)
      assert.equal(p.ammo[slot],w.clip,w.id)
      assert.equal(p.reserve[slot],w.reserve-(w.clip-initial),w.id)
    }
  })
}

test('limited reserves transfer once without restarting the timer',()=>{
  const m=new Match(), p=m.join({primary:'negev'})
  p.ammo[0]=0
  p.reserve[0]=2
  const i=inputFor(p,{reload:true})
  for(let n=0;n<Math.round(weapons.negev.load/STEP)+4;n++)m.step(p,i,STEP)
  assert.equal(p.ammo[0],2)
  assert.equal(p.reserve[0],0)
  assert.equal(p.reload,0)
  assert.equal(m.events.filter(e=>e.type==='load').length,1)
})
