// Makes public/materials/viaduct/ from the raw Gemini images in Docs/Features/viaduct/textures/raw/.
//   node tools/viaduct-textures/process.mjs
// Per layer (src/viaductgen/textures.ts VIADUCT_LAYERS): <layer>-color.webp and <layer>-normal.webp
// at 1024 px. The albedo is delit (low-frequency brightness flattened), pulled towards the layer's
// target colour (sampled from the reference photos, see `target`), and its edges blended so that
// the tile truly wraps; the normal map is derived from the albedo's fine detail at the real size of
// a pixel. 'streaks' is a greyscale weathering mask (white = clean): normalised, no normal map.
// Writes Docs/Features/viaduct/textures/contact-sheet.png and stats.json. Uses the installed Chrome
// (via Playwright) for image decoding and encoding, like tools/road-textures/process.mjs.
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DOC = 'Docs/Features/viaduct/textures'
const RAW = join(DOC, 'raw')
const OUT = 'public/materials/viaduct'
mkdirSync(OUT, { recursive: true })

const raw = name => {
  for (const [ext, mime] of [['png', 'png'], ['jpg', 'jpeg'], ['jpeg', 'jpeg'], ['webp', 'webp']]) {
    const p = join(RAW, `${name}.${ext}`)
    if (existsSync(p)) return `data:image/${mime};base64,` + readFileSync(p).toString('base64')
  }
  return null
}

// metres: VIADUCT_LAYERS in src/viaductgen/textures.ts (must match). relief: height range in mm.
// delight: share of the low-frequency brightness variation removed. blend: wrap blend width (px).
// target: mean sRGB the albedo is pulled towards (concrete and steel tones read off the photos in
// Docs/Features/viaduct/refs, brought to albedo level), match: how far (0..1).
const LAYERS = [
  { name: 'girder', metres: 3, relief: 3, delight: 0.75, blend: [64, 64], target: [182, 175, 162], match: 0.8 },
  { name: 'pier', metres: 3, relief: 4, delight: 0.6, blend: [64, 64], target: [172, 167, 157], match: 0.8 },
  { name: 'parapet', metres: 2, relief: 2, delight: 0.75, blend: [64, 64], target: [186, 181, 171], match: 0.8 },
  { name: 'deck', metres: 2.5, relief: 4, delight: 0.5, blend: [64, 64], target: [140, 136, 128], match: 0.6 },
  { name: 'galv', metres: 1, relief: 0.6, delight: 0.7, blend: [48, 48], target: [176, 181, 183], match: 0.6 },
  { name: 'rail', metres: 0.5, relief: 1.5, delight: 0.7, blend: [48, 48], target: [112, 80, 60], match: 0.5 },
  { name: 'streaks', metres: 6, mask: true, delight: 0, blend: [96, 96] },
]

const only = process.argv.slice(2)
const layers = LAYERS.filter(l => !only.length || only.includes(l.name)).map(l => ({ ...l, color: raw(l.name) }))
const missing = layers.filter(l => !l.color).map(l => l.name)
if (missing.length) console.warn('[process] no raw image yet for: ' + missing.join(', ') + ' (run Docs/Features/viaduct/textures/gen-missing.sh)')
const todo = layers.filter(l => l.color)
if (!todo.length) process.exit(1)

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
const result = await page.evaluate(async ({ layers }) => {
  const N = 1024
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }
  async function pixels(src, w = N, h = N) {
    const img = new Image(); img.src = src; await img.decode()
    const g = canvas(w, h).getContext('2d', { willReadFrequently: true })
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, 0, 0, w, h)
    return g.getImageData(0, 0, w, h).data
  }
  const planes = d => [0, 1, 2].map(c => Float32Array.from({ length: d.length / 4 }, (_, i) => d[i * 4 + c]))
  const luma = ([r, g, b]) => Float32Array.from(r, (v, i) => 0.299 * v + 0.587 * g[i] + 0.114 * b[i])
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

  // Gaussian-like blur (three box passes), wrapping at the edges.
  function blur(src, sigma, w = N, h = N) {
    const r = Math.max(1, Math.round(sigma))
    let a = Float32Array.from(src), b = new Float32Array(src.length)
    for (let pass = 0; pass < 3; pass++) {
      for (const [len, lines, step, stride] of [[w, h, 1, w], [h, w, w, 1]]) {
        for (let l = 0; l < lines; l++) {
          const at = i => a[l * stride + (((i % len) + len) % len) * step]
          let sum = 0
          for (let i = -r; i <= r; i++) sum += at(i)
          for (let i = 0; i < len; i++) {
            b[l * stride + i * step] = sum / (2 * r + 1)
            sum += at(i + r + 1) - at(i - r)
          }
        }
        ;[a, b] = [b, a]
      }
    }
    return a
  }

  // Step across the wrap edge relative to the typical step between neighbouring lines (1 = invisible).
  function seam(p) {
    const out = []
    for (const axis of [0, 1]) {
      const at = (i, j) => (axis ? p[i * N + j] : p[j * N + i])
      let edge = 0, inner = 0
      for (let j = 0; j < N; j++) {
        edge += Math.abs(at(0, j) - at(N - 1, j))
        for (let i = 16; i < N - 16; i += 16) inner += Math.abs(at(i, j) - at(i - 1, j))
      }
      out.push(+(edge / (inner / (N / 16 - 2))).toFixed(2))
    }
    return out
  }

  // Near each edge, fade into a half-offset copy (which is continuous there). Contrast is restored
  // around the mean so the band does not look washed out.
  function wrap(p, bx, by) {
    let out = p
    for (const [axis, band] of [[0, bx], [1, by]]) {
      if (!band) continue
      const src = out, mean = blur(src, 24)
      out = new Float32Array(src.length)
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = y * N + x, c = axis ? y : x
        const t = clamp(Math.min(c + 0.5, N - c - 0.5) / band, 0, 1), k = t * t * (3 - 2 * t)
        const j = axis ? ((y + N / 2) % N) * N + x : y * N + ((x + N / 2) % N)
        const norm = Math.hypot(k, 1 - k)
        out[i] = mean[i] + (k * (src[i] - mean[i]) + (1 - k) * (src[j] - mean[j])) / norm
      }
    }
    return out
  }

  function stretch(p, lo = 0.01, hi = 0.99) {
    const s = Float32Array.from(p).sort()
    const a = s[Math.floor(lo * (s.length - 1))], b = s[Math.floor(hi * (s.length - 1))]
    return Float32Array.from(p, v => clamp((v - a) / (b - a || 1), 0, 1))
  }

  function corr(a, b, dx = 0, dy = 0) {
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0
    for (let y = 8; y < N - 8; y += 2) for (let x = 8; x < N - 8; x += 2) {
      const u = a[y * N + x], v = b[(y + dy) * N + x + dx]
      n++; sa += u; sb += v; saa += u * u; sbb += v * v; sab += u * v
    }
    return (sab - sa * sb / n) / Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n) || 1)
  }
  function bestShift(a, b) {
    let best = { r: -2 }
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const r = corr(a, b, dx, dy)
      if (r > best.r) best = { r: +r.toFixed(2), dx, dy }
    }
    return best
  }
  const highpass = p => { const low = blur(p, 4); return Float32Array.from(p, (v, i) => v - low[i]) }

  // Height (0..1) to OpenGL tangent-space normal, using the real size of a pixel.
  function normalsFrom(height, reliefMm, pixelMm, w = N, h = N) {
    const soft = blur(height, 1, w, h)
    const nx = new Float32Array(w * h), ny = new Float32Array(w * h), nz = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      const l = soft[y * w + (x + w - 1) % w], r = soft[y * w + (x + 1) % w]
      const u = soft[((y + h - 1) % h) * w + x], d = soft[((y + 1) % h) * w + x]
      const gx = -(r - l) * reliefMm / (2 * pixelMm), gy = (d - u) * reliefMm / (2 * pixelMm)
      const len = Math.hypot(gx, gy, 1)
      nx[i] = gx / len; ny[i] = gy / len; nz[i] = 1 / len
    }
    return [nx, ny, nz]
  }

  function image(rgb, alpha, w = N, h = N) {
    const c = canvas(w, h), g = c.getContext('2d'), d = g.createImageData(w, h)
    for (let i = 0; i < w * h; i++) {
      d.data[i * 4] = rgb[0][i]; d.data[i * 4 + 1] = rgb[1][i]; d.data[i * 4 + 2] = rgb[2][i]
      d.data[i * 4 + 3] = alpha ? alpha[i] * 255 : 255
    }
    g.putImageData(d, 0, 0)
    return c
  }
  const encodeNormal = n => n.map(p => Float32Array.from(p, v => v * 127.5 + 127.5))
  const webp = (c, q) => c.toDataURL('image/webp', q).split(',')[1]

  const files = {}, stats = {}, made = []
  for (const l of layers) {
    let rgb = planes(await pixels(l.color))
    const s = stats[l.name] = { seamBefore: seam(luma(rgb)) }
    if (l.delight) {
      const lum = luma(rgb), low = blur(lum, 80)
      const mean = lum.reduce((a, b) => a + b, 0) / lum.length
      rgb = rgb.map(p => Float32Array.from(p, (v, i) => clamp(v * (1 + l.delight * (mean / low[i] - 1)), 0, 255)))
    }
    if (l.mask) {
      // greyscale; the cleanest 5% white, the median just under it
      const lum = luma(rgb), sorted = Float32Array.from(lum).sort()
      const hi = sorted[Math.floor(sorted.length * 0.95)], lo = sorted[Math.floor(sorted.length * 0.002)]
      const g = Float32Array.from(lum, v => 255 * clamp(1 - 0.8 * (hi - v) / Math.max(1, hi - lo), 0, 1))
      rgb = [g, Float32Array.from(g), Float32Array.from(g)]
    } else if (l.target) {
      // per-channel gain towards the target mean (keeps the texture's own variation)
      const means = rgb.map(p => p.reduce((a, b) => a + b, 0) / p.length)
      s.meanBefore = means.map(Math.round)
      rgb = rgb.map((p, c) => { const k = 1 + l.match * (l.target[c] / means[c] - 1); return Float32Array.from(p, v => clamp(v * k, 0, 255)) })
    }
    rgb = rgb.map(p => wrap(p, ...l.blend).map(v => clamp(v, 0, 255)))
    const lum = luma(rgb)
    s.seamAfter = seam(lum)
    s.mean = rgb.map(p => Math.round(p.reduce((a, b) => a + b, 0) / p.length))
    const color = image(rgb)
    files[`${l.name}-color.webp`] = webp(color, 0.9)
    if (l.mask) { made.push({ l, color, lit: color }); continue }
    const low = blur(lum, 6)
    const height = stretch(Float32Array.from(lum, (v, i) => v - low[i]))
    const normal = normalsFrom(height, l.relief, l.metres * 1000 / N)
    const nrm = image(encodeNormal(normal))
    files[`${l.name}-normal.webp`] = webp(nrm, 0.95)
    const sun = [-0.6, 0.6, 0.53]
    const shade = Float32Array.from(normal[0], (v, i) => clamp(v * sun[0] + normal[1][i] * sun[1] + normal[2][i] * sun[2], 0, 1) / sun[2])
    const lit = image(rgb.map(p => Float32Array.from(p, (v, i) => clamp(v * shade[i], 0, 255))))
    made.push({ l, color, nrm, lit })
  }
  // Contact sheet: per layer the tile 3x3 (seams show as lines or steps), the same lit, the normal.
  const Tz = 480, ROW = Tz + 28
  const sheet = canvas(Tz * 3 + 20, ROW * made.length + 10)
  const g = sheet.getContext('2d')
  g.fillStyle = '#222'; g.fillRect(0, 0, sheet.width, sheet.height)
  g.font = '18px sans-serif'; g.imageSmoothingQuality = 'high'
  made.forEach(({ l, color, nrm, lit }, row) => {
    const y = row * ROW + 24
    g.fillStyle = '#fff'
    g.fillText(`${l.name}: albedo 3x3 (${+(l.metres * 3).toFixed(1)} m) | lit 3x3 | normal 1x`, 4, y - 6)
    for (const [k, img] of [color, lit].entries())
      for (let i = 0; i < 9; i++) g.drawImage(img, k * (Tz + 10) + (i % 3) * Tz / 3, y + Math.floor(i / 3) * Tz / 3, Tz / 3, Tz / 3)
    if (nrm) g.drawImage(nrm, 2 * (Tz + 10), y, Tz, Tz)
  })
  return { files, stats, sheet: sheet.toDataURL('image/png').split(',')[1] }
}, { layers: todo })
await browser.close()

for (const [name, b64] of Object.entries(result.files)) writeFileSync(join(OUT, name), Buffer.from(b64, 'base64'))
writeFileSync(join(DOC, 'contact-sheet.png'), Buffer.from(result.sheet, 'base64'))
writeFileSync(join(DOC, 'stats.json'), JSON.stringify(result.stats, null, 1) + '\n')
console.log(JSON.stringify(result.stats, null, 1))
