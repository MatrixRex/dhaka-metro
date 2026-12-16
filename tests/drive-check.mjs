import { chromium } from 'playwright'
import { join } from 'node:path'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu'] })
try {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  p.on('pageerror', (e) => console.log('ERROR', e))
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) console.log(m.text().slice(0, 320))
  })
  await p.route('**/*', (r) => {
    const rel = new URL(r.request().url()).pathname.slice('/play/'.length)
    return rel.includes('..')
      ? r.abort()
      : r.fulfill({ path: join(process.cwd(), 'dist', rel || 'index.html') })
  })
  await p.addInitScript(() => localStorage.setItem('dhaka-metro.route', '{"from":0,"to":2}'))
  await p.goto('http://localhost:4107/play/')
  await p.locator('#start').click()
  await p.evaluate(() => {
    window.perfs = []
    let a = performance.now(),
      n = 0
    function track(t) {
      if (t - a >= 1000) {
        perfs.push([n, document.querySelector('canvas').width, document.querySelector('#distance').innerText])
        a = t
        n = 0
      }
      n++
      requestAnimationFrame(track)
    }
    requestAnimationFrame(track)
  })
  for (let i = 0; i < 2; i++) {
    if (i > 0) await p.keyboard.press('2')
    // Hold below the current and coming limits until the station brake is due.
    await p.waitForFunction(
      () => {
        const text = (id) => document.getElementById(id).textContent
        if (text('notice').includes('Press B now')) return true
        const speed = +text('speed'),
          ahead = text('ahead').match(/Limit (\d+) km\/h in (\d+) m/)
        let limit = +text('limit')
        if (ahead && +ahead[2] < 400) limit = Math.min(limit, +ahead[1])
        const notch = speed > limit - 2 ? -4 : speed < limit - 8 ? 4 : 0
        document.querySelector('[data-notch="' + notch + '"]').click()
      },
      null,
      { timeout: 150000, polling: 100 },
    )
    await p.keyboard.press('b')
    await p.waitForFunction(() => parseFloat(document.querySelector('#distance').innerText) <= 70, null, {
      timeout: 45000,
    })
    await p.screenshot({ path: 'approach' + i + '.jpg' })
    await p.waitForFunction(() => document.querySelector('#notice').innerText.includes('open doors'), null, {
      timeout: 30000,
    })
    console.log(
      'stop',
      i,
      await p.locator('#distance').innerText(),
      await p.evaluate(() => {
        const r = perfs.splice(0)
        return { frames: r.map((f) => f[0]).sort((a, b) => a - b), width: Math.min(...r.map((f) => f[1])) }
      }),
    )
    await p.keyboard.press('t')
    await p.waitForTimeout(2800)
    await p.screenshot({ path: 'boarding' + i + '.jpg', quality: 91 })
    await p.waitForFunction(
      () => document.querySelector('#notice').innerText.toLowerCase().includes('close doors'),
      null,
      { timeout: 9000 },
    )
    await p.keyboard.press('t')
    await p.waitForTimeout(3000)
  }
  console.log(await p.locator('dialog').innerText())
} finally {
  await browser.close()
}
