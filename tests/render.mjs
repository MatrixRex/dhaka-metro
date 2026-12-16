import { chromium } from 'playwright'
import { join } from 'node:path'
const [mode = 'auto', w = '1440', h = '900'] = process.argv.slice(2)
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', ...(mode === 'nvidia' ? ['--force-high-performance-gpu'] : [])],
})
try {
  const p = await browser.newPage({ viewport: { width: +w, height: +h } })
  let n = 0
  p.on('pageerror', (e) => console.log('ERROR', e))
  p.on('console', (msg) => {
    if (n++ < 15) console.log(msg.type(), msg.text().slice(0, 430))
  })
  await p.route('**/*', async (r) => {
    const rel = new URL(r.request().url()).pathname.slice('/game/'.length)
    if (rel.includes('..')) return r.abort()
    await r.fulfill({ path: join(process.cwd(), 'dist', rel || 'index.html') })
  })
  p.setDefaultTimeout(120000)
  const start = Date.now()
  await p.goto('http://localhost:4107/game/' + (mode === 'gl' ? '?renderer=webgl' : ''))
  await p.waitForSelector('#load', { state: 'detached', timeout: 90000 }).catch(() => {})
  console.log('ready', Date.now() - start)
  await p.waitForTimeout(700)
  await p.screenshot({ path: mode + '.jpg', quality: 93 })
  if (mode === 'quick') {
    for (const key of ['2', '4', '3', '1']) {
      await p.keyboard.press(key)
      if (key === '1') {
        await p.mouse.move(665, 440)
        await p.mouse.down()
        await p.mouse.move(823, 450, { steps: 6 })
        await p.mouse.up()
        await p.mouse.wheel(0, -330)
      }
      await p.waitForTimeout(380)
      await p.screenshot({ path: 'view' + key + '.jpg', quality: 92 })
    }
  } else if (await p.locator('#load').count()) {
    console.log(await p.locator('#load').innerText())
    process.exitCode = 1
  } else {
    await p.keyboard.press('Enter')
    await p.keyboard.press('a')
    console.log(
      'fps',
      await p.evaluate(async () => {
        let t = performance.now(),
          a = t,
          n = 0
        const bins = []
        while (performance.now() - t < 8000) {
          await new Promise(requestAnimationFrame)
          n++
          if (performance.now() - a > 999) {
            bins.push([n, document.querySelector('canvas').width])
            n = 0
            a = performance.now()
          }
        }
        return bins
      }),
    )
    await p.locator('#settings').click()
    console.log(await p.locator('#modal').innerText())
    await p.locator('#back').click()
    await p.keyboard.press('2')
    await p.waitForTimeout(650)
    await p.screenshot({ path: mode + '-cab.jpg', quality: 90 })
  }
} finally {
  await browser.close()
}
