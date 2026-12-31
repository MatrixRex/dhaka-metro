import type { Rng } from '../../buildinggen/rng.ts'
import { shutter } from '../../shopgen/kit/shell.ts'
import type { Kit } from '../../shopgen/kit/ctx.ts'
import type { BayModule } from '../types.ts'
import { bayWall, disc, flat, icon, ICONS, ledge, poster, scrawl, steel } from './parts.ts'

const SHUTTERS = ['#8f9a9e', '#5f7f8c', '#7d8f74', '#a08a74', '#96928a']
const ADS: [string, string, string][] = [
  ['#a8261f', '#efe6d0', '#e5b62d'],
  ['#1d5c96', '#ecefe9', '#d5402f'],
  ['#1f7a52', '#f0ead4', '#e0a524'],
  ['#d9a62a', '#2a2620', '#a8261f'],
]

/**
 * An advertisement painted across the shutter's ribs, so the steel shows between them: a ground of strips, a bottle
 * or a mark in a round, and lettering.
 */
function painted(k: Kit, x0: number, x1: number, y0: number, y1: number, z: number, rng: Rng) {
  const [ground, light, spot] = rng.pick(ADS)
  const rib = 0.11
  const n = Math.round((y1 - y0) / rib)
  const h = (y1 - y0) / n
  for (let i = 0; i < n; i++) k.b.card(x0, x1, y0 + i * h, y0 + i * h + (k.near ? h - 0.016 : h), z, flat(ground))
  const [w, mid] = [x1 - x0, (y0 + y1) / 2]
  const left = rng.chance(0.5)
  const cx = left ? x0 + w * 0.22 : x1 - w * 0.22
  const r = Math.min(w * 0.17, (y1 - y0) * 0.42)
  disc(k, cx, mid, r, z + 0.004, flat(light), 14)
  if (rng.chance(0.5)) {
    // a bottle of something cold
    const b = r * 1.5
    k.b.card(cx - b * 0.18, cx + b * 0.18, mid - b * 0.55, mid + b * 0.15, z + 0.007, flat(spot))
    k.b.card(cx - b * 0.08, cx + b * 0.08, mid + b * 0.15, mid + b * 0.5, z + 0.007, flat(spot))
    k.b.card(cx - b * 0.1, cx + b * 0.1, mid + b * 0.5, mid + b * 0.57, z + 0.007, flat(ground))
    k.b.card(cx - b * 0.18, cx + b * 0.18, mid - b * 0.3, mid - b * 0.08, z + 0.01, flat(light))
  } else icon(k, rng.pick(ICONS), cx, mid, r * 1.3, z + 0.007, flat(spot), flat(light))
  const [a, b] = left ? [x0 + w * 0.44, x1 - w * 0.06] : [x0 + w * 0.06, x1 - w * 0.44]
  scrawl(k, a, b, mid + 0.04, Math.min(0.26, (y1 - y0) * 0.28), z + 0.004, flat(light), rng)
  scrawl(k, a, b - w * 0.08, mid - 0.2, 0.12, z + 0.004, flat(spot), rng)
}

/** A shop shut for the day, or for good: rolling shutter with a painted ad, its box, and a board above. */
export const shutterBay: BayModule = ({ kit: k, width, height, rng, style }) => {
  const x = width / 2
  const pier = 0.16
  const hole = { x0: -x + pier, x1: x - pier, y1: 2.64 }
  bayWall(k, width, height, style, hole)
  const step = 0.12
  k.block(hole.x0, hole.x1, 0, step, -0.1, 0.12, 'plaster', '#97918a', {}, 'ft')

  // the reveal the shutter runs in
  if (k.near) {
    k.sheet([hole.x0, step, -0.1], [0, 0, 0.1], [0, hole.y1 - step, 0], 'plaster', style.trim)
    k.sheet([hole.x1, step, 0], [0, 0, -0.1], [0, hole.y1 - step, 0], 'plaster', style.trim)
    k.sheet([hole.x0, hole.y1, -0.1], [hole.x1 - hole.x0, 0, 0], [0, 0, 0.1], 'plaster', style.trim)
  }
  shutter(k, { x0: hole.x0, x1: hole.x1, y0: step, y1: hole.y1, z: -0.07, colour: rng.pick(SHUTTERS) })
  if (rng.chance(0.8)) painted(k, hole.x0 + 0.12, hole.x1 - 0.12, rng.range(0.7, 0.95), rng.range(1.95, 2.25), -0.062, rng)

  // the guides, the box the sheet rolls into, the padlocks at its foot
  for (const at of [hole.x0, hole.x1 - 0.05]) k.b.box(at, at + 0.05, step, hole.y1, -0.07, -0.02, flat('#54565a'), k.near ? ['front', 'left', 'right'] : ['front'])
  k.b.box(hole.x0 - 0.04, hole.x1 + 0.04, hole.y1, hole.y1 + 0.24, 0, 0.13, steel(k, '#8a8d8c', hole.x0, hole.y1, width, 0.24), ['front', 'top', 'bottom', 'left', 'right'])
  if (k.near)
    for (const s of [-1, 1]) {
      const at = s * (x - pier - 0.3)
      k.b.box(at - 0.035, at + 0.035, step + 0.05, step + 0.13, -0.05, -0.015, flat('#b39a54'), ['front', 'top', 'left', 'right'])
    }

  // the board over it
  const [y0, y1] = [2.95, Math.min(3.5, height - 0.08)]
  const [ground, light, spot] = rng.pick(ADS)
  k.b.box(-x + 0.1, x - 0.1, y0, y1, 0, 0.08, flat('#4b4d50'), ['left', 'right', 'top', 'bottom'])
  k.b.card(-x + 0.1, x - 0.1, y0, y1, 0.08, flat(ground))
  const h = y1 - y0
  disc(k, -x + 0.14 + h * 0.5, (y0 + y1) / 2, h * 0.38, 0.084, flat(light))
  icon(k, rng.pick(ICONS), -x + 0.14 + h * 0.5, (y0 + y1) / 2, h * 0.52, 0.088, flat(spot), flat(light))
  scrawl(k, -x + 0.18 + h, x - 0.2, y0 + h * 0.48, h * 0.3, 0.084, flat(light), rng)
  scrawl(k, -x + 0.18 + h, x - 0.4, y0 + h * 0.16, h * 0.17, 0.084, flat(spot), rng)
  if (rng.chance(0.6)) ledge(k, -x + 0.04, x - 0.04, 2.9 - 0.05, 0.22, style.trim)

  if (!k.near) return
  for (const s of [-1, 1]) if (rng.chance(0.6)) poster(k, s * (x - pier / 2), rng.range(0.9, 1.6), pier * 0.85, 0.34, 0.008, rng)
}
