import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const url = process.argv[2] || pathToFileURL('Dhaka Metro.html').href
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu'] })
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 400))
  })
  const start = Date.now()
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(
    () => !document.querySelector('#load') || document.querySelector('#load[data-error]'),
    null,
    { timeout: 90000 },
  )
  if (await page.locator('#load').count()) throw new Error(await page.locator('#load').innerText())
  console.log('Load (ms)', Date.now() - start)
  await page.locator('#settings').click()
  console.log('Renderer', await page.locator('#gpu').textContent())
  await page.locator('#back').click()

  // Keep a continuous clock so the frame spanning keydown is included, even if
  // Playwright receives the keyboard response only after a long frame.
  await page.evaluate(() => {
    let last = performance.now()
    let sample
    function tick() {
      const now = performance.now()
      if (sample) {
        const { gaps, start, resolve } = sample
        gaps.push(now - last)
        if (now - start >= 500 && gaps.length >= 8) {
          gaps.sort((a, b) => a - b)
          resolve({
            frames: gaps.length,
            medianMs: Math.round(gaps[Math.floor(gaps.length / 2)]),
            peakMs: Math.round(gaps.at(-1)),
          })
          sample = null
        }
      }
      last = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    window.measure = () => {
      window.result = new Promise((resolve) => {
        sample = { start: performance.now(), gaps: [], resolve }
      })
    }
    window.addEventListener('keydown', (event) => {
      if (/^[1-4]$/.test(event.key)) window.measure()
    }, true)
  })

  for (const phase of ['idle', 'driving']) {
    if (phase === 'driving') {
      await page.locator('#start').click()
      await page.keyboard.press('a')
    }
    await page.waitForTimeout(700)
    const rows = []
    let previous = '1'
    for (const key of ['', '2', '3', '4', '1', '4', '2', '1']) {
      if (key) await page.keyboard.press(key)
      else await page.evaluate(() => window.measure())
      const timing = await page.evaluate(() => window.result)
      const cab = await page.evaluate(() => document.body.classList.contains('cab'))
      assert.equal(cab, key === '2')
      rows.push({ view: key ? previous + '→' + key : 'baseline', ...timing })
      if (key) previous = key
    }
    console.log(phase)
    console.table(rows)
  }
  assert.ok(Number(await page.locator('#speed').textContent()) > 0)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
