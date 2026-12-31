import type { BayModule } from '../types.ts'
import { bars, bayWall, dim, disc, flat, gateLeaf, namePlate, recess, steel } from './parts.ts'

const PAINT = ['#4d7a6c', '#8f443c', '#46648c', '#6f706c', '#9a6f46']

/** The building's own vehicle gate: steel leaves between pillars under a lintel with the house's plate. */
export const gateBay: BayModule = ({ kit: k, width, height, rng, style }) => {
  const x = width / 2
  const pw = 0.26
  const hole = { x0: -x + pw, x1: x - pw, y1: 2.72 }
  const open = hole.x1 - hole.x0
  bayWall(k, width, height, style, hole)
  const colour = rng.pick(PAINT)

  // the pillars and the lintel they carry, proud of the wall
  for (const [x0, x1] of [[-x, hole.x0], [hole.x1, x]]) {
    k.block(x0, x1, 0, 2.72, 0, 0.1, 'plaster', style.trim, {}, 'flr')
    if (k.near) k.block(x0 - 0.001, x1 + 0.001, 0, 0.45, 0, 0.13, 'brick', '#c9b0a0', {}, 'flrt')
  }
  k.block(-x, x, 2.72, 3.14, 0, 0.14, 'plaster', style.trim, {}, 'flrtb')
  namePlate(k, 0, 2.93, Math.min(1.3, open * 0.55), 0.3, 0.165, rng)

  if (!k.near) {
    k.b.card(hole.x0, hole.x1, 0, 1.6, 0, steel(k, colour, hole.x0, 0, open, 1.6))
    k.b.card(hole.x0, hole.x1, 1.6, hole.y1, 0, dim('#2b2825', 0.5))
    return
  }

  // the parking behind, out of the daylight
  recess(k, hole, 0.88, { side: dim('#575048'), top: dim('#3f3a34', 0.85), floor: dim('#5a554d', 0.5), back: dim('#2e2a26', 0.85) })
  // the back of a parked car, or a pillar and a motorbike's wheel
  const cx = rng.range(-0.25, 0.25)
  if (rng.chance(0.65)) {
    const paint = dim(rng.pick(['#8d9296', '#7a2320', '#c8c6c0', '#1d2a44']), 0.45)
    const w = Math.min(1.6, open - 0.35)
    k.b.box(cx - w / 2, cx + w / 2, 0.36, 0.98, -0.86, -0.68, paint, ['front', 'top', 'left', 'right'])
    k.b.quad([cx - w * 0.42, 0.98, -0.72], [cx + w * 0.42, 0.98, -0.72], [cx + w * 0.34, 1.46, -0.84], [cx - w * 0.34, 1.46, -0.84], dim('#27333a', 0.35))
    for (const s of [-1, 1]) {
      k.b.card(cx + s * w * 0.38 - 0.09, cx + s * w * 0.38 + 0.09, 0.72, 0.86, -0.675, dim('#b0291f', 0.15))
      k.b.card(cx + s * w * 0.36 - 0.11, cx + s * w * 0.36 + 0.11, 0.04, 0.4, -0.72, dim('#141312', 0.6))
    }
    k.b.card(cx - 0.18, cx + 0.18, 0.55, 0.68, -0.675, dim('#d8d6cc', 0.3))
  } else {
    k.b.box(cx + 0.3, cx + 0.62, 0, hole.y1, -0.86, -0.6, dim('#6d665b', 0.55), ['front', 'left', 'right'])
    disc(k, cx - 0.4, 0.3, 0.3, -0.7, dim('#151413', 0.4))
    disc(k, cx - 0.4, 0.3, 0.14, -0.695, dim('#6b6e70', 0.3))
    k.b.card(cx - 0.62, cx - 0.2, 0.5, 0.86, -0.69, dim('#6e1f1c', 0.35))
  }

  // fixed bars over the leaves, up to the lintel
  const top = 2.24
  k.b.box(hole.x0, hole.x1, top + 0.14, top + 0.2, -0.12, -0.07, flat(colour), ['front', 'top', 'bottom'])
  bars(k, hole.x0, hole.x1, top + 0.2, hole.y1, -0.095, flat(colour), 0.16)

  // the two leaves, one left a little open
  const leaf = open / 2 - 0.012
  const ajar = rng.chance(0.55) ? rng.range(0.15, 0.5) : 0
  const which = rng.chance(0.5) ? 1 : -1
  const trim = rng.chance(0.4) ? '#a88a4a' : colour
  for (const dir of [1, -1] as const)
    k.b.placed(dir > 0 ? hole.x0 : hole.x1, 0, -0.08, dir === which ? ajar * dir : 0, () => {
      gateLeaf(k, { w: leaf, h: top, dir, colour, trim })
      if (dir !== which) {
        // the latch
        k.b.box(-leaf + 0.02, -leaf + 0.14, 1.04, 1.1, 0, 0.05, flat('#26241f'), ['front', 'top', 'bottom', 'left'])
      }
    })
  // the sill the wheels knock over
  k.block(hole.x0, hole.x1, 0, 0.06, -0.14, 0.14, 'plaster', '#8d877d', {}, 'ft')
}
