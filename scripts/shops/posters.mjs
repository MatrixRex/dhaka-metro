// Writes the Bangla on the pharmacy's blank posters. Chromium shapes the script properly, which neither the image
// generator nor the packer can. Run after the poster sheet changes: node scripts/shops/posters.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const DIR = 'Docs/Features/shopfronts/art/pharmacy'
const font = readFileSync('node_modules/@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff2').toString('base64')
const sheet = readFileSync(`${DIR}/posters.jpeg`).toString('base64')

// per cell of the 3 x 2 sheet: lines as [words, height down the paper 0..1, size against its width, colour]
const WORDS = [
  [['আরোগ্য কফ সিরাপ', 0.13, 0.11, '#8c1d12'], ['কাশি ও সর্দিতে কার্যকর', 0.23, 0.066, '#2a211a']],
  [['সুস্থ থাকুন', 0.12, 0.13, '#0d4f57'], ['ভিটামিন ও মিনারেল', 0.23, 0.074, '#2a211a']],
  [['ডাক্তার চেম্বার', 0.22, 0.13, '#a31c1c'], ['রোগী দেখার সময়', 0.43, 0.084, '#1a1a1a'], ['বিকাল ৫টা - রাত ৯টা', 0.57, 0.084, '#1a1a1a'], ['শুক্রবার বন্ধ', 0.72, 0.075, '#1a1a1a']],
  [['মোবাইল', 0.2, 0.17, '#ffffff'], ['রিচার্জ', 0.4, 0.17, '#ffffff']],
]

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
const url = await page.evaluate(async ({ font, sheet, words }) => {
  const face = new FontFace('bn', `url(data:font/woff2;base64,${font})`, { weight: '700' })
  document.fonts.add(await face.load())
  const img = new Image()
  img.src = `data:image/jpeg;base64,${sheet}`
  await img.decode()
  const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(img, 0, 0)
  const [cw, ch] = [img.width / 3, img.height / 2]
  words.forEach((lines, n) => {
    const [ox, oy] = [(n % 3) * cw, Math.floor(n / 3) * ch]
    // the paper's own bounds inside its cell: whatever is not the magenta ground
    const d = g.getImageData(ox, oy, cw, ch).data
    let [x0, y0, x1, y1] = [cw, ch, 0, 0]
    for (let y = 0; y < Math.floor(ch); y++) for (let x = 0; x < Math.floor(cw); x++) {
      const p = (y * Math.floor(cw) + x) * 4
      if (d[p] > 180 && d[p + 2] > 180 && d[p + 1] < 90) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    const [w, h] = [x1 - x0, y1 - y0]
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.globalAlpha = 0.9
    for (const [text, at, size, colour] of lines) {
      g.font = `700 ${w * size}px bn`
      g.fillStyle = colour
      g.fillText(text, ox + x0 + w / 2, oy + y0 + h * at, w * 0.86)
    }
    g.globalAlpha = 1
  })
  return c.toDataURL('image/png')
}, { font, sheet, words: WORDS })
writeFileSync(`${DIR}/posters-lettered.png`, Buffer.from(url.split(',')[1], 'base64'))
await browser.close()
console.log(`wrote ${DIR}/posters-lettered.png`)
