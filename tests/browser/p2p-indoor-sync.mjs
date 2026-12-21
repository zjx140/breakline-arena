import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {runPeers} from './p2p-harness.mjs'
import {indoorProbe} from './p2p-indoor-probe.mjs'
import {getMap} from '../../src/maps.js'
import {FLOOR} from '../../src/lifts.js'
import {respawnAreas} from '../../src/respawn.js'
import {RESPAWN,STEP} from '../../src/rules.js'

const seats=[0,5,1,6,2,7,3,8,4,9]
const fullRates=[30,60,120,144,75,90,30,60,45,24]
const profiles={
  local:{map:'mall',hz:[30,60,120,144],up:[0,0,0,0],down:[0,0,0,0],jitter:0},
  jitter:{map:'library',hz:[120,30,90,60],up:[0,40,65,15],down:[0,120,20,80],jitter:22,uphill:true,flight:1},
  long:{map:'hotel',hz:[60,24,144,45],up:[0,95,20,60],down:[0,280,160,70],jitter:35,flight:2},
  mixed:{map:'residence',hz:[144,75,30,120],up:[0,20,75,140],down:[0,40,145,200],jitter:14,flight:1,uphill:true},
  slow:{map:'station',hz:[24,120,60,30],up:[0,110,50,35],down:[0,195,55,150],jitter:30},
  fast:{map:'library',hz:[30,240,15,45],up:[0,20,60,45],down:[0,30,135,80],jitter:12,uphill:true},
  control:{map:'mall',hz:fullRates,up:Array(10).fill(0),down:Array(10).fill(0),jitter:0,flight:2},
  full:{map:'mall',hz:fullRates,up:[0,80,10,55,100,15,22,50,45,92],
    down:[0,200,20,75,125,36,78,95,180,280],jitter:25,flight:2}
}
const bySeat=list=>Object.fromEntries(list.map((v,i)=>[seats[i],v]))
const names=process.argv.slice(2)
for(const name of names.length?names:Object.keys(profiles)){
  const cfg=profiles[name]
  assert.ok(cfg,'Unknown profile '+name)
  const beforeJoin=async(p,i)=>{
    if(i)return
    await p.click('#chooseMap')
    await p.click('[data-action=map-'+cfg.map+']')
    await p.click('[data-action=choose]')
  }
  console.log('Trial',name)
  await runPeers(cfg.hz.length,ctx=>run(ctx,cfg,name),{probe:indoorProbe,beforeJoin,viewport:{width:480,height:300}})
}

async function run({pages,all,wait,summary,pause,errors},cfg,name){
  const [owner,rider,...others]=pages
  const map=getMap(cfg.map),last=map.floors.length-1
  const connections=(await all(p=>p.evaluate(()=>window.links()))).flat()
  assert.equal(connections.length,pages.length*(pages.length-1))
  assert.ok(connections.every(l=>l.state==='open'&&l.protocol==='udp'))
  await summary('connected')
  const profile={hz:bySeat(cfg.hz),up:bySeat(cfg.up),down:bySeat(cfg.down),jitter:cfg.jitter}
  await all(p=>p.evaluate(pr=>window.instrument(pr),profile))
  const prep=await owner.evaluate(f=>window.prepare(f),cfg.flight??0)
  await all(p=>p.evaluate(life=>window.watch(life),prep.life))
  await all(p=>wait(p,n=>window.read().tick>n+7,prep.tick))
  assert.ok((await owner.evaluate(()=>window.read())).inCar,'Initial cabin missing')
  const arrive=(i)=>all(p=>wait(p,i=>{
    const c=window.read().c
    return c.at===i&&c.phase==='open'&&c.door===1
  },i))
  async function stairs(p,i){
    const a=prep.stairs[i]
    const go=async up=>{
      const key=up?'KeyW':'KeyS'
      await p.keyboard.down(key)
      try{
        await p.waitForFunction(({target,up})=>up?window.read().y>=target-1e-6:window.read().y<=target+1e-6,
          {target:a.bottom+(up?FLOOR:0),up},{timeout:7500})
      }finally{await p.keyboard.up(key)}
    }
    await go(!i)
    await pause(600)
    await go(!!i)
  }
  async function elevator(){
    await rider.keyboard.press('e')
    await arrive(0)
    await rider.keyboard.down('KeyW')
    try{await wait(rider,()=>window.read().v<=.72)}finally{await rider.keyboard.up('KeyW')}
    await wait(rider,()=>window.read().inCar===true)
    let killed
    for(const goal of [last,0]){
      const control=goal?rider:owner
      await control.keyboard.press(String(goal+1))
      await wait(owner,n=>{
        const c=window.read().c
        return c.phase==='moving'&&c.to===n&&c.time>.28
      },goal)
      if(!!goal===!!cfg.uphill){
        await owner.evaluate(()=>window.shootRider())
        await wait(owner,()=>!!window.read().fall)
        killed=(await owner.evaluate(()=>window.read())).fall
      }
      await arrive(goal)
    }
    await owner.evaluate(()=>window.faceExit())
    await owner.keyboard.down('KeyW')
    try{await wait(owner,()=>window.read().v>3.2)}finally{await owner.keyboard.up('KeyW')}
    await all(p=>wait(p,n=>window.read().life===n&&window.read().shield===0,prep.life+1))
    return killed
  }
  let killed
  try{
    ;[killed]=await Promise.all([elevator(),stairs(others[0],0),stairs(others[1],1)])
  }catch(err){
    console.error('Scene failure',JSON.stringify(await all(p=>p.evaluate(()=>window.read()))).slice(0,1400))
    throw err
  }
  const end=await all(p=>p.evaluate(()=>window.read()))
  const traces=await all(p=>p.evaluate(()=>window.collect()))
  await summary('complete')
  assert.deepEqual(errors,[])
  const result=check(cfg,prep,killed,end,traces,map)
  await writeFile('.qa/indoor-net-'+name+'.json',JSON.stringify(result,null,2))
  console.log('map-test',name,result.common,'common frames, FPS',result.views.map(q=>q.fps).join('/'),
    'respawn spread',result.spread.respawn,'ms, maximum errors',JSON.stringify(result.worst))
  for(const [key,value] of Object.entries(result.worst))
    assert.ok(value<1e-6,key+' error '+value+' at '+result.examples[key])
  for(const v of result.views){
    assert.equal(v.firstProblem,undefined,JSON.stringify(v.firstProblem))
    assert.ok(v.draws>100&&v.hud>=v.draws)
    assert.ok(v.up>8&&v.down>8&&v.dead>8&&v.revived>8)
    for(const path of v.stairs)assert.ok(Math.abs(path-2*FLOOR)<.001,'Incomplete stair trip '+path)
  }
  assert.equal(result.phases,0)
  assert.equal(result.mixed,0)
}

function check(cfg,prep,killed,end,traces,map){
  const begin=prep.tick+12,stop=Math.min(...end.map(r=>r.tick))-3
  const groups=traces.map(r=>new Map(r.wire.filter(f=>f[1]>=begin&&f[1]<=stop).map(f=>[f[0],f])))
  const ticks=[...groups[0].keys()].filter(n=>groups.every(g=>g.has(n)))
  assert.ok(ticks.length>300)
  const transit=traces.map(()=>[])
  // Include packets received by only a subset of peers during congestion.
  for(const [i,g] of groups.entries())for(const [n,r] of g){
    const host=groups[0].get(n)
    assert.ok(host&&host[3]?.length===64,'Missing reference frame '+n)
    assert.equal(r[1],host[1])
    assert.equal(r[3],host[3],'Different authoritative state at frame '+n)
    transit[i].push(r[2]-host[2])
  }
  const {x,y,z}=end[0].origin
  assert.ok(respawnAreas(map).flat().some(q=>q.x===x&&q.y===y&&q.z===z))
  for(const r of end){
    assert.deepEqual(r.origin,end[0].origin)
    assert.equal(r.spawnTick-killed,RESPAWN/STEP)
    assert.equal(r.life,prep.life+1)
    assert.equal(r.hp,100);assert.equal(r.ammo,30)
    assert.ok(r.playing&&!r.paused)
  }
  const ref=new Map(traces[0].steps.map(r=>[r[0],r]))
  const worst={},examples={}
  const add=(key,error,tick,i)=>{
    if((worst[key]??-1)<error){worst[key]=error;examples[key]=[tick,i]}
  }
  let phases=0,mixed=0
  const events={up:[],down:[],death:[],respawn:[]}
  const round=n=>Math.round(n*10)/10
  const views=traces.map((r,i)=>{
    const d=r.draw.filter(a=>a[0]>=begin&&a[0]<=stop)
    const fps=(d.length-1)*1000/(d.at(-1)[1]-d[0][1])
    const paths=[0,0],counters={up:0,down:0,dead:0,revived:0}
    for(const [j,row] of d.entries()){
      const [tick,at,c,host,victim,first,second,score,body,camera]=row
      if(j)assert.ok(tick>=d[j-1][0])
      const a=ref.get(Math.floor(tick)),b=ref.get(Math.ceil(tick)),f=tick%1
      assert.ok(a&&b)
      const interp=(l,r)=>l+(r-l)*f
      add('score',Math.abs(score-a[7]),tick,i)
      add('car',Math.abs(c[0]-interp(a[2][0],b[2][0])),tick,i)
      add('door',Math.abs(c[1]-interp(a[2][1],b[2][1])),tick,i)
      if(c.slice(2).some((n,j)=>n!==a[2][j+2]))phases++
      if(c[4]==='moving'){
        if(c[1]!==0)mixed++
        const direction=c[3]>c[2]?'up':'down'
        events[direction][i]??=at
        counters[direction]++
        add('passenger',Math.abs(c[0]-host[1]),tick,i)
        if(victim[3]===prep.life)add('rider',Math.abs(c[0]-victim[1]),tick,i)
      }
      if(body!=null)add('body',Math.abs(body),tick,i)
      if(camera!=null)add('camera',Math.abs(camera),tick,i)
      if(!victim[4]){
        events.death[i]??=at
        counters.dead++
        add('countdown',Math.abs(victim[7]-(killed+RESPAWN/STEP-tick)*STEP),tick,i)
        if(victim[9]!=null)add('fall',Math.abs(c[0]-victim[9]),tick,i)
      }
      if(victim[3]>prep.life){
        events.respawn[i]??=at
        counters.revived++
        add('spawn',Math.hypot(victim[0]-x,victim[1]-y,victim[2]-z),tick,i)
        add('shield',Math.abs(victim[8]-Math.max(0,2-(tick-victim[11])*STEP)),tick,i)
        assert.equal(victim[5],50);assert.equal(victim[10],30)
      }
      assert.equal(victim[3],a[4][3],'life at '+tick)
      assert.equal(victim[4],a[4][4],'health at '+tick)
      for(const [k,p] of [first,second].entries()){
        const l=a[k+5],h=b[k+5]
        assert.equal(p[6],true)
        const error=Math.hypot(...[0,1,2].map(n=>p[n]-interp(l[n],h[n])))
        add('stairs',error,tick,i)
        if(j)paths[k]+=Math.abs(p[1]-d[j-1][k+5][1])
      }
    }
    const times=transit[i].sort((a,b)=>a-b)
    const inbound=times[Math.floor(.5*times.length)]
    if(i&&cfg.down[i])assert.ok(inbound>=cfg.down[i]-5,'Missing delay '+i)
    assert.ok(!cfg.jitter||r.delays.length>100)
    const spawn=end[i].spawnTick
    const packet=r.wire.find(v=>v[1]>=spawn)
    const start=ref.get(spawn)[1]
    const timing={firstPacket:round(packet[4]-start),delayAndAccept:round(packet[2]-packet[4]),
      toDraw:round(events.respawn[i]-packet[2]),total:round(events.respawn[i]-start)}
    return {target:cfg.hz[i],fps:round(fps),draws:d.length,hud:r.hud,delays:r.delays.length,
      timing,peakBuffer:traces[0].buffered[seats[i]]??0,
      downMedian:round(inbound),p95:round(times[Math.floor(.95*times.length)]),
      visibleDeadMs:round(events.respawn[i]-events.death[i]),
      stairs:paths.map(n=>+n.toFixed(4)),...counters,firstProblem:r.problems[0]}
  })
  const spread=Object.fromEntries(Object.entries(events).map(([key,v])=>[key,round(Math.max(...v)-Math.min(...v))]))
  return {map:cfg.map,profile:cfg,common:ticks.length,frames:groups.map(g=>g.size),spread,
    origin:end[0].origin,killed,respawn:end[0].spawnTick,worst,examples,phases,mixed,views}
}
