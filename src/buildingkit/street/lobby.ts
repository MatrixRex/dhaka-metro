import { KIND } from '../../shopgen/kinds.ts'
import type { BayModule } from '../types.ts'
import { bayWall, dim, disc, flat, namePlate, recess, rod, scrawl } from './parts.ts'

/** An office's way in: glazed doors set back, stone cheeks, a concrete canopy and the company's plate. */
export const lobbyBay: BayModule = ({ kit: k, width, height, rng, style }) => {
  const x = width / 2
  const pier = Math.min(0.42, width * 0.16)
  const hole = { x0: -x + pier, x1: x - pier, y1: 2.7 }
  const open = hole.x1 - hole.x0
  bayWall(k, width, height, style, hole)
  const stone = rng.pick(['#8d6f66', '#6f7174', '#a89b85', '#4f5a58'])
  // cheeks clad in polished stone
  for (const [a, b] of [[-x, hole.x0], [hole.x1, x]]) k.block(a, b, 0, hole.y1, 0, 0.06, 'plaster', stone, {}, 'flr')

  // the canopy, with its name along the edge and lamps under it
  const out = 0.85
  k.block(-x + 0.02, x - 0.02, 2.78, 2.96, 0, out, 'plaster', style.trim, {}, 'flrtb')
  k.b.card(-x + 0.02, x - 0.02, 2.8, 2.94, out + 0.006, flat(style.accent))
  scrawl(k, -x * 0.6, x * 0.6, 2.83, 0.08, out + 0.01, flat('#ece8dc'), rng)

  namePlate(k, 0, Math.min(3.28, height - 0.24), Math.min(1.5, width * 0.6), 0.3, 0.03, rng)

  if (!k.near) {
    k.b.card(hole.x0, hole.x1, 0, hole.y1, 0, flat('#56707e', { deep: 0.2, inner: 'cool' }))
    return
  }
  for (const s of [-1, 1]) k.b.box(s * x * 0.5 - 0.07, s * x * 0.5 + 0.07, 2.76, 2.78, 0.4, 0.54, { kind: KIND.lamp, colour: '#ffe9c4' }, ['front', 'bottom', 'left', 'right'])

  // the hall behind the glass: floor, a back wall and a desk, lit after dark
  const depth = 0.86
  const lit = (colour: string, deep = 0.3) => flat(colour, { lit: 0, deep, inner: 'cool' })
  recess(k, hole, depth, { side: lit('#a89f8e', 0.45), top: lit('#8d887c', 0.65), floor: lit('#8a857c', 0.25), back: lit('#7b7568', 0.5) }, 0.13)
  k.b.card(hole.x0 + open * 0.1, hole.x0 + open * 0.45, 0.13, 1.0, -depth + 0.14, lit('#5b3f2d'))
  k.b.card(hole.x0 + open * 0.62, hole.x0 + open * 0.86, 0.13, 2.1, -depth + 0.01, dim('#33302c', 0.5))
  disc(k, hole.x0 + open * 0.27, 1.7, 0.16, -depth + 0.012, lit('#d8d3c4', 0.2))

  // the glazing: frames, a pair of doors and the light on the glass in two slanted streaks
  const frame = flat(style.frame)
  const z = -0.18
  const head = 2.25
  const doorW = Math.min(1.7, open - 0.1)
  const posts = [hole.x0 + 0.03, -doorW / 2, 0, doorW / 2, hole.x1 - 0.03]
  for (const at of posts) rod(k, at - 0.03, at + 0.03, 0.12, at === 0 ? head : hole.y1, z, frame, 0.06)
  for (const y of [head, hole.y1 - 0.03, 0.15]) rod(k, hole.x0, hole.x1, y - 0.03, y + 0.03, z + 0.005, frame, 0.06)
  const glint = flat('#77878d', { deep: 0.25, inner: 'cool' })
  for (const [a, w] of [[posts[1] + 0.14, 0.05], [posts[1] + 0.24, 0.018], [posts[2] + 0.2, 0.035]])
    k.b.quad([a, 0.45, z - 0.01], [a + w, 0.45, z - 0.01], [a + w + 0.34, 2.1, z - 0.01], [a + 0.34, 2.1, z - 0.01], glint)
  for (const s of [-1, 1]) rod(k, s * 0.09 - 0.014, s * 0.09 + 0.014, 0.85, 1.35, z + 0.07, flat('#c9ccce'), 0.03)
  // a band across the glass at chest height, so nobody walks into it
  k.b.card(posts[1] + 0.04, posts[3] - 0.04, 1.42, 1.48, z - 0.006, flat('#cfd6d8'))

  // one broad step up
  k.block(hole.x0 - 0.12, hole.x1 + 0.12, 0, 0.13, 0, 0.42, 'plaster', '#b4ada0', {}, 'flrt')
  k.block(hole.x0, hole.x1, 0, 0.13, z, 0, 'plaster', '#b4ada0', {}, 't')
}
