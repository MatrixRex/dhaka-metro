// Makes the roadside prop textures (src/roads/props-layers.ts) in public/materials/road/props/:
//   node tools/road-textures/process-props.mjs
// Rerun it whenever raws arrive; it never touches the raws.
//
// Tiling layers: Docs/Features/roads/textures/raw/prop-<name>.{png,jpg,jpeg,webp} when there is one,
// else a procedural placeholder. Lighting flattened, edges forced to wrap, then made a detail map
// (every channel's linear mean DETAIL_MEAN) at 512 px: <name>-color.webp, and <name>-normal.webp
// derived from it. The wrap is measured on the result (edge step against the typical step between
// neighbouring texels; 1 is invisible) and shown 3x3 in the contact sheet.
// Print atlas: prints.webp, guard rail banners, advert boards, and what is pasted on poles (bills,
// wide posters, vertical strip banners, stickers; torn, faded and grimed), lettered in Bangla
// (Noto Sans Bengali) and English (Inter) from node_modules, with invented text only, then grimed.
// PNG copies for the GLB go to tools/road-preview-3d/props-textures/. Sheet and numbers:
// Docs/Features/roads/textures/props-contact-sheet.png and props-report.json.
// Runs Playwright's own Chromium (not the installed Chrome) for decoding, drawing and encoding.
import { launchChromium } from './chromium.mjs'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DETAIL_MEAN, PRINT, PROP_LAYERS, printPixels } from '../../src/roads/props-layers.ts'

const DOC = 'Docs/Features/roads/textures'
const RAW = join(DOC, 'raw')
const OUT = 'public/materials/road/props'
const PNG = 'tools/road-preview-3d/props-textures'
for (const dir of [OUT, PNG]) mkdirSync(dir, { recursive: true })

const dataUrl = (path, mime) => `data:${mime};base64,` + readFileSync(path).toString('base64')
const raw = (name) => {
  for (const [ext, mime] of [['png', 'png'], ['jpg', 'jpeg'], ['jpeg', 'jpeg'], ['webp', 'webp']]) {
    const p = join(RAW, `${name}.${ext}`)
    if (existsSync(p)) return { file: p, src: dataUrl(p, 'image/' + mime) }
  }
  return null
}

// delight: share of the broad brightness variation removed. blend: wrap band in px (of 1024).
// contrast: scales the detail round the mean. chroma: how much of the raw's own hue shifts are kept
// (the vertex colour gives the hue). relief: height range in millimetres, for the normals.
const SETTINGS = {
  steel: { delight: 0.85, blend: 72, contrast: 0.85, chroma: 0.7, relief: 0.5 },
  'yellow-paint': { delight: 0.85, blend: 72, contrast: 1, chroma: 0.35, relief: 0.7 },
  'pole-concrete': { delight: 0.85, blend: 72, contrast: 0.9, chroma: 0.6, relief: 2 },
  'cast-iron': { delight: 0.75, blend: 72, contrast: 0.9, chroma: 0.7, relief: 2.5 },
  bamboo: { delight: 0.5, blend: 72, contrast: 0.85, chroma: 0.5, relief: 5 },
  foliage: { delight: 0.6, blend: 72, contrast: 0.9, chroma: 0.5, relief: 8 },
  board: { delight: 0.85, blend: 72, contrast: 1, chroma: 0.7, relief: 0.5 },
}
const layers = PROP_LAYERS.filter((l) => l.raw).map((l) => {
  const r = raw(l.raw)
  return { name: l.name, raw: l.raw, metres: l.metres, ...SETTINGS[l.name], src: r?.src ?? null, file: r?.file ?? null }
})
const fonts = {
  bengali: dataUrl('node_modules/@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff2', 'font/woff2'),
  bengaliLatin: dataUrl('node_modules/@fontsource/noto-sans-bengali/files/noto-sans-bengali-latin-700-normal.woff2', 'font/woff2'),
  inter: dataUrl('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'font/woff2'),
}
const cells = {}
for (const kind of ['banner', 'board', 'bill', 'poster', 'strip', 'sticker']) cells[kind] = Array.from({ length: PRINT[kind].count }, (_, i) => printPixels(kind, i))

const browser = await launchChromium()
const page = await browser.newPage()
page.on('console', (m) => m.type() === 'error' && console.error('[page]', m.text()))
const result = await page.evaluate(
  async ({ layers, fonts, cells, PRINT, MEAN }) => {
    const N = 1024,
      S = 512
    const canvas = (w, h) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      return c
    }
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
    const toLin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    const toSrgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
    function random(seed) {
      return () => {
        seed = (seed + 0x6d2b79f5) | 0
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
    }
    async function pixels(src, w = N, h = N) {
      const img = new Image()
      img.src = src
      await img.decode()
      const g = canvas(w, h).getContext('2d', { willReadFrequently: true })
      g.imageSmoothingQuality = 'high'
      g.drawImage(img, 0, 0, w, h)
      return g.getImageData(0, 0, w, h).data
    }
    const planes = (d, n) => [0, 1, 2].map((c) => Float32Array.from({ length: n }, (_, i) => d[i * 4 + c]))
    const luma = ([r, g, b]) => Float32Array.from(r, (v, i) => 0.299 * v + 0.587 * g[i] + 0.114 * b[i])

    // Box blur three times (about Gaussian), wrapping at the edges.
    function blur(src, sigma, n) {
      const r = Math.max(1, Math.round(sigma))
      let a = Float32Array.from(src),
        b = new Float32Array(src.length)
      for (let pass = 0; pass < 3; pass++) {
        for (const [step, stride] of [
          [1, n],
          [n, 1],
        ]) {
          for (let l = 0; l < n; l++) {
            const at = (i) => a[l * stride + (((i % n) + n) % n) * step]
            let sum = 0
            for (let i = -r; i <= r; i++) sum += at(i)
            for (let i = 0; i < n; i++) {
              b[l * stride + i * step] = sum / (2 * r + 1)
              sum += at(i + r + 1) - at(i - r)
            }
          }
          ;[a, b] = [b, a]
        }
      }
      return a
    }

    // ------------------------------------------------------------ the wrap, measured
    /**
     * Per axis: `edge` is the step across the wrap against the typical step between neighbouring
     * texels (1 = as any other pair of texels); `band` is the jump in 8-texel band means across the
     * wrap against the typical jump between neighbouring bands (a brightness step shows here).
     */
    function seam(p, n) {
      const out = {}
      for (const [axis, key] of [
        [0, 'x'],
        [1, 'y'],
      ]) {
        const at = (i, j) => (axis ? p[i * n + j] : p[j * n + i])
        let edge = 0,
          inner = 0
        for (let j = 0; j < n; j++) {
          edge += Math.abs(at(0, j) - at(n - 1, j))
          for (let i = 1; i < n; i++) inner += Math.abs(at(i, j) - at(i - 1, j))
        }
        inner /= n - 1
        const bands = []
        for (let b = 0; b < n / 8; b++) {
          let s = 0
          for (let i = b * 8; i < b * 8 + 8; i++) for (let j = 0; j < n; j++) s += at(i, j)
          bands.push(s / (8 * n))
        }
        let jumps = 0
        for (let b = 1; b < bands.length; b++) jumps += Math.abs(bands[b] - bands[b - 1])
        jumps /= bands.length - 1
        out[key] = { edge: +(edge / inner).toFixed(2), band: +(Math.abs(bands[0] - bands[bands.length - 1]) / (jumps || 1)).toFixed(2) }
      }
      return out
    }

    // Near each edge, fade into a half-offset copy (continuous there). Contrast is restored round
    // the local mean so the band does not look washed out.
    function wrap(p, band, n) {
      let out = p
      for (const axis of [0, 1]) {
        const src = out,
          mean = blur(src, 24, n)
        out = new Float32Array(src.length)
        for (let y = 0; y < n; y++)
          for (let x = 0; x < n; x++) {
            const i = y * n + x,
              c = axis ? y : x
            const t = clamp(Math.min(c + 0.5, n - c - 0.5) / band, 0, 1),
              k = t * t * (3 - 2 * t)
            const j = axis ? ((y + n / 2) % n) * n + x : y * n + ((x + n / 2) % n)
            const norm = Math.hypot(k, 1 - k)
            out[i] = mean[i] + (k * (src[i] - mean[i]) + (1 - k) * (src[j] - mean[j])) / norm
          }
      }
      return out
    }
    /** Halves the size, two by two: what wraps stays wrapping. */
    function half(p, n) {
      const m = n / 2,
        out = new Float32Array(m * m)
      for (let y = 0; y < m; y++)
        for (let x = 0; x < m; x++) {
          const i = y * 2 * n + x * 2
          out[y * m + x] = (p[i] + p[i + 1] + p[i + n] + p[i + n + 1]) / 4
        }
      return out
    }

    // ------------------------------------------------------------ placeholders
    /** Value noise that repeats: cx by cy lattice cells over the square. */
    function tileNoise(cx, cy, seed, n = N) {
      const r = random(seed)
      const lattice = Float32Array.from({ length: cx * cy }, r)
      const out = new Float32Array(n * n)
      for (let y = 0; y < n; y++) {
        const fy = (y / n) * cy,
          y0 = Math.floor(fy),
          ty = (fy - y0) ** 2 * (3 - 2 * (fy - y0))
        for (let x = 0; x < n; x++) {
          const fx = (x / n) * cx,
            x0 = Math.floor(fx),
            tx = (fx - x0) ** 2 * (3 - 2 * (fx - x0))
          const at = (i, j) => lattice[(j % cy) * cx + (i % cx)]
          out[y * n + x] = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
        }
      }
      return out
    }
    const fbm = (c, seed, aspect = 1) => {
      const a = tileNoise(c, Math.max(1, Math.round(c * aspect)), seed),
        b = tileNoise(c * 2, Math.max(1, Math.round(c * 2 * aspect)), seed + 1),
        d = tileNoise(c * 4, Math.max(1, Math.round(c * 4 * aspect)), seed + 2),
        e = tileNoise(c * 8, Math.max(1, Math.round(c * 8 * aspect)), seed + 3)
      return a.map((v, i) => v * 0.47 + b[i] * 0.27 + d[i] * 0.16 + e[i] * 0.1)
    }
    /** Draws shapes with wrap: each one also on the far side when it crosses an edge. */
    function wrapped(g, x, y, reach, draw) {
      for (const dx of [-N, 0, N])
        for (const dy of [-N, 0, N]) {
          if (x + dx < -reach || x + dx > N + reach || y + dy < -reach || y + dy > N + reach) continue
          draw(x + dx, y + dy)
        }
    }
    function placeholder(name) {
      const rgb = [0, 1, 2].map(() => new Float32Array(N * N))
      const set = (i, r, g, b) => ((rgb[0][i] = r), (rgb[1][i] = g), (rgb[2][i] = b))
      const big = fbm(3, 11),
        mid = fbm(12, 21),
        fine = tileNoise(160, 160, 31),
        speck = tileNoise(320, 320, 41)
      if (name === 'steel') {
        const brush = fbm(3, 51, 40)
        for (let i = 0; i < N * N; i++) {
          const v = 150 + (big[i] - 0.5) * 30 + (brush[i] - 0.5) * 46 + (fine[i] - 0.5) * 10
          set(i, v, v + 2, v + 4)
        }
      } else if (name === 'yellow-paint') {
        const chips = fbm(16, 61),
          rust = fbm(10, 71)
        for (let i = 0; i < N * N; i++) {
          let c = [217, 168, 30].map((v) => v * (0.92 + (big[i] - 0.5) * 0.16 + (fine[i] - 0.5) * 0.08))
          if (rust[i] > 0.7) c = c.map((v, k) => v + ([112, 58, 26][k] - v) * clamp((rust[i] - 0.7) * 8, 0, 1))
          if (chips[i] > 0.74) c = [118, 114, 106].map((v) => v * (0.9 + fine[i] * 0.2))
          set(i, ...c)
        }
      } else if (name === 'pole-concrete') {
        const streak = fbm(10, 81, 0.12)
        for (let i = 0; i < N * N; i++) {
          let v = 142 + (big[i] - 0.5) * 36 + (mid[i] - 0.5) * 24 + (fine[i] - 0.5) * 18 - Math.max(0, streak[i] - 0.55) * 90
          if (speck[i] > 0.82) v *= 0.62
          set(i, v + 2, v, v - 6)
        }
      } else if (name === 'cast-iron') {
        const rust = fbm(8, 91),
          sand = fbm(14, 95)
        for (let i = 0; i < N * N; i++) {
          let c = [50, 44, 40].map((v) => v * (0.85 + fine[i] * 0.3))
          const r = clamp((rust[i] - 0.45) * 3, 0, 1)
          c = c.map((v, k) => v + ([118, 60, 28][k] - v) * r * 0.8)
          const s = clamp((sand[i] - 0.6) * 4, 0, 1)
          c = c.map((v, k) => v + ([150, 132, 100][k] - v) * s * 0.7)
          set(i, ...c)
        }
      } else if (name === 'bamboo') {
        const stems = 6,
          fibre = fbm(60, 101, 0.02)
        for (let y = 0; y < N; y++)
          for (let x = 0; x < N; x++) {
            const i = y * N + x,
              s = Math.floor((x / N) * stems),
              u = ((x / N) * stems) % 1
            const phase = random(200 + s)()
            const node = Math.abs((((y / N) * 2 + phase) % 1) - 0.5) * 2 // 1 at a node
            let c = [182, 158, 102].map((v) => v * (0.82 + 0.3 * Math.sin(u * Math.PI) ** 0.5) * (0.9 + (fibre[i] - 0.5) * 0.4 + (big[i] - 0.5) * 0.2))
            if (node > 0.985) c = c.map((v) => v * 0.6)
            else if (node > 0.96) c = c.map((v) => v * 1.08)
            if (u < 0.035 || u > 0.965) c = [58, 50, 38]
            set(i, ...c)
          }
      } else if (name === 'foliage') {
        const c = canvas(N, N),
          g = c.getContext('2d')
        g.fillStyle = 'rgb(34,58,24)'
        g.fillRect(0, 0, N, N)
        const r = random(7)
        for (let k = 0; k < 2600; k++) {
          const x = r() * N,
            y = r() * N,
            len = 18 + r() * 22,
            a = r() * Math.PI * 2
          const shade = 0.6 + r() * 0.6
          const col = [[70, 112, 44], [58, 98, 40], [92, 130, 54], [46, 84, 34], [104, 128, 58]][Math.floor(r() * 5)].map((v) => Math.round(v * shade))
          wrapped(g, x, y, len, (px, py) => {
            g.save()
            g.translate(px, py)
            g.rotate(a)
            g.fillStyle = `rgb(${col})`
            g.beginPath()
            g.ellipse(0, 0, len, len * 0.42, 0, 0, Math.PI * 2)
            g.fill()
            g.strokeStyle = `rgba(20,40,14,0.5)`
            g.lineWidth = 1.2
            g.beginPath()
            g.moveTo(-len * 0.9, 0)
            g.lineTo(len * 0.9, 0)
            g.stroke()
            g.restore()
          })
        }
        const d = g.getImageData(0, 0, N, N).data
        for (let i = 0; i < N * N; i++) set(i, d[i * 4], d[i * 4 + 1], d[i * 4 + 2])
      } else {
        // board: faded white sheet metal, streaked, with rust specks.
        const streak = fbm(12, 111, 0.1)
        for (let i = 0; i < N * N; i++) {
          let c = [226, 224, 216].map((v) => v * (0.94 + (big[i] - 0.5) * 0.08 + (fine[i] - 0.5) * 0.04 - Math.max(0, streak[i] - 0.55) * 0.35))
          if (speck[i] > 0.86) c = c.map((v, k) => v + ([140, 80, 40][k] - v) * 0.7)
          set(i, ...c)
        }
      }
      return rgb
    }

    // ------------------------------------------------------------ tiling layers
    function normalsFrom(height, reliefMm, pixelMm, n) {
      const nx = new Float32Array(n * n),
        ny = new Float32Array(n * n),
        nz = new Float32Array(n * n)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const i = y * n + x
          const l = height[y * n + ((x + n - 1) % n)],
            r = height[y * n + ((x + 1) % n)]
          const u = height[((y + n - 1) % n) * n + x],
            d = height[((y + 1) % n) * n + x]
          const gx = (-(r - l) * reliefMm) / (2 * pixelMm),
            gy = ((d - u) * reliefMm) / (2 * pixelMm)
          const len = Math.hypot(gx, gy, 1)
          nx[i] = gx / len
          ny[i] = gy / len
          nz[i] = 1 / len
        }
      return [nx, ny, nz]
    }
    function image(rgb, n) {
      const c = canvas(n, n),
        g = c.getContext('2d'),
        d = g.createImageData(n, n)
      for (let i = 0; i < n * n; i++) {
        d.data[i * 4] = rgb[0][i]
        d.data[i * 4 + 1] = rgb[1][i]
        d.data[i * 4 + 2] = rgb[2][i]
        d.data[i * 4 + 3] = 255
      }
      g.putImageData(d, 0, 0)
      return c
    }
    const webp = (c, q) => c.toDataURL('image/webp', q).split(',')[1]
    const png = (c) => c.toDataURL('image/png').split(',')[1]

    const files = {},
      pngs = {},
      stats = {},
      made = []
    for (const l of layers) {
      const source = l.src ? planes(await pixels(l.src), N * N) : placeholder(l.name)
      const s = (stats[l.name] = { source: l.src ? l.file : 'placeholder (no raw yet)' })
      s.rawSeam = seam(luma(source), N)
      let rgb = source
      // Lighting flattened: divide out the broad brightness.
      const lum = luma(rgb),
        low = blur(lum, N / 10, N)
      const mean = lum.reduce((a, b) => a + b, 0) / lum.length
      rgb = rgb.map((p) => Float32Array.from(p, (v, i) => clamp(v * (1 + l.delight * (mean / Math.max(low[i], 1) - 1)), 0, 255)))
      rgb = rgb.map((p) => wrap(p, l.blend, N).map((v) => clamp(v, 0, 255)))
      // A detail map: linear, every channel round DETAIL_MEAN; hue shifts kept by `chroma`.
      const lin = rgb.map((p) => Float32Array.from(p, toLin))
      const means = lin.map((p) => p.reduce((a, b) => a + b, 0) / p.length)
      const L = Float32Array.from(lin[0], (v, i) => 0.2126 * v + 0.7152 * lin[1][i] + 0.0722 * lin[2][i])
      const meanL = 0.2126 * means[0] + 0.7152 * means[1] + 0.0722 * means[2]
      s.rawMeanSrgb = means.map((m) => Math.round(toSrgb(m)))
      const detail = lin.map((p, c) =>
        Float32Array.from(p, (v, i) => {
          const ratio = (L[i] / meanL) * (1 - l.chroma) + (v / means[c]) * l.chroma
          return toSrgb(clamp(MEAN * (1 + l.contrast * (ratio - 1)), 0, 1))
        }),
      )
      const small = detail.map((p) => half(p, N))
      s.seam = seam(luma(small), S)
      // Normals from the fine relief of the brightness.
      const h = luma(small),
        hl = blur(h, 6, S)
      const hp = Float32Array.from(h, (v, i) => v - hl[i])
      const sorted = Float32Array.from(hp).sort()
      const lo = sorted[Math.floor(0.01 * hp.length)],
        hi = sorted[Math.floor(0.99 * hp.length)]
      const height = blur(
        Float32Array.from(hp, (v) => clamp((v - lo) / (hi - lo || 1), 0, 1)),
        0.6,
        S,
      )
      const normal = normalsFrom(height, l.relief, (l.metres * 1000) / S, S)
      const color = image(small, S),
        nrm = image(
          normal.map((p) => Float32Array.from(p, (v) => v * 127.5 + 127.5)),
          S,
        )
      files[`${l.name}-color.webp`] = webp(color, 0.92)
      files[`${l.name}-normal.webp`] = webp(nrm, 1)
      pngs[`${l.name}-color.png`] = png(color)
      pngs[`${l.name}-normal.png`] = png(nrm)
      const sun = [-0.6, 0.6, 0.53]
      const shade = Float32Array.from(normal[0], (v, i) => clamp(v * sun[0] + normal[1][i] * sun[1] + normal[2][i] * sun[2], 0, 1) / sun[2])
      const lit = image(
        small.map((p) => Float32Array.from(p, (v, i) => clamp(v * shade[i], 0, 255))),
        S,
      )
      const before = image(
        source.map((p) => half(p, N)),
        S,
      )
      made.push({ l, before, color, lit, nrm })
    }

    // ------------------------------------------------------------ prints
    for (const [family, src, weight] of [
      ['Noto Sans Bengali', fonts.bengali, '700'],
      ['Noto Sans Bengali', fonts.bengaliLatin, '700'],
      ['Inter', fonts.inter, '100 900'],
    ]) {
      const face = new FontFace(family, `url(${src})`, { weight })
      document.fonts.add(await face.load())
    }
    const BN = '"Noto Sans Bengali"',
      EN = 'Inter'
    await document.fonts.load(`700 40px ${BN}`, 'বাংলা')
    await document.fonts.load(`700 40px ${EN}`, 'A')

    /** Text fitted into a width: shrinks the size until it fits. */
    function fit(g, text, x, y, maxW, size, font, weight = 700, align = 'center') {
      let s = size
      g.font = `${weight} ${s}px ${font}`
      while (g.measureText(text).width > maxW && s > 6) {
        s *= 0.95
        g.font = `${weight} ${s}px ${font}`
      }
      g.textAlign = align
      g.textBaseline = 'alphabetic'
      g.fillText(text, x, y)
      return s
    }
    function roundRect(g, x, y, w, h, r) {
      g.beginPath()
      g.roundRect(x, y, w, h, r)
    }

    /** Grime: sun fade, dirt rising from the bottom, drips from the top, blotches, scratches, dirty edges. */
    function grime(g, w, h, seed, o) {
      const r = random(seed)
      const { fade = 0.12, dust = 0.35, drips = 10, rust = 0, blotches = 40, scratches = 8, edge = 0.3 } = o
      g.save()
      g.globalCompositeOperation = 'source-over'
      g.fillStyle = `rgba(238,232,214,${fade})`
      g.fillRect(0, 0, w, h)
      g.globalCompositeOperation = 'multiply'
      const up = g.createLinearGradient(0, h, 0, h * 0.35)
      up.addColorStop(0, `rgba(120,96,64,${dust})`)
      up.addColorStop(1, 'rgba(120,96,64,0)')
      g.fillStyle = up
      g.fillRect(0, 0, w, h)
      for (let k = 0; k < blotches; k++) {
        const x = r() * w,
          y = r() * h,
          s = (0.03 + r() * 0.12) * Math.min(w, h)
        const b = g.createRadialGradient(x, y, 0, x, y, s)
        const a = 0.05 + r() * 0.12
        b.addColorStop(0, `rgba(130,110,80,${a})`)
        b.addColorStop(1, 'rgba(130,110,80,0)')
        g.fillStyle = b
        g.fillRect(x - s, y - s, s * 2, s * 2)
      }
      for (let k = 0; k < drips; k++) {
        const x = r() * w,
          len = h * (0.15 + r() * 0.6),
          wd = 1 + r() * Math.max(2, w / 160)
        const d = g.createLinearGradient(0, 0, 0, len)
        const col = rust && r() < rust ? '150,80,36' : '95,80,60'
        d.addColorStop(0, `rgba(${col},${0.25 + r() * 0.35})`)
        d.addColorStop(1, `rgba(${col},0)`)
        g.fillStyle = d
        g.fillRect(x, 0, wd, len)
      }
      const e = edge * Math.min(w, h) * 0.12
      for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
        [0, 0, e, 0, 0, 0, e, h],
        [w, 0, w - e, 0, w - e, 0, e, h],
        [0, 0, 0, e, 0, 0, w, e],
        [0, h, 0, h - e, 0, h - e, w, e],
      ]) {
        const d = g.createLinearGradient(x0, y0, x1, y1)
        d.addColorStop(0, 'rgba(90,76,58,0.45)')
        d.addColorStop(1, 'rgba(90,76,58,0)')
        g.fillStyle = d
        g.fillRect(rx, ry, rw, rh)
      }
      g.globalCompositeOperation = 'source-over'
      for (let k = 0; k < scratches; k++) {
        const x = r() * w,
          y = r() * h,
          a = (r() - 0.5) * 1.2,
          len = (0.05 + r() * 0.2) * w
        g.strokeStyle = `rgba(245,242,232,${0.25 + r() * 0.35})`
        g.lineWidth = 0.6 + r()
        g.beginPath()
        g.moveTo(x, y)
        g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
        g.stroke()
      }
      // Fine grain over the whole print.
      const img = g.getImageData(0, 0, w, h),
        d = img.data
      for (let i = 0; i < d.length; i += 4) {
        const k = 1 + (r() - 0.5) * 0.08
        d[i] *= k
        d[i + 1] *= k
        d[i + 2] *= k
      }
      g.putImageData(img, 0, 0)
      g.restore()
    }

    // Generic products, drawn simply: no brand.
    function product(g, kind, x, y, s, ink) {
      g.save()
      g.translate(x, y)
      g.fillStyle = ink
      g.strokeStyle = ink
      g.lineWidth = s * 0.05
      if (kind === 'drink') {
        for (const [dx, k] of [
          [-0.28, 0.85],
          [0.28, 0.85],
          [0, 1],
        ]) {
          g.save()
          g.translate(dx * s, 0)
          g.scale(k, k)
          roundRect(g, -s * 0.16, -s * 0.15, s * 0.32, s * 0.62, s * 0.06)
          g.fill()
          g.fillRect(-s * 0.07, -s * 0.34, s * 0.14, s * 0.2)
          g.fillRect(-s * 0.09, -s * 0.4, s * 0.18, s * 0.07)
          g.restore()
        }
      } else if (kind === 'noodles') {
        g.beginPath()
        g.moveTo(-s * 0.36, -s * 0.2)
        g.lineTo(s * 0.36, -s * 0.2)
        g.lineTo(s * 0.26, s * 0.42)
        g.lineTo(-s * 0.26, s * 0.42)
        g.closePath()
        g.fill()
        g.beginPath()
        for (let k = 0; k < 5; k++) {
          g.moveTo(-s * 0.28 + k * s * 0.14, -s * 0.2)
          g.quadraticCurveTo(-s * 0.21 + k * s * 0.14, -s * 0.42, -s * 0.14 + k * s * 0.14, -s * 0.2)
        }
        g.stroke()
      } else if (kind === 'phone') {
        roundRect(g, -s * 0.2, -s * 0.38, s * 0.4, s * 0.78, s * 0.06)
        g.fill()
        g.globalCompositeOperation = 'destination-out'
        g.fillRect(-s * 0.15, -s * 0.3, s * 0.3, s * 0.55)
        g.globalCompositeOperation = 'source-over'
        g.beginPath()
        for (const rr of [0.18, 0.3, 0.42]) g.arc(s * 0.3, -s * 0.3, s * rr, -1.2, -0.2)
        g.stroke()
      } else {
        // a tea cup with steam
        roundRect(g, -s * 0.3, -s * 0.05, s * 0.5, s * 0.38, s * 0.1)
        g.fill()
        g.beginPath()
        g.arc(s * 0.22, s * 0.12, s * 0.12, -1.4, 1.4)
        g.stroke()
        g.fillRect(-s * 0.42, s * 0.36, s * 0.74, s * 0.05)
        g.beginPath()
        for (const dx of [-0.15, 0, 0.15]) {
          g.moveTo(dx * s, -s * 0.12)
          g.bezierCurveTo((dx - 0.08) * s, -s * 0.22, (dx + 0.08) * s, -s * 0.3, dx * s, -s * 0.42)
        }
        g.stroke()
      }
      g.restore()
    }

    // Public-service slogans and generic goods: invented text, no brands, no organisations.
    const BANNERS = [
      { bg: '#f3f2e8', accent: '#3c9a4a', ink: '#c0262d', bn: 'সড়কে নিয়ম মেনে গাড়ি চালান', en: 'Drive by the rules', item: 'drink', name: 'LIME SODA' },
      { bg: '#e9d64a', accent: '#3c9a4a', ink: '#1d5e2a', bn: 'ফুটপাত দিয়ে হাঁটুন', en: 'Walk on the footpath', item: 'tea', name: 'MORNING TEA' },
      { bg: '#f3f2e8', accent: '#c8352c', ink: '#c8352c', bn: 'জেব্রা ক্রসিং দিয়ে রাস্তা পার হোন', en: 'Cross at the zebra crossing', item: 'noodles', name: 'MASALA NOODLES' },
      { bg: '#2a6fb5', accent: '#f3f2e8', ink: '#ffffff', bn: 'হেলমেট ছাড়া বাইক নয়', en: 'No helmet, no ride', item: 'phone', name: 'MOBILE RECHARGE' },
      { bg: '#f3f2e8', accent: '#2a6fb5', ink: '#1f4f8f', bn: 'যেখানে সেখানে ময়লা ফেলবেন না', en: 'Keep the city clean', item: 'tea', name: 'GINGER TEA' },
      { bg: '#f3f2e8', accent: '#3c9a4a', ink: '#1d6e33', bn: 'নিরাপদ সড়ক, নিরাপদ জীবন', en: 'Safe roads, safe lives', item: 'tea', name: 'MILK TEA' },
      { bg: '#e9d64a', accent: '#3c9a4a', ink: '#a3261f', bn: 'চলন্ত বাসে ওঠা-নামা করবেন না', en: 'Do not board a moving bus', item: 'drink', name: 'MANGO DRINK' },
      { bg: '#f3f2e8', accent: '#c8352c', ink: '#2a2a2a', bn: 'লাল বাতিতে থামুন', en: 'Stop at the red light', item: 'phone', name: 'EASY RECHARGE' },
      { bg: '#2a6fb5', accent: '#f3f2e8', ink: '#ffffff', bn: 'ফুটওভার ব্রিজ ব্যবহার করুন', en: 'Use the foot overbridge', item: 'drink', name: 'COLD WATER' },
      { bg: '#f3f2e8', accent: '#2a6fb5', ink: '#c8352c', bn: 'অকারণে হর্ন বাজাবেন না', en: 'No needless horns', item: 'noodles', name: 'CUP NOODLES' },
    ]
    // Numbers start 010, which no operator in Bangladesh uses.
    const BOARDS = [
      { bg: '#2f8a55', ink: '#ffffff', lines: [['bn', 'বিজ্ঞাপনের জন্য'], ['en', 'CALL FOR AD'], ['num', '01012-224674'], ['num', '01017-350937']] },
      { bg: '#1f5f9e', ink: '#ffffff', lines: [['bn', 'ভর্তি চলছে'], ['bn2', 'কোচিং সেন্টার'], ['en', 'ADMISSION OPEN'], ['num', '01015-220145']] },
      { bg: '#b9372f', ink: '#ffffff', lines: [['bn', 'টু-লেট'], ['bn2', 'ফ্ল্যাট ভাড়া হবে'], ['en', 'TO-LET'], ['num', '01016-600731']] },
      { bg: '#e0b52e', ink: '#1a1a1a', lines: [['bn', 'ফ্ল্যাট বিক্রয়'], ['en', 'FLAT FOR SALE'], ['bn2', 'সহজ কিস্তিতে'], ['num', '০১০১৪-৫৫৮২১০']] },
      { bg: '#f0efe8', ink: '#1b3f8a', lines: [['bn', 'ডায়াগনস্টিক সেন্টার'], ['bn2', '২৪ ঘণ্টা খোলা'], ['en', 'DIAGNOSTIC CENTRE'], ['num', '01019-330218']] },
      { bg: '#2b2f6e', ink: '#ffffff', lines: [['bn', 'বিজ্ঞাপন দিন'], ['en', 'CALL FOR AD'], ['num', '01011-905562'], ['num', '01018-447120']] },
    ]
    const BILLS = [
      { bg: '#e8e1c8', ink: '#1d1d1d', head: 'টিউশন', body: ['গণিত ও ইংরেজি', 'ক্লাস ৬-১০', 'বাসায় গিয়ে পড়ানো হয়'], num: '01013-' },
      { bg: '#d2413a', ink: '#fff8e8', head: 'বাসা ভাড়া', body: ['২ রুম, ১ বাথ', 'গ্যাস ও পানি', 'পরিবারের জন্য'], num: '01010-' },
      { bg: '#3d8ad0', ink: '#ffffff', head: 'কম্পিউটার', body: ['শিখুন মাত্র', '৩ মাসে', 'ভর্তি চলছে'], num: '01012-' },
      { bg: '#f0c53a', ink: '#1d1d1d', head: 'জরুরি', body: ['লোক নিয়োগ', 'অফিস সহকারী', 'যোগাযোগ করুন'], num: '01019-' },
      { bg: '#66b05a', ink: '#ffffff', head: 'হারানো', body: ['বিজ্ঞপ্তি', 'একটি ব্যাগ', 'পাওয়া গেলে'], num: '01017-' },
      { bg: '#f6f3ea', ink: '#1d3f9a', head: 'ইংলিশ কোচিং', body: ['স্পোকেন ইংলিশ', 'সকাল ও বিকাল ব্যাচ', 'সীমিত আসন'], num: '01014-', fade: 0.3 },
      { bg: '#efa0b2', ink: '#3a0f1f', head: 'দাঁতের চিকিৎসা', body: ['প্রতিদিন বিকাল ৪টা', 'অভিজ্ঞ ডাক্তার', 'স্বল্প খরচে'], num: '01018-', fade: 0.35 },
      { bg: '#222222', ink: '#f3d23a', head: 'মোবাইল সার্ভিস', body: ['সব ধরনের ফোন', 'দ্রুত মেরামত', 'গ্যারান্টি সহ'], num: '01016-' },
    ]
    // Wide posters: a greeting from a made-up neighbourhood club, a cricket tournament. Faces are
    // plain silhouettes.
    const POSTERS = [
      { bg: ['#1d7a3a', '#c8352c'], ink: '#ffffff', band: '#f3d23a', head: 'শুভেচ্ছা ও অভিনন্দন', sub: 'মহল্লা যুব সংঘের পক্ষ থেকে', faces: 2 },
      { bg: ['#1f4f9e', '#2a6fb5'], ink: '#f3d23a', band: '#ffffff', head: 'বিরাট ক্রিকেট টুর্নামেন্ট', sub: 'মাঠে আসুন, খেলা দেখুন · ১৫ জানুয়ারি', faces: 1 },
    ]
    // Vertical strips: one syllable a line, as signwriters stack them.
    const STRIPS = [
      { bg: '#c8352c', ink: '#ffffff', stack: ['টু', 'লে', 'ট'], num: '01016-31' },
      { bg: '#f0c53a', ink: '#c8352c', stack: ['ভ', 'র্তি', 'চ', 'ল', 'ছে'], num: '01012-44' },
      { bg: '#2f8a55', ink: '#ffffff', stack: ['কো', 'চিং'], num: '01015-72' },
      { bg: '#f6f3ea', ink: '#1d3f9a', stack: ['অ', 'ফা', 'র'], num: '01019-08' },
      { bg: '#7a1f6e', ink: '#f3d23a', stack: ['ছা', 'ড়'], num: '01013-65' },
    ]
    const STICKERS = [
      { bg: '#f0c53a', ink: '#1a1a1a', text: 'প্লাম্বার' },
      { bg: '#c8352c', ink: '#ffffff', text: 'ডিশ লাইন' },
      { bg: '#ffffff', ink: '#1d3f9a', text: 'তালা চাবি' },
      { bg: '#1f5f9e', ink: '#ffffff', text: 'ইন্টারনেট' },
      { bg: '#66b05a', ink: '#ffffff', text: 'কুরিয়ার' },
      { bg: '#1a1a1a', ink: '#f3d23a', text: 'ইলেকট্রিক' },
      { bg: '#efa0b2', ink: '#3a0f1f', text: 'টিউশন' },
      { bg: '#e8e1c8', ink: '#c8352c', text: 'বাসা ভাড়া' },
    ]

    function bannerArt(g, w, h, d, seed) {
      const r = random(seed)
      g.fillStyle = d.bg
      g.fillRect(0, 0, w, h)
      // The goods block on the left, a narrower one on the right, as in the reference.
      const lw = w * 0.24
      g.fillStyle = d.accent
      g.beginPath()
      g.moveTo(0, 0)
      g.lineTo(lw, 0)
      g.quadraticCurveTo(lw - w * 0.04, h / 2, lw, h)
      g.lineTo(0, h)
      g.fill()
      g.beginPath()
      g.moveTo(w, 0)
      g.lineTo(w - lw * 0.6, 0)
      g.quadraticCurveTo(w - lw * 0.6 + w * 0.03, h / 2, w - lw * 0.6, h)
      g.lineTo(w, h)
      g.fill()
      const onAccent = d.accent === '#f3f2e8' ? d.bg : '#ffffff'
      product(g, d.item, lw * 0.46, h * 0.44, h * 0.62, onAccent)
      product(g, d.item, w - lw * 0.3, h * 0.44, h * 0.46, onAccent)
      g.fillStyle = onAccent
      fit(g, d.name, lw * 0.46, h * 0.9, lw * 0.85, h * 0.1, EN, 800)
      // A plain round emblem over the slogan: a zebra crossing.
      const cx = w * 0.5,
        cy = h * 0.2,
        cr = h * 0.12
      g.fillStyle = d.ink
      g.beginPath()
      g.arc(cx, cy, cr, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = d.bg
      for (let k = -2; k <= 2; k++) g.fillRect(cx + k * cr * 0.34 - cr * 0.1, cy - cr * 0.45, cr * 0.2, cr * 0.9)
      g.fillStyle = d.ink
      const left = lw + w * 0.02,
        right = w - lw * 0.6 - w * 0.02,
        mid = (left + right) / 2
      fit(g, d.bn, mid, h * 0.62, right - left, h * 0.25, BN)
      g.globalAlpha = 0.85
      fit(g, d.en, mid, h * 0.84, (right - left) * 0.7, h * 0.12, EN, 600)
      g.globalAlpha = 1
      // Cable-tie holes at the corners.
      g.fillStyle = 'rgba(40,36,30,0.7)'
      for (const [x, y] of [
        [10, 10],
        [w - 10, 10],
        [10, h - 10],
        [w - 10, h - 10],
      ]) {
        g.beginPath()
        g.arc(x, y, 3.5, 0, Math.PI * 2)
        g.fill()
      }
      grime(g, w, h, seed, { fade: 0.08 + r() * 0.12, dust: 0.3 + r() * 0.25, drips: 8, blotches: 50, scratches: 10, edge: 0.4 })
      // Wind wrinkles in the vinyl.
      g.save()
      g.globalCompositeOperation = 'multiply'
      for (let k = 0; k < 5; k++) {
        const x = r() * w
        const d2 = g.createLinearGradient(x - 30, 0, x + 30, 0)
        d2.addColorStop(0, 'rgba(0,0,0,0)')
        d2.addColorStop(0.5, `rgba(80,80,80,${0.08 + r() * 0.1})`)
        d2.addColorStop(1, 'rgba(0,0,0,0)')
        g.fillStyle = d2
        g.fillRect(x - 30, 0, 60, h)
      }
      g.restore()
    }

    function boardArt(g, w, h, d, seed) {
      g.fillStyle = d.bg
      g.fillRect(0, 0, w, h)
      g.fillStyle = d.ink
      let y = h * 0.3
      for (const [kind, text] of d.lines) {
        if (kind === 'bn') {
          fit(g, text, w / 2, y, w * 0.86, h * 0.13, BN)
          y += h * 0.17
        } else if (kind === 'bn2') {
          fit(g, text, w / 2, y, w * 0.8, h * 0.08, BN)
          y += h * 0.12
        } else if (kind === 'en') {
          fit(g, text, w / 2, y, w * 0.82, h * 0.085, EN, 800)
          y += h * 0.12
        } else {
          fit(g, text, w / 2, y, w * 0.8, h * 0.07, /[০-৯]/.test(text) ? BN : EN, 700)
          y += h * 0.09
        }
      }
      // A thin rule under the headline, as signwriters do.
      g.fillRect(w * 0.2, h * 0.36, w * 0.6, Math.max(2, h * 0.006))
      grime(g, w, h, seed, { fade: 0.14, dust: 0.4, drips: 14, rust: 0.6, blotches: 30, scratches: 14, edge: 0.6 })
    }

    /**
     * Torn corners and a ragged bite out of one edge, filled with what shows under a torn bill:
     * old paper, glue stains and grey concrete.
     */
    function torn(g, w, h, r, chance, size) {
      const holes = []
      for (const [cx, cy] of [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ]) {
        if (r() > chance) continue
        const pts = [[cx, cy]]
        const s = size * (1 + r())
        for (let k = 0; k <= 7; k++) {
          const t = (k / 7) * Math.PI * 0.5
          const rr = s * (0.5 + r() * 0.8)
          pts.push([cx + (cx ? -1 : 1) * Math.cos(t) * rr, cy + (cy ? -1 : 1) * Math.sin(t) * rr])
        }
        holes.push(pts)
      }
      if (r() < chance) {
        // A ragged strip torn off one side.
        const left = r() < 0.5,
          y0 = h * (0.2 + r() * 0.4),
          y1 = y0 + h * (0.15 + r() * 0.3)
        const x = left ? 0 : w
        const pts = [[x, y0]]
        for (let k = 0; k <= 8; k++) pts.push([x + (left ? 1 : -1) * size * (0.3 + r() * 1.1), y0 + ((y1 - y0) * k) / 8])
        pts.push([x, y1])
        holes.push(pts)
      }
      for (const pts of holes) {
        g.save()
        g.beginPath()
        pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
        g.closePath()
        g.clip()
        g.fillStyle = r() < 0.5 ? 'rgb(214,206,186)' : 'rgb(132,127,118)'
        g.fillRect(0, 0, w, h)
        for (let k = 0; k < 12; k++) {
          g.fillStyle = `rgba(${[[236, 230, 214], [120, 104, 82], [200, 80, 60], [70, 110, 170]][Math.floor(r() * 4)]},${0.25 + r() * 0.4})`
          g.fillRect(r() * w, r() * h, 3 + r() * size, 2 + r() * size * 0.6)
        }
        g.restore()
        // The paper's torn edge is lighter.
        g.strokeStyle = 'rgba(245,240,226,0.7)'
        g.lineWidth = 1.2
        g.beginPath()
        pts.slice(1).forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
        g.stroke()
      }
    }

    /** A head and shoulders, as a flat silhouette. */
    function figure(g, x, y, s, col) {
      g.fillStyle = col
      g.beginPath()
      g.arc(x, y - s * 0.35, s * 0.22, 0, Math.PI * 2)
      g.fill()
      g.beginPath()
      g.ellipse(x, y + s * 0.2, s * 0.42, s * 0.3, 0, Math.PI, 0)
      g.fill()
    }

    function posterArt(g, w, h, d, seed) {
      const r = random(seed)
      const bg = g.createLinearGradient(0, 0, w, h)
      bg.addColorStop(0, d.bg[0])
      bg.addColorStop(1, d.bg[1])
      g.fillStyle = bg
      g.fillRect(0, 0, w, h)
      // Portraits in round frames on the left, the headline on the right.
      const fw = w * (d.faces === 1 ? 0.36 : 0.44)
      for (let k = 0; k < d.faces; k++) {
        const cx = fw * (d.faces === 1 ? 0.5 : 0.3 + k * 0.4),
          cy = h * 0.42,
          cr = h * (d.faces === 1 ? 0.3 : 0.17)
        g.fillStyle = d.band
        g.beginPath()
        g.arc(cx, cy, cr + 3, 0, Math.PI * 2)
        g.fill()
        g.fillStyle = '#c9c2b4'
        g.beginPath()
        g.arc(cx, cy, cr, 0, Math.PI * 2)
        g.fill()
        g.save()
        g.beginPath()
        g.arc(cx, cy, cr, 0, Math.PI * 2)
        g.clip()
        figure(g, cx, cy + cr * 0.35, cr * 1.6, '#3b3631')
        g.restore()
      }
      g.fillStyle = d.ink
      // The headline in two lines, as large as it goes.
      const words = d.head.split(' '),
        cut = Math.ceil(words.length / 2)
      fit(g, words.slice(0, cut).join(' '), fw + (w - fw) / 2, h * 0.32, (w - fw) * 0.92, h * 0.22, BN)
      fit(g, words.slice(cut).join(' '), fw + (w - fw) / 2, h * 0.6, (w - fw) * 0.92, h * 0.22, BN)
      g.fillStyle = d.band
      g.fillRect(0, h * 0.74, w, h * 0.16)
      g.fillStyle = d.bg[0]
      fit(g, d.sub, w / 2, h * 0.86, w * 0.9, h * 0.1, BN)
      grime(g, w, h, seed, { fade: 0.25, dust: 0.5, drips: 10, blotches: 30, scratches: 6, edge: 0.9 })
      torn(g, w, h, r, 0.55, 14)
    }

    function stripArt(g, w, h, d, seed) {
      const r = random(seed)
      g.fillStyle = d.bg
      g.fillRect(0, 0, w, h)
      g.fillStyle = d.ink
      const n = d.stack.length,
        room = h * 0.66
      d.stack.forEach((t, k) => fit(g, t, w / 2, h * 0.04 + (room / n) * (k + 0.82), w * 0.9, Math.min(w * 0.8, room / n), BN))
      // The number turned on its side along the foot.
      g.save()
      g.translate(w * 0.62, h * 0.98)
      g.rotate(-Math.PI / 2)
      fit(g, d.num + String(Math.floor(r() * 9000 + 1000)), 0, 0, h * 0.24, w * 0.34, EN, 700, 'left')
      g.restore()
      grime(g, w, h, seed, { fade: 0.15, dust: 0.4, drips: 3, blotches: 10, scratches: 2, edge: 0.6 })
    }

    function stickerArt(g, w, h, d, seed) {
      const r = random(seed)
      g.fillStyle = d.bg
      g.fillRect(0, 0, w, h)
      g.fillStyle = d.ink
      g.fillRect(3, 3, w - 6, h * 0.08)
      fit(g, d.text, w / 2, h * 0.5, w * 0.9, h * 0.26, BN)
      fit(g, '0101' + String(Math.floor(r() * 9000000 + 1000000)), w / 2, h * 0.82, w * 0.9, h * 0.16, EN, 700)
      grime(g, w, h, seed, { fade: 0.15 + r() * 0.2, dust: 0.3, drips: 1, blotches: 6, scratches: 2, edge: 0.7 })
    }

    function billArt(g, w, h, d, seed) {
      const r = random(seed)
      g.fillStyle = d.bg
      g.fillRect(0, 0, w, h)
      g.fillStyle = d.ink
      fit(g, d.head, w / 2, h * 0.24, w * 0.86, h * 0.17, BN)
      g.fillRect(w * 0.12, h * 0.3, w * 0.76, 2)
      let y = h * 0.43
      for (const line of d.body) {
        fit(g, line, w / 2, y, w * 0.84, h * 0.085, BN)
        y += h * 0.12
      }
      fit(g, d.num + String(Math.floor(r() * 900000 + 100000)), w / 2, h * 0.86, w * 0.84, h * 0.08, EN, 700)
      grime(g, w, h, seed, { fade: d.fade ?? 0.2, dust: 0.45, drips: 6, blotches: 20, scratches: 4, edge: 0.9 })
      torn(g, w, h, r, 0.5, 10 + w * 0.05)
      // Creases from folding.
      g.strokeStyle = 'rgba(60,50,40,0.25)'
      g.lineWidth = 1
      g.beginPath()
      g.moveTo(0, h / 2 + (r() - 0.5) * 8)
      g.lineTo(w, h / 2 + (r() - 0.5) * 8)
      g.stroke()
    }

    const atlas = canvas(PRINT.size, PRINT.size),
      ag = atlas.getContext('2d')
    ag.fillStyle = '#808080'
    ag.fillRect(0, 0, PRINT.size, PRINT.size)
    ag.imageSmoothingQuality = 'high'
    const pad = PRINT.pad
    const draw = (rect, art, d, seed) => {
      const [x, y, w, h] = rect
      const c = canvas(w, h),
        g = c.getContext('2d', { willReadFrequently: true })
      art(g, w, h, d, seed)
      // Bleed into the padding, so that mipmaps do not pull in the neighbour.
      ag.drawImage(c, x - pad, y - pad, w + pad * 2, h + pad * 2)
      ag.drawImage(c, x, y)
    }
    cells.banner.forEach((rect, i) => draw(rect, bannerArt, BANNERS[i], 1000 + i))
    cells.board.forEach((rect, i) => draw(rect, boardArt, BOARDS[i], 2000 + i))
    cells.bill.forEach((rect, i) => draw(rect, billArt, BILLS[i], 3000 + i))
    cells.poster.forEach((rect, i) => draw(rect, posterArt, POSTERS[i], 4000 + i))
    cells.strip.forEach((rect, i) => draw(rect, stripArt, STRIPS[i], 5000 + i))
    cells.sticker.forEach((rect, i) => draw(rect, stickerArt, STICKERS[i], 6000 + i))
    files['prints.webp'] = webp(atlas, 0.92)
    pngs['prints.png'] = png(atlas)

    // ------------------------------------------------------------ contact sheet
    const T = 360,
      ROW = T + 30
    const sheet = canvas(T * 4 + 40, ROW * made.length + 40 + 1024 + 40)
    const g = sheet.getContext('2d')
    g.fillStyle = '#222'
    g.fillRect(0, 0, sheet.width, sheet.height)
    g.font = '15px sans-serif'
    g.imageSmoothingQuality = 'high'
    made.forEach(({ l, before, color, lit, nrm }, row) => {
      const y = row * ROW + 24,
        s = stats[l.name].seam
      g.fillStyle = '#fff'
      g.fillText(
        `${l.name} (${l.metres} m): source 1x${stats[l.name].source.startsWith('placeholder') ? ' PLACEHOLDER' : ''} | detail 3x3 | lit 3x3 | normal 1x   seam x ${s.x.edge}/${s.x.band} y ${s.y.edge}/${s.y.band}`,
        4,
        y - 6,
      )
      g.drawImage(before, 0, y, T, T)
      for (const [k, img] of [color, lit].entries())
        for (let i = 0; i < 9; i++) g.drawImage(img, (k + 1) * (T + 10) + ((i % 3) * T) / 3, y + (Math.floor(i / 3) * T) / 3, T / 3, T / 3)
      g.drawImage(nrm, 3 * (T + 10), y, T, T)
    })
    const foot = made.length * ROW + 24
    g.fillStyle = '#fff'
    g.fillText('print atlas (banners, advert boards; pole bills, posters, strips, stickers along the foot)', 4, foot + 10)
    g.drawImage(atlas, 0, foot + 20, 1024, 1024)

    return { files, pngs, stats, sheet: png(sheet) }
  },
  { layers, fonts, cells, PRINT, MEAN: DETAIL_MEAN },
)
await browser.close()

const write = (dir, map) => {
  for (const [name, b64] of Object.entries(map)) writeFileSync(join(dir, name), Buffer.from(b64, 'base64'))
}
write(OUT, result.files)
write(PNG, result.pngs)
writeFileSync(join(DOC, 'props-contact-sheet.png'), Buffer.from(result.sheet, 'base64'))
writeFileSync(join(DOC, 'props-report.json'), JSON.stringify(result.stats, null, 1) + '\n')
for (const [name, s] of Object.entries(result.stats))
  console.log(
    `${name.padEnd(14)} ${s.source.padEnd(48)} raw seam x ${s.rawSeam.x.edge}/${s.rawSeam.x.band} y ${s.rawSeam.y.edge}/${s.rawSeam.y.band}  ->  x ${s.seam.x.edge}/${s.seam.x.band} y ${s.seam.y.edge}/${s.seam.y.band}`,
  )
console.log('seam numbers: edge step / band step against the typical step inside the texture; 1 is invisible.')
const missing = layers.filter((l) => !l.src).map((l) => l.raw)
if (missing.length) console.warn('[process-props] placeholders for missing raws: ' + missing.join(', '))
