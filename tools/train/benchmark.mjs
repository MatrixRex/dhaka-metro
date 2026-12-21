import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'
const browser = await chromium.launch({ channel: 'chrome' })
const cab = process.argv.includes('--cab')
try {
  const viewport = cab ? { width: 1280, height: 720 } : { width: 1360, height: 850 }
  const page = await browser.newPage({ viewport })
  page.on('pageerror', (e) => console.error(e.message))
  await page.routeWebSocket(/\?token=/, (socket) => socket.onMessage(() => {}))
  await page.goto((process.env.STUDIO ?? 'http://localhost:5173') + '/?hour=14&timespeed=0', {
    waitUntil: 'commit',
  })
  await page.waitForSelector('#load', { state: 'detached', timeout: 180000 })
  await page.waitForFunction(() => window.__dev?.setHour)
  await page.keyboard.press('F2')
  await page.keyboard.press(cab ? '2' : '1')
  const data = await page.evaluate(async () => {
    const gl = document.querySelector('canvas').getContext('webgl2')
    const renderer = gl?.getExtension('WEBGL_debug_renderer_info')
    const frames = []
    for (let i = 0; i < 241; i++) {
      window.__dev.setHour(14, 0)
      frames.push(await new Promise(requestAnimationFrame))
    }
    const fps = [0, 1, 2].map((i) => 60000 / (frames[120 + 60 * i] - frames[60 + 60 * i]))
    return {
      size: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      gpu: renderer ? gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL) : null,
      fps,
      overall: 180000 / (frames[240] - frames[60]),
    }
  })
  console.log(data)
  const path = 'Docs/Features/train/previews/' + (cab ? 'cab/' : 'pass3/') + process.argv[2]
  writeFileSync(path + '.json', JSON.stringify(data, null, 2))
  await page.screenshot({ path: path + '.jpg', quality: 92 })
} finally {
  await browser.close()
}
