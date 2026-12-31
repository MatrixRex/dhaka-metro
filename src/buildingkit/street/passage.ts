import type { BayModule } from '../types.ts'
import { bars, bayWall, dim, flat, icon, ICONS, poster, recess, rod, scrawl, tube } from './parts.ts'

const BOARDS = ['#e8e3d5', '#c22f28', '#1f5a8c', '#e0b92c', '#27704a', '#5c2d6e']
const inkOn = (ground: string) => (ground === '#e8e3d5' || ground === '#e0b92c' ? '#27241f' : '#f1ede2')

/** A narrow way between the shops to the buildings behind: a tunnel, a grill gate part open, signs at its mouth. */
export const passageBay: BayModule = ({ kit: k, width, height, rng, style }) => {
  const x = width / 2
  const pier = Math.min(0.14, width * 0.11)
  const hole = { x0: -x + pier, x1: x - pier, y1: 2.5 }
  const open = hole.x1 - hole.x0
  bayWall(k, width, height, style, hole)

  // the board over the mouth: one mark for each business inside
  const n = open > 1 ? 3 : 2
  const [by0, by1] = [2.6, Math.min(3.45, height - 0.1)]
  k.b.box(-x + 0.06, x - 0.06, by0, by1, 0, 0.06, flat('#4b4d50'), ['left', 'right', 'top', 'bottom'])
  const rows = (width - 0.12) / n
  for (let i = 0; i < n; i++) {
    const cx = -x + 0.06 + rows * (i + 0.5)
    const ground = rng.pick(BOARDS)
    const [g, ink] = [flat(ground), flat(inkOn(ground))]
    k.b.card(cx - rows / 2, cx + rows / 2, by0, by1, 0.06, g)
    if (!k.near) continue
    icon(k, rng.pick(ICONS), cx, by0 + (by1 - by0) * 0.63, Math.min(rows * 0.8, 0.4), 0.064, ink, g)
    scrawl(k, cx - rows * 0.38, cx + rows * 0.38, by0 + 0.12, 0.09, 0.064, ink, rng)
  }

  if (!k.near) {
    k.b.card(hole.x0, hole.x1, 0, hole.y1, 0, dim('#3a352f', 0.65))
    k.b.card(-open * 0.2, open * 0.2, 0.1, 1.9, 0.004, flat('#8f887a'))
    return
  }

  // a jamb of its own round the mouth
  for (const [x0, x1] of [[hole.x0 - 0.06, hole.x0], [hole.x1, hole.x1 + 0.06]]) k.block(x0, x1, 0, hole.y1, 0, 0.05, 'plaster', style.trim, {}, 'flr')
  k.block(hole.x0 - 0.06, hole.x1 + 0.06, hole.y1, hole.y1 + 0.08, 0, 0.07, 'plaster', style.trim, {}, 'ftb')

  // the tunnel: limewash going darker, the paan-stained foot of each wall, and daylight in a court at the far end
  const depth = 0.88
  recess(k, hole, depth, { side: dim('#8f8779', 0.4), top: dim('#4d473f', 0.75), floor: dim('#77716a', 0.35), back: dim('#35302a', 0.8) })
  for (const [at, s] of [[hole.x0 + 0.004, 1], [hole.x1 - 0.004, -1]]) {
    const q = dim('#6e4a3a', 0.45)
    if (s > 0) k.b.quad([at, 0.012, 0], [at, 0.012, -depth], [at, 0.9, -depth], [at, 0.9, 0], q)
    else k.b.quad([at, 0.012, -depth], [at, 0.012, 0], [at, 0.9, 0], [at, 0.9, -depth], q)
  }
  // the court beyond: a lit wall, a door and a window in it
  const court = (colour: string) => flat(colour, { deep: 0.15 })
  k.b.card(-open * 0.28, open * 0.28, 0.02, 2.05, -depth + 0.006, court('#b0a795'))
  k.b.card(-open * 0.2, open * 0.02, 0.02, 1.45, -depth + 0.012, dim('#3f342c', 0.5))
  k.b.card(open * 0.07, open * 0.23, 0.95, 1.4, -depth + 0.012, flat('#5c5446', { deep: 0.35, inner: 'warm' }))
  k.b.card(-open * 0.28, open * 0.28, 1.65, 1.71, -depth + 0.012, flat('#8d8574'))
  // meters and a bundle of conduit on one wall
  const side = rng.chance(0.5) ? hole.x0 : hole.x1 - 0.07
  for (let i = 0; i < 3; i++) k.b.box(side, side + 0.07, 1.45, 1.68, -0.7 + i * 0.2, -0.55 + i * 0.2, dim('#c9c6bb', 0.35), ['front', 'left', 'right', 'top', 'bottom'])
  tube(k, 0, 2.3, -0.3, Math.min(0.28, open * 0.3))

  // the grill gate: one half shut, the other swung in
  const iron = flat(rng.pick(['#26302c', '#4a2420', '#23324a']))
  const leaf = open / 2
  const which = rng.chance(0.5) ? 1 : -1
  for (const dir of [1, -1] as const)
    k.b.placed(dir > 0 ? hole.x0 : hole.x1, 0, -0.07, dir === which ? 1.25 * dir : 0, () => {
      const [a, b] = dir > 0 ? [0, leaf] : [-leaf, 0]
      bars(k, a, b, 0.08, 2.14, 0, iron, 0.12, [0.14, 1.05, 2.08])
      for (const at of [a, b - 0.035]) rod(k, at, at + 0.035, 0.06, 2.2, 0, iron, 0.035)
    })
  rod(k, hole.x0, hole.x1, 2.2, 2.25, -0.07, iron, 0.04)

  // small boards on the jambs and one hung out over the footpath
  for (const [at, s] of [[hole.x0 - pier / 2, 1], [hole.x1 + pier / 2, -1]]) {
    if (pier < 0.11) break
    let y = 1.95
    for (let i = 0; i < (s > 0 ? 3 : 1); i++) {
      const ground = rng.pick(BOARDS)
      const [g, ink] = [flat(ground), flat(inkOn(ground))]
      k.b.box(at - pier * 0.46, at + pier * 0.46, y, y + 0.24, 0.05, 0.075, g, ['front', 'top', 'bottom', 'left', 'right'])
      icon(k, rng.pick(ICONS), at, y + 0.12, pier * 0.8, 0.078, ink, g)
      y -= 0.3
    }
  }
  poster(k, hole.x1 + pier / 2, 0.75, pier * 0.9, 0.34, 0.056, rng)
}
