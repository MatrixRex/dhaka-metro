import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {join} from 'node:path'
// Simulate a non-secure LAN origin without needing a server.
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu']})
try {
 const p=await browser.newPage({viewport:{width:1280,height:720}})
 let missing=true
 let resume
 const pause=new Promise(resolve=>{resume=resolve})
 await p.route('**/*', async r=>{
   const name=new URL(r.request().url()).pathname.slice('/game/'.length)||'index.html'
   if(name.includes('..'))return r.abort()
   if(name==='route/corridor.bin.gz'){
     if(missing)return r.abort()
     await pause
   }
   await r.fulfill({path:join('dist',name)})
 })
 await p.goto('http://metro.test/game/',{waitUntil:'commit'})
 await p.locator('#load[data-error]').waitFor({timeout:15000})
 assert.ok(await p.locator('#reload').isVisible())
 console.log('Failed asset:',await p.locator('#detail').innerText())
 missing=false
 await p.locator('#reload').click({noWaitAfter:true})
 await p.waitForFunction(()=>Number(document.querySelector('#meter')?.getAttribute('aria-valuenow'))>35&&!document.querySelector('#load[data-error]'))
 console.log('Paused asset:',await p.locator('#percent').textContent(),await p.locator('#detail').textContent())
 await p.screenshot({path:'loading.jpg',quality:93})
 resume()
 await p.locator('#load').waitFor({state:'detached',timeout:30000})
 await p.locator('#start').click()
 assert.equal(await p.evaluate(()=>window.isSecureContext),false)
 await p.locator('#settings').click()
 assert.match(await p.locator('#gpu').innerText(),/WebGL 2/)
 console.log('Retry passed on HTTP')
}finally{await browser.close()}
