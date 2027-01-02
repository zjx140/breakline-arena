import {build} from 'esbuild'
import {readFile, writeFile} from 'node:fs/promises'
const [html,css,alertCSS,streakCSS,resultCSS,roundCSS,economyCSS,accountCSS,socialCSS,waitingCSS,license,wireLicense,video,png,bundle]=await Promise.all([
  readFile('src/template.html','utf8'),readFile('src/game.css','utf8'),readFile('src/alert.css','utf8'),
  readFile('src/streak.css','utf8'),readFile('src/results.css','utf8'),readFile('src/rounds.css','utf8'),readFile('src/economy.css','utf8'),readFile('src/account.css','utf8'),readFile('src/social.css','utf8'),
  readFile('src/waiting-room.css','utf8'),readFile('node_modules/three/LICENSE','utf8'),
  readFile('node_modules/@msgpack/msgpack/LICENSE','utf8'),
  readFile('assets/loading.mp4','base64'),
  readFile('assets/harbor.png','base64'),build({entryPoints:['src/game.js'],bundle:true,write:false,minify:true,loader:{'.webp':'dataurl'},legalComments:'inline',target:'es2020',format:'iife'})
])
const page=html.replace('/*STYLE*/',()=>css.replace('harbor.png','data:image/png;base64,'+png)+'\n'+[alertCSS,streakCSS,resultCSS,roundCSS,economyCSS,accountCSS,socialCSS,waitingCSS].join('\n'))
  .replace('/*FILM*/',()=>video)
  .replace('/*GAME*/',()=>bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'))
await writeFile('index.html',(page+'\n<!--\n'+license+'\n@msgpack/msgpack\n'+wireLicense+'\n-->\n').replaceAll('\r\n','\n'))
console.log('Built standalone index.html ('+(Buffer.byteLength(page)/1048576).toFixed(2)+' MiB)')
