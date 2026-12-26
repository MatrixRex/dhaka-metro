// Concourse level, architecture only (int024, int025, int060–int073). The game camera never
// enters the concourse, so only what shows through the windows, from the platform or down the
// stair wells is built: clad columns and the ceiling (linear baffles with LED strips in the
// middle, sloped white soffits towards the facades). The floor finish is in structure.ts, the
// wall linings in facade.ts.
import { Ctx, v3 } from './geom'
import { C } from './kit'
import { INNER_COLUMNS, type StationSpec } from './types'
import { frameLines } from './structure'
import { DOOR_TOP } from './facade'
import { wellRects } from './vertical'

const CEIL = -2.3

export function concourse(ctx: Ctx, spec: StationSpec) {
  const d = spec.dims
  const L2 = d.length / 2
  const X = d.half - 0.42
  const y = d.yConcourse
  const holes = wellRects(spec)
  ctx.group = 'concourse'

  // clad interior columns
  for (const z of frameLines(spec))
    for (const x of spec.columns ?? INNER_COLUMNS) {
      if (Math.abs(z) > L2 - 12) continue
      ctx.box(x - 0.7, x + 0.7, y, CEIL, z - 0.7, z + 0.7, C.tile)
      ctx.box(x - 0.72, x + 0.72, y, y + 0.12, z - 0.72, z + 0.72, C.stone)
    }

  // ceiling: baffles in the middle, sloped white soffits towards the windows (int061, int064)
  const slopeX = 7.4
  const inHole = (z: number, xa: number, xb: number) => holes.some((h) => z > h.z0 && z < h.z1 && xb > h.x0 && xa < h.x1)
  const zs = [-L2 + 0.4, ...holes.flatMap((h) => [h.z0, h.z1]), L2 - 0.4].sort((a, b) => a - b)
  for (let i = 0; i < zs.length - 1; i++) {
    const za = zs[i],
      zb = zs[i + 1]
    if (zb - za < 0.01) continue
    const zm = (za + zb) / 2
    // middle band, split around holes across x
    const cuts = holes.filter((h) => zm > h.z0 && zm < h.z1).map((h) => [h.x0, h.x1] as [number, number])
    cuts.sort((p, q) => p[0] - q[0])
    let xa = -slopeX
    for (const [c0, c1] of [...cuts, [slopeX, slopeX] as [number, number]]) {
      const a = Math.max(xa, -slopeX),
        b = Math.min(c0, slopeX)
      if (b > a + 0.01) {
        ctx.box(a, b, CEIL - 0.04, CEIL, za, zb, C.baffle, 'py')
        // linear LED fittings in rows along the hall
        for (const lx of [-5.6, -2.8, 0, 2.8, 5.6])
          if (lx > a + 0.2 && lx < b - 0.2)
            for (let z = Math.ceil(za / 3) * 3; z < zb - 0.6; z += 3) ctx.box(lx - 0.05, lx + 0.05, CEIL - 0.06, CEIL - 0.04, z, z + 1.2, C.lamp)
      }
      xa = Math.max(xa, c1)
    }
    for (const s of [-1, 1]) {
      if (inHole(zm, Math.min(s * slopeX, s * X), Math.max(s * slopeX, s * X))) continue
      const top = v3(s * slopeX, CEIL, za),
        top2 = v3(s * slopeX, CEIL, zb)
      // down to the head of the footbridge doors, above the concourse windows
      const lo = v3(s * X, DOOR_TOP, za),
        lo2 = v3(s * X, DOOR_TOP, zb)
      if (s > 0) ctx.quad(top, top2, lo2, lo, C.plaster)
      else ctx.quad(top2, top, lo, lo2, C.plaster)
    }
  }
}
