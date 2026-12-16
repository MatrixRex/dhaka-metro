import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu'] })
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(95000)
  const start = Date.now()
  p.on('pageerror', (e) => console.log('ERROR', e.message.slice(0, 420)))
  p.on('console', (m) => {
    if (m.type() !== 'debug') console.log(m.type(), m.text().slice(0, 320))
  })
  await p.addInitScript(() => {
    const mo = new MutationObserver(() => {
      const stage =
        document.querySelector('#stage')?.textContent ||
        document.querySelector('#load')?.innerText?.slice(0, 64)
      if (window.lastStage !== stage) {
        window.lastStage = stage
        console.log('stage', Math.round(performance.now()), stage)
      }
    })
    mo.observe(document, { childList: true, subtree: true, characterData: true })
  })
  const url = process.argv[2] || pathToFileURL('Dhaka Metro.html').href
  await p.goto(url, { waitUntil: 'commit' })
  await p.waitForSelector('#load', { state: 'visible', timeout: 9000 }).catch(() => {})
  await p.waitForSelector('body canvas', { state: 'visible', timeout: 65000 }).catch(() => {})
  await p.waitForFunction(
    () => !document.querySelector('#load') || document.querySelector('#load[data-error]'),
    null,
    { timeout: 90000 },
  )
  console.log('elapsed', Date.now() - start)
  await p.screenshot({ path: 'initial.jpg', quality: 88 })
  if (await p.locator('#load').count()) {
    console.log(await p.locator('#load').innerText())
    process.exitCode = 1
  } else {
    await p.locator('#start').click()
    await p.keyboard.press('a')
    await p.waitForTimeout(1600)
    console.log('speed', await p.locator('#speed').textContent())
    await p.locator('#settings').click()
    console.log(await p.locator('#modal').innerText())
    await p.locator('#back').click()
    await p.keyboard.press('2')
    await p.waitForTimeout(550)
    await p.screenshot({ path: 'cabin.jpg', quality: 85 })
  }
} finally {
  await browser.close()
}
