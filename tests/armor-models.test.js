import test from 'node:test'
import assert from 'node:assert/strict'
import {createActor} from '../src/models.js'

test('five visible armor tiers per team preserve width, joint count and cached geometry',()=>{
  for(const team of [0,1]){
    const actor=createActor(team)
    const body=actor.getObjectByName('body'+team)
    const regular=body.geometry
    const bodies=new Set(), sleeves=new Set()
    const select=tier=>actor.userData.update({armorTier:tier})
    for(let tier=1;tier<=5;tier++){
      select(tier)
      const arms=actor.getObjectByName('arms'+team+false)
      const shell=body.geometry, shoulders=arms.geometry
      bodies.add(shell)
      sleeves.add(shoulders)
      shoulders.computeBoundingBox()
      assert.ok(shoulders.boundingBox.max.x<.38&&shoulders.boundingBox.min.x>-.38)
      const active=[]
      actor.traverse(o=>{if(o.isMesh)active.push(o)})
      actor.userData.update({armorTier:tier,kind:'pistol',fall:2.3})
      assert.ok(body.material.clippingPlanes)
      select(tier)
      assert.equal(body.geometry,shell)
      assert.equal(actor.getObjectByName('arms'+team+false).geometry,shoulders)
      assert.equal(body.material.clippingPlanes,null)
      const restored=[]
      actor.traverse(o=>{if(o.isMesh)restored.push(o)})
      assert.equal(active.length,restored.length)
    }
    assert.equal(bodies.size,5)
    assert.equal(sleeves.size,5)
    for(const id of [undefined,-1,'5',3,6,null]){
      select(id)
      assert.equal(body.geometry,regular)
    }
  }
})
