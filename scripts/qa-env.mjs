// Keep host database and deployment credentials out of browsers, Docker
// commands and local game servers. Add back only the specific test secret
// each child needs. Environment names are case-insensitive on Windows.
export function qaEnv(source=process.env){
  const env={...source}
  for(const key of Object.keys(env)){
    if(/^(?:QA_DATABASE|DATABASE_|POSTGRES_|PG[A-Z_]|NEON_|VERCEL_|BREAKLINE_TEST_PG|BREAKLINE_TLS_)/i.test(key)||
       /(?:^|_)(?:TOKEN|PASSWORD|SECRET|API_KEY|PRIVATE_KEY)$/i.test(key))delete env[key]
  }
  return env
}

export function localServerEnv(cluster,source=process.env){
  const env=qaEnv(source)
  if(cluster){
    const url=source.BREAKLINE_TEST_PG
    if(!url||new URL(url).hostname!=='127.0.0.1')throw Error('需要独立的本机测试库')
    env.BREAKLINE_TEST_PG=url
  }
  return env
}
