// Makes public/materials/road/ from the raw Gemini images in Docs/Features/roads/textures/raw/.
//   node tools/road-textures/process.mjs
// Per layer: <layer>-{color,normal,height}.webp at 1024 px, lighting flattened and edges made to wrap.
// Height: the Gemini <layer>-height raw when there is one, else derived from the albedo.
// Normal: the Gemini <layer>-normal raw when it agrees with the height, else derived from the height.
// Decals: raw/decal-<name> on magenta -> decals-{color,normal}.webp and decals.json.
// Uses the installed Chrome (via Playwright) for image decoding and encoding.
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DOC = 'Docs/Features/roads/textures'
const RAW = join(DOC, 'raw')
const OUT = 'public/materials/road'
mkdirSync(OUT, { recursive: true })

const raw = name => {
  for (const [ext, mime] of [['png', 'png'], ['jpg', 'jpeg'], ['jpeg', 'jpeg'], ['webp', 'webp']]) {
    const p = join(RAW, `${name}.${ext}`)
    if (existsSync(p)) return `data:image/${mime};base64,` + readFileSync(p).toString('base64')
  }
  return null
}

// metres: LAYER_METRES of src/roads/types.ts. relief: height range in millimetres.
// delight: how much of the low-frequency brightness variation is removed.
// blend: width in px of the wrap blend for x and y (0 = the image already repeats).
const LAYERS = [
  { name: 'asphalt', metres: 5, relief: 7, delight: 0.85, blend: [48, 48] },
  { name: 'asphalt-patched', metres: 5, relief: 6, delight: 0.5, blend: [40, 40] },
  { name: 'pavers', metres: 2.4, relief: 8, delight: 0.3, blend: [0, 0], joints: { x: 6, y: 6, width: 8 } },
  { name: 'kerb', metres: 2, relief: 6, delight: 0, blend: [48, 0], joints: { x: 0, y: 4, width: 10 } },
  { name: 'concrete', metres: 3, relief: 4, delight: 0.85, blend: [48, 48] },
  { name: 'soil', metres: 3, relief: 14, delight: 0.85, blend: [48, 48] },
]
// size: metres covered by the atlas cell. depth: relief in millimetres, negative = dark parts are holes.
const DECALS = [
  ['crack-a', 2, -6], ['crack-b', 3, -6], ['crack-c', 2, -5], ['patch-a', 2, 4],
  ['patch-b', 1.8, 4], ['pothole-a', 1.1, -40], ['pothole-b', 1.2, -30], ['leaves-a', 1.5, 6],
  ['leaves-b', 1.5, 12], ['litter-a', 1.2, 10], ['litter-b', 1.2, 14], ['manhole', 1, -20],
  ['drain', 0.7, -25],
]

const layers = LAYERS.map(l => ({
  ...l, color: raw(`${l.name}-color`), height: raw(`${l.name}-height`), normal: raw(`${l.name}-normal`),
}))
const missingColor = layers.filter(l => !l.color).map(l => l.name)
if (missingColor.length) throw new Error('missing albedo raws: ' + missingColor.join(', '))
const decals = DECALS.map(([name, size, depth]) => ({ name, size, depth, src: raw(`decal-${name}`) }))

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
const result = await page.evaluate(async ({ layers, decals }) => {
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
    const lumUnwrapped = luma(rgb)
    rgb = rgb.map(p => wrap(p, ...l.blend).map(v => clamp(v, 0, 255)))
    const lum = luma(rgb)
    s.seamAfter = seam(lum)

    let height
    if (l.height) {
      const h = luma(planes(await pixels(l.height)))
      s.heightSource = 'gemini'
      s.heightVsAlbedo = bestShift(highpass(lumUnwrapped), highpass(h))
      const low = blur(h, 40)
      height = stretch(wrap(Float32Array.from(h, (v, i) => v - low[i]), ...l.blend))
    } else {
      s.heightSource = 'derived from albedo'
      const low = blur(lum, 6)
      height = stretch(Float32Array.from(lum, (v, i) => v - low[i]))
      if (l.joints) {
        // Painted or coloured surfaces: brightness is not relief, so the joints are cut from the
        // known grid and the albedo only adds a little grain.
        const { x: jx, y: jy, width } = l.joints
        const near = (c, count) => {
          if (!count) return 0
          const step = N / count, d = Math.abs(c + 0.5 - Math.round((c + 0.5) / step) * step)
          return clamp((width - d) / (width / 2), 0, 1)
        }
        height = Float32Array.from(height, (v, i) => {
          const groove = Math.max(near(i % N, jx), near(Math.floor(i / N), jy))
          return (0.75 + 0.25 * v) * (1 - groove)
        })
      }
    }

    let normal = normalsFrom(height, l.relief, l.metres * 1000 / N)
    s.normalSource = 'derived from height'
    if (l.normal) {
      const d = await pixels(l.normal)
      const given = planes(d).map(p => Float32Array.from(p, v => v / 127.5 - 1))
      const reference = normalsFrom(height, l.relief, l.metres * 1000 / N)
      const wrapped = given.map(p => wrap(p, ...l.blend))
      const agree = [0, 1].map(c => +corr(highpass(wrapped[c]), highpass(reference[c])).toFixed(2))
      s.geminiNormalVsHeight = { x: agree[0], y: agree[1] }
      if (agree[0] > 0.4 && agree[1] > 0.4) {
        s.normalSource = 'gemini'
        normal = wrapped
        for (let i = 0; i < N * N; i++) {
          const len = Math.hypot(wrapped[0][i], wrapped[1][i], wrapped[2][i]) || 1
          for (const c of [0, 1, 2]) wrapped[c][i] /= len
        }
      }
    }

    const color = image(rgb), nrm = image(encodeNormal(normal)), hgt = image([0, 1, 2].map(() => Float32Array.from(height, v => v * 255)))
    files[`${l.name}-color.webp`] = webp(color, 0.9)
    files[`${l.name}-normal.webp`] = webp(nrm, 1)
    files[`${l.name}-height.webp`] = webp(hgt, 0.9)

    // Lit by a low sun from the upper left, to show what the normal map does.
    const sun = [-0.6, 0.6, 0.53]
    const shade = Float32Array.from(normal[0], (v, i) => clamp(v * sun[0] + normal[1][i] * sun[1] + normal[2][i] * sun[2], 0, 1) / sun[2])
    const lit = image(rgb.map(p => Float32Array.from(p, (v, i) => clamp(v * shade[i], 0, 255))))
    made.push({ l, color, nrm, hgt, lit })
  }

  // Decals: key out magenta, crop to the content, fit into a cell.
  const CELL = 512, COLS = 4, ATLAS = CELL * COLS, PAD = 8
  const atlasColor = canvas(ATLAS, ATLAS), atlasNormal = canvas(ATLAS, ATLAS)
  const ag = atlasColor.getContext('2d'), ng = atlasNormal.getContext('2d')
  ng.fillStyle = 'rgb(128,128,255)'; ng.fillRect(0, 0, ATLAS, ATLAS)
  const cells = {}
  for (const [index, d] of decals.entries()) {
    if (!d.src) continue
    const px = await pixels(d.src), rgb = planes(px)
    const alpha = new Float32Array(N * N)
    let x0 = N, y0 = N, x1 = 0, y1 = 0
    for (let i = 0; i < N * N; i++) {
      const [r, g, b] = [rgb[0][i], rgb[1][i], rgb[2][i]]
      const key = Math.min(r, b) - g // large only for magenta
      const a = clamp((170 - key) / 130, 0, 1)
      alpha[i] = a
      if (key > 0 && a < 1) { const spill = key * 0.9; rgb[0][i] = r - spill; rgb[2][i] = b - spill }
      if (a > 0.1) { const x = i % N, y = Math.floor(i / N); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    }
    if (x1 <= x0) continue
    const side = Math.max(x1 - x0, y1 - y0) + 1
    const sx = (x0 + x1) / 2 - side / 2, sy = (y0 + y1) / 2 - side / 2
    const cx = (index % COLS) * CELL, cy = Math.floor(index / COLS) * CELL, inner = CELL - PAD * 2
    const cut = canvas(inner, inner), cg = cut.getContext('2d', { willReadFrequently: true })
    cg.imageSmoothingQuality = 'high'
    cg.drawImage(image(rgb, alpha), sx, sy, side, side, 0, 0, inner, inner)
    ag.drawImage(cut, cx + PAD, cy + PAD)

    const out = cg.getImageData(0, 0, inner, inner).data
    const lum = luma(planes(out))
    const a = Float32Array.from({ length: inner * inner }, (_, i) => out[i * 4 + 3] / 255)
    let sum = 0, weight = 0
    for (let i = 0; i < lum.length; i++) { sum += lum[i] * a[i]; weight += a[i] }
    const mean = sum / (weight || 1)
    const height = Float32Array.from(lum, (v, i) => a[i] * clamp(0.5 + (v - mean) / 160, 0, 1))
    const normal = normalsFrom(height, Math.abs(d.depth), d.size * 1000 / inner, inner, inner)
    ng.drawImage(image(encodeNormal(normal), null, inner, inner), cx + PAD, cy + PAD)
    cells[d.name] = { x: cx + PAD, y: cy + PAD, width: inner, height: inner, metres: d.size }
  }
  if (Object.keys(cells).length) {
    files['decals-color.webp'] = webp(atlasColor, 1)
    files['decals-normal.webp'] = webp(atlasNormal, 1)
  }

  // Contact sheet: per layer the tile 3x3, the same lit, then normal and height.
  const T = 480, ROW = T + 28
  const hasDecals = Object.keys(cells).length > 0
  const sheet = canvas(T * 4 + 30, ROW * made.length + (hasDecals ? 1000 : 40))
  const g = sheet.getContext('2d')
  g.fillStyle = '#222'; g.fillRect(0, 0, sheet.width, sheet.height)
  g.font = '18px sans-serif'; g.imageSmoothingQuality = 'high'
  made.forEach(({ l, color, nrm, hgt, lit }, row) => {
    const y = row * ROW + 24
    g.fillStyle = '#fff'
    g.fillText(`${l.name}: albedo 3x3 (${+(l.metres * 3).toFixed(1)} m) | lit 3x3 | normal 1x | height 1x`, 4, y - 6)
    for (const [k, img] of [color, lit].entries())
      for (let i = 0; i < 9; i++) g.drawImage(img, k * (T + 10) + (i % 3) * T / 3, y + Math.floor(i / 3) * T / 3, T / 3, T / 3)
    g.drawImage(nrm, 2 * (T + 10), y, T, T)
    g.drawImage(hgt, 3 * (T + 10), y, T, T)
  })
  const foot = made.length * ROW + 24
  g.fillStyle = '#fff'
  if (hasDecals) {
    g.fillText('decal atlas: colour (over grey) | normal', 4, foot - 6)
    g.fillStyle = '#777'; g.fillRect(0, foot, 960, 960)
    g.drawImage(atlasColor, 0, foot, 960, 960)
    g.drawImage(atlasNormal, 970, foot, 960, 960)
  } else g.fillText('decal atlas: not made, no raw/decal-* images yet', 4, foot)

  return { files, stats, cells, sheet: sheet.toDataURL('image/png').split(',')[1] }
}, { layers, decals })
await browser.close()

for (const [name, b64] of Object.entries(result.files)) writeFileSync(join(OUT, name), Buffer.from(b64, 'base64'))
if (Object.keys(result.cells).length) {
  writeFileSync(join(OUT, 'decals.json'), JSON.stringify({ atlas: { width: 2048, height: 2048 }, cells: result.cells }, null, 2) + '\n')
}
writeFileSync(join(DOC, 'contact-sheet.png'), Buffer.from(result.sheet, 'base64'))
console.log(JSON.stringify(result.stats, null, 1))
const missing = decals.filter(d => !result.cells[d.name]).map(d => d.name)
if (missing.length) console.warn('[process] MISSING decals: ' + missing.join(', '))
