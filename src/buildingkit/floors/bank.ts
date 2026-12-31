// A bank's glass front: mullioned curtain wall between cladding, a band in the bank's colour carrying its mark.
import type { BayCtx, BayModule } from '../types.ts'
import { block, building, glass, GLASS, paint } from './common.ts'

/** Made-up banks: a colour, a second colour, a film for the glass and a mark. */
export const BANKS = [
  { band: '#0f5c46', second: '#e9b53c', film: '#4f8a84', mark: 0 },
  { band: '#7c1f33', second: '#f0d9a8', film: '#4a6c8c', mark: 1 },
  { band: '#173a78', second: '#e6553a', film: '#3f6ea0', mark: 2 },
  { band: '#5a2a78', second: '#58c2b4', film: '#4d7088', mark: 3 },
]

/** A geometric mark about (x, y), `s` high. */
function mark(c: BayCtx, kind: number, x: number, y: number, z: number, s: number, a: string, b: string) {
  const q = c.kit.b
  const A = paint(c, a)
  const B = paint(c, b)
  const h = s / 2
  const diamond = (cx: number, cy: number, r: number, zz: number, look: ReturnType<typeof paint>) =>
    q.quad([cx, cy - r, zz], [cx + r, cy, zz], [cx, cy + r, zz], [cx - r, cy, zz], look)
  if (kind === 0) {
    diamond(x, y, h, z, A)
    diamond(x, y, h * 0.55, z + 0.004, B)
    diamond(x, y, h * 0.22, z + 0.008, A)
  } else if (kind === 1) {
    // three rising bars
    for (let i = 0; i < 3; i++) q.card(x - h + i * s * 0.36, x - h + i * s * 0.36 + s * 0.26, y - h, y - h + s * (0.45 + i * 0.27), z, i === 2 ? B : A)
  } else if (kind === 2) {
    // a sun over two waves
    diamond(x, y + h * 0.35, h * 0.6, z, B)
    for (const dy of [-0.55, -0.95]) q.quad([x - h, y + dy * h, z], [x + h * 0.6, y + dy * h, z], [x + h, y + (dy + 0.24) * h, z], [x - h * 0.6, y + (dy + 0.24) * h, z], A)
  } else {
    // two chevrons
    for (const [dy, look] of [[-h, A], [-h * 0.2, B]] as const) {
      q.quad([x - h, y + dy, z], [x, y + dy + h * 0.6, z], [x, y + dy + h * 1.1, z], [x - h, y + dy + h * 0.5, z], look)
      q.quad([x, y + dy + h * 0.6, z], [x + h, y + dy, z], [x + h, y + dy + h * 0.5, z], [x, y + dy + h * 1.1, z], look)
    }
  }
}

export const bankFloor: BayModule = (c) => {
  const k = c.kit
  const r = building(c.style, 'bank')
  const bank = r.pick(BANKS)
  const clad = r.pick(['#c9cbc8', '#d8d2c2', '#9ea4a8'])
  const w = c.width / 2
  const h = c.height
  const band = 0.78
  // the band: its own colour, lit after dark
  k.b.card(-w, w, 0, band, 0.1, paint(c, bank.band, { inner: 'cool' }))
  if (k.near) {
    k.sheet([-w, band, 0.1], [c.width, 0, 0], [0, 0, -0.1], 'plaster', clad, { lit: 0 })
    k.b.card(-w, w, 0.12, 0.16, 0.106, paint(c, bank.second))
    k.b.card(-w, w, 0.19, 0.205, 0.106, paint(c, '#e8e6e0'))
  }
  // the mark, and beside it the strokes of a name too far off to read
  const s = 0.44
  mark(c, bank.mark, -w + 0.5, 0.49, 0.112, s, '#f0eee6', bank.second)
  const long = Math.min(c.width - 1.15, 1.7)
  if (long > 0.6) {
    const x = -w + 0.85
    k.b.card(x, x + long, 0.47, 0.58, 0.108, paint(c, '#f0eee6', { inner: 'cool' }))
    k.b.card(x, x + long * 0.6, 0.34, 0.39, 0.108, paint(c, bank.second, { inner: 'cool' }))
  }
  // the glass, standing a little proud of the slab line, and the cladding over it
  const z = k.near ? 0.04 : 0.02
  k.wall(-w, w, band, h, 0, 'plaster', clad, { lit: 0 })
  const x0 = -w + 0.13
  const x1 = w - 0.13
  const n = Math.max(2, Math.round((x1 - x0) / 0.85))
  glass(c, x0, x1, band, h - 0.14, z, GLASS.bank, bank.film, (x1 - x0) / n)
  block(c, -w, w, h - 0.14, h, 0, 0.13, clad, 'fb')
  block(c, -w, x0, band, h - 0.14, 0, 0.13, clad, 'fr')
  block(c, x1, w, band, h - 0.14, 0, 0.13, clad, 'fl')
  if (!k.near) return
  const metal = paint(c, '#c3c7c8')
  for (let i = 1; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    k.b.box(x - 0.022, x + 0.022, band, h - 0.14, z, z + 0.06, metal, ['front', 'left', 'right'])
  }
  k.b.box(x0, x1, 1.86, 1.91, z, z + 0.05, metal, ['front', 'top', 'bottom'])
}
