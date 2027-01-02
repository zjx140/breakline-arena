// The only remote test process that receives Vercel environment variables.
// Its caller accepts a fixed JSON status, never raw CLI or Postgres output.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {cleanup,preflight,requireQA,withDatabase} from './database.mjs'

const [mode,dir]=process.argv.slice(2)
const read=name=>JSON.parse(readFileSync(join(dir,name),'utf8'))
const report=value=>console.log('BREAKLINE_QA '+JSON.stringify(value))
try{
  const url=process.env.QA_DATABASE_URL||process.env.DATABASE_URL_UNPOOLED||process.env.POSTGRES_URL_NON_POOLING
  requireQA(url,'no-database')
  const result=await withDatabase(url,async(db,database)=>{
    if(mode==='prepare'){
      const plan=await preflight(db,database,read('plan.json'))
      writeFileSync(join(dir,'armed.json'),JSON.stringify(plan),{flag:'wx',mode:0o600,flush:true})
      return {prepared:true}
    }
    requireQA(mode==='finish','bad-mode')
    const run=read('armed.json')
    const proofs=run.names.map((_,i)=>existsSync(join(dir,i+'.json'))?read(i+'.json'):null)
    return cleanup(db,database,run,proofs)
  })
  report({ok:true,result})
}catch(error){
  report({ok:false,error:error.guard||error.code||'db-error'})
  process.exitCode=1
}
