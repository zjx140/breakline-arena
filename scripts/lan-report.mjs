import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

const [page,effects,match,peers]=await Promise.all([
  readFile('scripts/lan-report.html','utf8'),
  readFile('.qa/lan-effects.json','utf8').then(JSON.parse),
  readFile('.qa/lan-match.json','utf8').then(JSON.parse),
  readFile('.qa/p2p-report-full.json','utf8').then(JSON.parse)
])
assert.ok(match.aligned>0&&match.clients.length===3)
const links=peers.links.flat()
assert.equal(peers.count,10)
assert.equal(links.length,90)
assert.ok(links.every(l=>l.state==='open'&&l.protocol==='udp'&&l.type!=='relay'&&l.remote!=='relay'))
const roles=peers.record.filter(r=>['mesh','referee migrated','voluntary migration'].includes(r.label))
  .map(r=>({seat:r.lines[0][1],count:r.lines.length}))
assert.equal(new Set(roles.map(r=>r.seat)).size,3)
const direct={roles,links:links.length/2,elapsed:peers.elapsed}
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
const data=JSON.stringify({snapshots,match,direct}).replaceAll('<','\\u003c')
const output=page.replace('/*CAPTURES*/',()=>data)
await writeFile('局域网同步实测.html',output)
console.log('Built 局域网同步实测.html with original WebGL captures and',match.aligned,'matched broadcasts')
