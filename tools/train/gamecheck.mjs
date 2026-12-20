import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  // Keep each capture on one build while other modules are being edited.
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (e) => console.error(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 1000))
  })
  await page.goto('http://localhost:5173/?hour=14&timespeed=0', { waitUntil: 'commit' })
  await page.waitForSelector('#load', { state: 'detached', timeout: 180000 })
  await page.waitForFunction(() => window.__dev?.setHour)
  const snap = async (name) => {
    await page.evaluate(async () => {
      for (let i = 0; i < 18; i++) await new Promise(requestAnimationFrame)
    })
    await page.screenshot({
      path:
        'Docs/Features/train/previews/' +
        (process.env.PASS3 ? 'pass3' : 'revision') +
        '/game-' +
        name +
        '.jpg',
      quality: 93,
    })
    console.log(name)
  }
  await page.keyboard.press('F2')
  await page.keyboard.press('1')
  await snap('day')
  if (process.env.PASS3) {
    await page.evaluate(() => window.__dev.setHour(17.5))
    await snap('dusk')
  }
  await page.evaluate(() => window.__dev.setHour(21))
  await snap('night')
  await page.keyboard.press('2')
  await snap('cab')
  await page.keyboard.press('4')
  await snap('saloon')
  await page.keyboard.press('1')
  await page.evaluate(() => window.__dev.setHour(10))
  await snap('exit')
} finally {
  await browser.close()
}
