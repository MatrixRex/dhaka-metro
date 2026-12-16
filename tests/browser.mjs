import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const dir = 'Docs/Features/drive/previews'
mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu'] })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 400))
  })
  p.on('request', (r) => {
    if (!/^(data:|blob:|file:)/.test(r.url())) errors.push('Unexpected remote request')
  })
  const url = pathToFileURL('Dhaka Metro.html').href
  const shot = async (name) => {
    await p.waitForTimeout(450)
    await p.screenshot({ path: dir + '/' + name + '.jpg', quality: 95 })
  }
  await p.goto(url)
  await p.waitForSelector('#load', { state: 'detached', timeout: 60000 })
  await shot('exterior')
  await p.locator('#challenge').click()
  await p.locator('#back').click()
  await p.waitForFunction(() => document.querySelector('#due').textContent.includes('Due in'))
  await p.keyboard.press('a')
  await p.keyboard.press('2')
  await shot('driver')
  await p.keyboard.press('4')
  await p.keyboard.press('F2')
  await shot('interior')
  await p.keyboard.press('F2')
  await p.keyboard.press('Escape')
  await p.locator('#reset').click()
  assert.equal(await p.locator('#speed').innerText(), '0')
  await p.locator('#start').click()
  await p.keyboard.press('b')
  await p.waitForFunction(() => document.querySelector('#state').textContent === 'B5')
  await p.keyboard.press('f')
  await p.keyboard.press('3')
  await p.locator('#settings').click()
  console.log(await p.locator('#gpu').innerText())
  await p.locator('[data-level="Low"]').click()
  await p.locator('#back').click()
  await p.waitForTimeout(500)
  console.log('Offline browser run', errors)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
