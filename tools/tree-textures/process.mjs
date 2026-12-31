// Processes raw tree textures (Docs/Features/trees/textures-raw) into runtime assets in public/trees:
//   foliage-atlas.webp (lossless, needs Python with Pillow) 2048x3584 RGBA atlas (branch cards 1024 and 512, coconut frond 1024x512);
//   kathbadam's leaves are a texture of their own, made by kathbadam-sources.py
//   bark-broadleaf.webp / bark-broadleaf-normal.webp
//   bark-palm.webp / bark-palm-normal.webp
//   bark-kathbadam.webp / bark-kathbadam-normal.webp
//   atlas.json         cell rects, cut-out outlines, frond profile, stats
// Uses the installed Chrome (via Playwright) for image decoding/encoding, no extra npm deps.
// Any raw file that is missing is replaced by a visibly synthetic placeholder and reported loudly.
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const RAW = 'Docs/Features/trees/textures-raw'
const OUT = 'public/trees'
mkdirSync(OUT, { recursive: true })

const ATLAS_W = 2048, ATLAS_H = 3584
const RAW_NAMES = [
  'leaf-mango', 'leaf-krishnachura', 'leaf-raintree', 'flower-krishnachura',
  'frond-coconut', 'bark-broadleaf', 'bark-palm', 'bark-kathbadam',
]
const present = {}
for (const n of RAW_NAMES) {
  const p = join(RAW, n + '.png')
  if (existsSync(p)) present[n] = 'data:image/png;base64,' + readFileSync(p).toString('base64')
  else console.warn(`[process] MISSING raw texture ${n}.png -> using placeholder`)
}

// kathbadam has its own leaf texture (kathbadam-sources.py), not a cell here
for (const n of ['mango', 'krishnachura', 'krishnachura-green', 'raintree', 'debdaru', 'mehegani', 'bush']) {
  present['branch-' + n] = 'data:image/png;base64,' + readFileSync(`Docs/Features/trees/textures-baked/branch-${n}.png`).toString('base64')
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--force-high-performance-gpu'] })
const page = await browser.newPage()
const result = await page.evaluate(async ({ present, ATLAS_W, ATLAS_H }) => {
  const A_MIN = 107 // alpha test threshold 0.42 * 255
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }
  async function load(src) {
    if (!src) return null
    const img = new Image(); img.src = src; await img.decode(); return img
  }
  const log = []

  // ---------- placeholder generators (only used when a raw file is missing) ----------
  function placeholderCluster(kind) {
    const c = mk(768, 768), g = c.getContext('2d')
    g.clearRect(0, 0, 768, 768)
    let seed = kind.length * 977
    const R = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    if (kind === 'flower-krishnachura') {
      for (let i = 0; i < 26; i++) {
        const x = 120 + R() * 528, y = 110 + R() * 520, s = 34 + R() * 26
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * Math.PI * 2 + R()
          g.fillStyle = R() < 0.4 ? '#f25a24' : '#e0301e'
          g.beginPath(); g.ellipse(x + Math.cos(a) * s * 0.7, y + Math.sin(a) * s * 0.7, s * 0.62, s * 0.42, a, 0, 7); g.fill()
        }
        g.fillStyle = '#ffe9a0'; g.beginPath(); g.arc(x, y, s * 0.25, 0, 7); g.fill()
      }
    } else {
      const cols = kind === 'leaf-mango' ? ['#3f6d2c', '#4d8033', '#63963e', '#77a84a', '#8bb855']
        : kind === 'leaf-krishnachura' ? ['#5d8f3c', '#72a348', '#8ab556', '#9dc463', '#4e7d34'] : ['#3a6a30', '#4a7c38', '#5a8f42', '#6da04e', '#2f5828']
      for (let i = 0; i < 170; i++) {
        const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * 300, x = 384 + Math.cos(a) * rr, y = 384 + Math.sin(a) * rr * 1.05
        const L = 52 + R() * 44, Wd = L * (0.26 + R() * 0.1), rot = R() * Math.PI * 2
        g.fillStyle = cols[Math.floor(R() * cols.length)]
        g.beginPath(); g.ellipse(x, y, L, Wd, rot, 0, 7); g.fill()
        g.strokeStyle = 'rgba(210,225,150,.35)'; g.lineWidth = 2
        g.beginPath(); g.moveTo(x - Math.cos(rot) * L * 0.9, y - Math.sin(rot) * L * 0.9); g.lineTo(x + Math.cos(rot) * L * 0.9, y + Math.sin(rot) * L * 0.9); g.stroke()
      }
      g.strokeStyle = '#5a4430'; g.lineWidth = 16; g.lineCap = 'round'
      g.beginPath(); g.moveTo(384, 768); g.lineTo(384, 420); g.stroke()
    }
    return c
  }
  function placeholderBark(palm) {
    const c = mk(512, 512), g = c.getContext('2d')
    let seed = palm ? 31 : 17
    const R = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    if (palm) {
      g.fillStyle = '#7d705f'; g.fillRect(0, 0, 512, 512)
      for (let y = 0; y < 512; y += 24) {
        g.fillStyle = 'rgba(40,32,24,.55)'; g.fillRect(0, y, 512, 7)
        g.fillStyle = 'rgba(200,184,158,.35)'; g.fillRect(0, y + 8, 512, 5)
        for (let k = 0; k < 20; k++) { g.fillStyle = 'rgba(30,24,18,.25)'; g.fillRect(R() * 512, y + 12 + R() * 10, 6 + R() * 10, 3 + R() * 3) }
      }
    } else {
      g.fillStyle = '#5f4d3c'; g.fillRect(0, 0, 512, 512)
      for (let k = 0; k < 260; k++) {
        const x = R() * 512; g.strokeStyle = R() < 0.5 ? 'rgba(26,19,13,.5)' : 'rgba(140,118,92,.35)'
        g.lineWidth = 1 + R() * 4; g.beginPath(); g.moveTo(x, 0)
        for (let y = 0; y <= 512; y += 24) g.lineTo(x + (R() - 0.5) * 10, y)
        g.stroke()
      }
    }
    return c
  }
  function placeholderFrond() {
    const c = mk(1024, 512), g = c.getContext('2d')
    let seed = 55
    const R = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    g.clearRect(0, 0, 1024, 512)
    for (let k = 0; k < 58; k++) {
      const t = k / 57, x = 24 + t * 970, reach = Math.sin(Math.min(1, t * 1.12 + 0.06) * Math.PI) * 210 * (0.75 + 0.25 * t)
      for (const s of [-1, 1]) {
        const ex = x + 34 + R() * 20, ey = 256 + s * reach * (0.85 + R() * 0.15)
        const gr = g.createLinearGradient(x, 256, ex, ey)
        gr.addColorStop(0, '#4f7d34'); gr.addColorStop(1, '#86a651')
        g.strokeStyle = gr; g.lineWidth = 5.5; g.lineCap = 'round'
        g.beginPath(); g.moveTo(x, 256); g.quadraticCurveTo(x + 14, (256 + ey) / 2, ex, ey); g.stroke()
      }
    }
    g.strokeStyle = '#b0a05c'; g.lineWidth = 9; g.beginPath(); g.moveTo(8, 256); g.lineTo(1016, 256); g.stroke()
    return c
  }

  // ---------- foliage cell preparation ----------
  function cleanFoliage(img) {
    const c = mk(img.naturalWidth, img.naturalHeight), g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0)
    const im = g.getImageData(0, 0, c.width, c.height), d = im.data
    let killed = 0, fringeSolid = 0
    for (let i = 0; i < d.length; i += 4) {
      const R = d[i], G = d[i + 1], B = d[i + 2]; let A = d[i + 3]
      if (A < 28) { d[i + 3] = 0; continue }
      // Saturated background-removal spill (bright pure green / yellow-green halo).
      const satG = G > 120 && G - Math.max(R, B) > 55
      if (A < A_MIN && satG) { d[i + 3] = 0; killed++; continue }
      if (A >= A_MIN && satG) fringeSolid++
      // Slightly firm up the soft edge so leaves stay crisp through mips.
      if (A >= A_MIN) d[i + 3] = Math.min(255, Math.round(A * 1.08))
      else d[i + 3] = Math.round(A * 0.85)
    }
    g.putImageData(im, 0, 0)
    return { canvas: c, killed, fringeSolid }
  }

  function fitCell(src, cellW, cellH, padFrac) {
    // Alpha bbox of the cleaned source, then aspect-preserving fit into the cell.
    const sg = src.getContext('2d', { willReadFrequently: true })
    const sw = src.width, sh = src.height
    const sd = sg.getImageData(0, 0, sw, sh).data
    let x0 = sw, y0 = sh, x1 = -1, y1 = -1
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      if (sd[(y * sw + x) * 4 + 3] >= 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1
    const pad = Math.round(Math.min(cellW, cellH) * padFrac)
    const sc = Math.min((cellW - 2 * pad) / bw, (cellH - 2 * pad) / bh)
    const dw = bw * sc, dh = bh * sc
    const out = mk(cellW, cellH), og = out.getContext('2d', { willReadFrequently: true })
    og.imageSmoothingEnabled = true; og.imageSmoothingQuality = 'high'
    // stepwise downscale for quality when the reduction is large
    let curW = sw, curH = sh, cur = src
    while (curW / 2 > dw * 1.6) {
      const t = mk(Math.round(curW / 2), Math.round(curH / 2)), tg = t.getContext('2d')
      tg.imageSmoothingQuality = 'high'; tg.drawImage(cur, 0, 0, t.width, t.height)
      cur = t; curW = t.width; curH = t.height
    }
    const sx = curW / sw, sy = curH / sh
    og.drawImage(cur, x0 * sx, y0 * sy, bw * sx, bh * sy, (cellW - dw) / 2, (cellH - dh) / 2, dw, dh)
    return { canvas: out, content: { x: (cellW - dw) / 2 / cellW, y: (cellH - dh) / 2 / cellH, w: dw / cellW, h: dh / cellH } }
  }

  function radialOutline(cell, rays) {
    const w = cell.width, h = cell.height, d = cell.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data
    const A = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? 0 : d[(Math.floor(y) * w + Math.floor(x)) * 4 + 3]
    const cx = w / 2, cy = h / 2, rMax = 0.5 * Math.min(w, h) * 1.02
    const pts = []
    for (let k = 0; k < rays; k++) {
      const th = (k / rays) * Math.PI * 2, dx = Math.cos(th), dy = -Math.sin(th)
      let hit = 0
      for (let r = rMax; r > 2; r -= 1.2) {
        // require the point and its two neighbors slightly inside to be solid (avoid stray specks)
        if (A(cx + dx * r, cy + dy * r) >= 110 && A(cx + dx * (r - 3), cy + dy * (r - 3)) >= 110) { hit = r; break }
      }
      hit *= 0.975
      pts.push([+(dx * hit / w).toFixed(4), +(dy * hit / h).toFixed(4)])
    }
    return pts
  }

  function columnProfile(cell, cols, cont) {
    const w = cell.width, h = cell.height, d = cell.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data
    const prof = []
    const xa = Math.round(cont.x * w), xb = Math.round((cont.x + cont.w) * w) - 1
    for (let i = 0; i < cols; i++) {
      const x = Math.round(xa + (i / (cols - 1)) * (xb - xa))
      let top = -1, bot = -1
      for (let y = 0; y < h; y++) {
        let ok = false
        for (let k = -2; k <= 2; k++) { const xx = Math.min(w - 1, Math.max(0, x + k)); if (d[(y * w + xx) * 4 + 3] >= 110) { ok = true; break } }
        if (ok) { if (top < 0) top = y; bot = y }
      }
      // v up: v = 1 - y/h ; profile given as [vBottom, vTop]
      prof.push(top < 0 ? [0.5, 0.5] : [+(1 - (bot + 1) / h).toFixed(4), +(1 - top / h).toFixed(4)])
    }
    return prof
  }

  function coverage(cell) {
    const w = cell.width, h = cell.height, d = cell.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data
    let solid = 0, any = 0
    for (let i = 3; i < d.length; i += 4) { if (d[i] >= A_MIN) solid++; if (d[i] > 0) any++ }
    return { solid: +(solid / (w * h)).toFixed(3), any: +(any / (w * h)).toFixed(3) }
  }

  function polyArea(pts) {
    let s = 0
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1] }
    return Math.abs(s) / 2
  }

  // ---------- atlas assembly ----------
  const atlas = mk(ATLAS_W, ATLAS_H), ag = atlas.getContext('2d', { willReadFrequently: true })
  ag.clearRect(0, 0, ATLAS_W, ATLAS_H)
  const meta = { cells: {}, width: ATLAS_W, height: ATLAS_H }

  function placeCell(name, canvas, x, y, extra) {
    ag.drawImage(canvas, x, y)
    meta.cells[name] = Object.assign({ x, y, w: canvas.width, h: canvas.height }, extra || {})
  }

  // Branch cards rendered by render-branches.py, plus flower cluster and coconut frond.
  // strip: left/right alpha extents at three heights, so the card mesh can be trimmed.
  function cardStrip(canvas) {
    const w = canvas.width, h = canvas.height, d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data
    let top = 0
    const span = []
    for (let row = 0; row < h; row++) { // row 0 = bottom of the card
      let l = w, r = -1
      for (let x = 0; x < w; x++) if (d[((h - 1 - row) * w + x) * 4 + 3] >= A_MIN) { if (x < l) l = x; r = x }
      span.push([l, r])
      if (r >= 0) top = row
    }
    const T = (top + 1) / h
    return [[0, 0, 0.3], [0.5, 0.2, 0.8], [1, 0.7, 1]].map(([t, from, to]) => {
      let l = w, r = -1
      for (let row = Math.floor(from * top); row <= Math.ceil(to * top) && row < h; row++) { l = Math.min(l, span[row][0]); r = Math.max(r, span[row][1]) }
      return { t: +(t * T).toFixed(4), l: +(l / w).toFixed(4), r: +((r + 1) / w).toFixed(4) }
    })
  }
  for (const [name, x, y, sz = 1024] of [['mango', 0, 0], ['krishnachura', 1024, 0], ['raintree', 0, 1024], ['debdaru', 1024, 1536], ['krishnachura-green', 0, 2048, 512], ['mehegani', 0, 2560], ['bush', 1024, 2560]]) {
    const img = await load(present['branch-' + name])
    const canvas = mk(sz, sz)
    canvas.getContext('2d').drawImage(img, 0, 0, sz, sz)
    placeCell('leaf-' + name, canvas, x, y, { kind: 'leaf', content: { x: 0, y: 0, w: 1, h: 1 }, strip: cardStrip(canvas), coverage: coverage(canvas) })
  }
  {
    const name = 'frond-coconut', x = 1024, y = 1024, w = 1024, h = 512
    const img = await load(present[name])
    let src, info = {}
    if (img) { const r = cleanFoliage(img); src = r.canvas; info = { killed: r.killed, fringeSolid: r.fringeSolid } }
    else { src = placeholderFrond(); info = { placeholder: true, killed: 0, fringeSolid: 0 } }
    const fit = fitCell(src, w, h, 0.015)
    const profile = columnProfile(fit.canvas, 33, fit.content)
    const cov = coverage(fit.canvas)
    placeCell(name, fit.canvas, x, y, { kind: 'frond', content: fit.content, profile, coverage: cov, ...info })
  }

  // Dilate RGB into low-alpha pixels so bilinear filtering and mips never pull fringe/black.
  {
    const im = ag.getImageData(0, 0, ATLAS_W, ATLAS_H), d = im.data
    const N = ATLAS_W * ATLAS_H
    const filled = new Uint8Array(N)
    for (let i = 0; i < N; i++) if (d[i * 4 + 3] >= A_MIN) filled[i] = 1
    let fr = new Float32Array(N * 3), fg = new Float32Array(N * 3), fb = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) if (filled[i]) { fr[i] = d[i * 4]; fg[i] = d[i * 4 + 1]; fb[i] = d[i * 4 + 2] }
    const nb = [-1, 1, -ATLAS_W, ATLAS_W, -ATLAS_W - 1, -ATLAS_W + 1, ATLAS_W - 1, ATLAS_W + 1]
    for (let iter = 0; iter < 9; iter++) {
      const nf = filled.slice(), nr = fr.slice(), ng = fg.slice(), nb2 = fb.slice()
      let changed = 0
      for (let y = 1; y < ATLAS_H - 1; y++) for (let x = 1; x < ATLAS_W - 1; x++) {
        const i = y * ATLAS_W + x
        if (filled[i]) continue
        let c = 0, r = 0, g = 0, b = 0
        for (const o of nb) { const j = i + o; if (filled[j]) { c++; r += fr[j]; g += fg[j]; b += fb[j] } }
        if (c) { nf[i] = 1; nr[i] = r / c; ng[i] = g / c; nb2[i] = b / c; changed++ }
      }
      filled.set(nf); fr = nr; fg = ng; fb = nb2
      if (!changed) break
    }
    for (let i = 0; i < N; i++) {
      if (!filled[i]) continue
      const a = d[i * 4 + 3]
      if (a < A_MIN) {
        // dilated colour with the original soft coverage kept for edge antialiasing
        d[i * 4] = Math.round(fr[i]); d[i * 4 + 1] = Math.round(fg[i]); d[i * 4 + 2] = Math.round(fb[i])
        if (a === 0) d[i * 4 + 3] = 0
      }
    }
    ag.putImageData(im, 0, 0)
  }
  const atlasPNG = atlas.toDataURL('image/png')

  // ---------- bark ----------
  function normalFromColor(canvas, strength) {
    const w = canvas.width, h = canvas.height, d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data
    // luminance height, with wrap-around sampling so the tile stays seamless
    let H = new Float32Array(w * h), mean = 0
    for (let i = 0; i < w * h; i++) { H[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255; mean += H[i] }
    mean /= w * h
    // local contrast
    H = H.map((v) => (v - mean) * 2.2)
    const out = mk(w, h), og = out.getContext('2d'), od = og.createImageData(w, h)
    const at = (x, y) => H[((y + h) % h) * w + ((x + w) % w)]
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1))
      const dyUp = (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1)) - (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
      // image row y increases downward; +v is up -> dv = -d/dy_img, so ny = +dyUp * strength
      let nx = -dx * strength, ny = dyUp * strength, nz = 1
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l
      const i = (y * w + x) * 4
      od.data[i] = Math.round((nx * 0.5 + 0.5) * 255); od.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      od.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255); od.data[i + 3] = 255
    }
    og.putImageData(od, 0, 0)
    return out
  }
  async function barkCanvas(name, palm) {
    const img = await load(present[name])
    if (!img) return { c: placeholderBark(palm), placeholder: true }
    const c = mk(512, 512), g = c.getContext('2d', { willReadFrequently: true })
    g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, 512, 512)
    return { c, placeholder: false }
  }
  const bb = await barkCanvas('bark-broadleaf', false), bp = await barkCanvas('bark-palm', true), bk = await barkCanvas('bark-kathbadam', false)
  const barkOut = {
    broad: { color: bb.c.toDataURL('image/webp', 0.92), normal: normalFromColor(bb.c, 2.6).toDataURL('image/webp', 0.95), placeholder: bb.placeholder },
    palm: { color: bp.c.toDataURL('image/webp', 0.92), normal: normalFromColor(bp.c, 3.0).toDataURL('image/webp', 0.95), placeholder: bp.placeholder },
    kathbadam: { color: bk.c.toDataURL('image/webp', 0.92), normal: normalFromColor(bk.c, 2.2).toDataURL('image/webp', 0.95), placeholder: bk.placeholder },
  }
  return { atlasPNG, meta, barkOut, log }
}, { present, ATLAS_W, ATLAS_H })
await browser.close()

const b64 = (u) => Buffer.from(u.split(',')[1], 'base64')
const atlasSource = 'Docs/Features/trees/textures-baked/foliage-atlas.png'
writeFileSync(atlasSource, b64(result.atlasPNG))
execFileSync('python', ['tools/tree-textures/webp.py', atlasSource, join(OUT, 'foliage-atlas.webp')])
writeFileSync(join(OUT, 'bark-broadleaf.webp'), b64(result.barkOut.broad.color))
writeFileSync(join(OUT, 'bark-broadleaf-normal.webp'), b64(result.barkOut.broad.normal))
writeFileSync(join(OUT, 'bark-palm.webp'), b64(result.barkOut.palm.color))
writeFileSync(join(OUT, 'bark-palm-normal.webp'), b64(result.barkOut.palm.normal))
writeFileSync(join(OUT, 'bark-kathbadam.webp'), b64(result.barkOut.kathbadam.color))
writeFileSync(join(OUT, 'bark-kathbadam-normal.webp'), b64(result.barkOut.kathbadam.normal))
writeFileSync(join(OUT, 'atlas.json'), JSON.stringify(result.meta, null, 1))
for (const [k, v] of Object.entries(result.meta.cells)) {
  console.log(k, JSON.stringify({ content: v.content, coverage: v.coverage, outlineArea: v.outlineArea, killed: v.killed, fringeSolid: v.fringeSolid, placeholder: v.placeholder || false }))
}
console.log('files:', ['foliage-atlas.webp', 'bark-broadleaf.webp', 'bark-broadleaf-normal.webp', 'bark-palm.webp', 'bark-palm-normal.webp', 'bark-kathbadam.webp', 'bark-kathbadam-normal.webp'].map((f) => f + ' ' + Math.round(readFileSync(join(OUT, f)).length / 1024) + 'KB').join(', '))
