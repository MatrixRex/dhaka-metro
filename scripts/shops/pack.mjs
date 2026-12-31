// Packs the raw shopfront art (Docs/Features/shopfronts/art/raw) into public/shops:
//   atlas.webp  colour atlas, at most 2048 px (keyed on #FF00FF; shelf rows and cells cut at the magenta gaps)
//   ids.png     item ID per texel (red channel), same layout; sample with nearest filtering, no mips
//   shops.json  sheet and item rects in atlas pixels
//   tint.json   hand-edited "may this item be tinted" flags: only missing keys are ever added
// and writes a numbered debug sheet to Docs/Features/shopfronts/art/items-debug.png.
// Missing raw files get synthetic placeholders. No dependencies beyond node.
//   npm run shops:pack
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'

const RAW = 'Docs/Features/shopfronts/art/raw'
const OUT = 'public/shops'
const DEBUG = 'Docs/Features/shopfronts/art/items-debug.png'
const PAD = 6
const ATLAS_MAX = 2048

// scale: how much the raw art is reduced on the way in
const SHEETS = [
  { name: 'shutter', file: 'shutter.png', size: [1024, 1024], mode: 'tile', scale: 0.5 },
  { name: 'counter', file: 'grocery-counter.png', size: [1536, 1024], mode: 'counter', scale: 0.5 },
  { name: 'hanging', file: 'grocery-hanging.png', size: [1536, 1024], mode: 'parts', letter: 'H', scale: 0.45 },
  { name: 'items', file: 'grocery-items.png', size: [1536, 1024], mode: 'parts', letter: 'I', scale: 0.5, keep: { I4: 'waterpack', I5: 'broom' } },
  { name: 'rows', file: 'shelf-rows-a.png', size: [1536, 1024], mode: 'rows', first: 1 },
  { name: 'rows', file: 'shelf-rows-b.png', size: [1536, 1024], mode: 'rows', first: 6 },
  { name: 'jars', file: 'jar-contents.png', size: [1536, 1024], mode: 'cells', keys: ['J1', 'J2', 'J3', 'J4', 'J5', 'J6'], cell: 224 },
  { name: 'faces', file: 'box-faces.png', size: [1536, 1024], mode: 'cells', keys: ['crate', 'carton', 'freezer', 'counter', 'drum', 'sack'], cell: 300 },
]
/** a shelf row's full width: metres, and the pixels it is kept at */
const ROW_M = 3.0
const ROW_PX = 1024

// ---------------------------------------------------------------- PNG

const image = (w, h) => ({ w, h, d: new Uint8Array(w * h * 4) })

function readPng(path) {
  const buf = readFileSync(path)
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG')
  let w = 0, h = 0, depth = 0, type = 0, interlace = 0, palette = null, trns = null
  const idat = []
  for (let p = 8; p < buf.length; ) {
    const len = buf.readUInt32BE(p)
    const tag = buf.toString('ascii', p + 4, p + 8)
    const data = buf.subarray(p + 8, p + 8 + len)
    if (tag === 'IHDR') {
      w = data.readUInt32BE(0)
      h = data.readUInt32BE(4)
      depth = data[8]
      type = data[9]
      interlace = data[12]
    } else if (tag === 'PLTE') palette = data
    else if (tag === 'tRNS') trns = data
    else if (tag === 'IDAT') idat.push(data)
    else if (tag === 'IEND') break
    p += 12 + len
  }
  if ((depth !== 8 && depth !== 16) || interlace) throw new Error(`unsupported PNG (depth ${depth}, interlace ${interlace})`)
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]
  const bpp = ch * (depth / 8)
  const stride = w * bpp
  const raw = inflateSync(Buffer.concat(idat))
  const line = new Uint8Array(stride), prev = new Uint8Array(stride)
  const img = image(w, h)
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0
      let add = 0
      if (filter === 1) add = a
      else if (filter === 2) add = b
      else if (filter === 3) add = (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      line[x] = v + add
    }
    prev.set(line)
    for (let x = 0; x < w; x++) {
      const s = x * bpp, step = depth / 8, o = (y * w + x) * 4
      const at = (i) => line[s + i * step]
      let r, g, b, a = 255
      if (type === 2 || type === 6) { r = at(0); g = at(1); b = at(2); if (type === 6) a = at(3) }
      else if (type === 3) { const i = at(0); r = palette[i * 3]; g = palette[i * 3 + 1]; b = palette[i * 3 + 2]; a = trns && i < trns.length ? trns[i] : 255 }
      else { r = g = b = at(0); if (type === 4) a = at(1) }
      img.d[o] = r; img.d[o + 1] = g; img.d[o + 2] = b; img.d[o + 3] = a
    }
  }
  return img
}

function writePng(path, img) {
  const chunk = (tag, data) => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(tag, 4, 'ascii')
    data.copy(out, 8)
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(img.w, 0)
  head.writeUInt32BE(img.h, 4)
  head[8] = 8
  head[9] = 6
  const stride = img.w * 4
  const raw = Buffer.alloc((stride + 1) * img.h)
  for (let y = 0; y < img.h; y++) {
    // "up" filter: cheap and compresses these well
    raw[y * (stride + 1)] = 2
    for (let x = 0; x < stride; x++) raw[y * (stride + 1) + 1 + x] = img.d[y * stride + x] - (y ? img.d[(y - 1) * stride + x] : 0)
  }
  writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 8 })), chunk('IEND', Buffer.alloc(0))]))
}

// ---------------------------------------------------------------- image work

/** Box-filtered resize, colour weighted by alpha. */
function resize(src, w, h) {
  const out = image(w, h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * src.h) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.h) / h))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.w) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.w) / w))
      let r = 0, g = 0, b = 0, a = 0, n = 0, wsum = 0
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const o = (j * src.w + i) * 4, k = src.d[o + 3] / 255 + 1e-4
        r += src.d[o] * k; g += src.d[o + 1] * k; b += src.d[o + 2] * k; a += src.d[o + 3]; wsum += k; n++
      }
      out.d.set([r / wsum, g / wsum, b / wsum, a / n], (y * w + x) * 4)
    }
  }
  return out
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Keys out magenta: soft alpha and despill within a few pixels of the background. */
function keyMagenta(img) {
  const { w, h, d } = img
  const key = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]
    if (Math.min(r, b) - g > 140 && r > 160 && b > 160) key[i] = 1
  }
  const near = grow(key, w, h, 3)
  for (let i = 0; i < w * h; i++) {
    const o = i * 4
    if (key[i]) { d[o + 3] = 0; continue }
    if (!near[i]) continue
    const spill = Math.max(0, Math.min(d[o], d[o + 2]) - d[o + 1])
    d[o + 3] = Math.round(d[o + 3] * (1 - smooth(20, 150, spill)))
    d[o] -= spill
    d[o + 2] -= spill
  }
}

function grow(mask, w, h, times) {
  let cur = mask
  for (let t = 0; t < times; t++) {
    const next = cur.slice()
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (cur[i]) continue
      if ((x && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (y && cur[i - w]) || (y < h - 1 && cur[i + w])) next[i] = 1
    }
    cur = next
  }
  return cur
}

/** Connected parts of the opaque pixels; specks are dropped. */
function components(img, single) {
  const { w, h, d } = img
  const solid = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) solid[i] = d[i * 4 + 3] > 127 ? 1 : 0
  const joined = grow(solid, w, h, 3)
  const label = new Int32Array(w * h)
  const parts = []
  const stack = []
  for (let start = 0; start < w * h; start++) {
    if (!joined[start] || label[start]) continue
    const id = parts.length + 1
    const part = { id, x0: w, y0: h, x1: 0, y1: 0, area: 0 }
    parts.push(part)
    stack.push(start)
    label[start] = id
    while (stack.length) {
      const i = stack.pop()
      const x = i % w, y = (i / w) | 0
      if (solid[i]) {
        part.area++
        part.x0 = Math.min(part.x0, x); part.x1 = Math.max(part.x1, x)
        part.y0 = Math.min(part.y0, y); part.y1 = Math.max(part.y1, y)
      }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (joined[j] && !label[j]) { label[j] = id; stack.push(j) }
      }
    }
  }
  let keep = parts.filter((p) => p.area > w * h * 0.002)
  if (single && keep.length) {
    const all = keep.reduce((a, p) => ({ id: a.id, x0: Math.min(a.x0, p.x0), y0: Math.min(a.y0, p.y0), x1: Math.max(a.x1, p.x1), y1: Math.max(a.y1, p.y1), area: a.area + p.area }))
    all.ids = new Set(keep.map((p) => p.id))
    keep = [all]
  }
  // rows top to bottom, then left to right
  keep.sort((a, b) => (Math.abs((a.y0 + a.y1) - (b.y0 + b.y1)) > h * 0.4 ? a.y0 - b.y0 : a.x0 - b.x0))
  return keep.map((p) => {
    const ids = p.ids ?? new Set([p.id])
    const cw = p.x1 - p.x0 + 1, ch = p.y1 - p.y0 + 1
    const out = image(cw, ch)
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const i = (y + p.y0) * w + x + p.x0
      if (!ids.has(label[i])) continue
      out.d.set(d.subarray(i * 4, i * 4 + 4), (y * cw + x) * 4)
    }
    return out
  })
}

/** Spreads colour into transparent texels so filtering and mips never pull in a fringe. */
function bleed(img, times) {
  const { w, h, d } = img
  const filled = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) filled[i] = d[i * 4 + 3] > 0 ? 1 : 0
  for (let t = 0; t < times; t++) {
    const add = []
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (filled[i]) continue
      let r = 0, g = 0, b = 0, n = 0
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0 || !filled[j]) continue
        r += d[j * 4]; g += d[j * 4 + 1]; b += d[j * 4 + 2]; n++
      }
      if (n) add.push([i, r / n, g / n, b / n])
    }
    for (const [i, r, g, b] of add) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; filled[i] = 1 }
  }
}

// ---------------------------------------------------------------- slicing by magenta gaps

const isMagenta = (d, i) => Math.min(d[i], d[i + 2]) - d[i + 1] > 140 && d[i] > 160 && d[i + 2] > 160

/** Runs of lines that are not (almost) all background, along one axis of a region. */
function runs(img, axis, x0, y0, x1, y1) {
  const out = []
  const [from, to, a, b] = axis === 'y' ? [y0, y1, x0, x1] : [x0, x1, y0, y1]
  let start = -1
  for (let i = from; i <= to; i++) {
    let n = 0
    if (i < to) for (let j = a; j < b; j++) if (isMagenta(img.d, (axis === 'y' ? i * img.w + j : j * img.w + i) * 4)) n++
    const gap = i === to || n >= (b - a) * 0.985
    if (!gap && start < 0) start = i
    else if (gap && start >= 0) {
      if (i - start > (to - from) * 0.04) out.push([start, i])
      start = -1
    }
  }
  return out
}

function cut(img, x0, y0, x1, y1) {
  const out = image(x1 - x0, y1 - y0)
  for (let y = 0; y < out.h; y++) out.d.set(img.d.subarray(((y + y0) * img.w + x0) * 4, ((y + y0) * img.w + x1) * 4), y * out.w * 4)
  return out
}

function sliceRows(img) {
  return runs(img, 'y', 0, 0, img.w, img.h).map(([y0, y1]) => {
    const xs = runs(img, 'x', 0, y0, img.w, y1)
    const row = cut(img, xs[0][0], y0, xs[xs.length - 1][1], y1)
    keyMagenta(row)
    return resize(row, ROW_PX, Math.round((row.h * ROW_PX) / row.w))
  })
}

function sliceCells(img) {
  const out = []
  for (const [y0, y1] of runs(img, 'y', 0, 0, img.w, img.h))
    for (const [x0, x1] of runs(img, 'x', 0, y0, img.w, y1)) {
      // inset past the soft edge of the gutter
      const cell = cut(img, x0 + 4, y0 + 4, x1 - 4, y1 - 4)
      keyMagenta(cell)
      for (let i = 3; i < cell.d.length; i += 4) cell.d[i] = 255
      out.push(cell)
    }
  return out
}

/**
 * A shelf row is its board (the full-width lines at the bottom) and the groups of goods standing on it,
 * parted by the gaps that run from the top of the row down to the board.
 */
function splitRow(row) {
  const { w, h, d } = row
  const solid = (x, y) => d[(y * w + x) * 4 + 3] > 127
  const share = (y) => {
    let n = 0
    for (let x = 0; x < w; x++) if (solid(x, y)) n++
    return n / w
  }
  let bottom = h - 1
  while (bottom > 0 && share(bottom) < 0.5) bottom--
  let top = bottom
  while (top > h * 0.55 && share(top - 1) > 0.955) top--
  const clusters = []
  let start = -1
  for (let x = 0; x <= w; x++) {
    let n = 0
    if (x < w) for (let y = 0; y < top; y++) if (solid(x, y)) n++
    if (n > 1 && start < 0) start = x
    else if (n <= 1 && start >= 0) {
      if (x - start > 14) {
        let y0 = 0
        scan: for (; y0 < top; y0++) for (let i = start; i < x; i++) if (solid(i, y0)) break scan
        clusters.push(cut(row, start, y0, x, top))
      }
      start = -1
    }
  }
  return { clusters, board: cut(row, 0, top, w, bottom + 1) }
}

// ---------------------------------------------------------------- placeholders

function placeholder(spec) {
  const [w, h] = spec.size
  const img = image(w, h)
  const fill = (x0, y0, x1, y1, c) => {
    for (let y = Math.max(0, y0 | 0); y < Math.min(h, y1 | 0); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(w, x1 | 0); x++) img.d.set([...c, 255], (y * w + x) * 4)
  }
  const cols = [[190, 70, 60], [60, 120, 180], [200, 160, 60], [80, 140, 90], [150, 120, 90], [180, 180, 170]]
  if (spec.mode === 'tile') {
    fill(0, 0, w, h, [165, 168, 170])
    for (let y = 0; y < h; y += 40) fill(0, y, w, y + 5, [95, 98, 100])
    return img
  }
  fill(0, 0, w, h, [255, 0, 255])
  if (spec.mode === 'counter') {
    fill(20, h * 0.35, w - 20, h - 20, [50, 110, 130])
  } else if (spec.mode === 'parts') {
    for (let i = 0; i < 8; i++) {
      const x = (i + 0.2) * (w / 8)
      fill(x, 20, x + (w / 8) * 0.55, h * (0.5 + 0.08 * (i % 4)), cols[i % cols.length])
    }
  } else if (spec.mode === 'rows') {
    for (let r = 0; r < 5; r++) {
      const base = (r + 1) * (h / 5) - 16
      fill(0, base, w, base + 12, [110, 85, 60])
      for (let x = 4, i = r + spec.first; x < w - 40; i++) {
        const bw = 36 + ((i * 37) % 60)
        const bh = 60 + ((i * 53) % 100)
        if (i % 7) fill(x, base - bh, x + bw, base, cols[i % cols.length])
        x += bw + 6
      }
    }
  } else {
    for (let i = 0; i < 6; i++) {
      const x = (i % 3) * (w / 3) + 12
      const y = Math.floor(i / 3) * (h / 2) + 12
      fill(x, y, x + w / 3 - 24, y + h / 2 - 24, cols[i])
      for (let k = 0; k < 9; k++) fill(x, y + k * 52 + 20, x + w / 3 - 24, y + k * 52 + 30, cols[(i + 2) % 6])
    }
  }
  return img
}

// ---------------------------------------------------------------- load

const entries = []
const sheetsOut = {}
for (const spec of SHEETS) {
  const path = join(RAW, spec.file)
  let img = null
  if (existsSync(path)) {
    try {
      img = readPng(path)
    } catch (err) {
      console.warn(`[shops] cannot read ${spec.file} (${err.message}), using a placeholder`)
    }
  } else console.warn(`[shops] MISSING ${spec.file}, using a placeholder`)
  const isPlaceholder = !img
  img ??= placeholder(spec)
  console.log(`[shops] ${spec.file}: ${img.w}x${img.h}${isPlaceholder ? ' (placeholder)' : ''}`)
  const reduce = (e) => resize(e, Math.round(e.w * spec.scale), Math.round(e.h * spec.scale))
  const add = (key, part) => entries.push({ spec, key, img: part, item: true, placeholder: isPlaceholder })
  if (spec.mode === 'tile') {
    entries.push({ spec, key: spec.name, img: reduce(img), wrapX: true })
  } else if (spec.mode === 'rows') {
    const rows = sliceRows(img)
    console.log(`[shops]   ${rows.length} shelf rows: ${rows.map((r) => r.h).join(', ')} px high at ${ROW_PX} wide`)
    rows.forEach((r, i) => {
      const id = spec.first + i
      const { clusters, board } = splitRow(r)
      console.log(`[shops]   row ${id}: board ${board.h} px, clusters ${clusters.map((c) => `${c.w}x${c.h}`).join(' ')}`)
      clusters.forEach((c, k) => entries.push({ spec, key: `R${id}.${k + 1}`, img: c, item: true, ppm: ROW_PX / ROW_M }))
      // a few boards are enough
      if (id === 1 || id === 6) entries.push({ spec: { name: 'boards' }, key: `B${id}`, img: board, item: true, ppm: ROW_PX / ROW_M })
    })
  } else if (spec.mode === 'cells') {
    let cells = sliceCells(img)
    if (cells.length !== 6) {
      console.warn(`[shops]   found ${cells.length} cells, not 6: using a placeholder`)
      cells = sliceCells(placeholder(spec))
    }
    console.log(`[shops]   cells: ${cells.map((c) => `${c.w}x${c.h}`).join(', ')}`)
    cells.forEach((c, i) => {
      const k = spec.cell / Math.max(c.w, c.h)
      add(spec.keys[i], spec.name === 'jars' ? resize(c, spec.cell, spec.cell) : resize(c, Math.round(c.w * k), Math.round(c.h * k)))
    })
  } else {
    keyMagenta(img)
    const parts = components(img, spec.mode === 'counter')
    if (!parts.length) throw new Error(`${spec.file}: nothing left after keying`)
    if (spec.mode === 'counter') {
      // the jars painted on top are cut away: they are models now
      const body = parts[0]
      let top = 0
      for (; top < body.h - 1; top++) {
        let n = 0
        for (let x = 0; x < body.w; x++) if (body.d[(top * body.w + x) * 4 + 3] > 127) n++
        if (n >= body.w * 0.995) break
      }
      add('C1', reduce(cut(body, 0, top < body.h - 1 ? top : 0, body.w, body.h)))
    } else {
      parts.forEach((part, i) => {
        const key = `${spec.letter}${i + 1}`
        if (!spec.keep) add(key, reduce(part))
        else if (spec.keep[key]) add(spec.keep[key], reduce(part))
      })
    }
  }
}

/** Shutter slats: pitch from the row brightness repeating, phase at a groove. */
function slats(img) {
  const rows = new Float64Array(img.h)
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x += 4) rows[y] += img.d[(y * img.w + x) * 4 + 1]
  const mean = rows.reduce((a, b) => a + b, 0) / img.h
  let pitch = 40, best = -Infinity
  for (let lag = Math.round(img.h / 80); lag < img.h / 8; lag++) {
    let s = 0
    for (let y = 0; y + lag < img.h; y++) s += (rows[y] - mean) * (rows[y + lag] - mean)
    s /= img.h - lag
    // the first clear repeat, not one of its multiples
    if (s > best * 1.15 + 1e-9) { best = s; pitch = lag }
  }
  // refine over many periods
  let fine = pitch, fineScore = -Infinity, phase = 0
  for (let p = pitch - 1; p <= pitch + 1; p += 0.05) for (let ph = 0; ph < p; ph += 0.5) {
    let s = 0, n = 0
    for (let y = ph; y < img.h; y += p) { s += mean - rows[Math.round(y) % img.h]; n++ }
    if (s / n > fineScore) { fineScore = s / n; fine = p; phase = ph }
  }
  return { pitch: +fine.toFixed(3), phase: +phase.toFixed(2) }
}

// ---------------------------------------------------------------- pack

const WHITE = 16

function pack(scale, source = entries, size = ATLAS_MAX, tall = size) {
  const list = source.map((e) => ({ ...e, img: scale === 1 ? e.img : resize(e.img, Math.round(e.img.w * scale), Math.round(e.img.h * scale)) }))
  const white = image(WHITE, WHITE)
  white.d.fill(255)
  list.push({ spec: null, key: 'white', img: white })
  list.sort((a, b) => b.img.h - a.img.h)
  // skyline placement
  const sky = new Int32Array(size)
  let height = 0
  for (const e of list) {
    const cw = e.img.w + PAD * 2, ch = e.img.h + PAD * 2
    let bx = -1, by = Infinity
    for (let x = 0; x + cw <= size; x += 4) {
      let y = 0
      for (let i = x; i < x + cw && y < by; i++) if (sky[i] > y) y = sky[i]
      if (y < by) { by = y; bx = x }
    }
    if (bx < 0 || by + ch > tall) return null
    sky.fill(by + ch, bx, bx + cw)
    e.x = bx + PAD
    e.y = by + PAD
    height = Math.max(height, by + ch)
  }
  return { list, height: Math.ceil(height / 4) * 4 }
}

let scale = 1, packed
while (!(packed = pack(scale))) scale *= 0.9
if (scale < 1) console.log(`[shops] art scaled by ${scale.toFixed(3)} to fit ${ATLAS_MAX}px`)

const atlas = image(ATLAS_MAX, packed.height)
const ids = image(ATLAS_MAX, packed.height)
for (let i = 3; i < ids.d.length; i += 4) ids.d[i] = 255

const items = []
let nextId = 1
const order = [...packed.list].sort((a, b) => entries.findIndex((e) => e.key === a.key) - entries.findIndex((e) => e.key === b.key))
for (const e of order) {
  const { img } = e
  // copy with a padded border: wrapped sideways for the tiling shutter, edge-extended otherwise
  const cell = image(img.w + PAD * 2, img.h + PAD * 2)
  for (let y = 0; y < cell.h; y++) for (let x = 0; x < cell.w; x++) {
    let sx = x - PAD, sy = y - PAD
    if (!e.item) {
      sx = e.wrapX ? (sx + img.w) % img.w : Math.min(img.w - 1, Math.max(0, sx))
      sy = Math.min(img.h - 1, Math.max(0, sy))
    } else if (sx < 0 || sy < 0 || sx >= img.w || sy >= img.h) continue
    cell.d.set(img.d.subarray((sy * img.w + sx) * 4, (sy * img.w + sx) * 4 + 4), (y * cell.w + x) * 4)
  }
  if (e.item) bleed(cell, PAD)
  for (let y = 0; y < cell.h; y++) atlas.d.set(cell.d.subarray(y * cell.w * 4, (y + 1) * cell.w * 4), ((e.y - PAD + y) * atlas.w + e.x - PAD) * 4)

  const rect = { x: e.x, y: e.y, w: img.w, h: img.h }
  if (e.item) {
    const id = nextId++
    if (id > 255) throw new Error('more than 255 items')
    const solid = new Uint8Array(cell.w * cell.h)
    for (let i = 0; i < solid.length; i++) solid[i] = cell.d[i * 4 + 3] > 0 ? 1 : 0
    const mask = grow(solid, cell.w, cell.h, 4)
    for (let y = 0; y < cell.h; y++) for (let x = 0; x < cell.w; x++) if (mask[y * cell.w + x]) ids.d[((e.y - PAD + y) * ids.w + e.x - PAD + x) * 4] = id
    const item = { key: e.key, id, sheet: e.spec.name, ...rect }
    if (e.ppm) item.ppm = +(e.ppm * scale).toFixed(2)
    items.push(item)
  } else if (e.spec) {
    sheetsOut[e.spec.name] = e.wrapX ? { ...rect, ...slats(img) } : rect
  } else sheetsOut.white = rect
}

mkdirSync(OUT, { recursive: true })
// lossy WebP through Pillow (as tools/tree-textures does), keeping the colour under transparent texels
const tmp = join(tmpdir(), `shops-atlas-${process.pid}.png`)
writePng(tmp, atlas)
let file = 'atlas.webp'
try {
  execFileSync('python', ['scripts/shops/webp.py', tmp, join(OUT, file)])
  rmSync(join(OUT, 'atlas.png'), { force: true })
} catch (err) {
  console.warn(`[shops] no WebP (${err.message.split('\n')[0]}), keeping PNG`)
  file = 'atlas.png'
  writePng(join(OUT, file), atlas)
}
rmSync(tmp, { force: true })
writePng(join(OUT, 'ids.png'), ids)
writeFileSync(join(OUT, 'shops.json'), JSON.stringify({ atlas: { w: atlas.w, h: atlas.h, file }, sheets: sheetsOut, items }, null, 1) + '\n')
for (const f of [file, 'ids.png', 'shops.json']) console.log(`[shops] ${f}: ${Math.round(statSync(join(OUT, f)).size / 1024)} KB`)

const tintPath = join(OUT, 'tint.json')
const tint = existsSync(tintPath) ? JSON.parse(readFileSync(tintPath, 'utf8')) : {}
const missing = items.filter((i) => !(i.key in tint))
for (const i of missing) tint[i.key] = false
if (missing.length) writeFileSync(tintPath, JSON.stringify(tint, null, 1) + '\n')

// ---------------------------------------------------------------- debug sheet

const GLYPHS = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111',
  C: '111100100100111', R: '110101110101101', J: '001001001101111', H: '101101111101101', I: '111010010010111',
}
const half = resize(atlas, atlas.w, atlas.h)
for (let i = 0; i < half.w * half.h; i++) {
  const o = i * 4, a = half.d[o + 3] / 255
  const bg = ((((i % half.w) >> 4) + ((i / half.w) >> 4)) & 1) ? 90 : 60
  for (let c = 0; c < 3; c++) half.d[o + c] = half.d[o + c] * a + bg * (1 - a)
  half.d[o + 3] = 255
}
const dot = (x, y, c) => { if (x >= 0 && y >= 0 && x < half.w && y < half.h) half.d.set([...c, 255], (y * half.w + x) * 4) }
for (const item of items) {
  const x0 = item.x, y0 = item.y, x1 = item.x + item.w, y1 = item.y + item.h
  for (let x = x0; x <= x1; x++) { dot(x, y0, [255, 230, 0]); dot(x, y1, [255, 230, 0]) }
  for (let y = y0; y <= y1; y++) { dot(x0, y, [255, 230, 0]); dot(x1, y, [255, 230, 0]) }
  if (![...item.key].every((ch) => ch in GLYPHS)) continue
  // shelf clusters are only boxed: their numbers would hide them
  if (item.sheet === 'rows') continue
  const S = 4
  const width = item.key.length * 4 * S
  for (let y = 0; y < 7 * S; y++) for (let x = 0; x < width + S; x++) dot(x0 + x + 1, y0 + y + 1, [0, 0, 0])
  ;[...item.key].forEach((ch, n) => {
    for (let k = 0; k < 15; k++) if (GLYPHS[ch][k] === '1') for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) dot(x0 + S + n * 4 * S + (k % 3) * S + x, y0 + S + ((k / 3) | 0) * S + y, [255, 255, 255])
  })
}
writePng(DEBUG, half)
console.log(`[shops] atlas ${atlas.w}x${atlas.h}, ${items.length} items: ${items.filter((i) => i.sheet !== 'rows').map((i) => `${i.key} ${i.w}x${i.h}`).join(', ')}`)

// ---------------------------------------------------------------- the hand-laid target shop (src/shopgen/target.ts)

const TARGET_RAW = 'Docs/Features/shopfronts/art/target'
const TARGET_OUT = join(OUT, 'target')

/** The JPEG art, through Pillow. */
function readJpeg(name) {
  const png = join(tmpdir(), `shops-${name}-${process.pid}.png`)
  execFileSync('python', ['-c', 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2])', join(TARGET_RAW, `${name}.jpeg`), png])
  const img = readPng(png)
  rmSync(png, { force: true })
  return img
}

/** The opaque pixels' bounds. */
function trim(img) {
  let x0 = img.w, y0 = img.h, x1 = 0, y1 = 0
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (img.d[(y * img.w + x) * 4 + 3] > 127) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1)
  }
  return cut(img, x0, y0, x1, y1)
}

/** Rects below are [x0, y0, x1, y1] on the picture shown `shown` px wide. */
function region(img, shown, [x0, y0, x1, y1]) {
  const k = img.w / shown
  return cut(img, Math.round(x0 * k), Math.round(y0 * k), Math.round(x1 * k), Math.round(y1 * k))
}

/**
 * The signboard is far longer than the art's 4:1: the red ground is rebuilt from the art's margins and the
 * three groups are laid on it where the target has them (target pixels, board from 327,421 to 1872,580).
 */
function composeSign(art) {
  const W = 2048, H = 212
  const top = resize(region(art, 2576, [0, 0, 2576, 105]), W, H >> 1)
  const bottom = resize(region(art, 2576, [0, 535, 2576, 644]), W, H >> 1)
  const out = image(W, H)
  out.d.set(top.d)
  out.d.set(bottom.d, top.d.length)
  // soften the seam between the two margins
  for (let y = (H >> 1) - 14; y < (H >> 1) + 14; y++) for (let x = 0; x < W * 4; x++) {
    const t = smooth((H >> 1) - 14, (H >> 1) + 14, y)
    out.d[y * W * 4 + x] = out.d[((H >> 1) - 15) * W * 4 + x] * (1 - t) + out.d[((H >> 1) + 15) * W * 4 + x] * t
  }
  const k = W / 1545
  const lay = (from, to) => {
    const [x, y, x1, y1] = [(to[0] - 327) * k, (to[1] - 421) * k, (to[2] - 327) * k, (to[3] - 421) * k].map(Math.round)
    const part = resize(region(art, 2576, from), x1 - x, y1 - y)
    for (let j = 0; j < part.h; j++) for (let i = 0; i < part.w; i++) {
      const a = smooth(0, 10, Math.min(i, part.w - 1 - i, j, part.h - 1 - j))
      const o = ((y + j) * W + x + i) * 4, s = (j * part.w + i) * 4
      for (let c = 0; c < 3; c++) out.d[o + c] = out.d[o + c] * (1 - a) + part.d[s + c] * a
    }
  }
  lay([70, 108, 515, 525], [372, 432, 590, 560])
  lay([478, 135, 2095, 368], [580, 428, 1550, 508])
  lay([560, 376, 2018, 496], [700, 508, 1462, 554])
  lay([2132, 140, 2545, 528], [1598, 440, 1850, 560])
  lay([2040, 405, 2125, 505], [1546, 522, 1598, 553])
  return out
}

/** A painted unwrap at its template's size. */
function readUnwrap(name, file) {
  const png = join(tmpdir(), `shops-uv-${name}-${process.pid}.png`)
  execFileSync('python', ['-c', 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").resize((3061, 1312)).save(sys.argv[2])', file, png])
  const img = readPng(png)
  rmSync(png, { force: true })
  return img
}

/** Magenta the painter left inside a face is filled from its surroundings. */
function unmagenta(img) {
  const { d } = img
  for (let p = 0; p < d.length; p += 4) if (d[p] > 150 && d[p + 1] < 110 && d[p + 2] > 150) d[p + 3] = 0
  bleed(img, 40)
  for (let p = 3; p < d.length; p += 4) d[p] = 255
  return img
}

/** Blends a wrap-round strip's two ends into each other over `band` pixels. */
function closeSeam(img, band) {
  const { w, h, d } = img
  for (let y = 0; y < h; y++) for (let i = 0; i < band; i++) {
    const t = smooth(0, band, i)
    const l = (y * w + i) * 4, r = (y * w + w - 1 - i) * 4
    for (let c = 0; c < 3; c++) {
      const mean = (d[l + c] + d[r + c]) / 2
      d[l + c] = mean + (d[l + c] - mean) * t
      d[r + c] = mean + (d[r + c] - mean) * t
    }
  }
}

/** Repeats the disc's rim outwards, so filtering never reaches the background. */
function fillOutsideDisc(img) {
  const { w, h, d } = img
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (x + 0.5) / w - 0.5, dy = (y + 0.5) / h - 0.5
    const l = Math.hypot(dx, dy)
    if (l <= 0.495) continue
    const from = (Math.floor((0.5 + (dy / l) * 0.495) * h) * w + Math.floor((0.5 + (dx / l) * 0.495) * w)) * 4
    d.copyWithin((y * w + x) * 4, from, from + 4)
  }
  return img
}

/**
 * Texels a metre of the target atlas, at each piece's real size: the closest the train gets to a shop shows about
 * 100 screen pixels a metre.
 */
const PPM_GOODS = 128
/** flat layers deep inside the shop */
const PPM_BACK = 96

// The second image, laid out like the colour atlas: red and green are tint masks, blue the roughness (0: the
// material's own). Small goods get no normals: at their size they did not show.
const blueCase = (d, o) => d[o + 2] > d[o] * 1.35 && d[o + 2] > 60
const greenBottle = (d, o) => d[o + 1] > d[o] * 1.2 && d[o + 1] > d[o + 2] * 1.1
const redWrap = (d, o) => d[o] > d[o + 1] * 2 && d[o] > d[o + 2] * 1.6 && d[o] > 70
/** how rough each picture's surface is, by the start of its key */
const ROUGH = {
  counter: 0.45, poster: 0.85, scrap: 0.9, fridge: 0.35, med: 0.6, cabinet: 0.5, saline: 0.85, bit: 0.55, tray_floor: 0.35, shelf_glass: 0.18, case_foot: 0.55, case_alu: 0.4, awning_tarp: 0.4, red_cloth: 0.95, wall_tiles: 0.25, bamboo: 0.5, check_cloth: 0.9, chicken: 0.35, mosaic: 0.25, calendar: 0.85, sign: 0.5, shelves: 0.7, frame: 0.6, stock: 0.3, planks: 0.78, door: 0.75, pillar: 0.7, icebox: 0.35, cooler: 0.35, carton: 0.88, waterpack: 0.2,
  jarwrap: 0.22, jar: 0.22, packet: 0.34, tied: 0.6, jug: 0.18, gas: 0.45,
  wall_phone: 0.7, wall_electro: 0.7, wall_a: 0.75, wall_b: 0.75, phones: 0.25, in_: 0.6, hang: 0.55, tin: 0.4, dummy: 0.85,
  'sack-rice': 0.96, 'sack-lentil': 0.6, 'sack-tied': 0.9,
}

function detailTile(key, colour) {
  const out = image(colour.w, colour.h)
  const rough = ROUGH[Object.keys(ROUGH).find((k) => key.startsWith(k))] ?? 0
  const crate = key.startsWith('crate')
  // the paint of a cooler that another maker would have in another colour
  const paint = /^icebox_(front|side)/.test(key) ? blueCase : /^cooler_(front|side)/.test(key) ? redWrap : null
  for (let o = 0; o < out.d.length; o += 4) {
    const plastic = crate && blueCase(colour.d, o)
    const glass = crate && greenBottle(colour.d, o)
    out.d.set([plastic || paint?.(colour.d, o) ? 255 : 0, glass ? 255 : 0, (crate ? (plastic ? 0.45 : glass ? 0.14 : 0.5) : rough) * 255, 255], o)
  }
  return out
}

/** Packs `list` into one atlas and its detail map in `dir`, with shops.json. */
function writeAtlas(label, list, dir, tall = 1024) {
  const size = 1024
  let k = 1, done
  while (!(done = pack(k, list, size, tall))) k *= 0.92
  const sheet = image(size, done.height)
  const items = {}
  const maps = image(size, done.height)
  for (let i = 3; i < maps.d.length; i += 4) maps.d[i] = 255
  for (const e of done.list) {
    if (e.key !== 'white') {
      const tile = detailTile(e.key, e.img)
      // edge-extended into the padding, as the opaque pictures are
      for (let y = -PAD; y < tile.h + PAD; y++) for (let x = -PAD; x < tile.w + PAD; x++) {
        const from = (Math.min(tile.h - 1, Math.max(0, y)) * tile.w + Math.min(tile.w - 1, Math.max(0, x))) * 4
        maps.d.set(tile.d.subarray(from, from + 4), ((e.y + y) * size + e.x + x) * 4)
      }
    }
    if (e.key === 'white') e.img.d.fill(255)
    const cell = image(e.img.w + PAD * 2, e.img.h + PAD * 2)
    // opaque pictures are edge-extended into the padding, cutouts only bled
    const opaque = e.img.d.every((v, i) => i % 4 !== 3 || v === 255)
    for (let y = 0; y < cell.h; y++) for (let x = 0; x < cell.w; x++) {
      let sx = x - PAD, sy = y - PAD
      if (opaque) {
        sx = Math.min(e.img.w - 1, Math.max(0, sx))
        sy = Math.min(e.img.h - 1, Math.max(0, sy))
      } else if (sx < 0 || sy < 0 || sx >= e.img.w || sy >= e.img.h) continue
      cell.d.set(e.img.d.subarray((sy * e.img.w + sx) * 4, (sy * e.img.w + sx) * 4 + 4), (y * cell.w + x) * 4)
    }
    bleed(cell, PAD)
    for (let y = 0; y < cell.h; y++) sheet.d.set(cell.d.subarray(y * cell.w * 4, (y + 1) * cell.w * 4), ((e.y - PAD + y) * size + e.x - PAD) * 4)
    items[e.key] = { x: e.x, y: e.y, w: e.img.w, h: e.img.h }
  }
  mkdirSync(dir, { recursive: true })
  const png = join(tmpdir(), `shops-atlas-${process.pid}.png`)
  writePng(png, sheet)
  execFileSync('python', ['scripts/shops/webp.py', png, join(dir, 'atlas.webp')])
  writePng(png, maps)
  execFileSync('python', ['scripts/shops/webp.py', png, join(dir, 'detail.webp'), 'lossless'])
  rmSync(png, { force: true })
  writeFileSync(join(dir, 'shops.json'), JSON.stringify({ atlas: { w: size, h: done.height }, items }, null, 1) + '\n')
  const kb = (f) => Math.round(statSync(join(dir, f)).size / 1024)
  console.log(`[shops] ${label} atlas ${size}x${done.height} (scale ${k.toFixed(2)}), ${kb('atlas.webp')} KB + detail ${kb('detail.webp')} KB`)
}

function packTarget() {
  const list = []
  /** a picture that covers `w` x `h` metres */
  const at = (key, img, w, h, ppm = PPM_GOODS) => add(key, img, Math.max(8, w * ppm), Math.max(8, h * ppm))
  const add = (key, img, w, h) => list.push({ spec: null, key, item: true, img: resize(img, Math.round(w), Math.round(h ?? (img.h * w) / img.w)) })
  const keyed = (name) => {
    const img = readJpeg(name)
    keyMagenta(img)
    return img
  }

  // the picture is about 5.3 m across
  add('shelves', readJpeg('back-shelves'), 5.3 * PPM_BACK)
  // the shop's name: finer than the rest, it is what gets read
  add('sign', composeSign(readJpeg('sign')), 768, 80)

  const strips = keyed('strips')
  // one packet of each kind: a hanging strip is that packet again and again (the knotted ropes above are left out)
  const PACKETS = [5, 5, 5, 5, 5, 5, 5, 9, 5]
  for (let i = 0; i < 9; i++) {
    const x = 168 + i * 259.25
    const strip = trim(region(strips, 2576, [x, i === 7 ? 340 : 336, x + 168, i === 7 ? 1290 : 1374]))
    const h = strip.h / PACKETS[i]
    const one = trim(cut(strip, 0, Math.round(h), strip.w, Math.round(h * 2)))
    add(`packet${i}`, one, 0.115 * PPM_GOODS)
  }

  const counter = readJpeg('counter-front')
  // the glass case is two layers, so any frame takes any stock: the frame with its panes cut out, and what stands
  // behind it. The first of each is the photographed case taken apart along its posts.
  const whole = region(counter, 2576, [40, 0, 1165, 720])
  const PANES = [[0.049, 0.48], [0.527, 0.948]]
  const [top, foot] = [Math.round(whole.h * 0.158), Math.round(whole.h * 0.977)]
  const inside = PANES.map(([a, b]) => cut(whole, Math.round(whole.w * a), top, Math.round(whole.w * b), foot))
  const stock0 = image(inside[0].w + inside[1].w, foot - top)
  let across = 0
  for (const pane of inside) {
    for (let y = 0; y < pane.h; y++) stock0.d.set(pane.d.subarray(y * pane.w * 4, (y + 1) * pane.w * 4), (y * stock0.w + across) * 4)
    across += pane.w
  }
  const frame0 = image(whole.w, whole.h)
  frame0.d.set(whole.d)
  for (const [a, b] of PANES)
    for (let y = top; y < foot; y++) for (let x = Math.round(whole.w * a); x < Math.round(whole.w * b); x++) frame0.d[(y * whole.w + x) * 4 + 3] = 0
  at('frame0', frame0, 1.75, 0.9)
  at('stock0', stock0, 1.6, 0.75)
  at('stock1', readJpeg('counter-stock-1'), 1.6, 0.75)
  at('stock2', readJpeg('counter-stock-2'), 1.6, 0.75)
  at('planks', region(counter, 2576, [1345, 0, 2172, 1040]), 1.3, 0.9)
  at('door', region(counter, 2576, [2178, 0, 2540, 1040]), 0.5, 0.75)
  // the coolers: faces painted flat, the drinks cooler's front with its door cut out
  const flatArt = (name, key, w, h) => at(key, readJpeg(name), w, h)
  at('cooler_front', trim(keyed('cooler-front')), 0.66, 1.79)
  flatArt('cooler-inside', 'cooler_inside', 0.5, 1.05)
  flatArt('cooler-side', 'cooler_side', 0.6, 1.79)
  flatArt('icebox-front', 'icebox_front', 1.1, 0.61)
  flatArt('icebox-side', 'icebox_side', 0.6, 0.61)
  // where the two sliding panes meet is only a dark line in the picture
  const panes = readJpeg('icebox-top')
  const half = Math.round(panes.w * 0.011)
  for (let y = 0; y < panes.h; y++)
    for (let x = Math.round(panes.w / 2) - half; x < Math.round(panes.w / 2) + half; x++) panes.d.set([52, 56, 61], (y * panes.w + x) * 4)
  at('icebox_top', panes, 1, 0.5)
  at('pillar', region(counter, 2576, [1242, 0, 1332, 1060]), 0.16, 2.0)

  const goods = keyed('front-goods')
  /** `w` is metres across */
  const item = (key, img, shown, rect, w) => add(key, trim(region(img, shown, rect)), w * PPM_GOODS)
  // box unwraps painted by Flow over art/uv/*-template.png (scripts/shops/uv-template.py): faces cut at the template's rects
  // Only the faces that differ are kept: a box's far side and back are drawn with these (boxed(), in target.ts).
  // [width, height, depth] in metres. The water pack is one half of its front (mirrored) and a quarter of its top
  for (const [prop, [w, h, d]] of [['crate-green', [0.33, 0.31, 0.3]], ['carton', [0.29, 0.28, 0.34]], ['waterpack', [0.29, 0.19, 0.24]]]) {
    const unwrap = readUnwrap(prop, join(TARGET_RAW, `../uv/${prop}.jpeg`))
    // magenta seen through a crate's slots is the dark inside of it
    for (let p = 0; p < unwrap.d.length; p += 4) if (unwrap.d[p] > 150 && unwrap.d[p + 1] < 110 && unwrap.d[p + 2] > 150) unwrap.d.set([14, 17, 26, 255], p)
    const faces = JSON.parse(readFileSync(join(TARGET_RAW, `../uv/${prop}-faces.json`), 'utf8'))
    // inset past the black outline and the magenta between faces
    const face = (name) => {
      const [x0, y0, x1, y1] = faces[name]
      return cut(unwrap, x0 + 9, y0 + 9, x1 - 9, y1 - 9)
    }
    if (prop === 'waterpack') {
      const front = face('front')
      const top = face('top')
      at('waterpack_front', cut(front, 0, 0, front.w >> 1, front.h), w / 2, h)
      at('waterpack_top', cut(top, 0, 0, top.w >> 1, top.h >> 1), w / 2, d / 2)
      continue
    }
    at(`${prop}_front`, face('front'), w, h)
    at(`${prop}_left`, face('left'), d, h)
    if (faces.top) at(`${prop}_top`, face('top'), w, d)
  }
  item('tied', goods, 2212, [1712, 985, 2130, 1500], 0.36)

  // jar walls: six wraps painted on one sheet (art/uv/jars-template.png)
  {
    const art = join(TARGET_RAW, '../uv/jars.jpeg')
    const sheet = readUnwrap('jars', existsSync(art) ? art : join(TARGET_RAW, '../uv/jars-template.png'))
    const faces = JSON.parse(readFileSync(join(TARGET_RAW, '../uv/jars-faces.json'), 'utf8'))
    for (const [n, [x0, y0, x1, y1]] of Object.entries(faces)) {
      const side = unmagenta(cut(sheet, x0 + 12, y0 + 12, x1 - 12, y1 - 12))
      closeSeam(side, Math.round(side.w * 0.03))
      // once round a jar 18 cm across
      at(`jarwrap${n}`, side, 0.56, 0.3)
    }
  }

  // round props (src/shopgen/round.ts): the side unrolled once round and a top disc; the template until the art is painted
  // Half a turn of each side is kept and goes round twice, so print still reads the right way. `from` is where that
  // half starts in the painted wrap (round.ts is given the same number); [across, height] is the prop in metres
  for (const [prop, from, [across, high]] of [['jug', 0.25, [0.26, 0.47]], ['gas', 0, [0.31, 0.6]], ['sack-rice', 0, [0.32, 0.46]], ['sack-lentil', 0.5, [0.34, 0.44]], ['sack-tied', 0.25, [0.23, 0.25]]]) {
    const art = join(TARGET_RAW, `../uv/${prop}.jpeg`)
    const unwrap = readUnwrap(prop, existsSync(art) ? art : join(TARGET_RAW, `../uv/${prop}-template.png`))
    const faces = JSON.parse(readFileSync(join(TARGET_RAW, `../uv/${prop}-faces.json`), 'utf8'))
    const face = ([x0, y0, x1, y1], inset) => unmagenta(cut(unwrap, x0 + inset, y0 + inset, x1 - inset, y1 - inset))
    const whole = face(faces.side, 12)
    const half = cut(whole, Math.round(whole.w * from), 0, Math.round(whole.w * (from + 0.5)), whole.h)
    closeSeam(half, Math.round(half.w * 0.06))
    at(`${prop}_side`, half, (Math.PI * across) / 2, high)
    at(`${prop}_top`, fillOutsideDisc(face(faces.top, 18)), across * 0.8, across * 0.8)
    if (!existsSync(art)) console.log(`[shops]   ${prop}: no art yet, using the template`)
  }

  const small = keyed('counter-items')
  const jar = [[128, 108, 392, 535], [466, 108, 730, 535], [805, 108, 1070, 535], [1145, 108, 1408, 535], [1482, 108, 1748, 535], [1820, 108, 2086, 535]]
  jar.forEach((r, i) => item(`jar${i}`, small, 2212, r, 0.18))

  writeAtlas('target', list, TARGET_OUT)
  // the goods on sponsors' signboards: drawn onto the boards, so its own small picture and not part of the atlas
  const CELL = 200
  const png = join(tmpdir(), `shops-sponsors-${process.pid}.png`)
  const shelf = keyed('sponsors')
  const cells = image(CELL * 3, CELL * 2)
  for (let i = 0; i < 6; i++) {
    const [cx, cy] = [i % 3, Math.floor(i / 3)]
    const one = trim(cut(shelf, Math.round((cx * shelf.w) / 3), Math.round((cy * shelf.h) / 2), Math.round(((cx + 1) * shelf.w) / 3), Math.round(((cy + 1) * shelf.h) / 2)))
    const fit = Math.min((CELL - 4) / one.w, (CELL - 4) / one.h)
    const small = resize(one, Math.round(one.w * fit), Math.round(one.h * fit))
    const [x, y] = [cx * CELL + Math.floor((CELL - small.w) / 2), (cy + 1) * CELL - 2 - small.h]
    for (let row = 0; row < small.h; row++) cells.d.set(small.d.subarray(row * small.w * 4, (row + 1) * small.w * 4), ((y + row) * cells.w + x) * 4)
  }
  writePng(png, cells)
  execFileSync('python', ['scripts/shops/webp.py', png, join(TARGET_OUT, 'sponsors.webp')])
  rmSync(png, { force: true })
}

// ---------------------------------------------------------------- the food shops (src/shopgen/food.ts)

/** Single snacks from two sheets of nine on magenta, and the drinks cooler's art again. */
/** Darkens a cut-out's texels within `reach` of what is cut away, to `floor` of their light at the very edge. */
function rimShade(img, reach, floor) {
  const open = (x, y) => x < 0 || y < 0 || x >= img.w || y >= img.h || img.d[(y * img.w + x) * 4 + 3] < 128
  const out = []
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    if (open(x, y)) continue
    let near = reach + 1
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      const d = Math.hypot(dx, dy)
      if (d < near && open(x + dx, y + dy)) near = d
    }
    if (near <= reach) out.push([(y * img.w + x) * 4, floor + (1 - floor) * ((near - 1) / reach)])
  }
  for (const [p, k] of out) for (let c = 0; c < 3; c++) img.d[p + c] *= k
}

function packFood() {
  const list = []
  const add = (key, img, w) => list.push({ spec: null, key, item: true, img: resize(img, Math.round(w), Math.round((img.h * w) / img.w)) })
  const png = join(tmpdir(), `shops-food-${process.pid}.png`)
  const read = (path) => {
    execFileSync('python', ['-c', 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2])', path, png])
    const img = readPng(png)
    rmSync(png, { force: true })
    return img
  }
  // single pieces, three of each kind to a row: [file, the kinds by row, each one's width in texels]
  for (const [file, rows] of [['pieces-plump', [['singara', 72], ['samosa', 80], ['piyaju', 56]]], ['pieces-flat', [['porota', 128], ['jilapi', 80], ['beguni', 112]]]]) {
    const sheet = read(`Docs/Features/shopfronts/art/food/${file}.jpeg`)
    keyMagenta(sheet)
    // the sheet's shadows are a darker magenta, which the key leaves: no food is bluer than it is green by this much
    for (let p = 0; p < sheet.d.length; p += 4) if (sheet.d[p] > sheet.d[p + 1] * 1.5 && sheet.d[p + 2] > sheet.d[p + 1] * 1.35) sheet.d[p + 3] = 0
    rows.forEach(([food, wide], row) => {
      for (let i = 0; i < 3; i++) {
        const [w, h] = [sheet.w / 3, sheet.h / 3]
        add(`bit-${food}${i}`, trim(cut(sheet, Math.round(i * w), Math.round(row * h), Math.round((i + 1) * w), Math.round((row + 1) * h))), wide)
      }
    })
  }
  // the case's and the trays' surfaces, a quarter of one sheet each
  const surfaces = read('Docs/Features/shopfronts/art/food/surfaces.jpeg')
  // each one's rect on the sheet as fractions, inside its rims
  ;[['tray_floor', 0.045, 0.045, 0.455, 0.455, 160], ['shelf_glass', 0.51, 0.03, 0.99, 0.47, 384], ['case_foot', 0.005, 0.575, 0.49, 0.975, 320], ['case_alu', 0.51, 0.56, 0.99, 0.94, 128]].forEach(([key, x0, y0, x1, y1, wide]) =>
    add(key, cut(surfaces, Math.round(x0 * surfaces.w), Math.round(y0 * surfaces.h), Math.round(x1 * surfaces.w), Math.round(y1 * surfaces.h)), wide))
  // the biryani house's cloth, tarp, tiles and bamboo, the same way
  const house = read('Docs/Features/shopfronts/art/food/biryani-surfaces.jpeg')
  ;[['red_cloth', 0.51, 0.01, 0.99, 0.49, 256], ['wall_tiles', 0.01, 0.51, 0.49, 0.99, 320], ['bamboo', 0.51, 0.51, 0.99, 0.99, 128]].forEach(([key, x0, y0, x1, y1, wide]) =>
    add(key, cut(house, Math.round(x0 * house.w), Math.round(y0 * house.h), Math.round(x1 * house.w), Math.round(y1 * house.h)), wide))
  // one picture for a whole awning, its folds drawn for where it is tied
  add('awning_tarp', read('Docs/Features/shopfronts/art/food/awning-tarp.jpeg'), 896)
  const walls = read('Docs/Features/shopfronts/art/food/biryani-walls.jpeg')
  ;[['wall_picture', 0.002, 0.004, 0.493, 0.996, 96], ['wall_menu', 0.522, 0.11, 0.983, 0.9, 192]].forEach(([key, x0, y0, x1, y1, wide]) =>
    add(key, cut(walls, Math.round(x0 * walls.w), Math.round(y0 * walls.h), Math.round(x1 * walls.w), Math.round(y1 * walls.h)), wide))
  // the rice hotel's checked cloth and tiles, and its calendar
  const hotel = read('Docs/Features/shopfronts/art/food/rice-surfaces.jpeg')
  ;[['check_cloth', 0.01, 0.01, 0.49, 0.49, 192], ['mosaic', 0.51, 0.01, 0.99, 0.49, 384]].forEach(([key, x0, y0, x1, y1, wide]) =>
    add(key, cut(hotel, Math.round(x0 * hotel.w), Math.round(y0 * hotel.h), Math.round(x1 * hotel.w), Math.round(y1 * hotel.h)), wide))
  add('calendar', read('Docs/Features/shopfronts/art/food/rice-calendar.jpeg'), 96)
  // the grill's birds, three in a row
  const birds = read('Docs/Features/shopfronts/art/food/grill-chickens.jpeg')
  keyMagenta(birds)
  for (let i = 0; i < 3; i++) add(`chicken${i}`, trim(cut(birds, Math.round((i * birds.w) / 3), 0, Math.round(((i + 1) * birds.w) / 3), birds.h)), 112)
  const front = readJpeg('cooler-front')
  keyMagenta(front)
  add('cooler_front', trim(front), 0.66 * PPM_GOODS)
  add('cooler_inside', readJpeg('cooler-inside'), 0.5 * PPM_GOODS)
  add('cooler_side', readJpeg('cooler-side'), 0.6 * PPM_GOODS)
  // each piece darkens toward its outline, so one lying on its like still reads apart
  for (const e of list) if (e.key.startsWith('bit-')) rimShade(e.img, 4, 0.5)
  writeAtlas('food', list, join(OUT, 'food'), 2048)
}

// ---------------------------------------------------------------- the pharmacy (src/shopgen/kit/pharmacyrow.ts)

function packPharmacy() {
  const list = []
  const add = (key, img, w) => list.push({ spec: null, key, item: true, img: resize(img, Math.round(w), Math.round((img.h * w) / img.w)) })
  const png = join(tmpdir(), `shops-pharmacy-${process.pid}.png`)
  const read = (file) => {
    execFileSync('python', ['-c', 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2])', `Docs/Features/shopfronts/art/pharmacy/${file}`, png])
    const img = readPng(png)
    rmSync(png, { force: true })
    return img
  }
  add('shelves_wood', read('shelves-wood.jpeg'), 768)
  add('shelves_pale', read('shelves-pale.jpeg'), 768)
  add('cabinet_wood', read('cabinet-wood.jpeg'), 384)
  add('cabinet_pale', read('cabinet-pale.jpeg'), 384)
  add('counter_alu', read('counter-alu.jpeg'), 768)
  add('counter_wood', read('counter-wood.jpeg'), 768)
  /** six things on magenta, three by two, each trimmed to itself */
  const six = (file, keys) => {
    const sheet = read(file)
    keyMagenta(sheet)
    const [w, h] = [sheet.w / 3, sheet.h / 2]
    keys.forEach((entry, i) => {
      if (!entry) return
      const [key, wide] = entry
      const [col, row] = [i % 3, Math.floor(i / 3)]
      add(key, trim(cut(sheet, Math.round(col * w), Math.round(row * h), Math.round((col + 1) * w), Math.round((row + 1) * h))), wide)
    })
  }
  six('posters-lettered.png', [['poster0', 144], ['poster1', 144], ['poster2', 144], ['poster3', 128], ['scrap0', 112], ['scrap1', 128]])
  // only the fridge and the brown case are used from this sheet
  six('items.jpeg', [['fridge', 128], null, null, null, null, ['saline', 96]])
  six('boxes.jpeg', Array.from({ length: 6 }, (_, i) => [`med${i}`, 96]))
  writeAtlas('pharmacy', list, join(OUT, 'pharmacy'), 2048)
}

// ---------------------------------------------------------------- mobiles, hardware, glass fronts (src/shopgen/kit/{mobile,hardware,glass}row.ts)

/** The art of one of the later trades: whole pictures, and sheets of cut-outs on magenta. */
function tradeArt(trade) {
  const list = []
  const png = join(tmpdir(), `shops-${trade}-${process.pid}.png`)
  // a Flow picture (.jpeg) if there is one, else the one draw-trades.py drew (.png)
  const read = (name) => {
    const at = `Docs/Features/shopfronts/art/${trade}/${name}`
    execFileSync('python', ['-c', 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2])', existsSync(`${at}.jpeg`) ? `${at}.jpeg` : `${at}.png`, png])
    const img = readPng(png)
    rmSync(png, { force: true })
    return img
  }
  const add = (key, img, w, h) => list.push({ spec: null, key, item: true, img: resize(img, Math.round(w), Math.round(h ?? (img.h * w) / img.w)) })
  /** `cols` x `rows` things on magenta, each trimmed to itself; `size` is [width, height] in texels, height free if left out */
  const sheet = (file, cols, rows, keys, size) => {
    const img = read(file)
    keyMagenta(img)
    const [w, h] = [img.w / cols, img.h / rows]
    keys.forEach((key, i) => {
      const [c, r] = [i % cols, Math.floor(i / cols)]
      add(key, trim(cut(img, Math.round(c * w), Math.round(r * h), Math.round((c + 1) * w), Math.round((r + 1) * h))), ...size)
    })
  }
  const write = () => writeAtlas(trade, list, join(OUT, trade), 2048)
  return { read, add, sheet, write }
}

const six = (name) => Array.from({ length: 6 }, (_, i) => `${name}${i}`)

function packMobile() {
  const art = tradeArt('mobile')
  art.add('wall_phone', art.read('wall-phone'), 768)
  art.add('wall_electro', art.read('wall-electro'), 768)
  art.add('phones', art.read('phones'), 512)
  art.sheet('posters', 3, 2, six('poster'), [144, 202])
  art.sheet('cartons', 3, 2, ['tv', 'fan', 'cooker', 'speaker', 'phone', 'blender'].map((k) => `carton_${k}`), [128])
  art.write()
}

function packHardware() {
  const art = tradeArt('hardware')
  art.add('wall_a', art.read('wall-a'), 768)
  art.add('wall_b', art.read('wall-b'), 768)
  art.sheet('hanging', 3, 2, six('hang'), [160])
  art.sheet('tins', 3, 2, six('tin'), [192, 128])
  art.write()
}

function packGlassfront() {
  const art = tradeArt('glassfront')
  art.add('in_clothes', art.read('in-clothes'), 640)
  art.add('in_tailor', art.read('in-tailor'), 640)
  art.add('in_optic', art.read('in-optic'), 640)
  art.sheet('dummies', 4, 1, [0, 1, 2, 3].map((i) => `dummy${i}`), [160])
  art.write()
}

packTarget()
packFood()
packPharmacy()
execFileSync('python', ['scripts/shops/draw-trades.py'], { stdio: 'inherit' })
packMobile()
packHardware()
packGlassfront()
execFileSync('python', ['scripts/shops/surfaces.py'], { stdio: 'inherit' })
