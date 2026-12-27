// One hand-laid shop copying Docs/Features/shopfronts/art/target/target.jpeg. Positions are read off the picture:
// `px, py` are its pixels at 2212 x 1659 and `z` the depth, so what is built lands on the picture when seen
// from TARGET_VIEW.
import * as T from 'three'
import type { Rect, ShopArt } from './assets'
import { Builder } from './build.ts'
import type { Lamp } from './layout'
import { KIND } from './material'
import { gasCylinder, jug, openSack, tiedSack, type RoundArt } from './round.ts'

/** Camera of the picture: level, at this height and distance from the wall. */
export const TARGET_VIEW = { height: 1.62, distance: 5.5, fov: 44.3, aspect: 4 / 3 }
const PPM = 370.4
const CX = 1106
const CY = 829.5
const X = (px: number, z = 0) => (((px - CX) / PPM) * (TARGET_VIEW.distance - z)) / TARGET_VIEW.distance
const Y = (py: number, z = 0) => TARGET_VIEW.height - (((py - CY) / PPM) * (TARGET_VIEW.distance - z)) / TARGET_VIEW.distance

export const TARGET_LAMPS: Lamp[] = [
  { kind: 'bulb', x: X(1105, 0.5), y: Y(352, 0.5), z: 0.5, len: 0, power: 1.1, colour: '#ffc47a' },
  { kind: 'tube', x: -0.85, y: 2.14, z: -0.42, len: 0, power: 1.2, colour: '#dceaff' },
  // the light the shop spills onto what stands in front of it
  { kind: 'bulb', x: -0.9, y: 2.0, z: 1.45, len: 0, power: 0.75, colour: '#ffd6a0' },
]

interface TargetMeta {
  atlas: { w: number; h: number }
  items: Record<string, Rect>
}

/** The target shop's atlas, in the shape the shared shop material takes. */
export async function loadTargetArt(anisotropy: number, base = '/shops/target'): Promise<{ art: ShopArt; meta: TargetMeta }> {
  const res = await fetch(`${base}/shops.json`, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`target shop art is not packed (npm run shops:pack): ${res.status}`)
  const meta = (await res.json()) as TargetMeta
  const atlas = await new T.TextureLoader().loadAsync(`${base}/atlas.webp`)
  atlas.flipY = false
  atlas.colorSpace = T.SRGBColorSpace
  atlas.anisotropy = anisotropy
  const none = () => {
    const tex = new T.DataTexture(new Uint8Array(256 * 4), 256, 1)
    tex.needsUpdate = true
    return tex
  }
  const ids = none()
  const flags = none()
  const white = meta.items.white
  const art: ShopArt = {
    meta: { atlas: meta.atlas, sheets: { white, shutter: { ...white, pitch: 4, phase: 0 } }, items: [] },
    atlas,
    ids,
    flags,
    missing: false,
    dispose() {
      atlas.dispose()
      ids.dispose()
      flags.dispose()
    },
  }
  return { art, meta }
}

type V = [number, number, number]
interface Look {
  kind?: number
  colour?: string
  uv?: Rect
  lit?: number
  deep?: number
}

export function buildTarget(meta: TargetMeta, art: ShopArt, lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(art.meta)
  b.seed = 0.37
  const near = lod === 0

  /** Part of a picture, as fractions of it. */
  const sub = (key: string, fx0 = 0, fy0 = 0, fx1 = 1, fy1 = 1): Rect => {
    const r = meta.items[key]
    return { x: r.x + r.w * fx0, y: r.y + r.h * fy0, w: r.w * (fx1 - fx0), h: r.h * (fy1 - fy0) }
  }
  const pic = (uv: Rect, extra: Look = {}): Look => ({ kind: KIND.art, uv, lit: 0.35, ...extra })
  /** A keyed picture: what was magenta is cut away. */
  const cut = (uv: Rect, extra: Look = {}) => pic(uv, { kind: KIND.sprite, ...extra })
  const flat = (colour: string, extra: Look = {}): Look => ({ colour, lit: 0.35, ...extra })

  /** A card covering those target pixels at depth z. */
  const card = (px0: number, py0: number, px1: number, py1: number, z: number, look: Look) => b.card(X(px0, z), X(px1, z), Y(py1, z), Y(py0, z), z, look)

  /**
   * A flat face from corner `o` along `u` and `v` (metres), covered by a surface picture that is `size` metres
   * across, mirrored from tile to tile so it has no seams.
   */
  const sheet = (o: V, u: V, v: V, key: string, size: number, colour: string, extra: Look = {}) => {
    const lu = Math.hypot(...u)
    const lv = Math.hypot(...v)
    // the grid is fixed to the world, so neighbouring faces continue each other
    const along = (p: V, d: V, l: number) => (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / l
    const cuts = (from: number, len: number) => {
      const out = [0]
      for (let k = Math.floor(from / size) + 1; k * size < from + len - 1e-6; k++) out.push(k * size - from)
      out.push(len)
      return out
    }
    const su = along(o, u, lu)
    const sv = along(o, v, lv)
    const us = cuts(su, lu)
    const vs = cuts(sv, lv)
    const at = (a: number, c: number): V => [0, 1, 2].map((i) => o[i] + (u[i] * a) / lu + (v[i] * c) / lv) as V
    const span = (start: number, a0: number, a1: number) => {
      const k = Math.floor((start + (a0 + a1) / 2) / size)
      const f = (a: number) => (start + a) / size - k
      return k % 2 ? [1 - f(a0), 1 - f(a1)] : [f(a0), f(a1)]
    }
    for (let i = 0; i + 1 < us.length; i++)
      for (let j = 0; j + 1 < vs.length; j++) {
        const [f0, f1] = span(su, us[i], us[i + 1])
        const [g0, g1] = span(sv, vs[j], vs[j + 1])
        b.quad(at(us[i], vs[j]), at(us[i + 1], vs[j]), at(us[i + 1], vs[j + 1]), at(us[i], vs[j + 1]), pic(sub(key, f0, 1 - g1, f1, 1 - g0), { colour, ...extra }))
      }
  }
  /** A wall facing the street, in metres. */
  const wall = (x0: number, x1: number, y0: number, y1: number, z: number, key: string, size: number, colour: string, extra: Look = {}) =>
    sheet([x0, y0, z], [x1 - x0, 0, 0], [0, y1 - y0, 0], key, size, colour, extra)
  /** A block's visible faces, all of one surface. */
  const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, key: string, size: number, colour: string, extra: Look = {}, faces = 'flrtb') => {
    if (faces.includes('f')) wall(x0, x1, y0, y1, z1, key, size, colour, extra)
    if (faces.includes('l')) sheet([x0, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], key, size, colour, extra)
    if (faces.includes('r')) sheet([x1, y0, z1], [0, 0, z0 - z1], [0, y1 - y0, 0], key, size, colour, extra)
    if (faces.includes('t')) sheet([x0, y1, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], key, size, colour, extra)
    if (faces.includes('b')) sheet([x0, y0, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], key, size, colour, extra)
  }

  /** A square bar from a to c: rafters, struts, ropes, wires, grilles. */
  const bar = (a: V, c: V, t: number, look: Look) => {
    if (!near) return
    const d = new T.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]).normalize()
    const s = new T.Vector3().crossVectors(d, Math.abs(d.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize().multiplyScalar(t / 2)
    const u = new T.Vector3().crossVectors(s, d).normalize().multiplyScalar(t / 2)
    const ring = (p: V): V[] => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [p[0] + s.x * i + u.x * j, p[1] + s.y * i + u.y * j, p[2] + s.z * i + u.z * j])
    const p = ring(a)
    const q = ring(c)
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      b.quad(p[i], p[j], q[j], q[i], look)
    }
  }
  /** A thin line hanging through target points [px, py, z], three faces round. */
  const wire = (points: [number, number, number][], t: number, colour = '#1b1a19') => {
    if (!near) return
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, c] = [points[i], points[i + 1]].map(([px, py, z]): V => [X(px, z), Y(py, z), z])
      const dx = c[0] - a[0]
      const dy = c[1] - a[1]
      const l = Math.hypot(dx, dy) || 1
      const [nx, ny] = [(-dy / l) * t * 0.5, (dx / l) * t * 0.5]
      const look = flat(colour)
      b.quad([a[0] - nx, a[1] - ny, a[2]], [c[0] - nx, c[1] - ny, c[2]], [c[0], c[1], c[2] + t * 0.6], [a[0], a[1], a[2] + t * 0.6], look)
      b.quad([a[0], a[1], a[2] + t * 0.6], [c[0], c[1], c[2] + t * 0.6], [c[0] + nx, c[1] + ny, c[2]], [a[0] + nx, a[1] + ny, a[2]], look)
    }
  }

  /**
   * A turned shape carrying a front view of itself: `profile` is [half width, height] as fractions of the
   * picture, from the bottom up, so the picture lands on the shape from the front and mirrors round the back.
   */
  const turned = (cx: number, y0: number, z: number, w: number, h: number, key: string, profile: [number, number][], segments: number, extra: Look = {}, squash = 1, shade?: (band: number) => string | undefined) => {
    // one level down it is its picture on a flat card
    if (!near) return b.card(cx - w / 2, cx + w / 2, y0, y0 + h, z, cut(meta.items[key], extra))
    const arc = Math.PI * 2
    const point = (ring: number, s: number): V => {
      const a = -arc / 2 + (s / segments) * arc
      return [cx + Math.sin(a) * profile[ring][0] * w, y0 + profile[ring][1] * h, z + Math.cos(a) * profile[ring][0] * w * squash]
    }
    const slope = (i: number) => {
      const dr = (profile[i + 1][0] - profile[i][0]) * w
      const dy = (profile[i + 1][1] - profile[i][1]) * h
      const l = Math.hypot(dr, dy) || 1
      return [dy / l, -dr / l]
    }
    const normal = (ring: number, band: number, s: number): V => {
      let [out, up] = slope(band)
      const other = ring === band ? band - 1 : band + 1
      if (other >= 0 && other < profile.length - 1) {
        const [o2, u2] = slope(other)
        ;[out, up] = [out + o2, up + u2]
      }
      // smooth all over, rounding into the end caps
      if (ring === 0) up -= 1
      if (ring === profile.length - 1) up += 1
      const a = -arc / 2 + (s / segments) * arc
      const n = new T.Vector3(Math.sin(a) * out, up, (Math.cos(a) * out) / squash).normalize()
      return [n.x, n.y, n.z]
    }
    const r = meta.items[key]
    const uv = (ring: number, s: number) => {
      const a = -arc / 2 + (s / segments) * arc
      return [r.x + r.w * (0.5 + Math.sin(a) * profile[ring][0] * 0.96), r.y + r.h * (1 - 0.004 - profile[ring][1] * 0.992)]
    }
    const look: Look = { kind: KIND.sprite, uv: r, lit: 0.35, ...extra }
    for (let band = 0; band + 1 < profile.length; band++)
      for (let s = 0; s < segments; s++) {
        const c = [[band, s], [band, s + 1], [band + 1, s + 1], [band + 1, s]]
        const at = c.map(([i, k]) => point(i, k))
        const n = c.map(([i, k]) => normal(i, band, k))
        const t = c.map(([i, k]) => uv(i, k))
        const local = c.map(() => [0.5, 0.5, 1, 1])
        const tone = shade?.(band)
        for (const f of [[0, 1, 2], [0, 2, 3]]) b.tri(f.map((i) => at[i]), f.map((i) => n[i]), f.map((i) => t[i]), f.map((i) => local[i]), tone ? { ...look, colour: tone } : look)
      }
    // shut both ends, so nothing is see-through from above or below
    for (const [ring, up] of [[0, -1], [profile.length - 1, 1]]) {
      const middle: V = [cx, y0 + profile[ring][1] * h, z]
      const n: V = [0, up, 0]
      const local = [0.5, 0.5, 1, 1]
      for (let s = 0; s < segments; s++) {
        const [i, k] = up > 0 ? [s, s + 1] : [s + 1, s]
        const band = ring ? ring - 1 : 0
        b.tri([middle, point(ring, i), point(ring, k)], [n, normal(ring, band, i), normal(ring, band, k)], [uv(ring, 0), uv(ring, i), uv(ring, k)], [local, local, local], look)
      }
    }
  }
  /** A plain cylinder standing on a turned shape: a jar's lid, a jug's cap. */
  const lid = (cx: number, y0: number, z: number, r: number, h: number, colour: string, segments: number) => {
    b.lathe(cx, y0, z, [[r, 0], [r, h * 0.75], [r * 0.86, h]], segments, flat(colour, { deep: 0.05 }), { soft: true })
  }

  // ---------------------------------------------------------------- the building

  const openL = X(392)
  const openR = X(1798)
  const openTop = Y(590)
  const top = 4.3
  const plaster = '#e1ddd7'

  // wall round the opening
  wall(X(228), openL, 0, Y(320), 0, 'plaster', 1.7, plaster)
  wall(openR, X(1940), 0, Y(320), 0, 'plaster', 1.7, '#e7e2d9')
  wall(openL, openR, openTop, Y(320), 0, 'plaster', 1.7, '#d8d5d0')
  wall(X(228), X(1940), Y(320), Y(170), 0, 'plaster', 1.7, '#d1cfcb')
  // brick storey above, with its ledge of two courses
  wall(X(235), X(1925), Y(170), top, 0, 'brick', 1.45, '#e8ddd7')
  block(X(212, 0.13), X(1928, 0.13), Y(165, 0.13), Y(112, 0.13), 0, 0.13, 'brick', 1.45, '#dcd5d0', {}, 'flrtb')
  block(X(228, 0.07), X(1925, 0.07), Y(112, 0.07), Y(88, 0.07), 0, 0.07, 'brick', 1.45, '#dad4d0', {}, 'ft')
  if (near) block(X(1800, 0.06), X(1925, 0.06), Y(88, 0.06), top, 0, 0.06, 'brick', 1.45, '#e1d7d3', {}, 'flr')

  // the plain shell behind
  const back = -5
  const shellL = X(0) - 0.3
  const shellR = X(2212) + 0.3
  b.box(shellL, shellR, 0, top, back, -0.9, flat('#8a857a'), ['back', 'left', 'right', 'top'])
  b.quad([shellL, top, -0.9], [shellL, top, 0], [X(228), top, 0], [X(228), top, -0.9], flat('#8a857a'))
  b.quad([X(228), top, -0.9], [X(228), top, 0], [shellR, top, 0], [shellR, top, -0.9], flat('#8a857a'))

  // the sides close the gap between the shell and the walls of the front
  b.quad([shellL, 0, -0.9], [shellL, 0, -0.25], [shellL, top, -0.25], [shellL, top, -0.9], flat('#8a857a'))
  b.quad([shellR, 0, 0], [shellR, 0, -0.9], [shellR, top, -0.9], [shellR, top, 0], flat('#8a857a'))

  // left: brick pier with its broken top, a set-back grey wall, the grille window and the lattice gate
  block(X(68, 0.12), X(232, 0.12), 0, Y(440, 0.12), -0.3, 0.12, 'brick', 1.45, '#d2d0ce', {}, 'flrt')
  if (near) {
    block(X(68, 0.12), X(132, 0.12), Y(440, 0.12), Y(424, 0.12), -0.3, 0.12, 'brick', 1.45, '#d7d1cd', {}, 'flrt')
    block(X(170, 0.1), X(228, 0.1), Y(440, 0.1), Y(430, 0.1), -0.3, 0.1, 'brick', 1.45, '#d7d1cd', {}, 'flrt')
  }
  wall(shellL, X(228), Y(660), top, -0.3, 'plaster', 1.7, '#d5d2cd')
  wall(shellL, X(68), 0, Y(660), -0.25, 'plaster', 1.7, '#b7b6b3', { deep: 1 })
  sheet([X(228), 0, -0.3], [0, 0, 0.3], [0, Y(320), 0], 'plaster', 1.7, '#d1cfcb')
  card(0, -10, 250, 165, -0.29, flat('#1d1a18'))
  if (near) {
    for (let px = 8; px <= 250; px += 30) wire([[px, -10, -0.26], [px, 165, -0.26]], 0.018, '#4a352a')
    for (const py of [30, 110, 165]) wire([[0, py, -0.25], [250, py, -0.25]], 0.022, '#4a352a')
    for (let px = -60; px < 70; px += 34) {
      wire([[px, 668, -0.22], [px + 66, 1360, -0.22]], 0.012, '#3a2c22')
      wire([[px + 66, 668, -0.215], [px, 1360, -0.215]], 0.012, '#3a2c22')
    }
    for (const px of [2, 40, 66]) wire([[px, 660, -0.2], [px, 1370, -0.2]], 0.024, '#43352a')
    wire([[0, 665, -0.19], [70, 665, -0.19]], 0.03, '#43352a')
    // the old water tank behind the wires
    turned(X(62, -0.22), Y(600, -0.22), -0.26, 0.34, 0.62, 'tied', [[0.3, 0], [0.34, 0.5], [0.2, 0.75]], 6, { colour: '#dddfe0' }, 0.3)
  }

  // right: the column standing forward under the balcony, and the stair doorway
  const colL = X(1938, 0.16)
  block(colL, shellR, Y(628, 0.16), top, 0, 0.16, 'plaster', 1.7, '#e1ded8', {}, 'flb')
  card(2150, -10, 2222, 225, 0.17, flat('#241d1a'))
  if (near) {
    for (const px of [2152, 2178, 2204]) wire([[px, -10, 0.19], [px, 222, 0.19]], 0.014, '#5a3d2e')
    for (const py of [50, 130, 222]) wire([[2148, py, 0.2], [2212, py, 0.2]], 0.016, '#5a3d2e')
  }
  wall(X(1940), X(2050), 0, Y(628), 0.02, 'plaster', 1.7, '#ebe5d8')
  wall(X(2045), shellR, Y(668), Y(628), 0, 'plaster', 1.7, '#d7d4cf')
  card(2050, 668, 2222, 1352, -0.3, pic(sub('plaster', 0.5, 0.5, 0.75, 1), { colour: '#6e6a64', deep: 0.9 }))
  sheet([X(2050), 0, -0.3], [0, 0, 0.32], [0, Y(668), 0], 'plaster', 1.7, '#c5c3be', { deep: 0.6 })
  // the stair's underside catching light
  b.quad([X(2082, -0.29), Y(960, -0.29), -0.29], [shellR, Y(830, -0.29), -0.29], [shellR, Y(690, -0.29), -0.29], [X(2082, -0.29), Y(880, -0.29), -0.29], flat('#b4ac9c'))
  block(X(2045, 0.05), X(2066, 0.05), 0, Y(645, 0.05), 0, 0.05, 'redwood', 0.9, '#bdb4af', {}, 'flr')
  wall(X(2050), shellR, 0, Y(1352), 0.06, 'plaster', 1.7, '#d1cfcb')
  if (near) wire([[2080, 1010, 0.07], [2080, 1042, 0.07]], 0.05, '#b9bcbc')
  // dado and posters
  wall(X(1822, 0.012), X(2048, 0.012), 0, Y(1280, 0.012), 0.012, 'plaster', 1.7, '#c9c8c5')
  const poster = (px0: number, py0: number, px1: number, py1: number, z: number, fx: number, fy: number) => card(px0, py0, px1, py1, z, pic(sub('plaster', fx, fy, fx + 0.22, fy + 0.3), { colour: '#f8fafb' }))
  poster(2056, 370, 2160, 515, 0.172, 0.08, 0.3)
  poster(236, 722, 300, 985, 0.012, 0.66, 0.42)
  if (near) poster(1822, 640, 1868, 700, 0.012, 0.1, 0.05)

  // the step the shop stands on, the doorway's sill and a loose brick
  block(openL - 0.04, openR + 0.06, 0, Y(1360, 0.12), -0.9, 0.12, 'plaster', 1.7, '#d2d0cb', {}, 'flrt')
  block(X(2050, 0.1), shellR, 0, Y(1352, 0.1), 0, 0.1, 'plaster', 1.7, '#d2d0cb', {}, 'flt')
  block(X(1868, 0.5), X(1955, 0.5), 0, 0.11, 0.38, 0.52, 'brick', 1.45, '#d9d0cb', {}, 'flrt')

  // ---------------------------------------------------------------- the signboard and the red frame

  const signZ = 0.09
  card(327, 421, 1872, 580, signZ, pic(sub('sign'), { colour: '#f6f3f2' }))
  b.box(X(327, signZ), X(1872, signZ), Y(580, signZ), Y(421, signZ), 0, signZ, flat('#7a2a22'), ['left', 'right', 'top', 'bottom'])
  block(X(366, 0.06), X(1812, 0.06), Y(616, 0.06), Y(580, 0.06), 0, 0.06, 'redwood', 0.8, '#dcc3bf', {}, 'flrb')
  for (const [a, c] of [[386, 416], [1776, 1806]]) block(X(a, 0.04), X(c, 0.04), Y(1378, 0.04), Y(590, 0.04), -0.08, 0.04, 'redwood', 0.8, '#dfc9c3', {}, 'flr')
  // centre post, standing through the counter
  b.box(X(1078, 0.02), X(1128, 0.02), Y(1345, 0.02), Y(590, 0.02), -0.09, 0.02, pic(sub('pillar'), { colour: '#efe7e4' }), ['front'])
  block(X(1078, 0.02), X(1128, 0.02), Y(1345, 0.02), Y(590, 0.02), -0.09, 0.02, 'redwood', 0.8, '#d0beb9', {}, 'lr')

  // ---------------------------------------------------------------- the room: flat layers

  const room = -0.85
  const inside: Look = { lit: 1, deep: 0.9 }
  const roomTop = openTop + 0.04
  const floor = Y(1360, 0.12)
  // shelves: left of the post and right of it, then the dark doorway
  b.card(openL - 0.14, X(1100, room), floor, roomTop, room, pic(sub('shelves', 0.07, 0.09, 0.66, 0.8), { ...inside, colour: '#efece8' }))
  b.card(X(1100, room), X(1392, room), floor, roomTop, room, pic(sub('shelves', 0.58, 0.09, 0.9, 0.8), { ...inside, colour: '#ece9e6' }))
  b.card(X(1392, room), openR + 0.14, floor, roomTop, room, flat('#0d0c0b', inside))
  if (near) {
    card(1388, 600, 1400, 1100, room + 0.02, flat('#4a3626', inside))
    card(1630, 850, 1752, 1070, room + 0.1, pic(sub('shelves', 0.01, 0.2, 0.14, 0.75), { ...inside, colour: '#c3c1bf' }))
    card(1662, 690, 1750, 850, room + 0.16, cut(sub('bag1'), { ...inside, colour: '#bcb9b7' }))
  }
  // sides and ceiling
  b.quad([openL, floor, -0.08], [openL, floor, room], [openL, roomTop, room], [openL, roomTop, -0.08], flat('#4a4136', inside))
  b.quad([openR, floor, room], [openR, floor, -0.08], [openR, roomTop, -0.08], [openR, roomTop, room], flat('#4a4136', inside))
  b.quad([openL, roomTop, room], [openR, roomTop, room], [openR, roomTop, -0.02], [openL, roomTop, -0.02], flat('#2c2620', inside))

  // ---------------------------------------------------------------- the counter

  const cz = -0.2
  const legs = Y(1337, cz)
  card(436, 1078, 1078, 1337, cz, pic(sub('case'), { colour: '#f1efec' }))
  card(1122, 1078, 1570, 1337, cz, pic(sub('planks')))
  card(1570, 1078, 1754, 1330, cz - 0.015, pic(sub('door'), { colour: '#f0ece9' }))
  card(1078, 1078, 1122, 1337, cz - 0.005, flat('#2a1d14'))
  b.card(X(440, cz), X(1750, cz), floor, legs, -0.5, flat('#141210', inside))
  if (near) for (const px of [450, 800, 1190, 1550, 1735]) card(px, 1335, px + 18, 1368, cz - 0.02, pic(sub('planks', 0.1, 0.6, 0.14, 0.9)))
  const counterTop = Y(1078, cz)
  block(X(432, cz), X(1548, cz), counterTop - 0.035, counterTop, -0.5, cz + 0.02, 'redwood', 0.8, '#c3bbb6', { deep: 0.1 }, 'flrtb')
  block(X(1548, cz), X(1766, cz), counterTop - 0.03, counterTop - 0.006, -0.5, cz + 0.005, 'redwood', 0.8, '#beb7b2', { deep: 0.1 }, 'frtb')

  // ---------------------------------------------------------------- on the counter

  const jarProfile: [number, number][] = [[0.42, 0], [0.5, 0.06], [0.5, 0.64], [0.36, 0.85], [0.36, 0.88]]
  const red = '#b0201a'
  const yellow = '#d8ae18'
  const white = '#d8d6cc'
  const blue = '#1f4f9e'
  /** centre px, foot py, width, height, picture, depth, lid */
  const jars: [number, number, number, number, number, number, string][] = [
    [483, 1079, 68, 112, 0, -0.3, red], [550, 1079, 66, 110, 4, -0.33, red], [616, 1079, 64, 112, 3, -0.28, red], [669, 1079, 44, 92, 1, -0.31, yellow], [714, 1079, 45, 92, 5, -0.27, white],
    [1060, 1052, 36, 66, 5, -0.42, yellow], [1060, 1079, 36, 90, 1, -0.26, red], [1133, 1079, 30, 84, 5, -0.3, white], [1165, 1079, 46, 82, 3, -0.27, red], [1214, 1079, 46, 86, 0, -0.31, red],
    [1261, 1079, 46, 90, 5, -0.26, blue], [1307, 1079, 44, 80, 2, -0.3, white], [1354, 1079, 46, 76, 4, -0.27, red], [1400, 1079, 46, 88, 3, -0.3, red],
    [1246, 1066, 42, 84, 1, -0.45, blue], [1292, 1066, 42, 84, 2, -0.46, yellow], [1344, 1066, 44, 90, 0, -0.45, '#c07a8c'], [1160, 998, 43, 68, 4, -0.45, red],
  ]
  // the empty shoulder of a clear jar shows the dark behind it
  const glass = (band: number) => (band >= 2 ? '#77726a' : undefined)
  jars.forEach(([px, py, w, h, pick, z, cover], i) => {
    const s = (TARGET_VIEW.distance - z) / TARGET_VIEW.distance / PPM
    const y0 = py > 1060 && z > -0.4 ? counterTop : Y(py, z)
    const back = i > 13
    if (!near) return card(px - w / 2, py - h, px + w / 2, py, z, cut(sub(`jar${pick}`)))
    turned(X(px, z), y0, z, w * s, h * s, `jar${pick}`, back ? [[0.45, 0], [0.5, 0.64], [0.36, 0.88]] : jarProfile, back ? 6 : 8, { deep: 0.12, colour: '#dcd6cc' }, 1, back ? undefined : glass)
    lid(X(px, z), y0 + h * s * 0.875, z, w * s * 0.385, h * s * 0.125, cover, back ? 6 : 8)
  })
  // the raised jar stands on a tin
  if (near) block(X(1138, -0.46), X(1184, -0.46), counterTop, Y(998, -0.45), -0.5, -0.42, 'redwood', 0.8, '#b7b0ac', { deep: 0.3 }, 'flr')
  card(748, 962, 900, 1079, -0.34, cut(sub('scale'), { deep: 0.1 }))
  const rackZ = -0.27
  card(912, 903, 1043, 1079, rackZ, cut(sub('rack')))
  if (near) b.box(X(914, rackZ), X(1040, rackZ), counterTop, Y(945, rackZ), rackZ - 0.14, rackZ - 0.005, flat('#8a4a2a'), ['left', 'right'])
  card(1420, 1022, 1494, 1080, -0.25, cut(sub('puffed')))

  // ---------------------------------------------------------------- hanging

  // 0 chanachur, 1 peas, 2 rings, 3 chips, 4 mixture, 5 spicy, 6 nuts, 7 biscuit, 8 peanuts
  const PACKETS = [5, 5, 5, 5, 5, 5, 5, 9, 5]
  const strip = (px: number, py0: number, py1: number, w: number, kind: number, z: number, lean: number, colour = '#ffffff') => {
    const width = X(px + w / 2, z) - X(px - w / 2, z)
    const h = Y(py0, z) - Y(py1, z)
    const r = meta.items[`strip${kind}`]
    // whole packets, at the art's shape
    const each = (width * r.h) / r.w / PACKETS[kind]
    const n = Math.max(1, Math.round(h / each))
    const x = X(px, z)
    const dx = lean * h
    let left = n
    let y = Y(py0, z)
    while (left > 0) {
      const take = Math.min(left, PACKETS[kind])
      const drop = (h / n) * take
      const f = 1 - left / n
      const g = f + take / n
      b.quad([x + dx * g - width / 2, y - drop, z], [x + dx * g + width / 2, y - drop, z], [x + dx * f + width / 2, y, z], [x + dx * f - width / 2, y, z], { kind: KIND.sprite, uv: sub(`strip${kind}`, 0, 0, 1, take / PACKETS[kind]), colour, lit: 0.8, deep: 0.05 })
      y -= drop
      left -= take
    }
    if (near) wire([[px, py0 - 26, z - 0.004], [px, py0 + 4, z - 0.004]], 0.008, '#8a7458')
  }
  const inner: [number, number, number, number, number][] = [
    [515, 618, 762, 3, 0], [550, 620, 766, 3, 1], [583, 622, 842, 0, 2], [616, 620, 776, 8, 0], [651, 624, 830, 8, 1], [688, 632, 742, 1, 2], [727, 634, 790, 6, 0], [762, 634, 726, 2, 1],
    [797, 636, 728, 5, 2], [831, 634, 816, 5, 0], [869, 632, 778, 1, 1], [909, 632, 832, 6, 2], [968, 624, 776, 4, 0], [1010, 620, 778, 4, 1], [1049, 620, 718, 4, 2],
    [1163, 620, 768, 1, 1], [1198, 620, 766, 6, 2], [1232, 624, 796, 4, 0], [1256, 626, 730, 2, 1], [1283, 628, 762, 2, 2], [1316, 630, 776, 0, 0], [1350, 630, 748, 3, 1],
    [1389, 634, 772, 1, 2], [1424, 634, 772, 1, 0], [1461, 632, 808, 6, 1], [1498, 630, 756, 8, 2], [1537, 628, 836, 8, 0], [1575, 624, 792, 0, 1], [1620, 620, 790, 4, 2], [1666, 618, 732, 4, 0],
  ]
  const DEPTHS = [-0.02, -0.09, -0.15]
  inner.forEach(([px, py0, py1, kind, d], i) => strip(px, py0, py1, 40, kind, DEPTHS[d], Math.sin(i * 7.3) * 0.02, px === 1537 ? '#ff9ad0' : '#ffffff'))
  strip(1612, 790, 896, 32, 7, -0.05, 0, '#ecf6e9')
  strip(1190, 620, 740, 30, 7, -0.2, 0, '#eff6ec')
  strip(1303, 700, 820, 30, 7, -0.22, 0, '#dfdcd9')
  // outside the frame
  const outer: [number, number, number, number, number, string?][] = [
    [303, 700, 895, 0, 0.07], [342, 698, 978, 8, 0.1], [391, 712, 1036, 1, 0.13], [440, 714, 964, 0, 0.09], [473, 716, 892, 4, 0.06, '#ffd7ca'],
    [1728, 722, 1028, 1, 0.1], [1768, 718, 938, 1, 0.07], [1827, 710, 990, 2, 0.13], [1880, 694, 1042, 8, 0.15], [1917, 704, 978, 7, 0.09],
  ]
  for (const [px, py0, py1, kind, z, colour] of outer) strip(px, py0, py1, px === 1917 ? 44 : 50, kind, z, Math.sin(px) * 0.03, colour)
  for (const [a, c, py, z] of [[306, 476, 682, 0.08], [1722, 1900, 690, 0.1]]) {
    wire([[a, py + 16, z - 0.012], [c, py, z - 0.012]], 0.01, '#3c3028')
    wire([[a, py + 16, z - 0.012], [a + 4, py - 30, 0.02]], 0.008, '#3c3028')
    wire([[c, py, z - 0.012], [c - 4, py - 34, 0.02]], 0.008, '#3c3028')
  }
  // bags of sweets at the post, clear bags at the left
  const bag = (px0: number, py0: number, px1: number, py1: number, z: number, key: string, roll: number, colour = '#ffffff') => {
    const [cx, cy] = [X((px0 + px1) / 2, z), Y((py0 + py1) / 2, z)]
    const [hw, hh] = [(X(px1, z) - X(px0, z)) / 2, (Y(py0, z) - Y(py1, z)) / 2]
    const at = (i: number, j: number): V => [cx + i * hw * Math.cos(roll) - j * hh * Math.sin(roll), cy + i * hw * Math.sin(roll) + j * hh * Math.cos(roll), z]
    b.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), { kind: KIND.sprite, uv: sub(key), colour, lit: 0.8 })
  }
  bag(1030, 706, 1120, 876, 0.08, 'bag0', 0.42)
  bag(1086, 700, 1168, 822, 0.1, 'bag1', -0.36)
  bag(462, 772, 556, 926, 0.03, 'bag0', -0.55, '#f6efe7')
  bag(490, 850, 578, 958, -0.02, 'bag1', -0.75, '#efe7db')
  wire([[478, 690, 0.068], [500, 790, 0.03]], 0.008, '#9a8a70')
  wire([[484, 690, 0.068], [530, 864, -0.02]], 0.008, '#9a8a70')
  wire([[1108, 668, 0.06], [1076, 712, 0.085]], 0.008, '#9a8a70')
  wire([[1108, 668, 0.06], [1130, 706, 0.105]], 0.008, '#9a8a70')

  // ---------------------------------------------------------------- front goods

  const front: Look = { lit: 0.8 }
  /** A box carrying its painted unwrap, `name`_front and so on. */
  const boxed = (name: string, x0: number, x1: number, y0: number, y1: number, z: number, d: number, faces: ('front' | 'left' | 'right' | 'top' | 'back')[] = ['front', 'left', 'right', 'top', 'back']) => {
    for (const face of faces) b.box(x0, x1, y0, y1, z - d, z, pic(sub(`${name}_${face}`), front), [face])
  }
  /** The shrink-wrapped bottles: a box with its top edges cut off at the bottles' shoulders. */
  /**
   * The shrink-wrapped water pack: top edges and corners bevelled all round. Each vertex takes the normal of the flat
   * side it borders, so the sides stay flat and the bevels shade softly between them.
   */
  const waterPack = (x0: number, x1: number, y0: number, y1: number, z: number, d: number) => {
    const c = 0.035
    const ys = y1 - c
    const zb = z - d
    const cutAt = c / (y1 - y0)
    const SIDES = ['front', 'right', 'back', 'left'] as const
    const NORMAL: Record<(typeof SIDES)[number], V> = { front: [0, 0, 1], right: [1, 0, 0], back: [0, 0, -1], left: [-1, 0, 0] }
    // eight points round, anticlockwise from above: two to a side, starting at the front
    const ring = (y: number, inset: number, k: number): V[] => {
      const [a, e, f, g] = [x0 + inset, x1 - inset, z - inset, zb + inset]
      return [[a + k, y, f], [e - k, y, f], [e, y, f - k], [e, y, g + k], [e - k, y, g], [a + k, y, g], [a, y, g + k], [a, y, f - k]]
    }
    const foot = ring(y0, 0, c)
    const shoulder = ring(ys, 0, c)
    const crown = ring(y1, c, c * 0.41)
    const up: V = [0, 1, 0]
    const down: V = [0, -1, 0]
    const tri = (at: V[], n: V[], uvs: number[][], look: Look) => b.tri(at, n, uvs, at.map(() => [0.5, 0.5, 1, 1]), look)
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8
      // odd steps are the corner bevels, textured with the edge of the front or back picture
      const s = Math.floor(i / 2)
      const corner = i % 2 === 1
      const na = NORMAL[SIDES[s]]
      const nb = NORMAL[SIDES[corner ? (s + 1) % 4 : s]]
      const face = corner ? (s < 2 ? (s === 0 ? 'front' : 'back') : s === 2 ? 'back' : 'front') : SIDES[s]
      const span = face === 'left' || face === 'right' ? d : x1 - x0
      // how far along its picture a point is, left to right as that side is seen
      const u = (p: V) => Math.min(1, Math.max(0, (face === 'front' ? p[0] - x0 : face === 'back' ? x1 - p[0] : face === 'right' ? z - p[2] : p[2] - zb) / span))
      const uv = (r: Rect, p: V, v: number) => [r.x + r.w * u(p), r.y + r.h * v]
      const wall = pic(sub(`waterpack_${face}`, 0, cutAt, 1, 1), front)
      const slope = pic(sub(`waterpack_${face}`, 0, 0, 1, cutAt), front)
      for (const [look, lo, hi, nlo, nhi] of [
        [wall, foot, shoulder, [na, nb], [na, nb]],
        [slope, shoulder, crown, [na, nb], [up, up]],
      ] as [Look, V[], V[], V[], V[]][]) {
        const r = look.uv!
        const at = [lo[i], lo[j], hi[j], hi[i]]
        const n = [nlo[0], nlo[1], nhi[1], nhi[0]]
        const uvs = [uv(r, lo[i], 1), uv(r, lo[j], 1), uv(r, hi[j], 0), uv(r, hi[i], 0)]
        for (const f of [[0, 1, 2], [0, 2, 3]]) tri(f.map((k) => at[k]), f.map((k) => n[k]), f.map((k) => uvs[k]), look)
      }
    }
    const lid = sub('waterpack_top')
    const onTop = (p: V) => [lid.x + lid.w * ((p[0] - x0) / (x1 - x0)), lid.y + lid.h * ((p[2] - zb) / d)]
    const under = sub('waterpack_top')
    for (let i = 1; i < 7; i++) {
      const t = [crown[0], crown[i], crown[i + 1]]
      tri(t, [up, up, up], t.map(onTop), pic(lid, front))
      const u = [foot[0], foot[i + 1], foot[i]]
      tri(u, [down, down, down], u.map(onTop), pic(under, front))
    }
  }
  // cartons with the tied sack on top
  const lower = Y(1380, 0.55)
  boxed('carton', X(213, 0.55), X(332, 0.55), 0, lower, 0.55, 0.34)
  boxed('carton', X(233, 0.54), X(332, 0.54), lower, Y(1295, 0.54), 0.54, 0.3)
  const round = (name: string): RoundArt => ({ side: sub(`${name}_side`), top: sub(`${name}_top`) })
  tiedSack(b, { x: X(298, 0.45), y: Y(1295, 0.54), z: 0.42, w: X(345) - X(262), h: Y(1210) - Y(1300), art: round('sack-tied'), lod, look: front, seed: 3 })
  // freezer on two bricks
  const fz = 0.7
  const [fx0, fx1, fy0, fy1] = [X(335, fz), X(694, fz), Y(1484, fz), Y(1178, fz)]
  for (const face of ['front', 'left', 'right', 'top', 'back'] as const) b.box(fx0, fx1, fy0, fy1, fz - 0.56, fz, pic(sub(`freezer_${face}`), front), [face])
  if (near) b.box(X(455, fz), X(575, fz), fy1 - 0.02, fy1 + 0.008, fz + 0.012, fz + 0.035, flat('#d8d3c2', front), ['front', 'top', 'bottom', 'left', 'right'])
  for (const px of [352, 632]) block(X(px, fz), X(px + 72, fz), 0, fy0, fz - 0.2, fz - 0.02, 'brick', 1.45, '#d2cbc6', {}, 'flr')
  // two crates of bottles with the water pack on them
  const crz = 0.74
  const [cx0, cx1, cyt] = [X(712, crz), X(852, crz), Y(1256, crz)]
  boxed('crate-cola', cx0, cx1, 0, cyt / 2, crz, 0.3, ['front', 'left', 'right', 'back'])
  boxed('crate-green', cx0, cx1, cyt / 2, cyt, crz, 0.3)
  waterPack(X(722, 0.71), X(846, 0.71), cyt, Y(1176, 0.71), 0.71, 0.24)
  // open sacks, behind the jugs
  const sack = (px0: number, px1: number, py0: number, z: number, name: string, seed: number) => {
    const foot = Y(1360, 0.12)
    openSack(b, { x: X((px0 + px1) / 2, z), y: foot, z, w: X(px1, z) - X(px0, z), h: Y(py0, z) - foot, art: round(name), lod, look: front, seed })
  }
  sack(842, 960, 1198, 0.0, 'sack-rice', 1)
  sack(952, 1078, 1208, 0.02, 'sack-lentil', 2)
  // twenty-litre jugs, each turned a little differently
  const water = (px: number, z: number, h: number, yaw: number) => jug(b, { x: X(px, z), y: z > 0.6 ? 0 : 0.03, z, w: X(px + 98, z) - X(px, z), h, yaw, art: round('jug'), lod, look: front })
  water(924, 0.52, 0.46, 0.1)
  water(1022, 0.5, 0.46, -0.5)
  water(1105, 0.5, 0.465, 0.9)
  water(886, 0.8, 0.47, -0.15)
  water(984, 0.82, 0.47, 0.35)
  water(1086, 0.81, 0.475, -0.3)
  // the gas cylinder at the right end, before the counter
  gasCylinder(b, { x: X(1600, 0.45), y: 0, z: 0.45, w: 0.31, h: 0.6, art: round('gas'), lod, look: front })

  // ---------------------------------------------------------------- tin awning

  const wallY = 3.15
  const lipY = 3.03
  const out = 1.14
  const ax0 = -2.31
  const ax1 = 2.22
  const wave = 0.1
  const perWave = near ? 4 : 0
  const steps = near ? Math.round((ax1 - ax0) / wave) * perWave : 1
  const slopeN = new T.Vector3(0, out, wallY - lipY).normalize()
  const tinW = 1.9
  const tint = ['#d2d3d3', '#d0d1d1', '#d5d3d0', '#dbc9bf', '#d1d3d3', '#d3d3d3']
  for (let i = 0; i < steps; i++) {
    const corner = (k: number) => {
      const x = ax0 + ((ax1 - ax0) * k) / steps
      const a = (k / (perWave || 1)) * Math.PI * 2
      const lift = near ? Math.sin(a) * 0.014 : 0
      const lean = near ? -Math.cos(a) * 0.014 * ((Math.PI * 2) / wave) : 0
      const n = new T.Vector3(lean, slopeN.y, slopeN.z).normalize()
      return { x, lift, n: [n.x, n.y, n.z] as V, under: [-n.x, -n.y, -n.z] as V }
    }
    const p = corner(i)
    const q = corner(i + 1)
    const mid = (p.x + q.x) / 2
    const colour = tint[Math.min(5, Math.floor(((mid - ax0) / (ax1 - ax0)) * 6))]
    const u = (x: number) => {
      const t = (x - ax0) / tinW
      const k = Math.floor((mid - ax0) / tinW)
      return k % 2 ? 1 - (t - k) : t - k
    }
    const r = meta.items.tin
    const uv = (x: number, v: number) => [r.x + r.w * (near ? u(x) : v), r.y + r.h * v * 0.66]
    const pos: V[] = [[p.x, lipY + p.lift, out], [q.x, lipY + q.lift, out], [q.x, wallY + q.lift, 0], [p.x, wallY + p.lift, 0]]
    const uvs = [uv(p.x, 1), uv(q.x, 1), uv(q.x, 0), uv(p.x, 0)]
    const local = [0, 1, 2, 3].map(() => [0.5, 0.5, 1, 1])
    const nTop = [p.n, q.n, q.n, p.n]
    const nUnder = [p.under, q.under, q.under, p.under]
    for (const f of [[0, 1, 2], [0, 2, 3]]) {
      b.tri(f.map((j) => pos[j]), f.map((j) => nTop[j]), f.map((j) => uvs[j]), f.map((j) => local[j]), pic(r, { colour }))
      const g = [f[0], f[2], f[1]]
      b.tri(g.map((j) => pos[j]), g.map((j) => nUnder[j]), g.map((j) => uvs[j]), g.map((j) => local[j]), pic(r, { colour, lit: 1 }))
    }
  }
  const under = (z: number, drop = 0.03) => wallY + ((lipY - wallY) * z) / out - drop
  const timber: Look = pic(sub('planks', 0.05, 0.55, 0.95, 0.7), { colour: '#e1dad4' })
  b.box(ax0 + 0.14, ax1 - 0.1, under(out - 0.16) - 0.06, under(out - 0.16), out - 0.19, out - 0.13, timber, ['front', 'bottom', 'left', 'right', 'back'])
  b.box(ax0 + 0.22, ax1 - 0.2, under(0.02) - 0.06, under(0.02), 0, 0.05, timber, ['front', 'bottom', 'left', 'right'])
  for (const x of [-1.87, -0.95, -0.01, 0.93, 1.83]) bar([x, under(0, 0.07), 0], [x, under(out - 0.1, 0.06), out - 0.1], 0.065, timber)
  if (near) for (const x of [-1.87, 1.83]) bar([x, Y(418), 0.01], [x, under(0.72, 0.09), 0.72], 0.04, timber)
  // ropes tied round the rafters, hanging before the sign
  for (const [px, x] of [[670, -0.95], [1545, 0.93]]) {
    const z = 0.82
    const py = CY - (under(z, 0.1) - TARGET_VIEW.height) * PPM * (TARGET_VIEW.distance / (TARGET_VIEW.distance - z))
    wire([[px, py, z], [px + 4, 372, z], [px, 430, z]], 0.022, '#a89674')
    wire([[px, 430, z], [px - 9, 462, z]], 0.014, '#a89674')
    wire([[px, 430, z], [px + 7, 458, z]], 0.014, '#a89674')
    if (near) bar([x - 0.05, under(z, 0.1), z], [x + 0.05, under(z, 0.1), z], 0.09, flat('#9a8868'))
  }

  // ---------------------------------------------------------------- lamps, wires

  const bulb = TARGET_LAMPS[0]
  if (near) b.lathe(bulb.x, bulb.y - 0.06, bulb.z, [[0.012, 0], [0.036, 0.025], [0.036, 0.065], [0.02, 0.09]], 6, { kind: KIND.lamp, colour: bulb.colour })
  if (near) b.box(bulb.x - 0.028, bulb.x + 0.028, bulb.y + 0.03, bulb.y + 0.1, bulb.z - 0.028, bulb.z + 0.028, flat('#d8d4cc'), ['front', 'left', 'right', 'bottom'])
  bar([bulb.x, bulb.y + 0.09, bulb.z], [bulb.x, under(bulb.z, 0.02), bulb.z], 0.01, flat('#222222'))
  if (near) {
    const tube = TARGET_LAMPS[1]
    b.box(tube.x - 0.45, tube.x + 0.45, tube.y, tube.y + 0.03, tube.z - 0.015, tube.z + 0.015, { kind: KIND.lamp, colour: tube.colour }, ['front', 'bottom'])
    // the cord strung under the awning
    wire([[380, 345, 0.3], [700, 372, 0.35], [980, 350, 0.45], [1105, 318, 0.5], [1300, 372, 0.35], [1620, 368, 0.35], [1790, 320, 0.3]], 0.007, '#6a5640')
    // bundles at the upper left
    for (const [dy, t] of [[0, 0.014], [12, 0.01], [-14, 0.011], [26, 0.008]]) wire([[-10, 300 + dy * 1.4, -0.29], [90, 292 + dy, 0.12], [175, 282 + dy * 0.5, 0.14], [215, 300, 0.15]], t)
    for (const [r, ox] of [[44, 0], [36, 8], [52, -6]]) {
      const ring: [number, number, number][] = []
      for (let k = 0; k <= 9; k++) ring.push([232 + ox + Math.sin((k / 9) * 6.283) * r * 0.75, 365 + Math.cos((k / 9) * 6.283) * r, 0.14 + ox * 0.001])
      wire(ring, 0.01)
    }
    bar([X(196, 0.16), Y(292, 0.16), 0.16], [X(228, 0.16), Y(330, 0.16), 0.16], 0.07, flat('#c8c6c0'))
    wire([[258, 320, 0.1], [290, 420, 0.04], [240, 410, 0.08], [215, 380, 0.14]], 0.009)
    wire([[0, 420, -0.2], [100, 470, -0.2], [150, 600, -0.2]], 0.008)
    // bundle and loops at the upper right
    for (const [dy, t] of [[0, 0.015], [13, 0.011], [-12, 0.012], [25, 0.009], [36, 0.008]]) wire([[1945, 268 + dy * 0.4, 0.14], [2040, 296 + dy, 0.24], [2130, 312 + dy * 1.3, 0.24], [2225, 318 + dy * 1.6, 0.165]], t)
    wire([[1945, 270, 0.14], [1975, 300, 0.1], [1985, 380, 0.08], [1955, 450, 0.06], [1915, 500, 0.04]], 0.012)
    wire([[1890, 300, 0.1], [1888, 420, 0.05], [1920, 520, 0.05], [1925, 590, 0.03]], 0.011)
    wire([[1400, 164, 1.25], [1800, 100, 0.8], [2225, 24, 0.165]], 0.008)
    wire([[290, 0, 0.2], [280, 90, 0.2], [262, 170, 0.15]], 0.007, '#c8c4b8')
  }

  return b.build()
}
