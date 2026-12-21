import {test} from 'node:test'
import assert from 'node:assert/strict'
import {maps,footprint} from '../src/maps.js'
import {ascentHeight,pointOn,runAt} from '../src/ascents.js'
import {floorAt,travel,clearView,cover,overlaps} from '../src/terrain.js'
import {Match,STEP,MatchClock} from '../src/match.js'
import {advanceBall,BALL_RADIUS as R} from '../src/bounce.js'
import {launch,previewThrow,advanceEffects,flightPosition} from '../src/utility.js'
import {RoomTimeline} from '../src/lan-sync.js'
import {RoomFeed} from '../src/room-feed.js'
import {PeerRoom} from '../src/peer-room.js'
import {reachable} from '../src/supplies.js'
import {navigation,followRoute} from '../src/navigation.js'

const close=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<=tolerance,a+' expected '+b)
const actor=p=>({...p,y:0,grounded:true,vy:0})
const speed=(a,b)=>a.dx*b.dx+a.dz*b.dz
const kinds=['smoke','flash']
const modes=['near','mid','far']
const contactBall=(a,u,s,kind)=>({
  ...pointOn(a,u),y:a.h*u/a.length+R*Math.hypot(1,a.h/a.length),dx:s*a.dx,dy:s*a.h/a.length,dz:s*a.dz,
  kind,id:1,age:0,bounces:0,owner:0
})
function roll(level,a,kind){
  const env={level,emit(){assert.fail('Rolling contact emitted bounce audio')}}
  const start=a.length/2,ball=contactBall(a,start,2,kind)
  let positive=true,peak=0
  for(let i=0;i<60;i++){
    const prev=speed(a,ball)
    advanceBall(env,ball,STEP)
    const u=runAt(a,ball.x,ball.z)
    peak=Math.max(peak,u-start)
    assert.ok(speed(a,ball)<prev,'must decelerate uphill, then accelerate downhill')
    if(speed(a,ball)<0)positive=false
    close(ball.y-a.h*u/a.length,R*Math.hypot(1,a.h/a.length),.0001)
  }
  assert.ok(!positive&&peak>.17&&runAt(a,ball.x,ball.z)<start)
  const rolling=contactBall(a,a.length*.68,0,kind)
  advanceBall(env,rolling,.5)
  assert.ok(speed(a,rolling)<-1&&rolling.dy<0)
}

for(const level of maps.filter(m=>m.ramps.length)){
  test(level.id+' · independent routes, valid approaches and cover between spawns',()=>{
    for(const k of ['wall','walk','deck'])assert.ok(level.boxes.filter(b=>b.kind===k).length>=2)
    assert.ok(level.tunnels.length>=2&&level.ramps.length>=2&&level.ascents.filter(a=>a.steps).length>=2)
    const parts=[...level.boxes,...level.ascents]
    for(const [i,a] of parts.entries())for(const b of parts.slice(i+1)){
      const overlap=Math.abs(a.x-b.x)<(a.w+b.w)/2-.0001&&Math.abs(a.z-b.z)<(a.d+b.d)/2-.0001
      assert.ok(!overlap||a.h<=b.bottom||b.h<=a.bottom,'intersecting volumes '+a.kind+' and '+b.kind)
    }
    for(const t of level.tunnels)for(const other of level.tunnels){
      if(t===other)continue
      const a=footprint(t),b=footprint(other)
      assert.ok(Math.abs(a.x-b.x)>(a.w+b.w)/2||Math.abs(a.z-b.z)>(a.d+b.d)/2)
    }
    for(const p of level.spawns[0])for(const q of level.spawns[1])
      assert.ok(!clearView(p.x,1.58,p.z,q.x,1.58,q.z,level))
    for(const b of level.boxes.filter(b=>b.kind==='walk')){
      const ground={x:b.x,y:0,z:b.z,hp:100},above={...ground,y:b.h}
      assert.equal(reachable(ground,above,level),false)
      assert.equal(reachable(above,ground,level),false)
    }
    for(const [i,route] of navigation(level).paths.entries()){
      const p=actor(route[0])
      const b={level,nav:navigation(level),index:1,route}
      let visited=false
      for(let n=0;n<1500&&b.index<route.length;n++){
        const input=followRoute(p,b,STEP)
        travel(p,input,STEP,5.8*STEP,level)
        visited||=level.boxes.some(s=>s.kind==='walk'&&overlaps(s,p.x,p.z)&&p.y===s.h)
      }
      assert.ok(visited&&b.index===route.length&&p.y===0,'incomplete elevated route '+i)
    }
  })
  test(level.id+' · a handover in a roll or just after a riser hit preserves spin, velocity and fuse',()=>{
    for(const kind of kinds)for(const stairs of [true,false]){
      const a=level.ascents.find(a=>!!a.steps===stairs)
      let wire
      const transport={buffered:()=>0,deliver:(id,value)=>{wire=JSON.parse(value)}}
      const room=PeerRoom.create({mapId:level.id,roundCount:2},transport),m=room.sim
      room.join('departing',{},0)
      room.join('receiver',{},0)
      const yaw=Math.atan2(-a.dx,-a.dz),metal=a.material==='metal'
      const source={...m.players[0],...pointOn(a,-1.7),yaw,pitch:(metal?-46:-36)*Math.PI/180}
      launch(m,source,kind,{mode:metal?'far':'mid'})
      const b=m.projectiles[0]
      if(stairs){
        const step=4
        Object.assign(b,pointOn(a,(step+.38)*a.length/a.steps),
          {y:(step+1)*a.h/a.steps+R,dx:3*a.dx,dz:3*a.dz,dy:0})
        Object.assign(b.trail[0],{x:b.x,y:b.y,z:b.z})
      }
      const advance=s=>{s.tickNumber++;advanceEffects(s,STEP)}
      while(m.projectiles.length&&!(stairs?b.bounces:b.rolling&&speed(a,b)>0))advance(m)
      assert.ok(m.projectiles.length&&b.age>0)
      if(stairs)assert.ok(speed(a,b)<0)
      room.broadcast(1000)
      const copy=PeerRoom.resume(wire,transport,1500,500)
      copy.leave('departing',false,1500)
      copy.join('receiver',{returning:true},1500)
      const json=v=>JSON.parse(JSON.stringify(v))
      while(m.projectiles.length){
        assert.deepEqual(json(copy.sim.projectiles),json(m.projectiles))
        advance(m);advance(copy.sim)
      }
      assert.equal(copy.sim.projectiles.length,0)
      assert.equal(copy.sim.explosions.length,1)
      assert.deepEqual(json(copy.sim.explosions),json(m.explosions))
      assert.deepEqual(json(copy.sim.clouds),json(m.clouds))
    }
  })
  test(level.id+' · walk up and down every flight, jump and block tall side entries',()=>{
    for(const a of level.ascents){
      for(const pace of [4.64,5.8,8.46]){
        const p=actor(pointOn(a,-1))
        for(const dir of [1,-1]){
          for(let i=0;i<Math.ceil((a.length+2)/(pace*STEP));i++){
            const prior=p.y
            travel(p,{x:a.dx*dir,z:a.dz*dir},STEP,pace*STEP,level)
            assert.ok(p.grounded&&!p.climbing&&Math.abs(p.y-prior)<.13,'abrupt height change')
          }
          close(p.y,dir===1?a.h:0)
        }
      }
      const q=actor(pointOn(a,a.length*.72))
      q.x+=a.dz*(a.width/2+1);q.z-=a.dx*(a.width/2+1)
      for(let n=0;n<18;n++)travel(q,{x:-a.dz,z:a.dx},STEP,5.8*STEP,level)
      close(q.y,0)
      assert.ok(!overlaps(a,q.x,q.z,.345))
      const p=actor(pointOn(a,a.length*.46))
      p.y=floorAt(level,p.x,p.z,0)
      const from=p.y
      travel(p,{x:0,z:0,jump:true},STEP,5.8*STEP,level)
      assert.ok(p.y>from)
      for(let n=0;n<52;n++)travel(p,{x:0,z:0},STEP,5.8*STEP,level)
      close(p.y,from)
    }
  })
  test(level.id+' · ramps deflect shots, brake uphill rolls and accelerate downhill rolls',()=>{
    for(const a of level.ramps){
      const u=a.length*.51,{x,z}=pointOn(a,u)
      const face={}
      close(cover(x,a.h+2,z,0,-1,0,25,level,face),a.h+2-u*a.h/a.length)
      close(face.ny,a.length/Math.hypot(a.length,a.h))
      close(face.nx*a.dx+face.nz*a.dz,-a.h/Math.hypot(a.length,a.h))
      const side={}
      close(cover(x+a.dz*(a.width/2+.8),.5,z-a.dx*(a.width/2+.8),-a.dz,0,a.dx,4,level,side),.8)
      close(side.ny,0)
      for(const kind of kinds)roll(level,a,kind)
    }
    for(const t of level.tunnels)for(const s of [-1,1]){
      const center=footprint(t,0,s*(t.length-t.ramp)/2)
      // Tunnel ramp high points face outwards, with a negative base height.
      const a={...center,dx:t.axis==='x'?s:0,dz:t.axis==='z'?s:0,length:t.ramp,h:t.depth}
      const b=contactBall(a,a.length*.48,1.65,'smoke')
      b.y-=t.depth
      advanceBall({level,emit(){assert.fail('false ramp impact')}},b,.85)
      assert.ok(speed(a,b)<-1&&b.dy<0)
      close(b.y+t.depth-runAt(a,b.x,b.z)*a.h/a.length,R*Math.hypot(1,a.h/a.length),.0001)
    }
  })
  test(level.id+' · every riser has a vertical impact face, both grenades rebound on the next step',()=>{
    for(const a of level.ascents.filter(a=>a.steps)){
      const span=a.length/a.steps,dh=a.h/a.steps
      for(let i=0;i<a.steps;i++){
        const {x,z}=pointOn(a,(i-.5)*span),face={}
        close(cover(x,(i+.5)*dh,z,a.dx,0,a.dz,2,level,face),span/2)
        close(face.nx*a.dx+face.nz*a.dz,-1)
        const center=pointOn(a,(i+.5)*span)
        close(cover(center.x,a.h+1,center.z,0,-1,0,20,level),a.h+1-(i+1)*dh)
      }
      for(const kind of kinds)for(const i of [2,Math.floor(a.steps/2),a.steps-2]){
        const b=contactBall(a,(i+.38)*span,3,kind),events=[]
        b.y=(i+1)*dh+R;b.dy=0
        advanceBall({level,emit:e=>events.push(e)},b,.055)
        assert.equal(events.length,1)
        const e=events[0]
        close(e.nx*a.dx+e.nz*a.dz,-1)
        close(runAt(a,e.x,e.z),(i+1)*span-R,.0001)
        assert.ok(speed(a,b)<-.7&&b.y>=(i+1)*dh+R-1e-5)
      }
    }
  })
  test(level.id+' · live throws, forecasts and remote views share flight, turn, rebound and end coordinates',()=>{
    for(const a of level.ascents)for(const kind of kinds)for(const mode of modes){
      const p=pointOn(a,a.steps?-.45:a.length*.16)
      p.y=ascentHeight(a,p.x,p.z,.35)
      const yaw=Math.atan2(-a.dx,-a.dz)
      const request={mode,yaw,pitch:-.45}
      // Aim into an actual vertical face, not the horizontal top. Different
      // stair pitches need different release angles for each throwing speed.
      let path
      for(let n=0;n<=110;n++){
        request.pitch=(a.steps?-38+n:-64)*Math.PI/180
        path=previewThrow(level,p,kind,request)
        if(!a.steps||path.contacts.some(e=>e.nx*a.dx+e.nz*a.dz<-.999&&runAt(a,e.x,e.z)>.1))break
      }
      assert.ok(path.contacts.some(e=>a.steps?e.nx*a.dx+e.nz*a.dz<-.999:e.ny>.7&&e.ny<.98))
      for(const hz of [24,60,144,240]){
        const game=new Match(1,level.id),clock=new MatchClock(),timeline=new RoomTimeline()
        const feed=new RoomFeed(),peer=feed.subscribe(game)
        game.players.length=1
        Object.assign(game.players[0],p,{yaw,pitch:request.pitch})
        launch(game,game.players[0],kind,request)
        const ball=game.projectiles[0]
        const events=[]
        let previous=0
        while(game.projectiles.length){
          for(let n=clock.advance(1/hz);n>0&&game.projectiles.length;n--){
            game.tickNumber++
            advanceEffects(game,STEP)
            const pos=flightPosition(path.points,ball.age)
            for(const k of ['x','y','z'])close(ball[k],pos[k])
            if(game.tickNumber%2===0||!game.projectiles.length){
              feed.capture(game)
              const packet=JSON.parse(feed.packet(peer,0)),now=1000*STEP*game.tickNumber
              events.push(...packet.events)
              timeline.accept(packet,now)
              for(const offset of [.15,.65,1.25,1.85]){
                const remote=timeline.sample(now+offset*STEP*1000)?.projectiles[0]
                if(!remote)continue
                const expected=flightPosition(path.points,remote.age)
                for(const k of ['x','y','z'])close(remote[k],expected[k])
                assert.ok(remote.age>=previous-1e-6)
                previous=remote.age
              }
            }
          }
        }
        assert.equal(events.filter(e=>e.type==='bounce').length,path.contacts.length)
        assert.ok(previous>.95)
        for(const k of ['x','y','z'])close(events.at(-1)[k],path.end[k])
      }
    }
  })
}
