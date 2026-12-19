// OHE fittings, after switch-crossover-tejgaon, transition-trackside-ohe and
// bridge-curved-roundabout: bolted flange joints, base plates with gussets and anchor bolts,
// pipe clamps with lugs and clevises, ribbed insulators, wire clamps and clips, junction boxes,
// number plates. Each fitting is built once (a template in its own small buffer) and copied into
// the line's buffers with a matrix, so a line with hundreds of them stays cheap to build and adds
// no draw call. Bolts, clips and the small insulator sheds are marked with VDETAIL (materials.ts).
import * as T from 'three'
import { Ctx, v3, type Style } from '../stationgen/geom'
import { V } from './kit'
import { VDETAIL } from './materials'
import { VBuffer, VCtx, lodOf } from './lod'

/** The same style, dropped far away (materials.ts VDETAIL). */
export const fine = (s: Style): Style => ({ color: s.color, part: s.part + VDETAIL, lit: s.lit })
const GALV_FINE = fine(V.galv),
  DARK_GALV_FINE = fine(V.galvDark),
  STEEL_FINE = fine(V.steelDark)

interface Template {
  pos: number[]
  nrm: number[]
  uv: number[]
  /** tint without the baked shade (it is re-baked from the placed normal) */
  col: number[]
  part: number[]
  idx: number[]
}

const shadeFor = (y: number) => (y < -0.5 ? 0.78 : y > 0.5 ? 1 : 0.94)
const cache = new Map<string, Template>()

/**
 * A fitting built once by `build` in its own frame at the detail level of `ctx` (lod.ts: small parts
 * dropped and tubes with fewer sides beyond near), cached under `key`.
 */
function template(ctx: Ctx, key: string, build: (c: Ctx) => void): Template {
  const lod = lodOf(ctx)
  key += '@' + lod
  let t = cache.get(key)
  if (t) return t
  const c = new VCtx(lod)
  c.group = 'tpl'
  build(c)
  const b = c.vb.get('tpl|surface|1')
  t = { pos: [], nrm: [], uv: [], col: [], part: [], idx: [] }
  if (b) {
    t.pos = b.pos
    t.nrm = b.nrm
    t.uv = b.uv
    t.part = b.part
    t.idx = b.idx
    for (let i = 0; i < b.count; i++) {
      const sh = shadeFor(b.nrm[i * 3 + 1])
      t.col.push(b.col[i * 3] / sh, b.col[i * 3 + 1] / sh, b.col[i * 3 + 2] / sh)
    }
  }
  cache.set(key, t)
  return t
}

const mW = new T.Matrix4(),
  mN = new T.Matrix3(),
  tp = new T.Vector3(),
  tn = new T.Vector3()

/** Copies a template into the Ctx's current group at `local` (a rigid transform in the Ctx frame). */
function stamp(ctx: Ctx, t: Template, local: T.Matrix4) {
  mW.multiplyMatrices(ctx.m, local)
  mN.getNormalMatrix(mW)
  const buf = ctx.buf('surface')
  const base = buf.count
  const n = t.pos.length / 3
  // the chainage it belongs to (lod.ts)
  if (buf instanceof VBuffer) for (let i = 0; i < n; i++) buf.anc.push(buf.owner.anchor)
  for (let i = 0; i < n; i++) {
    tp.fromArray(t.pos, i * 3).applyMatrix4(mW)
    tn.fromArray(t.nrm, i * 3).applyMatrix3(mN).normalize()
    const sh = shadeFor(tn.y)
    buf.pos.push(tp.x, tp.y, tp.z)
    buf.nrm.push(tn.x, tn.y, tn.z)
    buf.uv.push(t.uv[i * 2], t.uv[i * 2 + 1])
    buf.col.push(t.col[i * 3] * sh, t.col[i * 3 + 1] * sh, t.col[i * 3 + 2] * sh)
    buf.part.push(t.part[i])
    buf.lit.push(0)
  }
  for (const k of t.idx) buf.idx.push(base + k)
}

const X = new T.Vector3(1, 0, 0),
  Y = new T.Vector3(0, 1, 0),
  Z = new T.Vector3(0, 0, 1)

/**
 * Rigid placement: the template's +Y goes along `axis`, its +Z as near `ref` as it can, at p.
 */
export function place(p: T.Vector3, axis: T.Vector3 = Y, ref: T.Vector3 = Z) {
  const y = axis.clone().normalize()
  let z = ref.clone().addScaledVector(y, -ref.dot(y))
  if (z.lengthSq() < 1e-8) z = (Math.abs(y.x) < 0.9 ? X : Z).clone().addScaledVector(y, -(Math.abs(y.x) < 0.9 ? y.x : y.z))
  z.normalize()
  const x = new T.Vector3().crossVectors(y, z)
  return new T.Matrix4().makeBasis(x, y, z).setPosition(p)
}
const at = (x: number, y: number, z: number) => new T.Matrix4().makeTranslation(x, y, z)

/** Triangular or polygonal plate (x, y outline) extruded between z0 and z1. */
function prism(c: Ctx, pts: [number, number][], z0: number, z1: number, s: Style) {
  c.poly(
    pts.map(([x, y]) => v3(x, y, z1)),
    s,
  )
  c.poly(
    [...pts].reverse().map(([x, y]) => v3(x, y, z0)),
    s,
  )
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i],
      [bx, by] = pts[(i + 1) % pts.length]
    c.quad(v3(ax, ay, z0), v3(bx, by, z0), v3(bx, by, z1), v3(ax, ay, z1), s)
  }
}

// ------------------------------------------------------------------ mast steelwork

/**
 * Bolted flange joint on a tube of radius r drawn with `sides` sides, axis +Y, centred at the joint
 * face. Keep it 0.08 m or more clear of a bend: the weld fillets are straight.
 */
export function flange(ctx: Ctx, r: number, m: T.Matrix4, sides = 12) {
  const t = template(ctx, 'flange' + r + '/' + sides, (c) => {
    const R = r * 1.62,
      h = 0.024
    // the two flange discs (one solid; the bolts show the pair)
    c.tube(v3(0, -h, 0), v3(0, h, 0), R, V.galvDark, 12, true)
    // weld fillets either side, their thin end just outside the tube's polygon whatever its turn
    const re = (r / Math.cos(Math.PI / sides)) * 1.01
    c.tube(v3(0, h, 0), v3(0, h + 0.05, 0), r * 1.13, GALV_FINE, sides, false, re)
    c.tube(v3(0, -h, 0), v3(0, -h - 0.05, 0), r * 1.13, GALV_FINE, sides, false, re)
    // 8 bolts through both discs, head one side, nut the other
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2
      c.at(Math.cos(a) * r * 1.34, 0, Math.sin(a) * r * 1.34, -a, () => c.boxC(0, 0, 0, 0.034, h * 2 + 0.05, 0.034, V.bolt))
    }
  })
  stamp(ctx, t, m)
}

/**
 * Mast foot at the top of its plinth (y = 0 is the plinth top): base plate, four gussets, four
 * anchor bolts with washers and nuts, and a weld collar on a pole of radius r.
 */
export function basePlate(ctx: Ctx, r: number, x: number, y: number, z: number) {
  const t = template(ctx, 'base' + r, (c) => {
    const P = 0.46,
      th = 0.035
    c.boxC(0, th / 2, 0, P, th, P, V.galvDark, 'ny')
    c.tube(v3(0, th, 0), v3(0, th + 0.09, 0), r * 1.07, V.galv, 12, false)
    for (let k = 0; k < 4; k++)
      c.at(0, 0, 0, (k * Math.PI) / 2, () =>
        prism(
          c,
          [
            [r * 0.98, th],
            [P / 2 - 0.01, th],
            [P / 2 - 0.01, th + 0.045],
            [r * 0.98, th + 0.3],
          ],
          -0.008,
          0.008,
          DARK_GALV_FINE,
        ),
      )
    for (const [ax, az] of [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ]) {
      const px = ax * (P / 2 - 0.065),
        pz = az * (P / 2 - 0.065)
      c.tube(v3(px, th, pz), v3(px, th + 0.04, pz), 0.032, V.bolt, 6, true)
      c.boxC(px, th + 0.056, pz, 0.022, 0.032, 0.022, V.bolt, 'ny')
    }
  })
  stamp(ctx, t, at(x, y, z))
}

/**
 * Pipe clamp on a horizontal tube (axis X, radius r) at its centre, with a lug under it and a
 * clevis and pin hanging from the lug. Returns the height of the clevis eye below the tube centre.
 */
export function hangerClamp(ctx: Ctx, r: number, x: number, y: number, z: number) {
  const t = template(ctx, 'hanger' + r, (c) => {
    c.tube(v3(-0.05, 0, 0), v3(0.05, 0, 0), r + 0.014, V.galvDark, 10, true)
    // clamp ears under the tube, bolted together, and the lug below them
    c.boxC(0, -r - 0.03, 0, 0.07, 0.05, 0.05, V.galvDark, 'py')
    c.boxC(0, -r - 0.03, 0, 0.016, 0.016, 0.085, V.bolt)
    c.boxC(0, -r - 0.085, 0, 0.05, 0.07, 0.014, V.galvDark, 'py')
    // clevis cheeks either side of the lug, pin through
    for (const sz of [-0.017, 0.017]) c.boxC(0, -r - 0.11, sz, 0.045, 0.07, 0.008, STEEL_FINE, 'py')
    c.boxC(0, -r - 0.1, 0, 0.016, 0.016, 0.07, V.boltDark)
    c.boxC(0, -r - 0.15, 0, 0.045, 0.025, 0.045, V.steelDark)
  })
  stamp(ctx, t, at(x, y, z))
  return r + 0.16
}

/** Pipe clamp with a small bent (Γ) bracket on top of a horizontal tube of radius r (hook along +X). */
export function topBracket(ctx: Ctx, r: number, x: number, y: number, z: number, dir: number) {
  const t = template(ctx, 'bracket' + r, (c) => {
    c.tube(v3(-0.045, 0, 0), v3(0.045, 0, 0), r + 0.012, V.galvDark, 8, true)
    const h = r + 0.32,
      b = 0.05
    const pts = [v3(0, r + 0.03, 0), v3(0, h - b, 0)]
    for (let i = 1; i <= 3; i++) {
      const a = (i / 3) * (Math.PI / 2)
      pts.push(v3(b - Math.cos(a) * b, h - b + Math.sin(a) * b, 0))
    }
    pts.push(v3(0.15, h, 0))
    c.pipe(pts, 0.016, V.steelDark, 5, true)
  })
  stamp(ctx, t, dir > 0 ? at(x, y, z) : at(x, y, z).multiply(new T.Matrix4().makeRotationY(Math.PI)))
}

/**
 * Ribbed insulator hanging down from (x, y, z), `len` long: end fittings, core and 5 sheds
 * (the small ones are dropped far away).
 */
export function insulator(ctx: Ctx, x: number, y: number, z: number, len = 0.26) {
  const t = template(ctx, 'ins' + len, (c) => {
    c.tube(v3(0, -0.045, 0), v3(0, 0, 0), 0.03, V.galvDark, 6, true)
    c.tube(v3(0, -len, 0), v3(0, -len + 0.045, 0), 0.03, V.galvDark, 6, true)
    c.tube(v3(0, -len + 0.045, 0), v3(0, -0.045, 0), 0.022, V.insulator, 6, false)
    const n = 5
    for (let i = 0; i < n; i++) {
      const yc = -0.06 - ((len - 0.12) * i) / (n - 1)
      const big = i % 2 === 0
      c.tube(v3(0, yc - 0.007, 0), v3(0, yc + 0.007, 0), big ? 0.072 : 0.056, big ? V.insulator : V.insulatorFine, big ? 8 : 6, true, big ? 0.06 : 0.048)
    }
  })
  stamp(ctx, t, at(x, y, z))
}

/**
 * Long ribbed insulator at the root of a cantilever tube (switch-crossover-tejgaon): from the origin
 * along +Y, `len` long: end fittings, core and sheds (every other shed dropped far away).
 */
export function longInsulator(ctx: Ctx, m: T.Matrix4, len = 0.45) {
  const t = template(ctx, 'lins' + len, (c) => {
    c.tube(v3(0, 0, 0), v3(0, 0.05, 0), 0.032, V.galvDark, 6, true)
    c.tube(v3(0, len - 0.05, 0), v3(0, len, 0), 0.032, V.galvDark, 6, true)
    c.tube(v3(0, 0.05, 0), v3(0, len - 0.05, 0), 0.021, V.insulatorDark, 6, false)
    const n = Math.max(3, Math.round((len - 0.12) / 0.042))
    for (let i = 0; i < n; i++) {
      const y = 0.07 + ((len - 0.14) * i) / (n - 1)
      const big = i % 2 === 0
      if (big) c.tube(v3(0, y - 0.007, 0), v3(0, y + 0.007, 0), 0.058, V.insulatorDark, 6, true, 0.05)
      else c.tube(v3(0, y - 0.006, 0), v3(0, y + 0.006, 0), 0.046, V.insulatorDarkFine, 6, false, 0.04)
    }
  })
  stamp(ctx, t, m)
}

/** Clamp or hinge lug where two cantilever tubes meet (bolted block), tube along local +Y. */
export function frameClamp(ctx: Ctx, m: T.Matrix4) {
  const t = template(ctx, 'fclamp', (c) => {
    c.boxC(0, 0, 0, 0.075, 0.085, 0.075, V.steelDark)
    c.boxC(0, 0, 0, 0.1, 0.018, 0.018, V.boltDark)
  })
  stamp(ctx, t, m)
}

/** Messenger suspension clamp: saddle and keeper on a wire along local Z at (x, y, z). */
export function messengerClamp(ctx: Ctx, m: T.Matrix4) {
  const t = template(ctx, 'mclamp', (c) => {
    c.boxC(0, 0.022, 0, 0.055, 0.03, 0.13, V.steelDark)
    c.boxC(0, -0.016, 0, 0.045, 0.014, 0.09, STEEL_FINE)
    for (const sz of [-0.035, 0.035]) c.boxC(0, 0.003, sz, 0.066, 0.012, 0.012, V.boltDark)
  })
  stamp(ctx, t, m)
}

/** Registration clamp on the contact wire (along local Z) with the steady arm's hinge lug. */
export function contactClamp(ctx: Ctx, m: T.Matrix4) {
  const t = template(ctx, 'cclamp', (c) => {
    c.boxC(0, 0.012, 0, 0.034, 0.03, 0.1, V.steelDark)
    c.boxC(0, 0.04, 0, 0.012, 0.035, 0.04, STEEL_FINE)
    c.boxC(0, 0.045, 0, 0.04, 0.012, 0.012, V.boltDark)
  })
  stamp(ctx, t, m)
}

/** Dropper clip on a wire along local Z. */
export function dropperClip(ctx: Ctx, m: T.Matrix4) {
  const t = template(ctx, 'clip', (c) => c.boxC(0, 0, 0, 0.026, 0.026, 0.05, V.boltDark, 'pz nz'))
  stamp(ctx, t, m)
}

/** Wire termination at an anchor: dead-end clamp, turnbuckle and clevis, wire along local +Z. */
export function termination(ctx: Ctx, m: T.Matrix4) {
  const t = template(ctx, 'term', (c) => {
    c.tube(v3(0, 0, 0), v3(0, 0, 0.16), 0.018, V.steelDark, 8, true, 0.034)
    c.boxC(0, 0, 0.24, 0.03, 0.05, 0.16, V.steelDark)
    c.tube(v3(0, 0, 0.32), v3(0, 0, 0.42), 0.012, V.steelDark, 6, true)
    c.boxC(0, 0, 0.44, 0.04, 0.012, 0.04, V.boltDark)
  })
  stamp(ctx, t, m)
}

/** Cable junction box on a pole: back to the pole at local z = 0, facing +Z. */
export function junctionBox(ctx: Ctx, m: T.Matrix4) {
  const t = template(ctx, 'jbox', (c) => {
    c.boxC(0, 0, 0.1, 0.28, 0.36, 0.16, V.cabinet)
    c.boxC(0, 0, 0.183, 0.26, 0.34, 0.008, V.galvDark)
    c.boxC(0, 0.04, 0.012, 0.08, 0.5, 0.024, fine(V.galvDark))
    // glands where the conduit enters below and leaves above (conduit 0.05 off the pole)
    for (const y of [-0.21, 0.21]) c.tube(v3(0, y - 0.03, 0.05), v3(0, y + 0.03, 0.05), 0.032, V.galvDark, 6, true)
    c.boxC(0.1, 0.1, 0.19, 0.03, 0.05, 0.012, V.boltDark)
  })
  stamp(ctx, t, m)
}

/** Mast number plate (white with black figures) facing +X, centred at its back. */
export function numberPlate(ctx: Ctx, m: T.Matrix4) {
  const t = template(ctx, 'plate', (c) => {
    c.boxC(0.006, 0, 0, 0.012, 0.26, 0.18, V.boardWhite)
    c.boxC(0.013, 0.07, 0, 0.004, 0.05, 0.13, V.boardBlack)
    for (const [y, z] of [
      [-0.03, -0.04],
      [-0.03, 0.0],
      [-0.03, 0.04],
    ])
      c.boxC(0.013, y, z, 0.004, 0.09, 0.022, V.boardBlack)
  })
  stamp(ctx, t, m)
}

/** Strap round a pole of radius r and its conduit (at local +Z, distance d from the axis). */
export function conduitStrap(ctx: Ctx, r: number, d: number, m: T.Matrix4) {
  const t = template(ctx, 'strap' + r + '/' + d, (c) => {
    c.tube(v3(0, -0.015, 0), v3(0, 0.015, 0), r + 0.006, V.bolt, 10, false)
    c.boxC(0, 0, d, 0.07, 0.03, 0.05, V.bolt)
  })
  stamp(ctx, t, m)
}

/**
 * Saddle at the top of a drop tube (radius rd) under a beam (radius rb, axis X): collar round the
 * beam, saddle plate, gussets in both planes, bolts.
 */
export function dropSaddle(ctx: Ctx, rb: number, rd: number, x: number, y: number, z: number) {
  const t = template(ctx, 'saddle' + rb + '/' + rd, (c) => {
    c.tube(v3(-0.13, 0, 0), v3(0.13, 0, 0), rb + 0.012, V.galvDark, 12, true)
    const yp = -rb - 0.01
    c.boxC(0, yp, 0, 0.3, 0.02, 0.24, V.galvDark)
    // gussets: a pair along the beam, a pair across it
    for (const k of [0, 1, 2, 3])
      c.at(0, 0, 0, (k * Math.PI) / 2, () =>
        prism(
          c,
          [
            [rd * 0.95, yp - 0.01],
            [rd * 0.95, yp - 0.2],
            [0.14, yp - 0.01],
          ],
          -0.007,
          0.007,
          DARK_GALV_FINE,
        ),
      )
    for (const sx of [-0.12, 0.12]) for (const sz of [-0.09, 0.09]) c.boxC(sx, yp + 0.01, sz, 0.024, 0.05, 0.024, V.bolt)
  })
  stamp(ctx, t, at(x, y, z))
}

/** T-joint at the foot of a drop tube (radius rd) on a cross tube (radius rc, axis X). */
export function dropFoot(ctx: Ctx, rc: number, rd: number, x: number, y: number, z: number) {
  const t = template(ctx, 'foot' + rc + '/' + rd, (c) => {
    c.tube(v3(-0.1, 0, 0), v3(0.1, 0, 0), rc + 0.014, V.galvDark, 10, true)
    c.tube(v3(0, rc * 0.6, 0), v3(0, rc + 0.12, 0), rd + 0.014, V.galvDark, 10, true)
    for (const sx of [-0.075, 0.075]) c.boxC(sx, 0, 0, 0.018, rc * 2 + 0.06, 0.018, V.bolt)
    c.boxC(0, rc + 0.09, 0, 0.018, 0.018, rd * 2 + 0.07, V.bolt)
  })
  stamp(ctx, t, at(x, y, z))
}

/** Gland where a cable or conduit enters a pole (radius r), pointing +Z. */
export function gland(ctx: Ctx, r: number, m: T.Matrix4) {
  const t = template(ctx, 'gland' + r, (c) => {
    c.tube(v3(0, 0, r - 0.01), v3(0, 0, r + 0.05), 0.035, V.galvDark, 8, true)
  })
  stamp(ctx, t, m)
}

export { at }
