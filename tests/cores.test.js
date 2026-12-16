import test from 'node:test'
import assert from 'node:assert/strict'
import {weapons,modsOf,cleanMods,validateGear,damageOf,damageText,coreOf} from '../src/gear.js'
import {Match,inputFor,move,STEP} from '../src/match.js'
import {TEAM_POINTS} from '../src/rules.js'

const guns=Object.values(weapons).filter(w=>w.mode)
function fixture(w,mods){
  const m=new Match()
  const slot=Number(w.kind==='pistol')
  const p=m.join({[slot?'secondary':'primary']:w.id,mods:{[w.id]:mods}})
  const q=m.join({})
  m.players=[p,q]
  Object.assign(p,{x:0,z:9,slot,shield:0,pitch:Math.atan2(.96-1.58,4)})
  Object.assign(q,{x:0,z:5,shield:0,armor:0,hp:1000})
  return {m,p,q}
}

test('all 34 items × 3 cores × 8 utility combinations use the displayed value in a match',t=>{
  t.mock.method(Math,'random',()=>0)
  assert.equal(guns.length,34)
  for(const w of guns){
    const base=w.damage
    assert.ok(damageOf(w,['flare'])>base)
    assert.ok(damageOf(w,['drift'])>0&&damageOf(w,['drift'])<base)
    for(const key of ['standard','flare','drift']){
      const unit=damageOf(w,[key])
      assert.ok(Number.isInteger(unit))
      for(let mask=0;mask<8;mask++){
        const mods=['focus','steady','quiet'].filter((_,i)=>mask&(1<<i))
        if(key!=='standard')mods.push(key)
        const {m,p,q}=fixture(w,mods)
        assert.deepEqual(modsOf(p),mods)
        assert.equal(damageText(w,mods),unit+(w.pellets>1?'×'+w.pellets:''))
        const prev=p.z
        move(p,inputFor(p,{z:1}),STEP,m.level)
        const distance=p.z-prev
        const plain=fixture(w,[]).p
        move(plain,inputFor(plain,{z:1}),STEP,m.level)
        const mobility={standard:1,flare:.92,drift:1.08}[key]
        assert.ok(Math.abs(distance-(plain.z-prev)*mobility)<1e-7)
        p.z=prev
        m.step(p,inputFor(p,{fire:true}),STEP)
        const [shot,hit]=m.events
        const total=unit*w.pellets
        assert.equal(shot.unitDamage,unit)
        assert.equal(hit.part,'core')
        assert.equal(hit.amount,total)
        assert.equal(p.damage,total)
        assert.equal(q.hp,1000-total)
        assert.equal(m.score[1],TEAM_POINTS-total)
        assert.equal(w.damage,base)
      }
    }
  }
})
test('a core applies before region, armor and overkill calculations',t=>{
  t.mock.method(Math,'random',()=>0)
  for(const [key,unit] of [['standard',36],['flare',40],['drift',32]]){
    const {p,q,m}=fixture(weapons.ak,[key])
    p.pitch=Math.atan2(1.3-1.58,4)
    q.hp=100;q.armor=50
    m.shoot(p,weapons.ak)
    const raw=Math.round(unit*1.15)
    assert.equal(q.armor,50-Math.floor(raw/2))
    assert.equal(q.hp,100-Math.ceil(raw/2))
    q.hp=1
    m.shoot(p,weapons.ak)
    assert.equal(m.events.at(-1).amount,1)
    assert.equal(m.score[1],TEAM_POINTS-1-Math.ceil(raw/2))
  }
})
test('cores cannot stack or affect fixed items, and replacing or clearing a kit waits for respawn',()=>{
  assert.deepEqual(cleanMods({ak:['steady','drift','flare'],usp:['drift','drift'],blade:['flare'],orb:['drift']}),{ak:['steady'],usp:['drift']})
  assert.equal(damageText(weapons.blade,['flare']),'65')
  assert.equal(damageText(weapons.orb,['drift']),'最高 70')
  const m=new Match()
  const p=m.join({mods:{ak:['focus','flare'],usp:['drift']},damage:1000})
  assert.equal(p.damage,0)
  p.next=validateGear({mods:{ak:['drift'],usp:['flare']}})
  assert.equal(coreOf(modsOf(p)),'flare')
  const respawn=()=>{p.hp=0;p.spawnIn=STEP;m.tick()}
  respawn()
  assert.equal(coreOf(modsOf(p)),'drift')
  assert.equal(coreOf(modsOf(p,weapons.usp)),'flare')
  p.next=validateGear({})
  respawn()
  assert.equal(coreOf(modsOf(p)),'standard')
  assert.deepEqual(modsOf(p,weapons.usp),[])
})
