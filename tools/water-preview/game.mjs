// Stills of the water in the running game (`npm run dev`), saved to Docs/Features/water/shots/.
// The free camera is handed to the page by patching flycam.ts as it is served.
//   node tools/water-preview/game.mjs
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { resolve } from 'node:path'

// The longest shore edges of the biggest lakes near the line, with the way into the water.
const bytes = gunzipSync(readFileSync('public/route/corridor.bin.gz'))
const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
const length = new DataView(data).getUint32(0, true)
const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)))
const words = new Int16Array(data, 4 + length)
const lakes = []
for (const [ox, oz, offset, size] of header.chunks)
  for (let i = offset; i < offset + size; ) {
    const kind = words[i++]
    i += 2
    for (let r = 0, rings = words[i++]; r < rings; r++) {
      const points = words[i++]
      const ring = Array.from({ length: points }, () => [ox + words[i++] / 10, oz + words[i++] / 10])
      if (kind === 2 && r === 0) lakes.push({ ring, near: Math.hypot(ring[0][0] - ox, ring[0][1] - oz) })
    }
  }
const area = (ring) => Math.abs(ring.reduce((a, [x, z], i) => a + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * z, 0)) / 2
lakes.sort((a, b) => area(b.ring) - area(a.ring))
// The line runs past the chunk origins.
const off = (x, z) => Math.min(...header.chunks.map(([ox, oz]) => Math.hypot(x - ox, z - oz)))
const views = lakes
  .map(({ ring }) => {
    const turn = ring.reduce((a, [x, z], i) => a + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * z, 0) > 0 ? 1 : -1
    let best
    ring.forEach(([x, z], i) => {
      const [bx, bz] = ring[(i + 1) % ring.length]
      const l = Math.hypot(bx - x, bz - z)
      const v = { l, x: (x + bx) / 2, z: (z + bz) / 2, ix: (-(bz - z) / l) * turn, iz: ((bx - x) / l) * turn }
      if (off(v.x, v.z) < 220 && (!best || l > best.l)) best = v
    })
    return best
  })
  .filter((v) => v && v.l > 25)
  .slice(0, 2)

const OUT = resolve('Docs/Features/water/shots')
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--force-high-performance-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=d3d11'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await page.route(/\/src\/flycam\.ts/, async (route) => {
  const response = await route.fetch()
  const body = (await response.text()).replace(/const held = /, 'window.__fly = { position, rotation }\n  const held = ')
  await route.fulfill({ response, body })
})
// The city is built round the train; here it has to follow the camera instead.
await page.route(/\/src\/world\.ts/, async (route) => {
  const response = await route.fetch()
  const body = (await response.text()).replace('const p = s.position;', 'const p = fly.active ? fly.chainage : s.position;')
  await route.fulfill({ response, body })
})
await page.goto('http://localhost:5173/?hour=15.5&timespeed=0')
await page.waitForFunction(() => window.__fly, null, { timeout: 90000 })
await page.waitForTimeout(8000)
await page.getByRole('button', { name: 'Practice' }).click()
await page.waitForTimeout(3000)
await page.keyboard.press('v')
await page.waitForTimeout(3000)
for (const [n, v] of views.entries())
  for (const [name, back, high, pitch] of [['bank', 22, 7, -0.2], ['air', 110, 70, -0.38]]) {
    await page.evaluate(
      ([v, back, high, pitch]) => {
        window.__fly.position.set(v.x - v.ix * back, -14 + high, v.z - v.iz * back)
        window.__fly.rotation.set(pitch, Math.atan2(-v.ix, -v.iz) + 0.5, 0, 'YXZ')
      },
      [v, back, high, pitch],
    )
    // A tap of a movement key makes the city follow the camera.
    await page.keyboard.press('KeyE', { delay: 60 })
    await page.waitForTimeout(9000)
    const file = resolve(OUT, `game-${n}-${name}.png`)
    await page.screenshot({ path: file })
    console.log(file)
  }
if (errors.length) console.log('Console:\n' + errors.join('\n'))
await browser.close()
