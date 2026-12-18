import test from 'node:test'
import assert from 'node:assert/strict'
import {Match,STEP,inputFor} from '../src/match.js'
import {RoomFeed} from '../src/room-feed.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {placeBlast,launchInput} from './blast-fixture.mjs'
import {actions,profiles,rates,dodgers,prepare,checkHost,hp,pos} from './pulse-dodge-fixture.mjs'
import {throwFrame,throwOrigin} from '../src/throw-pose.js'

const point=p=>[p.x,p.y,p.z]
const range=(p,e)=>Math.hypot(p.x-e.x,p.y+1-e.y,p.z-e.z)
const near=(a,b,what)=>assert.ok(Math.abs(a-b)<1e-8,what+' expected '+b+' got '+a)
function room(){
  const m=new Match()
  for(let id=0;id<10;id++)m.join({name:'P'+id})
  placeBlast(m,'orb')
  return m
}

const state=m=>({tick:m.tickNumber,locations:m.players.map(pos),charges:m.players.map(hp),score:m.score.slice()})
function play(action,up,phase){
  const m=room(),feed=new RoomFeed(),peer=feed.subscribe(m),frames=[],history=[],events=[]
  const fire=38,impact=fire+7
  const plans=Object.fromEntries(dodgers.map((id,i)=>[id,actions[(action+2*i)%actions.length]]))
  prepare(m,plans)
  const start=m.players.map(p=>({id:p.id,team:p.team,hp:p.hp,armor:p.armor,tier:p.armorTier,x:p.x,z:p.z}))
  let launch,blast
  for(let n=1;n<=90;n++){
    m.inputs={}
    if(n===fire)launchInput(m)
    for(const id of dodgers){
      const {key,start,jump}=plans[id],p=m.players[id]
      const age=n-fire-Math.ceil((start+up)/1000/STEP-1e-8)
      const strafe=age<0||!key?0:key==='KeyD'?1:-1
      m.inputs[id]=inputFor(p,{x:strafe*Math.cos(p.yaw),z:-strafe*Math.sin(p.yaw),jump:jump&&age===0})
    }
    m.tick()
    history[n]=state(m)
    if(n===fire)launch=structuredClone(m.pulses[0])
    if(n===impact)blast={...m.explosions[0],center:point(m.explosions[0])}
    if(n%2!==phase)continue
    feed.capture(m)
    // Skip a packet across contact. The next packet must carry the
    // intermediate movement samples as well as the missed hit events.
    if(n===44||n===45)continue
    const f=JSON.parse(feed.packet(peer,0))
    events.push(...f.events.filter(e=>e.weapon==='orb'))
    frames.push(f)
  }
  const proof={start,at:history[impact],previous:history[impact-1],launch,blast,events}
  checkHost(proof)
  for(const id of dodgers){
    const q=plans[id],steps=Math.max(0,impact-fire-Math.ceil((q.start+up)/1000/STEP-1e-8)+1)
    // Check vertical integration and armor-dependent speed independently.
    const y=q.jump?Math.max(0,steps*7.4/60-11*steps*(steps+1)/3600):0
    const [x,h,z]=proof.at.locations[id]
    near(h,y,'jump height')
    const speed=[0,1.16,1.08,1,.92,.84][start[id].tier]*5.8
    near(Math.hypot(x-start[id].x,z-start[id].z),q.key?steps*speed/60:0,'strafe distance')
  }
  return {history,frames,proof}
}

test('different displays, ordered packet jitter and a skipped update preserve position, health and score at contact',()=>{
  let trials=0,views=0
  const hzList=[12,15,24,...rates,360]
  for(let i=0;i<actions.length;i++)for(const {up} of profiles)for(const phase of [0,1]){
    const {frames,history,proof}=play(i,up,phase)
    trials++
    const {blast,at,previous}=proof
    for(const [down,jitter] of [[0,0],[25,0],[55,20],[110,28],[250,60]])for(const hz of hzList){
      const clock=new RoomTimeline()
      let due=0,index=0,seen=false,count=0
      const delivery=frames.map((f,j)=>due=Math.max(due+.2,f.tick*STEP*1000+down+jitter*((7*j)%11)/10))
      for(let now=delivery[0];now<=delivery.at(-1)+120;now+=1000/hz){
        while(index<frames.length&&delivery[index]<=now){
          const f={...frames[index]}
          assert.ok(clock.accept(f,delivery[index++]))
          count+=f.events.filter(e=>e.type==='effect').length
          f.events.length=0
        }
        const shown=clock.sample(now)
        if(shown.tick<blast.tick-4)continue
        const before=shown.tick<blast.tick
        if(!before&&!seen){
          assert.equal(shown.explosions[0]?.id,blast.id)
          seen=true
        }
        if(before)assert.equal(shown.explosions.length,0)
        else assert.equal(shown.pulses.length,0)
        const expected=before?previous:at
        assert.deepEqual(shown.score,expected.score)
        assert.deepEqual(shown.players.map(hp),expected.charges)
        if(shown.tick>blast.tick+1)continue
        const left=Math.floor(shown.tick),right=Math.ceil(shown.tick)
        for(const id of dodgers){
          const a=history[left].locations[id],b=history[right].locations[id]
          const q=pos(shown.players[id])
          for(let k=0;k<4;k++)near(q[k],a[k]+(b[k]-a[k])*(shown.tick-left),'motion at '+shown.tick)
          assert.equal(q[4],a[4])
          assert.equal(q[5],a[5])
        }
      }
      assert.ok(seen)
      assert.equal(count,1)
      views++
    }
  }
  assert.equal(trials,64)
  assert.equal(views,3840)
})

test('a throw while dodging uses the same jumping position that the guide displayed',()=>{
  const m=room(),q=m.players[6],timeline=new RoomTimeline()
  q.ammo[4]=1;q.slot=4
  launchInput(m)
  for(let n=1;n<=9;n++){
    if(n===2)m.inputs={}
    m.inputs[6]=inputFor(q,{jump:n===1,x:n===9?-1:1})
    m.tick()
    if(n===7||n===9)timeline.accept({...structuredClone(m.snapshot()),frame:n},n*STEP*1000)
  }
  const shown=timeline.sample(9.75*STEP*1000),frame=throwFrame(shown)
  assert.deepEqual([frame.from,frame.to],[7,8])
  for(let n=0;n<7;n++)m.tick()
  const actual=throwOrigin(q,frame,m.tickNumber,m.explosions)
  assert.deepEqual(point(actual),point(shown.players[6]))
})

test('two successive pulses show the moving victim and both scoreboards at each impact, including a lethal hit',()=>{
  const m=room(),[first,second]=m.players,victim=m.players[6],timeline=new RoomTimeline()
  Object.assign(second,{x:first.x,y:first.y,z:first.z,yaw:first.yaw,pitch:first.pitch,slot:3,
    streak:2,bestStreak:2,kills:2,damage:200})
  second.ammo[3]=1
  Object.assign(victim,{hp:65,armor:0})
  const stats=p=>[p.hp,p.armor,p.damage,p.kills,p.deaths,p.streak,p.bestStreak,p.bonusPoints]
  const history=[]
  for(let n=1;n<=9;n++){
    m.inputs={6:inputFor(victim,{x:.3,jump:n===2})}
    if(n===1)launchInput(m)
    if(n===2)m.inputs[1]=inputFor(second,{slot:3,press:1,fire:true})
    m.tick()
    history[n]={stats:m.players.map(stats),score:m.score.slice(),pose:point(victim)}
    if(n%2)timeline.accept({...structuredClone(m.snapshot()),frame:n},n*STEP*1000)
  }
  assert.ok(history[8].stats[6][0]>0&&history[8].stats[6][0]<65)
  assert.equal(history[9].stats[6][0],0)
  assert.equal(second.streak,3)
  for(let n=7;n<=9;n++){
    const shown=timeline.sample((n+2)*STEP*1000)
    assert.equal(shown.tick,n)
    assert.deepEqual(shown.players.map(stats),history[n].stats,'personal stats at '+n)
    assert.deepEqual(shown.score,history[n].score)
    assert.deepEqual(point(shown.players[6]),history[n].pose)
    assert.equal(shown.explosions.length,n-7)
  }
})

test('an airborne player crosses a solid corner on the last movement step',()=>{
  for(const direction of [-1,1]){
    const m=room(),q=m.players[9]
    placeBlast(m,'orb','cover')
    q.x=2.96-direction*.056
    launchInput(m)
    m.tick()
    for(let n=1;n<=7;n++){
      m.inputs={9:inputFor(q,{x:n===7?direction:0,jump:n===1})}
      m.tick()
      if(n<7)assert.deepEqual(hp(q),[100,20])
    }
    assert.ok(!q.grounded&&q.vy>0)
    assert.ok(range(q,m.explosions[0])<2.1)
    assert.deepEqual(hp(q),direction<0?[100,20]:[65,5])
  }
})

test('the open five metre boundary excludes contact exactly on the edge',()=>{
  const m=room()
  launchInput(m)
  m.tick()
  const [x,,z]=m.pulses[0].end
  for(const [i,d] of [5,5-.000001,5+.000001].entries()){
    Object.assign(m.players[i+6],{x,z:z-d})
  }
  m.inputs={}
  for(let i=0;i<7;i++)m.tick()
  assert.equal(range(m.players[6],m.explosions[0]),5)
  assert.deepEqual(m.players.slice(6,9).map(hp),[[100,0],[94,66],[100,3]])
})

// Force an odd broadcast phase: the blast lands between packets. Sample
// the actual impact instant and the two fractional poses on either side.
for(const [name,dir] of [['escape',1],['entry',-1],['jump apex',0]]){
  test('LAN pulse at '+name+' shows the same side of the radius as the hit test',()=>{
    const m=room(),p=m.players[6],feed=new RoomFeed(),peer=feed.subscribe(m)
    const blast=dir?8:20
    Object.assign(p,{x:8.4+(dir?5-dir*6.5*5.8*STEP:4.858154530686987),z:4})
    const poses=[],timeline=new RoomTimeline()
    let now
    for(let n=1;n<=blast+1;n++){
      m.inputs={6:inputFor(p,{x:n===1?0:n<=blast?dir:-dir,jump:!dir&&n===1})}
      if(n===blast-7)launchInput(m)
      m.tick()
      poses[n]=structuredClone(p)
      if(n%2){
        feed.capture(m)
        now=n*STEP*1000
        timeline.accept(JSON.parse(feed.packet(peer,0)),now)
      }
    }
    const e=m.explosions[0]
    assert.equal(e.tick,blast)
    assert.equal(range(poses[blast],e)<5,dir===-1)
    assert.equal(poses[blast].hp,dir===-1?80:100)
    for(const offset of [-.5,0,.5]){
      const frame=timeline.sample(now+(1+offset)*STEP*1000),q=frame.players[6]
      near(frame.tick,blast+offset,'clock')
      const a=poses[Math.floor(blast+offset)],b=poses[Math.ceil(blast+offset)]
      for(const [i,v] of point(q).entries())near(v,(point(a)[i]+point(b)[i])/2,'displayed position '+i)
      assert.equal(q.hp,a.hp)
      assert.equal(q.armor,a.armor)
      assert.equal(frame.explosions.length,Number(offset>=0))
      assert.equal(frame.pulses.length,Number(offset<0))
    }
  })
}
