import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {PickupView} from '../src/pickup-view.js'
import {recoveryMark} from '../src/recovery-mark.js'

test('health and armor use distinct reusable geometry and disappear when claimed',()=>{
  const scene=new T.Scene(),view=new PickupView(scene)
  const me={x:0,y:0,z:6,hp:60}
  const loot=['health','armor','health'].map((source,id)=>({source,id,x:id*3,y:0,z:0}))
  view.update({loot},me,0)
  const first=view.items.get('health:0'),second=view.items.get('armor:1')
  assert.equal(view.items.size,3)
  assert.equal(first.model.geometry,view.items.get('health:2').model.geometry)
  assert.notEqual(first.model.geometry,second.model.geometry)
  assert.notEqual(recoveryMark('health').color,recoveryMark('armor').color)
  for(const entry of [first,second]){
    const bounds=new T.Box3().setFromObject(entry.model)
    assert.ok(bounds.min.y>.18&&bounds.max.y<1.2)
    assert.ok(Number.isFinite(entry.model.quaternion.w))
    assert.equal(entry.model.geometry.attributes.color.count,entry.model.geometry.attributes.position.count)
  }
  const height=second.model.position.y
  view.update({loot:loot.slice(1)},me,.25)
  assert.equal(first.group.parent,null)
  assert.equal(view.items.size,2)
  assert.notEqual(second.model.position.y,height)
  view.update({loot:[]},me,1)
  assert.equal(view.root.children.length,0)
  view.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(view.bases.size,0)
})
