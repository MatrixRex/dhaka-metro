// Plain offices: ribbon windows between spandrels, or paired windows, with condensers hung under them.
import type { BayModule } from '../types.ts'
import { block, building, condenser, face, glass, GLASS, opening, paint, piers, slab } from './common.ts'

export const officeFloor: BayModule = (c) => {
  const k = c.kit
  const r = building(c.style, 'office')
  const ribbon = r.chance(0.6)
  const film = r.pick(['#3f7f80', '#44627e', '#5a6a70', '#4d7a68'])
  const clad = r.chance(0.5) ? c.style.accent : c.style.wall
  const fins = r.chance(0.4)
  const w = c.width / 2
  const [y0, y1] = [1.02, 2.66]
  const frame = paint(c, '#3a4146')
  if (ribbon) {
    const z = face(c, 0.1)
    opening(c, -w, w, y0, y1, 0.1, clad)
    glass(c, -w, w, y0, y1, z, GLASS.office, film, c.width / Math.max(2, Math.round(c.width / 0.8)))
    block(c, -w, w, y0 - 0.06, y0, -0.1, 0.05, '#9a9d9c', 'ft')
    block(c, -w, w, y1, y1 + 0.05, -0.1, 0.04, '#9a9d9c', 'fb')
    if (k.near) {
      k.b.card(-w, w, 2.2, 2.24, z + 0.02, frame)
      const n = Math.max(2, Math.round(c.width / 0.8))
      for (let i = 1; i < n; i++) {
        const x = -w + (c.width * i) / n
        k.b.box(x - 0.025, x + 0.025, y0, y1, z, z + 0.05, frame, ['front', 'left', 'right'])
      }
      // joints in the spandrel's cladding
      for (const x of [-w + 0.005, 0]) k.b.card(x, x + 0.012, 0.18, y0 - 0.06, 0.004, paint(c, '#4a4844'))
    }
    piers(c, 0.07, 0.07, c.style.trim)
  } else {
    const ww = Math.min(c.width - 0.6, 2.3)
    opening(c, -ww / 2, ww / 2, y0, y1, 0.16, clad)
    const z = face(c, 0.16)
    glass(c, -ww / 2, ww / 2, y0, y1, z, GLASS.office, film, ww / 2)
    block(c, -ww / 2 - 0.08, ww / 2 + 0.08, y0 - 0.08, y0, -0.02, 0.1, c.style.trim)
    block(c, -ww / 2 - 0.08, ww / 2 + 0.08, y1, y1 + 0.09, -0.02, 0.22, c.style.trim)
    if (k.near) {
      k.b.box(-0.03, 0.03, y0, y1, z, z + 0.05, frame, ['front', 'left', 'right'])
      k.b.card(-ww / 2, ww / 2, 2.18, 2.23, z + 0.02, frame)
    }
    if (fins) piers(c, 0.11, 0.16, c.style.trim)
  }
  slab(c, c.style.trim, 0.12, 0.18)
  if (c.rng.chance(0.42)) {
    const x = c.rng.jitter(Math.max(0, w - 0.65))
    condenser(c, x, 0.32, 0)
    if (c.width > 2.8 && c.rng.chance(0.3)) condenser(c, x > 0 ? x - 0.95 : x + 0.95, 0.32, 0)
  }
}
