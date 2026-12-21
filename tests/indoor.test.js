import {test} from 'node:test'
import assert from 'node:assert/strict'
import {maps} from '../src/maps.js'
import {Match,STEP} from '../src/match.js'
import {FLOOR,liftPoint,liftAccess} from '../src/lifts.js'
import {navigation} from '../src/navigation.js'
import {pointOn} from '../src/ascents.js'
import {clearView,cover,overlaps} from '../src/terrain.js'
import {current} from '../src/gear.js'
import {reachable} from '../src/supplies.js'

const indoor=maps.filter(m=>m.floors)
for(const level of indoor){
  test(level.id+' · four utility charges and two independent resupply points on each floor',()=>{
    for(let roll=0;roll<6;roll++){
      const m=new Match(1,level.id,undefined,()=>roll/6)
      for(const n of level.floors.keys()){
        const y=n*FLOOR
        const supplies=m.stations.filter(s=>s.y===y)
        assert.equal(supplies.length,2)
        const charges=m.loot.filter(p=>p.y===y&&p.source==='limited')
        assert.deepEqual(charges.map(q=>q.weapon).sort(),['flash','flash','smoke','smoke'])
        for(const p of [...charges,...supplies]){
          assert.equal(reachable({...p,hp:100},p,m.level),true)
          assert.equal(reachable({...p,hp:100,y:y+(n?-FLOOR:FLOOR)},p,m.level),false)
        }
      }
    }
  })
  test(level.id+' · each landing connects to every other landing, and all storeys see AI traffic',t=>{
    let seed=321
    t.mock.method(Math,'random',()=>((seed=Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
    const m=new Match(1,level.id),nav=navigation(m.level)
    for(const [n,g] of nav.floors.entries()){
      const goals=level.shafts.map(s=>liftPoint(s,0,3.75))
      for(const a of level.ascents){
        if(a.floor===n)goals.push(pointOn(a,-1.08))
        if(a.floor===n-1)goals.push(pointOn(a,a.length+1.08))
      }
      for(const p of goals)assert.ok(g.clear(p)&&g.route(goals[0],p).length)
    }
    const seen=new Set(),walked=new Set(),crossed=new Set(),rode=new Set()
    for(const p of m.players)p.shield=90
    for(let i=0;i<60/STEP;i++){
      m.tick()
      for(const p of m.players){
        const n=Math.round(p.y/FLOOR)
        if(Math.abs(p.y-n*FLOOR)<.01)seen.add(p.id+'/'+n)
        if(p.team?p.z>0:p.z<0)crossed.add(p.id)
        const a=liftAccess(m.level,m.lifts,p)
        if(a?.inside&&a.car.phase==='moving')rode.add(p.team)
        for(const f of level.ascents)if(p.y>f.bottom+.19&&p.y<f.bottom+FLOOR-.19&&overlaps(f,p.x,p.z))walked.add(f.stairwell)
      }
    }
    assert.equal(crossed.size,10)
    assert.equal(seen.size,10*level.floors.length)
    assert.equal(walked.size,2)
    assert.equal(rode.size,2)
  })
}
for(const id of ['mall','library']){
  test(id+' · unobstructed centre from the ground to the roof, two-way live fire between all floor pairs',()=>{
    const m=new Match(1,id)
    const [a,,,,,b]=m.players
    m.players=m.players.map(p=>Object.assign(p,{shield:99}))
    const {w,d}=m.level.openings[1][0]
    for(let x=-w/2+.2;x<w/2;x+=.5)for(let z=-d/2+.2;z<d/2;z+=.5){
      assert.ok(clearView(x,.15,z,x,(m.level.floors.length-1)*FLOOR+3.65,z,m.level))
    }
    for(const i of m.level.floors.keys())for(const j of m.level.floors.keys()){
      if(i===j)continue
      const edge=d/2+.61
      for(const [p,y,z] of [[a,i*FLOOR,edge],[b,j*FLOOR,-edge]])
        Object.assign(p,{x:0,y,z,move:0,shield:0,heat:0,ammo:p.ammo,hp:100,armor:0,yaw:0,recoilX:0,recoilY:0,aim:true})
      a.pitch=Math.atan2(b.y-a.y-.25,2*edge)
      m.shoot(a,{...current(a),spread:0})
      assert.ok(b.hp<100,'Shot blocked '+i+' to '+j)
      const solid=cover(a.x,a.y+1.58,edge,0,i>j?-1:1,0,40,m.level)
      assert.ok(solid<FLOOR,'Solid floor outside the atrium must still stop bullets')
    }
  })
}
