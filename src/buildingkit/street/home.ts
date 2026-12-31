import type { Rng } from '../../buildinggen/rng.ts'
import type { Kit } from '../../shopgen/kit/ctx.ts'
import type { BayModule, Style } from '../types.ts'
import { bars, dim, flat, ledge, poster, recess, rod, scrawl, wallAround, type Hole } from './parts.ts'

const PLINTH = 0.45
const CURTAINS = ['#7d3f46', '#3f6a6a', '#a98f4e', '#6f5a7d', '#b9b2a2']

function window(k: Kit, hole: Hole & { y0: number }, rng: Rng, style: Style) {
  const { x0, x1, y0, y1 } = hole
  ledge(k, x0 - 0.12, x1 + 0.12, y1 + 0.05, 0.38, style.trim)
  const lamp = rng.chance(0.45)
  const curtain = rng.pick(CURTAINS)
  if (!k.near) {
    k.b.card(x0, x1, y0, y1, 0, flat('#33393d', { deep: 0.4 }))
    return
  }
  const wood = flat(style.frame)
  recess(k, hole, 0.14, { side: flat(style.trim, { deep: 0.25 }), top: flat(style.trim, { deep: 0.45 }), floor: flat(style.trim) }, 0)
  k.b.card(x0, x1, y0, y1, -0.14, dim('#222a2f', 0.45))
  // a curtain part drawn, glowing after dark in the rooms that are up
  const w = (x1 - x0) * rng.range(0.35, 0.95)
  const from = rng.chance(0.5) ? x0 : x1 - w
  k.b.card(from, from + w, y0, y1 - 0.02, -0.137, flat(curtain, { deep: 0.35, inner: lamp ? 'warm' : undefined }))
  // the shutters' frame: a transom and the mullions
  for (const [a, b] of [[x0, x0 + 0.05], [x1 - 0.05, x1], [(x0 + x1) / 2 - 0.025, (x0 + x1) / 2 + 0.025]]) rod(k, a, b, y0, y1, -0.11, wood, 0.03)
  for (const y of [y0 + 0.025, y1 - 0.3, y1 - 0.025]) rod(k, x0, x1, y - 0.025, y + 0.025, -0.1, wood, 0.03)
  // the grille
  const iron = flat(style.grille)
  bars(k, x0, x1, y0, y1, 0.02, iron, 0.13, [y0 + 0.05, (y0 + y1) / 2, y1 - 0.05], 0.025)
  k.block(x0 - 0.05, x1 + 0.05, y0 - 0.08, y0, 0, 0.08, 'plaster', style.trim, {}, 'flrtb')
}

function door(k: Kit, hole: Hole & { y0: number }, rng: Rng, style: Style) {
  const { x0, x1, y0, y1 } = hole
  ledge(k, x0 - 0.14, x1 + 0.14, y1 + 0.05, 0.45, style.trim)
  const paint = rng.pick(['#31584a', '#6a3a2a', '#2f4a66', '#7b776e', style.frame])
  if (!k.near) {
    k.b.card(x0, x1, y0, y1, 0, flat(paint, { deep: 0.2 }))
    return
  }
  recess(k, hole, 0.16, { side: flat(style.trim, { deep: 0.25 }), top: flat(style.trim, { deep: 0.45 }), floor: flat('#8d877d') }, 0)
  k.b.card(x0, x1, y0, y1, -0.16, flat(paint, { deep: 0.2 }))
  const panel = flat(paint, { deep: 0.05 })
  const mid = (x0 + x1) / 2
  for (const [a, b] of [[x0 + 0.08, mid - 0.04], [mid + 0.04, x1 - 0.08]])
    for (const [c, d] of [[y0 + 0.12, y0 + 0.7], [y0 + 0.82, y1 - 0.45]]) k.b.box(a, b, c, d, -0.16, -0.135, panel, ['front', 'top', 'bottom', 'left', 'right'])
  // a barred light over the door and a hasp
  k.b.card(x0 + 0.08, x1 - 0.08, y1 - 0.34, y1 - 0.08, -0.155, dim('#222a2f', 0.4))
  bars(k, x0 + 0.08, x1 - 0.08, y1 - 0.34, y1 - 0.08, -0.14, flat(style.grille), 0.12)
  rod(k, mid - 0.012, mid + 0.012, y0, y1 - 0.4, -0.15, flat('#1c1b19'), 0.02)
  k.b.box(mid - 0.08, mid + 0.08, y0 + 0.95, y0 + 1.01, -0.16, -0.11, flat('#a58f58'), ['front', 'top', 'bottom', 'left', 'right'])
}

/** A home on the ground floor: a plinth, barred windows, a door on some, paint, bills and a house number. */
export const homeBay: BayModule = ({ kit: k, width, height, rng, style }) => {
  const x = width / 2
  const hasDoor = width >= 2.6 || rng.chance(0.4)
  const hasWindow = width >= 2.2 || !hasDoor
  const doorW = 0.95
  const doorX = hasDoor ? (hasWindow ? (rng.chance(0.5) ? -1 : 1) * (x - doorW / 2 - 0.28) : 0) : 0
  const holes: (Hole & { y0: number; door?: boolean })[] = []
  if (hasDoor) holes.push({ x0: doorX - doorW / 2, x1: doorX + doorW / 2, y0: PLINTH, y1: 2.65, door: true })
  if (hasWindow) {
    const [a, b] = !hasDoor ? [-x + 0.35, x - 0.35] : doorX < 0 ? [doorX + doorW / 2 + 0.35, x - 0.3] : [-x + 0.3, doorX - doorW / 2 - 0.35]
    const w = Math.min(b - a, 1.5)
    const c = (a + b) / 2
    holes.push({ x0: c - w / 2, x1: c + w / 2, y0: 1.2, y1: 2.45 })
  }
  holes.sort((a, b) => a.x0 - b.x0)

  // the wall, a slice to each opening, with the dado painted its own colour
  const dado = rng.chance(0.5) ? style.accent : style.wall
  let from = -x
  holes.forEach((hole, i) => {
    const to = i === holes.length - 1 ? x : (hole.x1 + holes[i + 1].x0) / 2
    wallAround(k, { x0: from, x1: to, y0: PLINTH, y1: 1.2, hole: { x0: hole.x0, x1: hole.x1, y0: hole.y0, y1: Math.min(hole.y1, 1.2) }, surface: style.surface, colour: dado })
    wallAround(k, { x0: from, x1: to, y0: 1.2, y1: height, hole: { x0: hole.x0, x1: hole.x1, y0: Math.max(hole.y0, 1.2), y1: hole.y1 }, surface: style.surface, colour: style.wall })
    from = to
    if (hole.door) door(k, hole, rng, style)
    else window(k, hole, rng, style)
  })

  // the plinth, proud of the wall and broken at the door, with steps up to it
  const at = holes.find((h) => h.door)
  for (const [a, b] of at ? [[-x, at.x0], [at.x1, x]] : [[-x, x]]) if (b - a > 0.01) k.block(a, b, 0, PLINTH, 0, 0.07, 'plaster', '#8f877a', {}, 'flrt')
  if (at) {
    k.wall(at.x0, at.x1, 0, PLINTH, 0, 'plaster', '#8f877a')
    for (let i = 0; i < 2; i++) k.block(at.x0 - 0.08, at.x1 + 0.08, 0, PLINTH - 0.15 * (i + 1), 0.001 + i * 0.26, (i + 1) * 0.26, 'plaster', '#a59e92', {}, 'flrt')
  }

  if (!k.near) return
  // the house number, a bill or two and something painted on the wall
  const spare = holes.length === 2 ? (holes[0].x1 + holes[1].x0) / 2 : null
  if (spare !== null) {
    k.b.box(spare - 0.11, spare + 0.11, 1.85, 2.03, 0, 0.015, flat('#1f4a7a'), ['front', 'top', 'bottom', 'left', 'right'])
    scrawl(k, spare - 0.07, spare + 0.07, 1.9, 0.08, 0.018, flat('#e8e5da'), rng)
  }
  for (const s of [-1, 1]) if (rng.chance(0.45)) poster(k, s * (x - 0.15), rng.range(0.75, 1.5), 0.24, 0.34, 0.009, rng)
  if (rng.chance(0.5)) {
    const w = width * 0.5
    scrawl(k, -w / 2, w / 2, height - 0.42, 0.17, 0.008, flat(rng.pick(['#8c2b24', '#1f4d7a', '#2a2826'])), rng)
  }
}
