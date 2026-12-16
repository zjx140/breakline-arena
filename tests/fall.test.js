import test from 'node:test'
import assert from 'node:assert/strict'
import {PerspectiveCamera, Vector3} from 'three'
import {createActor} from '../src/models.js'
import {planFall,fallCamera} from '../src/view.js'
import {boxes,HALF_X,HALF_Z} from '../src/level.js'

test('both teams fall through an articulated pose, dissolve and return to their original stance',()=>{
  for(const team of [0,1]){
    const actor=createActor(team), helmet=actor.getObjectByName('helmet'+team)
    const step=fall=>{
      actor.userData.update({time:0,fall,side:team?1:-1})
      actor.updateMatrixWorld(true)
      return helmet.getWorldPosition(new Vector3()).y
    }
    const standing=step(-1)
    const pose=[]
    actor.traverse(o=>pose.push(o.matrixWorld.toArray()))
    const regular=helmet.material
    assert.equal(step(0),standing)
    const middle=step(.45)
    assert.ok(middle>1&&middle<standing-.15)
    const bent=actor.getObjectByName('shin'+team)
    assert.ok(bent.rotation.x<-.6)
    const down=step(1.2)
    assert.ok(down>.15&&down<.42)
    assert.equal(step(1.8),down)
    step(2.18)
    const dust=actor.children.find(c=>c.isPoints)
    assert.ok(dust.visible&&dust.material.opacity>0)
    const scan=helmet.material.clippingPlanes[0]
    const initial=scan.constant
    step(2.6)
    assert.ok(scan.constant<initial-.45)
    assert.equal(step(-1),standing)
    assert.equal(helmet.material,regular)
    assert.ok(!dust.visible)
    const restored=[]
    actor.traverse(o=>restored.push(o.matrixWorld.toArray()))
    assert.deepEqual(restored,pose)
  }
})

test('dissolving one character does not affect the next one using shared model buffers',()=>{
  const a=createActor(), b=createActor()
  const material=b.getObjectByName('helmet0').material
  a.userData.update({fall:2.24})
  assert.notEqual(a.getObjectByName('helmet0').material,material)
  assert.equal(material.clippingPlanes,null)
  assert.equal(b.getObjectByName('helmet0').material,material)
})

test('camera retreat stays within the arena around walls and ledges and frames the fallen character',()=>{
  const camera=new PerspectiveCamera(70,16/9,.045,210)
  const cases=[
    {x:-25.65,z:23.65,y:0}, {x:0,z:2.85,y:0},
    {x:5.3,z:8.5,y:.95}, {x:4,z:15,y:1.24}, {x:0,z:21,y:0}
  ]
  for(const pos of cases)for(let i=0;i<8;i++){
    const p={...pos,yaw:i*Math.PI/4,recoilX:0,id:i,life:1}
    const plan=planFall(p,true)
    assert.equal(plan.floor,p.y===.95?.95:0)
    const previous=new Vector3(p.x,p.y+1.58,p.z)
    for(let frame=0;frame<=60;frame++){
      camera.position.set(p.x,p.y+1.58,p.z)
      camera.rotation.set(.12,p.yaw,0,'YXZ')
      fallCamera(camera,p,plan,frame/60)
      const {x,y,z}=camera.position
      assert.ok(Math.abs(x)<HALF_X&&Math.abs(z)<HALF_Z&&y>1)
      assert.ok(!boxes.some(b=>b.h>y&&Math.abs(x-b.x)<b.w/2&&Math.abs(z-b.z)<b.d/2))
      assert.ok(camera.position.distanceTo(previous)<.17)
      previous.copy(camera.position)
    }
    camera.updateMatrixWorld()
    const actor=new Vector3(plan.x+.7*Math.sin(plan.yaw+plan.turn),plan.floor+.3,
      plan.z+.7*Math.cos(plan.yaw+plan.turn)).project(camera)
    assert.ok(Math.abs(actor.x)<.2&&Math.abs(actor.y)<.2&&actor.z<1)
  }
})
