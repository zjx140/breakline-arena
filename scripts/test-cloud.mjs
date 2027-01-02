// A disposable loopback-only database. Never use the production URL or
// an existing database for integration tests that create accounts.
import {spawnSync} from 'node:child_process'
import {withTestPostgres} from './qa-postgres.mjs'
import {qaEnv} from './qa-env.mjs'

await withTestPostgres(async url=>{
  const env={...qaEnv(),BREAKLINE_TEST_PG:url}
  function run(...args){
    const test=spawnSync(process.execPath,args,{windowsHide:true,stdio:'inherit',env})
    if(test.status!==0)throw Error('云端测试未通过 '+args[0])
  }
  run('tests/browser/online.mjs','--cluster')
  run('tests/browser/waiting-room.mjs','--cluster')
  run('tests/browser/mesh-gate.mjs','--cluster')
  run('tests/browser/online.mjs','--cluster','--rollover')
  run('tests/browser/accounts.mjs','--cluster','--full')
})
