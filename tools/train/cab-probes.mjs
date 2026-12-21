/** Refresh just the driver's row using the project's existing interior probe baker. */
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  // Vite resolves the same top-level GLB imports used in the game.
  await page.goto((process.env.STUDIO ?? 'http://localhost:5173') + '/tools/studio/index.html?adapter=train')
  await page.waitForFunction(() => !!window.__studio)
  await page.evaluate(async () => {
    await window.__studio.ready
    const base = document.createElement('base')
    base.href = '/'
    document.head.prepend(base)
  })
  for (const night of [false, true]) {
    const result = await page.evaluate(async (night) => {
      const { bake } = await import('/scripts/interiors.js')
      return bake(night)
    }, night)
    const path = 'public/materials/interiors' + (night ? '-night' : '') + '.webp'
    // The driving compartment runs with the lights low. Preserve the existing
    // passenger row pixel-for-pixel, including the row boundary.
    const atlas = execFileSync(
      'magick',
      [
        'webp:-',
        '-crop',
        '1152x192+0+0',
        '+repage',
        '-colorspace',
        'RGB',
        '-evaluate',
        'multiply',
        night ? '0.19' : '0.72',
        '-colorspace',
        'sRGB',
        '(',
        path,
        '-crop',
        '1152x192+0+192',
        '+repage',
        ')',
        '-append',
        '-define',
        'webp:lossless=true',
        'webp:-',
      ],
      { input: Buffer.from(result.split(',')[1], 'base64') },
    )
    writeFileSync(path, atlas)
  }
} finally {
  await browser.close()
}
