// Shapes one line of Bangla with HarfBuzz, in headless Chrome, for letter.py.
// Reads {text, font, weight, size, outline} as JSON on stdin and writes a PNG to stdout:
// red is the letters, green the letters grown by the outline, both on black.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'

const job = JSON.parse(readFileSync(0, 'utf8'))
job.url = 'data:font/woff2;base64,' + readFileSync(job.font).toString('base64')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const png = await page.evaluate(async ({ text, url, weight, size, outline }) => {
    const face = await new FontFace('Sign', `url(${url})`, { weight: String(weight) }).load()
    document.fonts.add(face)
    const font = `${weight} ${size}px Sign`
    const probe = document.createElement('canvas').getContext('2d')
    probe.font = font
    // A missing glyph would fall back to another font without a word.
    for (const ch of new Set(text)) {
      if (ch === ' ') continue
      probe.font = `${weight} ${size}px Sign, monospace`
      const a = probe.measureText('ক' + ch).width
      probe.font = `${weight} ${size}px Sign, serif`
      if (a !== probe.measureText('ক' + ch).width) throw new Error('The font lacks ' + ch)
    }
    probe.font = font
    const m = probe.measureText(text)
    const pad = Math.ceil(outline + size * 0.06)
    const w = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + 2 * pad
    const h = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + 2 * pad
    const layer = (stroke) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d')
      g.font = font
      g.fillStyle = g.strokeStyle = '#fff'
      const at = [m.actualBoundingBoxLeft + pad, m.actualBoundingBoxAscent + pad]
      g.fillText(text, ...at)
      if (stroke) {
        g.lineJoin = 'round'
        g.lineWidth = stroke * 2
        g.strokeText(text, ...at)
      }
      return g.getImageData(0, 0, w, h).data
    }
    const fill = layer(0)
    const wide = layer(outline)
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')
    const out = g.createImageData(w, h)
    for (let i = 0; i < out.data.length; i += 4) {
      out.data[i] = fill[i + 3]
      out.data[i + 1] = wide[i + 3]
      out.data[i + 3] = 255
    }
    g.putImageData(out, 0, 0)
    return c.toDataURL('image/png').split(',')[1]
  }, job)
  process.stdout.write(Buffer.from(png, 'base64'))
} finally {
  await browser.close()
}
