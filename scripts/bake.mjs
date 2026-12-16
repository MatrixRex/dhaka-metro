import { build } from 'vite'
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Bake once after editing the train. The static game only needs the resulting atlas.
const bundle = await build({
  configFile: false,
  build: { write: false, lib: { entry: 'scripts/interiors.js', name: 'interiors', formats: ['iife'] } },
})
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu'] })
try {
  const page = await browser.newPage()
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    if (!/^\/materials\/[a-z]+-\d\.webp$/.test(path)) return route.abort()
    return route.fulfill({ path: join('public', path) })
  })
  await page.goto('http://bake.test/')
  await page.addScriptTag({ content: bundle[0].output[0].code })
  const atlas = await page.evaluate(() => interiors.bake())
  if (!atlas.startsWith('data:image/webp;base64,')) throw new Error('WebP encoding failed')
  writeFileSync('public/materials/interiors.webp', Buffer.from(atlas.split(',')[1], 'base64'))
} finally {
  await browser.close()
}
