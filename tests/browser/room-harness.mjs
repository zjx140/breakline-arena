import {fixtureSource} from '../fixture-page.mjs'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {build} from 'esbuild'

// Use a real loopback host and isolated wallets. Append measurement hooks
// only to the test pages so the shipped game exposes no debug controls.
export async function roomHarness(file,hooks,full,exercise){
  await mkdir('.qa',{recursive:true})
  const [template,game,wallets]=await Promise.all([readFile('index.html','utf8'),fixtureSource(),
    mkdtemp(resolve('.qa/observer-wallets-'))])
  const code=await build({stdin:{contents:game+'\n;'+hooks,resolveDir:resolve('src')},bundle:true,
    write:false,format:'iife',target:'es2020',minify:true,loader:{'.webp':'dataurl'}})
  const html=template.slice(0,template.indexOf('<script>'))+'<script>'+code.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
  // Let the host bind an available port atomically. A port released by
  // a probe can already be unavailable by the time the child starts.
  const server=fork(new URL(file),['--host'],{windowsHide:true,stdio:['ignore','pipe','inherit','ipc'],
    env:{...process.env,PORT:'0',BREAKLINE_WALLET_DIR:wallets}})
  const stopped=once(server,'exit'),pages=[],errors=[]
  const seats=full?[0,5,1,6,2,7,3,8,4,9]:[0,5,1]
  const all=fn=>Promise.all(pages.map(fn))
  const command=async data=>{
    const answer=once(server,'message',{signal:AbortSignal.timeout(20000)})
    server.send(data)
    return (await answer)[0]
  }
  let browser
  try{
    const [line]=await Promise.race([once(server.stdout,'data',{signal:AbortSignal.timeout(15000)}),stopped.then(()=>assert.fail('Room host failed'))])
    const port=Number(line.toString().match(/127\.0\.0\.1:(\d+)/)?.[1])
    assert.ok(port>0,'No loopback port in host startup message')
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    for(const id of seats){
      const p=await browser.newPage({viewport:{width:full?480:640,height:full?300:400},reducedMotion:'no-preference'})
      p.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,300))})
      p.on('websocket',ws=>ws.on('socketerror',msg=>errors.push(String(msg))))
      p.on('console',msg=>{if(/shader error|invalid_operation|invalid_framebuffer/i.test(msg.text()))errors.push(msg.text().slice(0,180))})
      p.setDefaultTimeout(20000)
      await p.addInitScript(()=>localStorage.setItem('breakline-v1',JSON.stringify({name:'Observer',quality:0,music:false,muted:true})))
      await p.goto('http://127.0.0.1:'+port)
      await p.setContent(html)
      for(const q of ['#mode','[data-action=m1]','[data-action=confirm]','#start'])await p.click(q)
      await p.waitForFunction(()=>Number.isInteger(window.currentSeat?.())&&!document.getElementById('game').hidden)
      assert.equal(await p.evaluate(()=>window.currentSeat()),id)
      pages.push(p)
      console.log('Connected seat',id)
    }
    await exercise({pages,seats,command,all,errors})
    assert.deepEqual(errors,[])
  }finally{
    await browser?.close()
    server.kill()
    await stopped
  }
}
