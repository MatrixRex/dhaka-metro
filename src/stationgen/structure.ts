// Primary structure: street piers (the outer row doubles as the facade pilasters, ext019/ext027),
// inner columns, the concourse slab on its beam grid (ext021), and the platform-level deck.
import { Ctx, rectMinus, v3 } from './geom'
import { C } from './kit'
import { INNER_COLUMNS, type StationSpec } from './types'
import { wellRects } from './vertical'

export function frameLines(spec: StationSpec) {
  const { length, bay } = spec.dims
  const out: number[] = []
  for (let z = -length / 2; z <= length / 2 + 1e-6; z += bay) out.push(z)
  return out
}

/** Half-width (along z) of the outer piers: 0.65 for a single pier. */
export const PIER_HALF = 0.65
/** Expansion joint: two narrower piers either side of the frame line (Farmgate side elevation). */
export const JOINT = { offset: 0.6, half: 0.45 }

/**
 * The outer pier lines along each facade: one pier on every frame line, two at the expansion
 * joints. `half` is the pier's half-width along z.
 */
export function pierLines(spec: StationSpec) {
  const out: { z: number; half: number }[] = []
  frameLines(spec).forEach((z, i) => {
    if (spec.dims.joints.includes(i)) for (const s of [-1, 1]) out.push({ z: z + s * JOINT.offset, half: JOINT.half })
    else out.push({ z, half: PIER_HALF })
  })
  return out
}

/** Clear span between the outer piers of bay i (frame i to i + 1). */
export function baySpan(spec: StationSpec, i: number) {
  const f = frameLines(spec)
  const edge = (k: number) => (spec.dims.joints.includes(k) ? JOINT.offset + JOINT.half : PIER_HALF)
  return { z0: f[i] + edge(i), z1: f[i + 1] - edge(i + 1) }
}

/** Top of the outer piers: the platform parapet's coping (lower behind a glazed band). */
export function pierTop(spec: StationSpec) {
  return spec.platformGlazing ? PARAPET.glazed : PARAPET.open
}
/**
 * Coping top of the platform-level parapet. Glazed sides: a parapet about 1.2 m over the platform
 * floor (1.09) under a low window ribbon (roof-type1-interior-night.png, Farmgate side elevation).
 */
export const PARAPET = { open: 2.9, glazed: 2.3 }

/** Fluted pier: rectangular section with vertical grooves on the faces (ext029). */
export function pier(ctx: Ctx, x: number, z: number, sx: number, sz: number, y0: number, y1: number, flutes: { outward?: number; fluteTop?: number } = {}) {
  const s = C.concrete
  ctx.box(x - sx / 2, x + sx / 2, y0, y1, z - sz / 2, z + sz / 2, s, 'ny')
  // plinth
  ctx.box(x - sx / 2 - 0.08, x + sx / 2 + 0.08, y0, y0 + 0.35, z - sz / 2 - 0.08, z + sz / 2 + 0.08, C.concreteDark, 'ny')
  const top = flutes.fluteTop ?? y1 - 0.8
  // Grooved faces: thin raised ribs read as flutes in raking light.
  for (const face of [-1, 1]) {
    const fx = x + face * (sx / 2)
    for (let i = -2; i <= 2; i++) {
      const fz = z + i * (sz / 6)
      ctx.box(fx, fx + face * 0.05, y0 + 0.5, top, fz - 0.06, fz + 0.06, s)
    }
    if (flutes.outward !== undefined) continue
    const fz = z + face * (sz / 2)
    for (let i = -2; i <= 2; i++) {
      const xx = x + i * (sx / 6)
      ctx.box(xx - 0.06, xx + 0.06, y0 + 0.5, top, fz, fz + face * 0.05, s)
    }
  }
}

export function structure(ctx: Ctx, spec: StationSpec) {
  const d = spec.dims
  const L2 = d.length / 2
  const frames = frameLines(spec)
  ctx.group = 'structure'
  // Outer piers rise from the street to the platform parapet as the facade pilasters, doubled at
  // the expansion joints.
  for (const p of pierLines(spec)) for (const s of [-1, 1]) pier(ctx, s * (d.half - 0.2), p.z, 1.2, p.half * 2, d.yGround, pierTop(spec), { fluteTop: d.ySoffit - 1.4 })
  const cols = spec.columns ?? INNER_COLUMNS
  for (const z of frames)
    for (const x of cols) {
      // Inner columns carry the beam grid under the concourse.
      pier(ctx, x, z, 1.25, 1.25, d.yGround, d.ySoffit - 1.2)
      // Column heads widen into the beams.
      ctx.box(x - 0.9, x + 0.9, d.ySoffit - 1.5, d.ySoffit - 1.2, z - 0.75, z + 0.75, C.concrete)
    }
  // Transverse beams at every frame and longitudinal beams over the inner columns.
  for (const z of frames) ctx.box(-d.half + 0.4, d.half - 0.4, d.ySoffit - 1.2, d.ySoffit, z - 0.45, z + 0.45, C.concrete, 'py')
  for (const x of cols) ctx.box(x - 0.4, x + 0.4, d.ySoffit - 1.0, d.ySoffit, -L2, L2, C.concrete, 'py')
  // (No secondary beams: the 24 bays are only ≈7.7 m.)

  // Concourse slab (structure: its soffit; concourse group: the finished floor).
  ctx.box(-d.half + 0.3, d.half - 0.3, d.ySoffit, d.yConcourse - 0.06, -L2, L2, C.concrete, 'py')
  ctx.group = 'concourse'
  ctx.box(-d.half + 0.3, d.half - 0.3, d.yConcourse - 0.06, d.yConcourse, -L2, L2, C.floorConcourse, 'ny')

  // Platform-level deck, open where stairs, escalators and lifts pass through.
  ctx.group = 'platform'
  const holes = wellRects(spec)
  for (const r of rectMinus(-d.half + 0.3, d.half - 0.3, -L2, L2, holes)) {
    ctx.box(r.x0, r.x1, d.yDeckBottom, d.yDeck, r.z0, r.z1, C.concrete)
  }
  // Deck soffit seen from the concourse is hidden by the false ceiling; its beams are omitted.
  void v3
}
