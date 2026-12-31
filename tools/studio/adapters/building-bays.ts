// A row of the building kit's bay modules side by side, for building and judging them one at a time.
import { hashSeed, Rng } from '../../../src/buildinggen/rng'
import { FLOOR_MODULES } from '../../../src/buildingkit/floors'
import { boundaryWall, GROUND_MODULES, raisedBase } from '../../../src/buildingkit/street'
import { FLOOR_H, RAISED_H, SHOP_H, type BayModule, type Style } from '../../../src/buildingkit/types'
import { Builder } from '../../../src/shopgen/build'
import { createKit } from '../../../src/shopgen/kit/ctx'
import { centres } from '../../../src/shopgen/kit/plan'
import { kitRowView, type RowShop } from './kit-row'

interface Sample extends RowShop {
  name: string
  module: BayModule
  height: number
  floors: number
  seed: number
}

const WALLS = ['#e1ddd7', '#e7dcc4', '#cfd9dc', '#cfd8c4', '#e4ccc4', '#c9c6c0']
const style = (rng: Rng): Style => ({ wall: rng.pick(WALLS), trim: '#c8c6bf', accent: rng.pick(['#285198', '#74394c', '#2f6a72']), frame: '#5f6f78', grille: '#2f3a36', surface: rng.chance(0.25) ? 'brick' : 'plaster' })
const sign = { layout: 'plain' as const, x: 0, y: 0, w: 0.2, h: 0.1, bn: ' ', en: ' ', line: '', lines: [], bg: '#000000', fg: '#000000', accent: '#000000', lightbox: false, fade: 0, seed: 1 }

function view(id: string, label: string, modules: Record<string, BayModule>, height: number, floors: number, widths: number[], own: Record<string, number> = {}) {
  return kitRowView<Sample>({
    id,
    label,
    summary: 'Every module of the set, in turn, at the widths it has to cope with',
    plan: (seed, count) =>
      Array.from({ length: count }, (_, i) => {
        // ?bay=<name> shows that one alone, to look at it closely
        const only = new URLSearchParams(location.search).get('bay')
        const names = only && modules[only] ? [only] : Object.keys(modules)
        const name = names[i % names.length]
        return { name, module: modules[name], width: own[name] ?? widths[Math.floor(i / names.length) % widths.length], height, floors, seed: hashSeed(id, seed, i), lamps: [], age: { wear: 1, weather: 1 }, sign }
      }),
    build(meta, art, shared, samples, _rects, lod) {
      const b = new Builder(art.meta)
      const kit = createKit(b, meta, shared, lod)
      const at = centres(samples)
      samples.forEach((s, i) => {
        b.unit = i
        b.seed = (s.seed % 9973) / 9973
        const look = style(new Rng(hashSeed(s.seed, 'style')))
        for (let f = 0; f < s.floors; f++)
          b.placed(at[i], f * s.height, 0, 0, () => s.module({ kit, width: s.width, height: s.height, seed: hashSeed(s.seed, f), rng: new Rng(hashSeed(s.seed, f)), style: look, role: 'street' }))
      })
      return b.build()
    },
  })
}

// the pieces round a building, shown among the bays they stand under or before
const SITE: Record<string, BayModule> = {
  wall: (c) => boundaryWall(c.kit, { width: c.width, gateX: -c.width * 0.12, gateW: 3, seed: c.seed, style: c.style, booth: true }),
  base: (c) => {
    // stand-in bays on top, at the raised floor's height
    const names = ['home', 'lobby', 'home'] as const
    names.forEach((n, i) => c.kit.b.placed((i - 1) * (c.width / 3), RAISED_H, 0, 0, () => GROUND_MODULES[n]({ ...c, width: c.width / 3, rng: new Rng(c.seed + i) })))
    raisedBase(c.kit, { width: c.width, lift: RAISED_H, stairs: [-c.width / 3, 0], rampX: c.width / 3 - 0.3, style: c.style })
  },
}

export const floorsAdapter = view('building-floor-bays', 'Upper floor bays', FLOOR_MODULES, FLOOR_H, 3, [3, 4, 2.4])
export const streetAdapter = view('building-street-bays', 'Ground floor bays', { ...GROUND_MODULES, ...SITE }, SHOP_H, 1, [3, 2.4, 1.2], { passage: 1.3, stair: 1.5, wall: 9, base: 10 })
