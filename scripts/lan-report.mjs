import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

const [page,effects,match]=await Promise.all([
  readFile('scripts/lan-report.html','utf8'),
  readFile('.qa/lan-effects.json','utf8').then(JSON.parse),
  readFile('.qa/lan-match.json','utf8').then(JSON.parse)
])
assert.ok(match.aligned>0&&match.clients.length===3)
const snapshots=await Promise.all(['flash','smoke','orb'].map(async kind=>{
  const {tick,blast,counts}=effects[kind]
  assert.equal(counts.length,5)
  const roles=await Promise.all(counts.map(async({changed},i)=>{
    const path='.qa/sync-'+kind+'-'+i
    assert.ok(i===3?changed===0:changed>65)
    const [active,control]=await Promise.all(['','-control'].map(async suffix=>
      'data:image/jpeg;base64,'+await readFile(path+suffix+'.jpg','base64')))
    return {active,control,changed}
  }))
  return {kind,tick,ms:Math.round(blast.age*1000),roles}
}))
const data=JSON.stringify({snapshots,match}).replaceAll('<','\\u003c')
const output=page.replace('/*CAPTURES*/',()=>data)
await writeFile('局域网同步实测.html',output)
console.log('Built 局域网同步实测.html with original WebGL captures and',match.aligned,'matched broadcasts')
