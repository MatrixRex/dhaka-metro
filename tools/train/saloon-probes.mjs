/** Refresh just the passenger row of the interior probe atlases with the project's baker.
 *  The driver's row (row 0, see cab-probes.mjs) is kept pixel for pixel. */
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// The atlases are briefly locked on Windows while Vite or a scanner reads them: retry.
async function copy(from, to) {
  for (let i = 0; ; i++)
    try {
      return copyFileSync(from, to)
    } catch (e) {
      if (i > 20) throw e
      await new Promise((r) => setTimeout(r, 500))
    }
}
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
    const old = join(tmpdir(), 'mrt6-probe-old.webp'),
      next = join(tmpdir(), 'mrt6-probe-new.webp')
    await copy(path, old)
    execFileSync(
      'magick',
      [
        '(',
        old,
        '-crop',
        '1152x192+0+0',
        '+repage',
        ')',
        '(',
        'webp:-',
        '-crop',
        '1152x192+0+192',
        '+repage',
        ')',
        '-append',
        '-define',
        'webp:lossless=true',
        next,
      ],
      { input: Buffer.from(result.split(',')[1], 'base64') },
    )
    await copy(next, path)
    console.log(path)
  }
} finally {
  await browser.close()
}
