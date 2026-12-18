import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'

export async function fixtureSource(){
  const game=await readFile('src/game.js','utf8')
  return game.replace("from './room-link.js'","from '../tests/fixture-link.js'")
}
let page
export function fixturePage(){
  return page??=compile()
}
async function compile(){
  const [html,game]=await Promise.all([readFile('index.html','utf8'),fixtureSource()])
  const bundle=await build({stdin:{contents:game,resolveDir:resolve('src')},bundle:true,
    format:'iife',minify:true,target:'es2020',write:false,loader:{'.webp':'dataurl'}})
  return html.slice(0,html.indexOf('<script>'))+'<script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
}
