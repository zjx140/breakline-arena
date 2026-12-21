import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {maps} from '../../src/maps.js'
import {runPeers} from './p2p-harness.mjs'
import {FLOOR} from '../../src/lifts.js'

function proof(){
  window.facePair=([lo,hi,z])=>{
    const m=roomLink.room.sim
    for(const p of m.players){
      if(p.bot){p.hp=0;p.spawnIn=20;continue}
      const low=p.id===0
      Object.assign(p,{life:p.life+1,hp:100,armor:50,shield:0,grounded:true,blind:0,
        x:0,y:low?lo:hi,z:low?z:-z,vy:0,yaw:low?0:Math.PI,
        pitch:Math.atan2((low?hi-lo:lo-hi)-.28,z*2),held:false,aim:false,press:0,
        heat:0,cooldown:0,reload:0,swap:0,slot:0,recoilX:0,recoilY:0})
      p.ammo[0]=30
    }
    m.inputs={}
    return m.tickNumber
  }
  window.sight=()=>{
    const q=view.actors[myId===0?5:0]
    return playing&&q.seen&&!q.label.hidden
  }
  const receive=RoomLink.prototype.frame
  window.hits=[]
  RoomLink.prototype.frame=function(p){
    for(const e of p.events)if(e.type==='hit'&&[0,5].includes(e.id)&&[0,5].includes(e.to))
      window.hits.push([e.tick,e.id,e.to,e.amount,e.absorbed,e.points])
    receive.call(this,p)
  }
}

for(const l of maps.filter(l=>['mall','library'].includes(l.id))){
  const beforeJoin=async(p,i)=>{
    if(i)return
    await p.click('#chooseMap')
    await p.click('[data-action=map-'+l.id+']')
    await p.click('[data-action=choose]')
  }
  await runPeers(2,async({pages,all,wait,state,pause,errors})=>{
    const [a,b]=pages
    const results=[]
    for(let i=0;i<l.floors.length-1;i++)for(let j=i+1;j<l.floors.length;j++){
      const z=l.openings[1][0].d/2+.64
      const tick=await a.evaluate(v=>window.facePair(v),[i*FLOOR,j*FLOOR,z])
      await all(p=>wait(p,t=>window.peerStatus().tick>=t+8&&window.sight(),tick))
      const prior=(await state(a)).score
      if(!i&&j===l.floors.length-1)await all((p,n)=>p.screenshot({path:'.qa/sight-'+l.id+'-'+n+'.jpg',quality:92}))
      for(const [p,target] of [[a,5],[b,0]]){
        await p.mouse.down()
        await p.mouse.up()
        await all(q=>wait(q,id=>window.peerStatus().players[id][6]<100,target))
      }
      await pause(125)
      const [one,two]=await all(state)
      const [hits,echo]=await all(p=>p.evaluate(n=>window.hits.filter(h=>h[0]>n),tick))
      assert.deepEqual(hits,echo)
      assert.deepEqual(one.score,two.score)
      assert.ok(hits.length>=2)
      for(const [id,team] of [[0,0],[5,1]]){
        const row=one.players[id]
        assert.deepEqual(row,two.players[id])
        const taken=hits.filter(e=>e[2]===id)
        assert.ok(taken.length>0)
        assert.equal(100-row[6],taken.reduce((sum,e)=>sum+e[3],0))
        assert.equal(50-row[7],taken.reduce((sum,e)=>sum+e[4],0))
        assert.equal(prior[team]-one.score[team],taken.reduce((sum,e)=>sum+e[5],0))
      }
      results.push({floors:[i+1,j+1],hits})
      console.log('map-test',l.id,i+1,'<->',j+1,'hits',hits.length,'HP, armor and scores matched')
    }
    assert.deepEqual(errors,[])
    await writeFile('.qa/atrium-'+l.id+'.json',JSON.stringify(results))
  },{probe:proof,beforeJoin,viewport:{width:1080,height:660}})
}
