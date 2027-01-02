import {build} from 'esbuild'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join} from 'node:path'

// Deliberately stage only compiled game files, one server entry and its
// runtime dependencies. No local databases, logs, Git metadata or .env.
const stage='.qa/vercel-stage'
const publicDir=join(stage,'public')
await mkdir(join(publicDir,'art'),{recursive:true})
await mkdir(join(stage,'api'),{recursive:true})
const write=(name,data)=>writeFile(join(stage,name),data)
const files=[]
const html=(await readFile('index.html','utf8'))
  .replace('<head>','<head><meta name="breakline-center" content="1">')
  .replace(/data:(?:image|video)\/(png|webp|mp4);base64,([A-Za-z0-9+/=]+)/g,(_,format,body)=>{
    const url='/art/'+createHash('sha256').update(body).digest('hex')+'.'+format
    files.push(write('public'+url,Buffer.from(body,'base64')))
    return url
  })
await Promise.all(files)
await write('public/index.html',html)
const lock=JSON.parse(await readFile('package-lock.json','utf8'))
const dependencies=Object.fromEntries(['pg','ws'].map(name=>[name,lock.packages['node_modules/'+name].version]))
await write('package.json',JSON.stringify({private:true,type:'module',engines:{node:'26.x'},dependencies}))
await write('.vercelignore','.env*\n*.sqlite*\n*.log\nnode_modules/\n')
await write('vercel.json',JSON.stringify({
  framework:null,outputDirectory:'public',regions:['sin1'],fluid:true,
  functions:{'api/center.js':{maxDuration:300}},
  rewrites:[
    {source:'/signal',destination:'/api/center?op=signal'},
    {source:'/presence',destination:'/api/center?op=presence'},
    {source:'/healthz',destination:'/api/center?op=healthz'},
    {source:'/api/:op',destination:'/api/center?op=:op'}
  ],
  headers:[
    {source:'/(.*)',headers:[
      {key:'X-Content-Type-Options',value:'nosniff'},{key:'Referrer-Policy',value:'no-referrer'},
      {key:'Content-Security-Policy',value:"frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; script-src-attr 'none'"}]},
    {source:'/art/(.*)',headers:[{key:'Cache-Control',value:'public, max-age=31536000, immutable'}]}
  ]
},null,2))
await build({stdin:{resolveDir:process.cwd(),contents:`
  import {cloudServer} from './server/cloud.mjs'
  const {server}=cloudServer({
    url:process.env.DATABASE_URL_UNPOOLED||process.env.POSTGRES_URL_NON_POOLING,
    stun:process.env.BREAKLINE_STUN||undefined
  })
  export default server
`},bundle:true,platform:'node',target:'node26',format:'esm',packages:'external',outfile:join(stage,'api/center.js')})
console.log('Cloud build ready:',stage,files.length,'art assets')
