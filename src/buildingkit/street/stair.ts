import type { BayModule } from '../types.ts'
import { bayWall, dim, flat, icon, ICONS, ledge, poster, recess, rod, scrawl, tube } from './parts.ts'

const BOARDS = ['#e8e3d5', '#b62d27', '#1f5a8c', '#27704a', '#e0b92c']
const inkOn = (ground: string) => (ground === '#e8e3d5' || ground === '#e0b92c' ? '#27241f' : '#f1ede2')

/** The way up to the upper floors: steps going in, a collapsible grille drawn back, boards over and beside. */
export const stairBay: BayModule = ({ kit: k, width, height, rng, style }) => {
  const x = width / 2
  const pier = 0.15
  const hole = { x0: -x + pier, x1: x - pier, y1: 2.5 }
  const open = hole.x1 - hole.x0
  bayWall(k, width, height, style, hole)

  // two boards stacked over the door
  for (const [y0, y1] of [[2.66, 3.02], [3.08, 3.46]]) {
    const ground = rng.pick(BOARDS)
    const [g, ink] = [flat(ground), flat(inkOn(ground))]
    k.b.box(-x + 0.08, x - 0.08, y0, y1, 0, 0.05, g, ['front', 'left', 'right', 'top', 'bottom'])
    if (!k.near) continue
    const h = y1 - y0
    icon(k, rng.pick(ICONS), -x + 0.08 + h * 0.55, (y0 + y1) / 2, h * 0.75, 0.054, ink, g)
    scrawl(k, -x + 0.12 + h, x - 0.14, y0 + h * 0.48, h * 0.24, 0.054, ink, rng)
    scrawl(k, -x + 0.12 + h, x - 0.24, y0 + h * 0.17, h * 0.15, 0.054, ink, rng)
  }
  ledge(k, -x + 0.02, x - 0.02, 2.52, 0.3, style.trim)

  if (!k.near) {
    k.b.card(hole.x0, hole.x1, 0, 1.2, 0, flat('#86807a', { deep: 0.25 }))
    k.b.card(hole.x0, hole.x1, 1.2, hole.y1, 0, dim('#332e29', 0.7))
    return
  }

  const depth = 0.89
  recess(k, hole, depth, { side: dim('#9a8f7c', 0.45), top: dim('#4a443c', 0.8), floor: dim('#6f6a62', 0.3), back: dim('#39332c', 0.8) })
  // the flight: seven steps going in and up, their noses worn pale
  const [rise, tread, z0] = [0.19, 0.115, -0.08]
  for (let i = 0; i < 7; i++) {
    const [y0, y1] = [rise * i, rise * (i + 1)]
    const [za, zb] = [z0 - tread * i, z0 - tread * (i + 1)]
    const deep = 0.12 + i * 0.09
    k.b.card(hole.x0, hole.x1, Math.max(y0, 0.012), y1, za, flat('#6a645c', { lit: 0, deep }))
    k.b.quad([hole.x0, y1, za], [hole.x1, y1, za], [hole.x1, y1, zb], [hole.x0, y1, zb], flat('#a49e93', { lit: 0, deep }))
    k.b.box(hole.x0, hole.x1, y1 - 0.028, y1 + 0.004, za - 0.02, za + 0.014, flat('#c9c2b2', { lit: 0, deep }), ['front', 'top'])
  }
  // the handrail up one side
  const side = rng.chance(0.5) ? hole.x0 + 0.06 : hole.x1 - 0.06
  const iron = flat('#2b3630')
  k.bar([side, 0.95, z0], [side, 0.95 + rise * 6.5, z0 - tread * 6.5], 0.045, iron)
  for (let i = 0; i < 7; i += 2) k.bar([side, rise * (i + 1), z0 - tread * (i + 0.4)], [side, 0.95 + rise * (i + 0.2), z0 - tread * (i + 0.4)], 0.028, iron)
  tube(k, 0, 2.34, -0.35, Math.min(0.3, open * 0.3))

  // the collapsible grille, pushed to one side: close uprights and the crossed flats between them
  const dir = side < 0 ? -1 : 1
  const grey = flat(rng.pick(['#59605c', '#6a5142', '#384556']))
  const [n, gap] = [6, Math.min(0.075, open * 0.06)]
  for (let i = 0; i < n; i++) {
    const gx = dir < 0 ? hole.x1 - 0.02 - i * gap : hole.x0 + 0.02 + i * gap
    rod(k, gx - 0.014, gx + 0.014, 0.03, 2.42, -0.03, grey)
    if (i < n - 1) {
      const next = dir < 0 ? gx - gap : gx + gap
      for (const y of [0.35, 1.2, 2.0]) {
        k.bar([gx, y, -0.03], [next, y + 0.26, -0.03], 0.025, grey)
        k.bar([gx, y + 0.26, -0.02], [next, y, -0.02], 0.025, grey)
      }
    }
  }
  rod(k, hole.x0, hole.x1, 2.43, 2.5, -0.03, grey, 0.05)

  // trim, a sill and the bills on the piers
  for (const [a, b] of [[hole.x0 - 0.05, hole.x0], [hole.x1, hole.x1 + 0.05]]) k.block(a, b, 0, hole.y1, 0, 0.04, 'plaster', style.trim, {}, 'flr')
  k.block(hole.x0, hole.x1, 0, 0.05, -0.08, 0.16, 'plaster', '#8d877d', {}, 'ft')
  poster(k, -x + pier / 2 - 0.005, 1.25, pier * 0.82, 0.4, 0.045, rng)
  poster(k, x - pier / 2 + 0.005, 1.5, pier * 0.82, 0.36, 0.045, rng)
}
