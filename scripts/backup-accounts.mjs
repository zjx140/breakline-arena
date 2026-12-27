import {DatabaseSync,backup} from 'node:sqlite'
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import {mkdir,open} from 'node:fs/promises'

const dir=process.env.BREAKLINE_DATA_DIR??fileURLToPath(new URL('../.breakline/center',import.meta.url))
const folder=resolve(process.argv[2]??join(dir,'backups'))
const file=join(folder,'accounts-'+new Date().toISOString().replace(/[:.]/g,'-')+'.sqlite')
const live=new DatabaseSync(resolve(dir,'accounts.sqlite'),{readOnly:true})
try{
  await mkdir(folder,{recursive:true,mode:0o700})
  await (await open(file,'wx',0o600)).close()
  await backup(live,file)
}finally{live.close()}

// A restored copy must not resurrect login sessions or room admission keys.
// Work only on the new, exclusively created copy.
const copy=new DatabaseSync(file)
try{
  copy.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; DELETE FROM sessions; DELETE FROM matches; VACUUM;')
  if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('备份一致性检查失败')
  const count=table=>copy.prepare('SELECT count(*) AS n FROM '+table).get().n
  console.log('备份已校验',file)
  console.log('账号',count('accounts'),'交易',count('ledger'),'小局结算',count('results'))
}finally{copy.close()}
