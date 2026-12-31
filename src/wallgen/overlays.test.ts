import assert from 'node:assert/strict'
import test from 'node:test'
import params from './params.json' with { type: 'json' }
import { ATLAS_H, ATLAS_W, OVERLAY_CELLS, layoutOverlays } from './overlays.ts'
import { planWall } from './plan.ts'
import type { WallSpec, WallTypeParams, WallgenParams } from './types.ts'

const P = params as unknown as WallgenParams
const p = params.types['plastered-concrete'] as WallTypeParams
const free = { post: true, ext: 0, t: 0.25, h: 2.4 }
const wall = (overlays: number, seed = 5): WallSpec => ({ id: 'w1', type: 'plastered-concrete', h: 2.4, t: 0.25, seed, overlays, line: [0, 0, 30, 0], gates: [], ends: [free, free] })
const layout = (w: WallSpec) => layoutOverlays(planWall(w, p), w, P.overlays)

test('the atlas cells: 32, inside the atlas, apart from each other by a gutter', () => {
  assert.equal(OVERLAY_CELLS.length, 32)
  const counts: Record<string, number> = {}
  for (const c of OVERLAY_CELLS) counts[c.kind] = (counts[c.kind] ?? 0) + 1
  assert.deepEqual(counts, { poster: 8, collage: 4, slogan: 4, mural: 4, stain: 6, stencil: 6 })
  for (const [i, a] of OVERLAY_CELLS.entries()) {
    const [x, y, w, h] = a.px
    assert.ok(x >= 8 && y >= 8 && x + w <= ATLAS_W - 8 && y + h <= ATLAS_H - 8, `cell ${i} in the atlas`)
    for (const b of OVERLAY_CELLS.slice(i + 1)) {
      const [bx, by, bw, bh] = b.px
      const apart = bx >= x + w + 8 || x >= bx + bw + 8 || by >= y + h + 8 || y >= by + bh + 8
      assert.ok(apart, `cell ${i} too close to another`)
    }
  }
})

test('the same wall gets the same overlays', () => {
  assert.deepEqual([...layout(wall(0.7))], [...layout(wall(0.7))])
  assert.notDeepEqual([...layout(wall(0.7, 5))], [...layout(wall(0.7, 6))])
})

test('density 0 gives none, density 1 at least one per face', () => {
  assert.equal(layout(wall(0)).size, 0)
  const plan = planWall(wall(1), p)
  const full = layout(wall(1))
  assert.equal(full.size, plan.panels.length * 2)
})

test('items stay on their panel face, at most two, with the cell of their kind', () => {
  const w = wall(1)
  const plan = planWall(w, p)
  const items = layout(w)
  for (const [key, list] of items) {
    assert.ok(list.length >= 1 && list.length <= 2)
    const panel = plan.panels[key >> 1]
    const side = key & 1
    for (const it of list) {
      const s0 = side === 0 ? it.u0 : -(it.u0 + it.w)
      assert.ok(s0 >= panel.s0 + panel.inset0 + 0.05 - 1e-9 && s0 + it.w <= panel.s1 - panel.inset1 - 0.05 + 1e-9, 'within the panel')
      assert.ok(it.v0 >= p.plinthHeight + 0.1 - 1e-9 && it.v0 + it.h <= w.h - p.copingHeight - 0.1 + 1e-9, 'between plinth and coping')
      assert.ok(it.cell >= 0 && it.cell < 32 && Number.isInteger(it.cell))
      assert.ok(it.seed >= 0 && it.seed < 1)
      const kind = OVERLAY_CELLS[it.cell].kind
      if (kind !== 'stain') assert.ok(Math.abs(it.w / it.h - OVERLAY_CELLS[it.cell].aspect) < 1e-6, 'art keeps its aspect')
    }
  }
})
