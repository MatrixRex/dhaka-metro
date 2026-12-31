// Screenshots of the Shopfronts adapter: the camera presets, single and row, open and closed, day and night.
// Starts its own dev server on the port and stops it at the end:
//   node tools/studio/verify-shopfront.mjs [port] [outDir]
import { chromium } from 'playwright'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const port = process.argv[2] ?? '5349'
const out = resolve(process.argv[3] ?? 'Docs/Features/shopfronts/previews')
mkdirSync(out, { recursive: true })

const server = spawn(`npx vite --port ${port} --strictPort`, { shell: true, stdio: 'ignore' })
const stop = () => {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /t /f`, { stdio: 'ignore' })
    else server.kill()
  } catch {
    // Already gone.
  }
}

const problems = []
let browser
try {
  const url = `http://localhost:${port}/tools/studio/index.html?adapter=shopfront&hour=13`
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break
    if (i > 60) throw new Error('the dev server did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && problems.push(`${m.type()}: ${m.text().slice(0, 900)}`))
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
  await page.goto(url)
  await page.waitForFunction(() => window.__shopfront && document.getElementById('viewport-overlay')?.hidden === true, null, { timeout: 90000 }).catch(async (e) => {
    console.log(problems.join('\n'), await page.textContent('#overlay-card'))
    throw e
  })

  const names = ['front', 'street', 'train', 'counter', 'signboard', 'allsigns']
  const shoot = async (name, patch, hour, presets = [0, 1, 2]) => {
    await page.evaluate(({ patch, hour }) => {
      window.__studio.stage.setHour(hour, 0)
      window.__shopfront.set(patch)
    }, { patch, hour })
    // the panel's refresh rebuilds once more and may move the camera
    await page.waitForTimeout(900)
    for (const i of presets) {
      await page.evaluate((i) => window.__shopfront.preset(i), i)
      await page.waitForTimeout(900)
      await page.screenshot({ path: resolve(out, `${name}-${names[i]}.png`) })
    }
    console.log(name, await page.textContent('#stats-hud'))
  }
  // a seed whose unit has a lightbox
  const boxed = await page.evaluate(async () => {
    const { planShop } = await import('/src/shopgen/layout.ts')
    for (let seed = 1; seed < 500; seed++) {
      const p = planShop({ seed, width: 3, state: 'open', awning: 'auto', catalogue: [] })
      if (p.signs[0].lightbox && p.signs[0].layout === 'plain') return seed
    }
    return 7
  })
  for (const [tag, hour] of [['day', 13], ['dusk', 17.6], ['night', 21]]) {
    await shoot(`${tag}-single`, { row: false, state: 'open', seed: 7, awning: 'auto', lod: 'auto' }, hour)
    await shoot(`${tag}-row`, { row: true, count: 6, mix: true }, hour)
  }
  for (const seed of [3, 12, 21]) await shoot(`day-seed${seed}`, { row: false, seed }, 13, [0, 3])
  await shoot('night-closeup', { seed: 7 }, 21, [3])
  await shoot('night-lightbox', { seed: boxed }, 21, [4])
  await shoot('day-lightbox', {}, 13, [4])
  await shoot('day-closed', { state: 'closed', seed: 7 }, 13, [0, 1])
  await shoot('day-signs', { row: true, count: 10, seed: 7, state: 'open' }, 13, [5, 0])
  await shoot('night-signs', {}, 21, [5])
  await shoot('day-lod1', { row: true, count: 6, lod: 1 }, 13, [1])
} finally {
  await browser?.close()
  stop()
}
console.log(problems.length ? problems.join('\n') : 'no console errors or warnings')
