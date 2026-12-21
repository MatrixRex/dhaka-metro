import {
  Builder,
  addRoundedBox,
  addTube,
  addEllipsoid,
  addDisc,
  wheelDiscUV,
  CLS,
  EMIT,
  type Vec2,
  type Vec3,
} from './geo.ts'
import { buildLayout, cellUV } from './layout.ts'
import { axles, hexToLinear } from './specs.ts'
import type { VehicleSpec, Lod } from './types.ts'

export const { sin, cos, PI } = Math
export const sides = [-1, 1]
export const rubber = '#202124',
  steel = '#b5bbbc',
  iron = '#45494c',
  glass = '#18232b',
  black = '#111419',
  white = '#e8e8df',
  amber = '#ed8617',
  red = '#ae1421'
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const rows = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n)
export class Parts extends Builder {
  spec: VehicleSpec
  lod: Lod
  near: boolean
  detail: boolean
  W: number
  Z: number
  H: number
  front: number
  rear: number
  R: number
  constructor(spec: VehicleSpec, lod: Lod) {
    super(buildLayout(spec))
    this.spec = spec
    this.lod = lod
    this.near = lod === 0
    this.detail = lod < 2
    this.W = spec.dims.W / 2
    this.Z = spec.dims.L / 2
    this.H = spec.dims.H
    const { frontZ, rearZ, wheelR } = axles(spec)
    this.front = frontZ
    this.rear = rearZ
    this.R = wheelR
  }
  n(a: number, b: number, c: number) {
    return this.near ? a : this.detail ? b : c
  }
  material(m: string, light = 0) {
    const paint = m === 'body' || m === 'stripe' || m === 'trim'
    const cls = paint
      ? CLS.paint
      : m === glass
        ? CLS.glass
        : m === rubber || m === black
          ? CLS.rubber
          : m === steel || m === iron
            ? CLS.chrome
            : m === 'letter'
              ? 7
              : CLS.literal
    const uv = this.uvFlat(
      m === 'body' ? 'flatBody' : m === 'trim' ? 'flatTrim' : m === 'stripe' ? 'flatStripe' : 'flatWhite',
    )
    return { uv, cls, light, col: m.startsWith('#') ? hexToLinear(m) : ([1, 1, 1] as Vec3) }
  }
  box(p: Vec3, d: Vec3, m: string, r = 0, light = 0) {
    addRoundedBox(this, p, d, this.near || (this.detail && r > 0.036) ? r : 0, {
      ...this.material(m, light),
      edge: this.near && r > 0.05 ? 2 : 1,
    })
  }
  ball(p: Vec3, d: Vec3, m: string, light = 0, tilt = 0) {
    addEllipsoid(this, p, d, {
      ...this.material(m, light),
      segs: this.n(d[0] < 0.06 ? 8 : 14, 7, 5),
      rings: this.n(d[0] < 0.06 ? 5 : 9, 4, 3),
      rotX: tilt,
    })
  }
  line(m: string, r: number, ...pts: Vec3[]) {
    addTube(this, pts, r, { ...this.material(m), segs: this.n(r < 0.01 ? 4 : 8, 5, 3), cap: this.near && r >= 0.01 })
  }
  quad(m: string, a: Vec3, b: Vec3, c: Vec3, d: Vec3, cell?: string, light = 0, rect = [0, 0, 1, 1]) {
    if (m === 'skin') {
      this.addQuad(a, b, c, d)
      return
    }
    const { uv, cls, col } = this.material(m, light)
    const tex = (x: number, y: number): Vec2 =>
      cell === 'letter' ? [x, y] : cell ? cellUV(this.layout, cell, x, y) : uv
    const [l, t, r, h] = rect
    this.addQuad(a, b, c, d, { cls, col, light, uv: [tex(l, h), tex(r, h), tex(r, t), tex(l, t)] })
  }
  // Coordinates run from lower left to upper right as seen from outside.
  panel(p: Vec3, w: number, h: number, face: number, m: string, cell?: string, light = 0, flip = false) {
    const pt = (u: number, v: number): Vec3 =>
      Math.abs(face) === 1 ? [p[0] + face * u * w, p[1] + v * h, p[2]] : [p[0], p[1] + v * h, p[2] - face * 0.5 * u * w]
    this.quad(
      m,
      pt(-0.5, -0.5),
      pt(0.5, -0.5),
      pt(0.5, 0.5),
      pt(-0.5, 0.5),
      cell,
      light,
      flip ? [1, 0, 0, 1] : undefined,
    )
  }
  text(id: number, p: Vec3, w: number, h: number, face: number) {
    if (!this.detail) return
    const dx = Math.abs(face) === 1 ? face * w * 0.5 : 0,
      dz = Math.abs(face) === 2 ? -face * w * 0.25 : 0
    const at = (u: number, v: number): Vec3 => [p[0] + dx * u, p[1] + v * h * 0.5, p[2] + dz * u]
    this.quad('letter', at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), 'letter', 0, [0, id / 16, 1, (id + 1) / 16])
  }
  mirror(x: number, y: number, z: number, size: number, reach: number) {
    if (!this.detail) return
    for (const s of sides) {
      const end = s * (x + reach)
      this.line(
        black,
        0.016 * size,
        [s * x, y, z],
        [end, y + 0.06 * size, z + 0.02],
        [end, y + 0.115 * size, z + 0.025],
      )
      this.box([end, y + 0.14 * size, z], [0.158 * size, 0.119 * size, 0.088 * size], rubber, 0.04 * size)
      if (this.near)
        this.box([end, y + 0.14 * size, z - 0.045 * size], [0.135 * size, 0.096 * size, 0.012], steel, 0.005)
    }
  }
  wheels() {
    const { type, dims, dualRear } = this.spec
    const cycle = type.startsWith('cycle'),
      moto = type === 'motorcycle'
    for (const front of [true, false]) {
      const single = moto || (front && (cycle || type === 'cng'))
      const z = front ? this.front : this.rear,
        r = moto && front ? 0.3005 : this.R
      const w = moto ? (front ? 0.08 : 0.1) : dims.wheelW
      const offset = single ? 0 : this.W - w / 2 - (cycle ? 0.012 : 0.037)
      if (!single) this.line(iron, cycle ? 0.02 : 0.065, [-offset, r, z], [offset, r, z])
      this.axle = [r, z]
      for (const s of single ? [1] : sides) {
        for (let j = 0; j < (!front && dualRear && this.detail ? 2 : 1); j++) {
          const x = s * (offset - j * (w + 0.021)),
            seg = this.n(40, 20, 10)
          this.steerPivot = front ? [x, z, 1] : [0, 0, 0]
          const rr = cycle ? r - 0.04 : moto ? 0.216 : dims.rimD / 2
          const profile = this.near
            ? [
                [rr, 0.33],
                [r - w * 0.3, 0.51],
                [r - w * 0.08, 0.45],
                [r, 0.3],
                [r, -0.3],
                [r - w * 0.08, -0.45],
                [r - w * 0.3, -0.51],
                [rr, -0.33],
              ]
            : [
                [rr, 0.46],
                [r, 0.46],
                [r, -0.46],
                [rr, -0.46],
              ]
          for (let k = 0; k < profile.length - (cycle || moto ? 0 : 1); k++) {
            const at = (i: number, a: number): Vec3 => {
              const [radius, dx] = profile[i % profile.length]
              return [x + w * dx, r + radius * cos(a), z + radius * sin(a)]
            }
            for (let i = 0; i < seg; i++) {
              const a = (i * 2 * PI) / seg,
                b = ((i + 1) * 2 * PI) / seg
              this.quad(k === profile.length - 1 ? steel : rubber, at(k, a), at(k, b), at(k + 1, b), at(k + 1, a))
            }
          }
          if (cycle && this.detail) {
            this.line(steel, 0.034, [x - 0.055, r, z], [x + 0.055, r, z])
            for (let i = 0; i < (this.near ? 36 : 16); i++) {
              const a = (2 * PI * i) / (this.near ? 36 : 16)
              this.line(steel, 0.0023, [x + (i % 2 ? -0.031 : 0.031), r, z], [x, r + rr * cos(a), z + rr * sin(a)])
            }
          } else
            for (const dir of single ? sides : [s, -s]) {
              const outer = dir === s || single
              addDisc(this, [x + dir * w * (outer ? 0.515 : 0.35), r, z], [dir, 0, 0], outer ? r * 0.972 : rr, {
                segs: seg,
                cls: outer ? 8 : 2,
                col: outer ? [1, 1, 1] : hexToLinear(iron),
                uv: outer ? wheelDiscUV(this.layout, 0.486) : () => this.uvFlat('flatWhite'),
              })
              if (this.near && outer && !moto && !j) {
                this.line(iron, rr * 0.28, [x + dir * w * 0.49, r, z], [x + dir * w * 0.59, r, z])
                for (let l = 0; l < 6; l++) {
                  const a = (PI * l) / 3
                  this.line(
                    steel,
                    0.012,
                    [x + dir * w * 0.51, r + rr * 0.36 * cos(a), z + rr * 0.36 * sin(a)],
                    [x + dir * w * 0.56, r + rr * 0.36 * cos(a), z + rr * 0.36 * sin(a)],
                  )
                }
              }
            }
        }
      }
      this.axle = [0, 0]
      this.steerPivot = [0, 0, 0]
    }
  }
  lamp(z: number, y: number, x: number, w: number, h: number, cell = 'pair') {
    const d = Math.sign(z),
      front = d > 0
    this.box([x, y, z], [w, h, 0.052], black, 0.021)
    this.panel(
      [x, y, z + 0.027 * d],
      w * 0.98,
      h * 0.97,
      d,
      front ? white : red,
      cell,
      front ? EMIT.head : EMIT.tail,
      x * d > 0,
    )
  }
}
