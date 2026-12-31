// Turns shop plans into one merged geometry per LOD. Units stand side by side along +x, facing +z.
import * as T from 'three'
import { bakeBevel } from '../bevel/bake'
import type { Rect, ShopItem, ShopMeta } from './assets'
import { UNIT, type Lamp, type Prop, type ShopPlan, type SignPlan } from './layout'
import { KIND } from './kinds.ts'

type V = [number, number, number]

export interface Look {
  kind?: number
  /** lit from within after dark: a cooler's white tube, or the warm yellow bulbs of a food case */
  inner?: 'cool' | 'warm'
  colour?: string
  /** atlas pixels shown on the face; plain faces use the white block */
  uv?: Rect
  /** corner values for aTile as [left, bottom, right, top]; metres when left out */
  tile?: [number, number, number, number]
  /** 0..1 how deep in the recess, held back from daylight */
  deep?: number
  /** 0..1 how much the shop's lamps reach it */
  lit?: number
  tint?: number
  data?: number
  seed?: number
  /** how bright each corner of a quad is, in its corner order: contact shadow baked into the vertices */
  shade?: [number, number, number, number]
}

type Face = 'left' | 'right' | 'bottom' | 'top' | 'back' | 'front'

export class Builder {
  private pos: number[] = []
  private nrm: number[] = []
  private uv: number[] = []
  private colour: number[] = []
  private tile: number[] = []
  private local: number[] = []
  private data: number[] = []
  private shop: number[] = []
  private spinR: number[] = []
  private spinS: number[] = []
  /** the spit everything emitted turns about: a line along x through (y, z) */
  private spit: { y: number; z: number } | null = null
  private spins = false
  private atlas: { w: number; h: number }
  /** the middle of the white block */
  readonly white: Rect
  private items = new Map<string, ShopItem>()
  private colours = new Map<string, T.Color>()
  seed = 0
  unit = 0
  /** added to x of everything emitted: where the unit stands in its row */
  shift = 0
  /** where a whole module stands: moved to (x, y, z) after turning `yaw` about the upright axis there */
  private site: { x: number; y: number; z: number; cos: number; sin: number } | null = null
  /** applied to everything emitted, for props standing at an angle */
  private turn: { x: number; z: number; cos: number; sin: number } | null = null

  constructor(meta: ShopMeta) {
    this.atlas = meta.atlas
    const w = meta.sheets.white
    this.white = { x: w.x + w.w / 2, y: w.y + w.h / 2, w: 0, h: 0 }
    for (const item of meta.items) this.items.set(item.key, item)
  }

  item(key: string) {
    return this.items.get(key)
  }

  /**
   * Puts what `fill` emits, drawn about its own origin facing +z, at (x, y, z) and turned `yaw` (0 keeps +z; pi/2
   * faces +x). Lays a module on any side of a footprint. Calls nest.
   */
  placed(x: number, y: number, z: number, yaw: number, fill: () => void) {
    const was = this.site
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)]
    this.site = was
      ? { x: was.x + x * was.cos + z * was.sin, y: was.y + y, z: was.z - x * was.sin + z * was.cos, cos: was.cos * cos - was.sin * sin, sin: was.sin * cos + was.cos * sin }
      : { x, y, z, cos, sin }
    fill()
    this.site = was
  }

  /** Turns what `fill` emits about the upright axis through (x, z). */
  turned(x: number, z: number, yaw: number, fill: () => void) {
    this.turn = { x, z, cos: Math.cos(yaw), sin: Math.sin(yaw) }
    fill()
    this.turn = null
  }

  /** Turns what `fill` emits, in the shader and for as long as the game runs, about the x axis through (y, z). */
  spinning(y: number, z: number, fill: () => void) {
    this.spit = { y, z }
    this.spins = true
    fill()
    this.spit = null
  }

  private rgb(hex: string) {
    let c = this.colours.get(hex)
    if (!c) this.colours.set(hex, (c = new T.Color(hex)))
    return c
  }

  /** One triangle; `uvs` are atlas pixels, `local` metres on the face plus its size. */
  tri(p: V[], n: V[], uvs: number[][], local: number[][], look: Look, tiles?: number[][], shades?: number[]) {
    const colour = this.rgb(look.colour ?? '#ffffff')
    for (let i = 0; i < 3; i++) {
      let [x, y, z] = p[i]
      let [nx, ny, nz] = n[i]
      const t = this.turn
      if (t) {
        const dx = x - t.x
        const dz = z - t.z
        ;[x, z] = [t.x + dx * t.cos + dz * t.sin, t.z - dx * t.sin + dz * t.cos]
        ;[nx, nz] = [nx * t.cos + nz * t.sin, -nx * t.sin + nz * t.cos]
      }
      x += this.shift
      const at = this.site
      if (at) {
        ;[x, z] = [at.x + x * at.cos + z * at.sin, at.z - x * at.sin + z * at.cos]
        ;[nx, nz] = [nx * at.cos + nz * at.sin, -nx * at.sin + nz * at.cos]
        y += at.y
      }
      this.pos.push(x, y, z)
      this.nrm.push(nx, ny, nz)
      this.uv.push(uvs[i][0] / this.atlas.w, uvs[i][1] / this.atlas.h)
      const k = shades?.[i] ?? 1
      this.colour.push(colour.r * k, colour.g * k, colour.b * k)
      this.tile.push(...(tiles ? tiles[i] : [local[i][0], local[i][1]]))
      this.local.push(local[i][0], local[i][1], local[i][2], local[i][3])
      this.data.push((look.kind ?? KIND.paint) + (look.inner === 'cool' ? 16 : look.inner === 'warm' ? 32 : 0), look.data ?? look.deep ?? 0, look.tint ?? 0, look.seed ?? this.seed)
      this.shop.push(this.unit, look.lit ?? 0)
      // the way out from the spit, and that a quarter turn on: all the shader needs to turn the point
      const ry = this.spit ? p[i][1] - this.spit.y : 0
      const rz = this.spit ? p[i][2] - this.spit.z : 0
      const [c, s] = at ? [at.cos, at.sin] : [1, 0]
      this.spinR.push(rz * s, ry, rz * c)
      this.spinS.push(ry * s, -rz, ry * c)
    }
  }

  /**
   * Corners as seen from the front: bottom left, bottom right, top right, top left. `normals`, one a corner, for a
   * face that is a slice of a curve.
   */
  quad(a: V, b: V, c: V, d: V, look: Look = {}, normals?: V[]) {
    const u = new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const v = new T.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2])
    const width = u.length()
    const height = v.length()
    const nv = u.cross(v).normalize()
    const n: V = [nv.x, nv.y, nv.z]
    const r = look.uv ?? this.white
    const uvs = [[r.x, r.y + r.h], [r.x + r.w, r.y + r.h], [r.x + r.w, r.y], [r.x, r.y]]
    const local = [[0, 0, width, height], [width, 0, width, height], [width, height, width, height], [0, height, width, height]]
    const t = look.tile ?? [0, 0, width, height]
    const tiles = [[t[0], t[1]], [t[2], t[1]], [t[2], t[3]], [t[0], t[3]]]
    const corners = [a, b, c, d]
    for (const f of [[0, 1, 2], [0, 2, 3]]) this.tri(f.map((i) => corners[i]), f.map((i) => normals?.[i] ?? n), f.map((i) => uvs[i]), f.map((i) => local[i]), look, f.map((i) => tiles[i]), look.shade && f.map((i) => look.shade![i]))
  }

  /** A flat card facing the street. */
  card(x0: number, x1: number, y0: number, y1: number, z: number, look: Look = {}) {
    this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], look)
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, look: Look, faces: Face[]) {
    for (const face of faces) {
      if (face === 'front') this.card(x0, x1, y0, y1, z1, look)
      else if (face === 'back') this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], look)
      else if (face === 'left') this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], look)
      else if (face === 'right') this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], look)
      else if (face === 'top') this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], look)
      else this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], look)
    }
  }

  /**
   * A turned shape about an upright axis. `profile` is [radius, height] from the bottom up; the last ring is capped.
   * The picture goes round `repeat` times. `bump` pushes single vertices in and out, `squash` flattens front to back.
   */
  lathe(cx: number, cy: number, cz: number, profile: [number, number][], segments: number, look: Look, opts: { repeat?: number; squash?: number; bump?: (ring: number, seg: number) => number; cap?: Look; base?: number; open?: boolean; soft?: boolean } = {}) {
    const squash = opts.squash ?? 1
    const repeat = opts.repeat ?? 1
    const rect = look.uv ?? this.white
    const height = profile[profile.length - 1][1] - profile[0][1] || 1
    const radius = Math.max(...profile.map((p) => p[0]))
    const around = Math.PI * 2 * radius
    const point = (ring: number, seg: number): V => {
      const a = ((opts.base ?? 0) + seg / segments) * Math.PI * 2
      const k = profile[ring][0] * (1 + (opts.bump?.(ring, seg % segments) ?? 0))
      return [cx + Math.sin(a) * k, cy + profile[ring][1], cz + Math.cos(a) * k * squash]
    }
    // outward normal of a profile segment, in (out, up)
    const slope = (i: number) => {
      const dr = profile[i + 1][0] - profile[i][0]
      const dy = profile[i + 1][1] - profile[i][1]
      const l = Math.hypot(dr, dy) || 1
      return [dy / l, -dr / l]
    }
    const normal = (ring: number, band: number, seg: number): V => {
      let [out, up] = slope(band)
      // smooth across rings where the profile turns less than 35 degrees
      const other = ring === band ? band - 1 : band + 1
      if (other >= 0 && other < profile.length - 1) {
        const [o2, u2] = slope(other)
        if (opts.soft || out * o2 + up * u2 > 0.82) {
          const l = Math.hypot(out + o2, up + u2)
          ;[out, up] = [(out + o2) / l, (up + u2) / l]
        }
      }
      // a soft shape rounds off into its cap too
      if (opts.soft && ring === profile.length - 1) {
        const l = Math.hypot(out, up + 1) || 1
        ;[out, up] = [out / l, (up + 1) / l]
      }
      const a = ((opts.base ?? 0) + seg / segments) * Math.PI * 2
      const n = new T.Vector3(Math.sin(a) * out, up, (Math.cos(a) * out) / squash).normalize()
      return [n.x, n.y, n.z]
    }
    const per = segments / repeat
    for (let band = 0; band < profile.length - 1; band++) {
      for (let s = 0; s < segments; s++) {
        const corners = [[band, s], [band, s + 1], [band + 1, s + 1], [band + 1, s]]
        const at = corners.map(([r, c]) => point(r, c))
        const n = corners.map(([r, c]) => normal(r, band, c))
        const step = s % per
        const uvs = corners.map(([r, c]) => [rect.x + ((step + c - s) / per) * rect.w, rect.y + rect.h * (1 - (profile[r][1] - profile[0][1]) / height)])
        const local = corners.map(([r, c]) => [(c / segments) * around, profile[r][1] - profile[0][1], around, height])
        for (const f of [[0, 1, 2], [0, 2, 3]]) this.tri(f.map((i) => at[i]), f.map((i) => n[i]), f.map((i) => uvs[i]), f.map((i) => local[i]), look)
      }
    }
    const last = profile.length - 1
    if (!opts.open && profile[last][0] > 0.001) {
      const cap = opts.cap ?? look
      const mid: V = [cx, cy + profile[last][1], cz]
      const up: V = [0, 1, 0]
      const uv = [this.white.x, this.white.y]
      const flat = cap.uv ? [cap.uv.x + cap.uv.w / 2, cap.uv.y + cap.uv.h / 2] : uv
      for (let s = 0; s < segments; s++) this.tri([mid, point(last, s), point(last, s + 1)], opts.soft ? [up, normal(last, last - 1, s), normal(last, last - 1, s + 1)] : [up, up, up], [flat, flat, flat], [[0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1]], cap)
    }
  }

  /** vertices emitted so far */
  get count() {
    return this.pos.length / 3
  }

  /** `bevel` off for levels of detail where the rounded edges cannot be seen. */
  build(bevel = true): T.BufferGeometry {
    const g = new T.BufferGeometry()
    const set = (name: string, data: number[], size: number) => g.setAttribute(name, new T.Float32BufferAttribute(data, size))
    set('position', this.pos, 3)
    set('normal', this.nrm, 3)
    set('uv', this.uv, 2)
    set('aColor', this.colour, 3)
    set('aTile', this.tile, 2)
    set('aLocal', this.local, 4)
    set('aData', this.data, 4)
    set('aShop', this.shop, 2)
    if (this.spins) {
      set('aSpinR', this.spinR, 3)
      set('aSpinS', this.spinS, 3)
    }
    if (!bevel) {
      g.computeBoundingBox()
      g.computeBoundingSphere()
      return g
    }
    const out = bakeBevel(g, { maxWidth: 0.06, smoothNormals: true }).geometry
    g.dispose()
    out.computeBoundingBox()
    out.computeBoundingSphere()
    return out
  }
}

/** Turns a built row of shops about the upright axis, the directions its spits turn in with it. */
export function turnShops(g: T.BufferGeometry, angle: number) {
  g.rotateY(angle)
  const m = new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationY(angle))
  for (const name of ['aSpinR', 'aSpinS']) (g.getAttribute(name) as T.BufferAttribute | undefined)?.applyMatrix3(m)
}

/** Rounded and squashed things: the gas cylinder, drums, buckets, sacks; boxes for the rest. */
function addProp(b: Builder, p: Prop, lod: 0 | 1) {
  const lit = 1
  const deep = p.layer === 'mid' ? 0.6 : 0
  const seed = (p.seed % 997) / 997
  const face = (key: string, colour?: string): Look => ({ kind: KIND.art, uv: b.item(key), colour: colour ?? '#ffffff', lit, deep, seed })
  const paint: Look = { colour: p.colour, lit, deep, seed }
  const x0 = p.x - p.w / 2
  const x1 = p.x + p.w / 2
  const z0 = p.z - p.d / 2
  const z1 = p.z + p.d / 2
  const y1 = p.y + p.h
  const block = (front: Look, side: Look, top: Look) => {
    b.box(x0, x1, p.y, y1, z0, z1, front, ['front'])
    b.box(x0, x1, p.y, y1, z0, z1, side, lod === 0 ? ['left', 'right', 'back'] : ['left', 'right'])
    b.box(x0, x1, p.y, y1, z0, z1, top, ['top'])
  }
  // one level of detail down only what stands large is left, as boxes
  if (lod === 1 && (p.h < 0.4 || p.kind === 'broom')) return
  if (lod === 1) {
    const art = p.kind === 'sack' ? face('sack') : p.kind === 'drum' ? face('drum') : p.kind === 'freezer' ? face('freezer') : paint
    b.turned(p.x, p.z, p.yaw, () => block(art, art, { ...paint, colour: '#8a7f70' }))
    return
  }
  b.turned(p.x, p.z, p.yaw, () => {
    const r = p.w / 2
    if (p.kind === 'sack') {
      const rnd = (ring: number, seg: number) => ((Math.sin((ring * 13.1 + seg * 7.7 + p.seed) * 12.9898) * 43758.5453) % 1) * 0.11
      b.lathe(p.x, p.y, p.z, [[r * 0.84, 0], [r, p.h * 0.18], [r * 0.97, p.h * 0.64], [r * 0.8, p.h * 0.9], [r * 0.42, p.h]], 9, face('sack'), { repeat: 2, squash: p.d / p.w, bump: (ring, seg) => (ring > 0 && ring < 3 ? rnd(ring, seg) : 0) })
    } else if (p.kind === 'drum') {
      b.lathe(p.x, p.y, p.z, [[r * 0.94, 0], [r, p.h * 0.5], [r * 0.94, p.h]], 14, face('drum'), { repeat: 2, cap: { colour: '#6f7274', lit, deep, seed } })
    } else if (p.kind === 'gas') {
      b.lathe(p.x, p.y, p.z, [[r * 0.8, 0], [r * 0.8, p.h * 0.07], [r, p.h * 0.1], [r, p.h * 0.7], [r * 0.78, p.h * 0.81], [r * 0.3, p.h * 0.85]], 14, paint)
      // the guard round the valve
      b.lathe(p.x, p.y + p.h * 0.83, p.z, [[r * 0.48, 0], [r * 0.48, p.h * 0.17]], 8, paint, { cap: { colour: '#3b2a26', lit, seed } })
    } else if (p.kind === 'bucket') {
      b.lathe(p.x, p.y, p.z, [[r * 0.7, 0], [r * 0.94, p.h * 0.92], [r, p.h * 0.93], [r, p.h]], 12, paint, { cap: { ...paint, colour: '#3c3a36' } })
    } else if (p.kind === 'crate') {
      const side = face('crate', p.colour === '#a32d28' ? '#ffffff' : p.colour)
      block(side, side, { ...paint, colour: '#3a1a16' })
    } else if (p.kind === 'carton') {
      const side = face('carton')
      block(side, side, { ...side, colour: '#d8cfc0' })
    } else if (p.kind === 'freezer') {
      block(face('freezer'), { colour: '#d8d8d2', lit, seed }, { colour: '#c9ced2', lit, seed })
    } else if (p.kind === 'waterpack') {
      const art = b.item('waterpack')
      const look: Look = { kind: KIND.art, uv: art, lit, deep, seed }
      block(look, look, { colour: '#aebfcc', lit, seed })
    } else {
      const art = b.item('broom')
      // leaning back against the pier
      if (art) b.quad([x0, p.y, p.z + 0.08], [x1, p.y, p.z + 0.08], [x1, y1, p.z - 0.04], [x0, y1, p.z - 0.04], { kind: KIND.sprite, uv: art, lit, seed })
    }
  })
}

function addLamp(b: Builder, l: Lamp) {
  const glow: Look = { kind: KIND.lamp, colour: l.colour }
  const metal: Look = { colour: '#8b8d8a', lit: 0.6 }
  const top = UNIT.step + UNIT.openH
  if (l.kind === 'tube') {
    const x0 = l.x - l.len / 2
    const x1 = l.x + l.len / 2
    b.box(x0, x1, l.y, l.y + 0.035, l.z - 0.018, l.z + 0.018, glow, ['front', 'bottom', 'top', 'back'])
    // batten and the two wires it hangs from
    b.box(x0 - 0.04, x1 + 0.04, l.y + 0.035, l.y + 0.065, l.z - 0.025, l.z + 0.012, metal, ['front', 'bottom', 'left', 'right'])
    for (const x of [x0, x1]) b.card(x - 0.004, x + 0.004, l.y + 0.06, top, l.z, { colour: '#222222' })
  } else if (l.kind === 'post') {
    const x0 = l.x - 0.018
    b.box(x0, x0 + 0.036, l.y - l.len / 2, l.y + l.len / 2, l.z - 0.018, l.z + 0.018, glow, ['front', 'left', 'right'])
  } else {
    b.lathe(l.x, l.y - 0.055, l.z, [[0.012, 0], [0.045, 0.035], [0.036, 0.08], [0.018, 0.1]], 6, glow)
    b.card(l.x - 0.004, l.x + 0.004, l.y + 0.04, top, l.z, { colour: '#222222' })
    b.box(l.x - 0.022, l.x + 0.022, l.y + 0.04, l.y + 0.09, l.z - 0.022, l.z + 0.022, { colour: '#2c2c2c' }, ['front', 'left', 'right'])
  }
}

type SignRect = [number, number, number, number]

function signLook(s: SignPlan, [u0, v0, u1, v1]: SignRect): Look {
  return { kind: KIND.sign, tile: [u0, v1, u1, v0], data: s.fade, tint: s.lightbox ? 1 : 0, seed: (s.seed % 991) / 991 }
}

function addRecess(b: Builder, plan: ShopPlan, cx: number, i0: number, i1: number, lod: 0 | 1) {
  const { step, openH, depth, wall } = UNIT
  const top = step + openH
  const back = -depth - 0.02
  // no room is modelled: plain dark surfaces only close the recess
  const dark: Look = { colour: '#3b342c', deep: 0.6, lit: 0.8 }
  b.card(i0, i1, step, top, back, dark)
  b.quad([i0, step, -wall], [i0, step, back], [i0, top, back], [i0, top, -wall], dark)
  b.quad([i1, step, back], [i1, step, -wall], [i1, top, -wall], [i1, top, back], dark)
  b.quad([i0, step, 0], [i1, step, 0], [i1, step, back], [i0, step, back], { colour: '#6e6658', deep: 0.3, lit: 0.8 })
  b.quad([i0, top, back], [i1, top, back], [i1, top, -wall], [i0, top, -wall], dark)

  for (const c of plan.clusters) {
    const art = b.item(c.key)
    if (art) b.card(cx + c.x - c.w / 2, cx + c.x + c.w / 2, c.y, c.y + c.h, c.z, { kind: KIND.sprite, uv: { x: art.x, y: art.y, w: art.w * c.keep, h: art.h }, colour: c.shade, deep: 0.75, lit: 1 })
  }
  for (const p of plan.planks) {
    const art = b.item(p.key)
    const look: Look = { kind: art ? KIND.art : KIND.paint, uv: art, colour: art ? '#ffffff' : '#6b5238', deep: 0.6, lit: 1 }
    b.box(i0, i1, p.y, p.y + 0.032, back, -depth + 0.085, look, lod === 0 ? ['front', 'top'] : ['front'])
  }
  if (lod === 0) for (const t of [1 / 3, 2 / 3]) {
    const x = i0 + (i1 - i0) * (t + ((plan.seed % 7) - 3) * 0.008)
    b.box(x - 0.014, x + 0.014, step, top, back, -depth + 0.09, { colour: '#55483a', deep: 0.6, lit: 1 }, ['front', 'left', 'right'])
  }
}

function addCounter(b: Builder, plan: ShopPlan, i0: number, i1: number, lod: 0 | 1) {
  if (plan.counter === 'none') return
  const { step, counterFront: front, counterBack: back } = UNIT
  const y1 = step + plan.counterH
  const art = b.item(plan.counter === 'glass' ? 'C1' : 'counter')
  const wood: Look = { colour: '#4d3a2a', lit: 1, deep: 0.2 }
  if (art) {
    const look: Look = { kind: KIND.art, uv: art, lit: 1 }
    if (plan.counter === 'glass') b.card(i0, i1, step, y1 - 0.04, front, look)
    else {
      // painted planks, the picture repeated to keep its shape
      const n = Math.max(1, Math.round((i1 - i0) / plan.counterH))
      for (let k = 0; k < n; k++) b.card(i0 + ((i1 - i0) * k) / n, i0 + ((i1 - i0) * (k + 1)) / n, step, y1 - 0.04, front, look)
    }
  }
  b.box(i0, i1, y1 - 0.04, y1, back, front + 0.015, wood, lod === 0 ? ['front', 'top', 'bottom', 'back'] : ['front', 'top'])
}

function addJars(b: Builder, plan: ShopPlan, cx: number) {
  for (const j of plan.jars) {
    const art = b.item(j.art)
    const lid: Look = { colour: j.lid, lit: 1, deep: 0.1 }
    const lidH = Math.min(0.035, j.h * 0.14)
    const body = j.h - lidH
    const base = j.yaw / (Math.PI * 2)
    b.lathe(cx + j.x, j.y, j.z, [[j.r * 0.96, 0], [j.r, body * 0.8], [j.r * 0.7, body]], 9, { kind: KIND.jar, uv: art, lit: 1, deep: 0.1 }, { repeat: 3, base, open: true })
    b.lathe(cx + j.x, j.y + body - 0.004, j.z, [[j.r * 0.76, 0], [j.r * 0.76, lidH + 0.004]], 9, lid, { base })
  }
}

function addUnit(b: Builder, plan: ShopPlan, cx: number, lod: 0 | 1, rects: SignRect[], neighbours: [number, number]) {
  const { step, stepOut, pier, openH, shellDepth, wall } = UNIT
  b.seed = (plan.seed % 9973) / 9973
  const near = lod === 0
  const W = plan.width
  const H = plan.height
  const x0 = cx - W / 2
  const x1 = cx + W / 2
  const i0 = x0 + pier
  const i1 = x1 - pier
  const top = step + openH
  const back = -shellDepth
  const plaster: Look = { colour: plan.wallColour }
  const paint: Look = { colour: plan.pierColour }
  const concrete: Look = { colour: '#8f8a80', lit: 1 }
  const [leftH, rightH] = neighbours

  // outer shell; a side shows only where it stands above its neighbour
  if (H > leftH) b.quad([x0, leftH, back], [x0, leftH, 0], [x0, H, 0], [x0, H, back], plaster)
  if (H > rightH) b.quad([x1, rightH, 0], [x1, rightH, back], [x1, H, back], [x1, H, 0], plaster)
  b.box(x0, x1, 0, H, back, 0, { colour: '#8f8a80' }, ['back', 'top'])

  b.box(x0, x1, 0, step, 0, stepOut, concrete, ['front', 'top', ...(leftH ? [] : (['left'] as const)), ...(rightH ? [] : (['right'] as const))])
  b.box(x0, i0, 0, top, -wall, 0, paint, ['front'])
  b.box(i1, x1, 0, top, -wall, 0, paint, ['front'])
  if (near) {
    b.box(x0, i0, step, top, -wall, 0, { ...paint, lit: 0.7 }, ['right'])
    b.box(i1, x1, step, top, -wall, 0, { ...paint, lit: 0.7 }, ['left'])
  }
  b.box(x0, x1, top, H, -wall, 0, plaster, ['front', 'bottom'])

  if (plan.state !== 'closed') {
    addRecess(b, plan, cx, i0, i1, lod)
    addCounter(b, plan, i0, i1, lod)
  }
  for (const p of plan.props) addProp(b, { ...p, x: p.x + cx }, lod)

  if (near) {
    if (plan.state !== 'closed') {
      addJars(b, plan, cx)
      for (const h of plan.hanging) {
        const art = b.item(h.key)
        if (!art) continue
        b.card(cx + h.x - h.w / 2, cx + h.x + h.w / 2, h.y, h.y + h.h, h.z, { kind: KIND.sprite, uv: art, tint: h.tint, lit: 1, deep: 0.1 })
        if (h.y + h.h < top - 0.01) b.card(cx + h.x - 0.003, cx + h.x + 0.003, h.y + h.h - 0.01, top, h.z - 0.001, { colour: '#3a332c' })
      }
      for (const l of plan.lamps) addLamp(b, { ...l, x: l.x + cx })
      // the shutter's roll
      b.box(i0, i1, top - 0.13, top, -0.13, -0.005, { colour: '#6f7174', lit: 0.5 }, ['front', 'bottom', 'back'])
    }
    // shutter guides
    for (const [a, c] of [[i0, i0 + 0.04], [i1 - 0.04, i1]]) b.box(a, c, step, top, -0.02, 0.008, { colour: '#55585c' }, ['front', 'left', 'right'])
  }

  if (plan.state !== 'open') {
    const lowY = plan.state === 'closed' ? step : step + UNIT.halfAt
    b.card(i0, i1, lowY, top, -0.008, { kind: KIND.shutter, colour: plan.shutterColour, tile: [0, 0, i1 - i0, top - lowY] })
    if (near) b.box(i0 + 0.04, i1 - 0.04, lowY, lowY + 0.07, -0.02, 0.012, { colour: '#4a4c50' }, ['front', 'top', 'bottom'])
  }

  plan.signs.forEach((s, i) => {
    const z = 0.09 + i * 0.012
    if (near) b.box(cx + s.x - s.w / 2, cx + s.x + s.w / 2, s.y, s.y + s.h, 0, z, { colour: '#4b4d50' }, ['left', 'right', 'top', 'bottom'])
    b.card(cx + s.x - s.w / 2, cx + s.x + s.w / 2, s.y, s.y + s.h, z, signLook(s, rects[i]))
  })

  const v = plan.projecting
  if (v) {
    // read from either side, held off the wall by two arms
    const x = cx + v.x
    const z0 = 0.13
    const z1 = z0 + v.w
    const look = signLook(v, rects[plan.signs.length])
    b.quad([x + 0.025, v.y, z1], [x + 0.025, v.y, z0], [x + 0.025, v.y + v.h, z0], [x + 0.025, v.y + v.h, z1], look)
    b.quad([x - 0.025, v.y, z0], [x - 0.025, v.y, z1], [x - 0.025, v.y + v.h, z1], [x - 0.025, v.y + v.h, z0], look)
    b.box(x - 0.025, x + 0.025, v.y, v.y + v.h, z0, z1, { colour: '#4b4d50' }, ['front', 'top', 'bottom'])
    if (near) for (const y of [v.y + 0.08, v.y + v.h - 0.1]) b.box(x - 0.012, x + 0.012, y, y + 0.025, 0, z0, { colour: '#3c3e40' }, ['left', 'right', 'top', 'bottom'])
  }

  addAwning(b, plan, x0 + 0.02, x1 - 0.02, lod)
}

function addAwning(b: Builder, plan: ShopPlan, x0: number, x1: number, lod: 0 | 1) {
  const look: Look = { colour: plan.awningColour }
  const eave = UNIT.step + UNIT.openH
  if (plan.awning === 'fascia') {
    b.box(x0, x1, eave + 0.01, eave + 0.17, 0, 0.07, look, lod === 0 ? ['front', 'top', 'bottom', 'left', 'right'] : ['front'])
  } else if (plan.awning === 'tin') {
    const high = eave + 0.17
    const low = eave - 0.09
    const out = 0.62
    const t = 0.014
    const tin: Look = { ...look, kind: KIND.tin }
    b.quad([x0, low, out], [x1, low, out], [x1, high, 0], [x0, high, 0], tin)
    b.quad([x0, high - t, 0], [x1, high - t, 0], [x1, low - t, out], [x0, low - t, out], { ...tin, lit: 0.6 })
    if (lod === 1) return
    b.quad([x0, low - t, out], [x1, low - t, out], [x1, low, out], [x0, low, out], tin)
    b.quad([x0, high - t, 0], [x0, low - t, out], [x0, low, out], [x0, high, 0], tin)
    b.quad([x1, low - t, out], [x1, high - t, 0], [x1, high, 0], [x1, low, out], tin)
  }
}

/** Every board of the plans, in the order `buildShops` takes their places in the sign atlas. */
export function signsOf(plans: ShopPlan[]): SignPlan[] {
  return plans.flatMap((p) => (p.projecting ? [...p.signs, p.projecting] : p.signs))
}

/** Where each unit stands along x. */
export function centresOf(plans: ShopPlan[]): number[] {
  let x = -plans.reduce((sum, p) => sum + p.width, 0) / 2
  return plans.map((p) => (x += p.width) - p.width / 2)
}

export function buildShops(meta: ShopMeta, plans: ShopPlan[], signRects: SignRect[], lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(meta)
  const centres = centresOf(plans)
  let sign = 0
  plans.forEach((plan, i) => {
    const count = plan.signs.length + (plan.projecting ? 1 : 0)
    b.unit = i
    addUnit(b, plan, centres[i], lod, signRects.slice(sign, sign + count), [plans[i - 1]?.height ?? 0, plans[i + 1]?.height ?? 0])
    sign += count
  })
  return b.build()
}
