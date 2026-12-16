import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor,spreadFor} from '../src/match.js'
import {weapons,validateGear,current,modsOf,cleanMods} from '../src/gear.js'

const guns=Object.values(weapons).filter(w=>!['blade','orb'].includes(w.kind))
function setup(id,mods=[]){
  const m=new Match()
  const pistol=weapons[id].kind==='pistol'
  const p=m.join({[pistol?'secondary':'primary']:id,mods:{[id]:mods}})
  p.slot=Number(pistol)
  // Use the opaque central tower for repeatable shot endpoints.
  m.players=[p]
  const tick=(n,fields={})=>{
    const i=inputFor(p,fields)
    for(let k=0;k<n;k++)m.step(p,i,STEP)
  }
  const shots=()=>m.events.filter(e=>e.type==='shot')
  return {m,p,tick,shots}
}
function close(actual,want){
  assert.ok(Math.abs(actual-want)<1e-8,actual+' expected '+want)
}
test('all 34 guns support their assigned click or hold behavior, including overrides',()=>{
  assert.equal(guns.length,34)
  const overrides=['xm','cz','scar','g3','glock','five','tec','dual']
  assert.equal(guns.filter(w=>w.kind==='pistol'&&w.mode==='auto').length,5)
  for(const w of guns){
    const {p,tick,shots}=setup(w.id)
    const auto=['rifle','smg','heavy'].includes(w.kind)||overrides.includes(w.id)
    assert.equal(w.mode,auto?'auto':'single',w.id)
    tick(Math.ceil((w.delay*2+.13)/STEP),{fire:true})
    assert.equal(p.single,!auto,w.id)
    assert.ok(auto?shots().length>=2:shots().length===1,w.id)
    tick(95)
    const n=shots().length
    tick(110,{fire:true,single:true})
    assert.equal(shots().length,n+1,w.id)
    tick(1)
    tick(1,{fire:true,single:true})
    assert.equal(shots().length,n+2,w.id)
  }
})
test('single mode consumes one press even across frame batching, cooldown and reload',()=>{
  const {tick,p,shots}=setup('usp')
  // Mouse released before a packet is consumed.
  tick(40,{press:1,fire:false})
  assert.equal(shots().length,1)
  tick(1,{press:2,fire:true})
  tick(30,{press:3,fire:true})
  assert.equal(shots().length,2)
  tick(1,{press:3,reload:true})
  tick(150,{press:4,fire:true})
  assert.equal(p.ammo[1],12)
  assert.equal(shots().length,2)
  tick(1,{press:5,fire:true})
  assert.equal(shots().length,3)
})
test('six class impulses have distinct lift, drift and recovery; offsets recover or clear on swap',()=>{
  const signatures=[]
  for(const id of ['ak','mp9','negev','awp','nova','usp']){
    const {p,tick}=setup(id)
    tick(1,{fire:true})
    const y=p.recoilY, x=p.recoilX
    assert.ok(y>0&&x!==0)
    tick(6)
    assert.ok(p.recoilY<y&&Math.abs(p.recoilX)<Math.abs(x))
    signatures.push([y,x,p.recoilY/y])
    tick(180)
    assert.equal(p.recoilY,0)
    assert.equal(p.recoilX,0)
    tick(1,{fire:true})
    tick(1,{slot:2})
    assert.equal(p.recoilY,0)
    assert.equal(p.recoilX,0)
  }
  for(const n of [0,1,2])assert.equal(new Set(signatures.map(a=>a[n])).size,6)
})
test('recoil affects follow-up ray endpoints and does not shift the first ray',t=>{
  const real=Math.random
  Math.random=()=>0
  t.after(()=>Math.random=real)
  const normal=setup('ak'), stable=setup('ak',['steady'])
  for(const {tick} of [normal,stable])tick(7,{fire:true})
  const [first,next]=normal.shots(), [same,improved]=stable.shots()
  assert.deepEqual(first.end,same.end)
  close(first.end[1],1.58)
  assert.ok(next.end[1]>improved.end[1]&&improved.end[1]>first.end[1])
  assert.ok(Math.abs(next.end[0])>Math.abs(improved.end[0]))
})
test('each of the eight module combinations affects only the requested properties on every gun',()=>{
  for(const w of guns)for(let bits=0;bits<8;bits++){
    const mods=['focus','steady','quiet'].filter((_,i)=>bits&(1<<i))
    const {p,tick,shots}=setup(w.id,mods)
    const ref=setup(w.id)
    close(spreadFor(p),spreadFor(ref.p))
    for(const fn of [tick,ref.tick])fn(1,{aim:true,fire:true})
    assert.equal(current(p).id,w.id)
    assert.deepEqual(modsOf(p),mods)
    close(spreadFor(p),spreadFor(ref.p)*(bits&1?.65:1))
    close(p.recoilX,ref.p.recoilX*(bits&2?.6:1))
    close(p.recoilY,ref.p.recoilY*(bits&2?.6:1))
    const shot=shots()[0]
    assert.equal(shot.quiet,!!(bits&4))
    close(shot.kick,ref.shots()[0].kick*(bits&2?.6:1))
    assert.deepEqual(p.ammo,ref.p.ammo)
  }
})
test('focus changes aimed endpoints for each class without affecting unaimed spread',t=>{
  const real=Math.random
  Math.random=()=>.5
  t.after(()=>Math.random=real)
  for(const id of ['ak','mp9','negev','awp','nova','usp'])for(const aim of [false,true]){
    const capture=mods=>{
      const {tick,shots}=setup(id,mods)
      tick(1,{aim,fire:true})
      const [x,y,z]=shots()[0].end
      return Math.atan2(y-1.58,Math.hypot(x,21-z))
    }
    const base=capture([])
    assert.notEqual(base,0)
    close(capture(['focus']),base*(aim?.65:1))
  }
})
test('module drafts are validated, applied on respawn and removable without stale state',()=>{
  const {m,p,tick}=setup('ak',['quiet'])
  const mods=cleanMods({ak:['focus','unknown','focus'],usp:['steady'],m4:['quiet'],orb:['quiet'],blade:['focus'],bad:true})
  assert.deepEqual(mods,{ak:['focus'],usp:['steady'],m4:['quiet']})
  p.next=validateGear({primary:'m4',secondary:'usp',mods})
  assert.deepEqual(p.next.mods,{m4:['quiet'],usp:['steady']})
  assert.equal(current(p).id,'ak')
  tick(2,{fire:true})
  const respawn=()=>{p.hp=0;p.spawnIn=STEP;m.tick()}
  respawn()
  assert.equal(current(p).id,'m4')
  assert.deepEqual(modsOf(p),['quiet'])
  assert.equal(p.recoilY,0)
  assert.equal(p.press,0)
  tick(15,{slot:1})
  assert.deepEqual(modsOf(p),['steady'])
  p.next=validateGear({primary:'m4',secondary:'usp',mods:{}})
  respawn()
  assert.deepEqual(modsOf(p),[])
  tick(15,{slot:1})
  assert.deepEqual(modsOf(p),[])
})
