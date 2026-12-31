// One hand-laid shop copying Docs/Features/shopfronts/art/target/target.jpeg. Positions are read off the picture:
// `px, py` are its pixels at 2212 x 1659 and `z` the depth, so what is built lands on the picture when seen
// from TARGET_VIEW. The pieces come from the kit (./kit); what only this shop has stays here.
import { assetUrl } from '../assets'
import * as T from 'three'
import type { ShopArt } from './assets'
import { Builder } from './build.ts'
import type { Lamp } from './layout'
import { KIND } from './kinds.ts'
import { backWall, INSIDE, roomSides } from './kit/back.ts'
import { counterTop as boards, shopJar } from './kit/counter.ts'
import { createKit, type Look, type TargetMeta, type V } from './kit/ctx.ts'
import { boxed, flourSack, lpg, riceOrLentil, waterJug, waterPack } from './kit/front.ts'
import { icebox } from './kit/coolers.ts'
import { strip } from './kit/hanging.ts'
import { awningTimber, bulbFitting, frame, frontWall, signboard, tinAwning, tubeFitting, underSlope } from './kit/shell.ts'
import type { ShopSurfaces } from './shared'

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

/** The target shop's atlas, in the shape the shared shop material takes. */
export async function loadTargetArt(anisotropy: number, base = '/shops/target', sponsored = true): Promise<{ art: ShopArt; meta: TargetMeta; sponsors: HTMLImageElement | null }> {
  // each file by its own address, so the single-file build's embedded copy is found
  const at = (name: string) => assetUrl(`.${base}/${name}`)
  const res = await fetch(at('shops.json'), { cache: 'no-cache' })
  if (!res.ok) throw new Error(`target shop art is not packed (npm run shops:pack): ${res.status}`)
  const meta = (await res.json()) as TargetMeta
  const atlas = await new T.TextureLoader().loadAsync(at('atlas.webp'))
  atlas.flipY = false
  atlas.colorSpace = T.SRGBColorSpace
  atlas.anisotropy = anisotropy
  const sponsors = sponsored ? await new T.ImageLoader().loadAsync(at('sponsors.webp')) : null
  const detail = await new T.TextureLoader().loadAsync(at('detail.webp'))
  detail.flipY = false
  detail.anisotropy = anisotropy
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
    detail,
    missing: false,
    dispose() {
      atlas.dispose()
      detail.dispose()
      ids.dispose()
      flags.dispose()
    },
  }
  return { art, meta, sponsors }
}

export function buildTarget(meta: TargetMeta, art: ShopArt, shared: ShopSurfaces, lod: 0 | 1): T.BufferGeometry {
  const b = new Builder(art.meta)
  b.seed = 0.37
  const near = lod === 0
  const kit = createKit(b, meta, shared, lod)
  const { sub, pic, cut, flat, surf, sheet, wall, block } = kit

  /** A card covering those target pixels at depth z. */
  const card = (px0: number, py0: number, px1: number, py1: number, z: number, look: Look) => b.card(X(px0, z), X(px1, z), Y(py1, z), Y(py0, z), z, look)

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
  // ---------------------------------------------------------------- the building

  const openL = X(392)
  const openR = X(1798)
  const openTop = Y(590)
  const top = 4.3
  const plaster = '#e1ddd7'

  // wall round the opening
  frontWall(kit, {
    x0: X(228), x1: X(1940), openL, openR, openTop, mid: Y(320), top: Y(170),
    left: { surface: 'plaster', colour: plaster },
    right: { surface: 'plaster', colour: '#e7e2d9' },
    over: { surface: 'plaster', colour: '#d8d5d0' },
    band: { surface: 'plaster', colour: '#d1cfcb' },
  })
  // brick storey above, with its ledge of two courses
  wall(X(235), X(1925), Y(170), top, 0, 'brick', '#e8ddd7')
  block(X(212, 0.13), X(1928, 0.13), Y(165, 0.13), Y(112, 0.13), 0, 0.13, 'brick', '#dcd5d0', {}, 'flrtb')
  block(X(228, 0.07), X(1925, 0.07), Y(112, 0.07), Y(88, 0.07), 0, 0.07, 'brick', '#dad4d0', {}, 'ft')
  if (near) block(X(1800, 0.06), X(1925, 0.06), Y(88, 0.06), top, 0, 0.06, 'brick', '#e1d7d3', {}, 'flr')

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
  block(X(68, 0.12), X(232, 0.12), 0, Y(440, 0.12), -0.3, 0.12, 'brick', '#d2d0ce', {}, 'flrt')
  if (near) {
    block(X(68, 0.12), X(132, 0.12), Y(440, 0.12), Y(424, 0.12), -0.3, 0.12, 'brick', '#d7d1cd', {}, 'flrt')
    block(X(170, 0.1), X(228, 0.1), Y(440, 0.1), Y(430, 0.1), -0.3, 0.1, 'brick', '#d7d1cd', {}, 'flrt')
  }
  wall(shellL, X(228), Y(660), top, -0.3, 'plaster', '#d5d2cd')
  wall(shellL, X(68), 0, Y(660), -0.25, 'plaster', '#b7b6b3', { deep: 1 })
  sheet([X(228), 0, -0.3], [0, 0, 0.3], [0, Y(320), 0], 'plaster', '#d1cfcb')
  card(0, -10, 250, 165, -0.29, flat('#1d1a18'))
  if (near) {
    // the old water tank
    turned(X(62, -0.22), Y(600, -0.22), -0.26, 0.34, 0.62, 'tied', [[0.3, 0], [0.34, 0.5], [0.2, 0.75]], 6, { colour: '#dddfe0' }, 0.3)
  }

  // right: the column standing forward under the balcony, and the stair doorway
  const colL = X(1938, 0.16)
  block(colL, shellR, Y(628, 0.16), top, 0, 0.16, 'plaster', '#e1ded8', {}, 'flb')
  card(2150, -10, 2222, 225, 0.17, flat('#241d1a'))
  wall(X(1940), X(2050), 0, Y(628), 0.02, 'plaster', '#ebe5d8')
  wall(X(2045), shellR, Y(668), Y(628), 0, 'plaster', '#d7d4cf')
  card(2050, 668, 2222, 1352, -0.3, surf('plaster', '#6e6a64', 0.8, 0.7, 0.45, 1.85, { deep: 0.9 }))
  sheet([X(2050), 0, -0.3], [0, 0, 0.32], [0, Y(668), 0], 'plaster', '#c5c3be', { deep: 0.6 })
  // the stair's underside catching light
  b.quad([X(2082, -0.29), Y(960, -0.29), -0.29], [shellR, Y(830, -0.29), -0.29], [shellR, Y(690, -0.29), -0.29], [X(2082, -0.29), Y(880, -0.29), -0.29], flat('#b4ac9c'))
  block(X(2045, 0.05), X(2066, 0.05), 0, Y(645, 0.05), 0, 0.05, 'redwood', '#bdb4af', {}, 'flr')
  wall(X(2050), shellR, 0, Y(1352), 0.06, 'plaster', '#d1cfcb')
  if (near) wire([[2080, 1010, 0.07], [2080, 1042, 0.07]], 0.05, '#b9bcbc')
  // dado and posters
  wall(X(1822, 0.012), X(2048, 0.012), 0, Y(1280, 0.012), 0.012, 'plaster', '#c9c8c5')
  const poster = (px0: number, py0: number, px1: number, py1: number, z: number, fx: number, fy: number) => card(px0, py0, px1, py1, z, surf('plaster', '#f8fafb', fx * 1.7, fy * 1.7, X(px1, z) - X(px0, z), Y(py0, z) - Y(py1, z)))
  poster(2056, 370, 2160, 515, 0.172, 0.08, 0.3)
  poster(236, 722, 300, 985, 0.012, 0.66, 0.42)
  if (near) poster(1822, 640, 1868, 700, 0.012, 0.1, 0.05)

  // the step the shop stands on, the doorway's sill and a loose brick
  block(openL - 0.04, openR + 0.06, 0, Y(1360, 0.12), -0.9, 0.12, 'plaster', '#d2d0cb', {}, 'flrt')
  block(X(2050, 0.1), shellR, 0, Y(1352, 0.1), 0, 0.1, 'plaster', '#d2d0cb', {}, 'flt')
  block(X(1868, 0.5), X(1955, 0.5), 0, 0.11, 0.38, 0.52, 'brick', '#d9d0cb', {}, 'flrt')

  // ---------------------------------------------------------------- the signboard and the red frame

  const signZ = 0.09
  signboard(kit, { x0: X(327, signZ), x1: X(1872, signZ), y0: Y(580, signZ), y1: Y(421, signZ), z: signZ, face: pic(sub('sign'), { colour: '#f6f3f2' }), sides: flat('#7a2a22') })
  frame(kit, {
    lintel: { x0: X(366, 0.06), x1: X(1812, 0.06), y0: Y(616, 0.06), y1: Y(580, 0.06) },
    jambs: [[386, 416], [1776, 1806]].map(([a, c]) => ({ x0: X(a, 0.04), x1: X(c, 0.04) })),
    y0: Y(1378, 0.04), y1: Y(590, 0.04), colour: '#dcc3bf', jambColour: '#dfc9c3',
  })
  // centre post, standing through the counter
  b.box(X(1078, 0.02), X(1128, 0.02), Y(1345, 0.02), Y(590, 0.02), -0.09, 0.02, pic(sub('pillar'), { colour: '#efe7e4' }), ['front'])
  block(X(1078, 0.02), X(1128, 0.02), Y(1345, 0.02), Y(590, 0.02), -0.09, 0.02, 'redwood', '#d0beb9', {}, 'lr')

  // ---------------------------------------------------------------- the room: flat layers

  const room = -0.85
  const inside = INSIDE
  const roomTop = openTop + 0.04
  const floor = Y(1360, 0.12)
  // shelves: left of the post and right of it, then the dark doorway
  backWall(kit, {
    floor, top: roomTop, z: room,
    bays: [
      { x0: openL - 0.14, x1: X(1100, room), look: pic(sub('shelves', 0.07, 0.09, 0.66, 0.8), { ...inside, colour: '#efece8' }) },
      { x0: X(1100, room), x1: X(1392, room), look: pic(sub('shelves', 0.58, 0.09, 0.9, 0.8), { ...inside, colour: '#ece9e6' }) },
      { x0: X(1392, room), x1: openR + 0.14, look: flat('#0d0c0b', inside) },
    ],
  })
  if (near) {
    card(1388, 600, 1400, 1100, room + 0.02, flat('#4a3626', inside))
    card(1630, 850, 1752, 1070, room + 0.1, pic(sub('shelves', 0.01, 0.2, 0.14, 0.75), { ...inside, colour: '#c3c1bf' }))
  }
  // sides and ceiling
  roomSides(kit, { openL, openR, floor, top: roomTop, room, front: -0.08, ceilingFront: -0.02 })

  // ---------------------------------------------------------------- the counter

  const cz = -0.2
  const legs = Y(1337, cz)
  card(436, 1078, 1078, 1337, cz - 0.05, pic(sub('stock0'), { colour: '#dedbd7' }))
  card(436, 1078, 1078, 1337, cz, cut(sub('frame0'), { colour: '#f1efec' }))
  card(1122, 1078, 1570, 1337, cz, pic(sub('planks')))
  card(1570, 1078, 1754, 1330, cz - 0.015, pic(sub('door'), { colour: '#f0ece9' }))
  card(1078, 1078, 1122, 1337, cz - 0.005, flat('#2a1d14'))
  b.card(X(440, cz), X(1750, cz), floor, legs, -0.5, flat('#141210', inside))
  if (near) for (const px of [450, 800, 1190, 1550, 1735]) card(px, 1335, px + 18, 1368, cz - 0.02, pic(sub('planks', 0.1, 0.6, 0.14, 0.9)))
  const counterTop = Y(1078, cz)
  boards(kit, { x0: X(432, cz), x1: X(1548, cz), y0: counterTop - 0.035, y1: counterTop, back: -0.5, front: cz + 0.02, colour: '#c3bbb6', faces: 'flrtb' })
  boards(kit, { x0: X(1548, cz), x1: X(1766, cz), y0: counterTop - 0.03, y1: counterTop - 0.006, back: -0.5, front: cz + 0.005, colour: '#beb7b2', faces: 'frtb' })

  // ---------------------------------------------------------------- on the counter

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
  jars.forEach(([px, py, w, h, pick, z, cover], i) => {
    const s = (TARGET_VIEW.distance - z) / TARGET_VIEW.distance / PPM
    const y0 = py > 1060 && z > -0.4 ? counterTop : Y(py, z)
    // each turned a little its own way, the label still toward the street
    shopJar(kit, { x: X(px, z), y: y0, z, w: w * s, h: h * s, yaw: (((i * 0.618) % 1) - 0.5) * 1.2, pick, lid: cover })
  })
  // the raised jar stands on a tin
  if (near) block(X(1138, -0.46), X(1184, -0.46), counterTop, Y(998, -0.45), -0.5, -0.42, 'redwood', '#b7b0ac', { deep: 0.3 }, 'flr')

  // ---------------------------------------------------------------- hanging

  // 0 chanachur, 1 peas, 2 rings, 3 chips, 4 mixture, 5 spicy, 6 nuts, 7 biscuit, 8 peanuts
  /** A strip by its place in the picture: middle px, top and bottom py, width in px. */
  const hung = (px: number, py0: number, py1: number, w: number, kind: number, z: number, lean: number, colour?: string) =>
    strip(kit, { x: X(px, z), top: Y(py0, z), z, width: X(px + w / 2, z) - X(px - w / 2, z), height: Y(py0, z) - Y(py1, z), kind, lean, colour, key: px })
  const inner: [number, number, number, number, number][] = [
    [515, 618, 762, 3, 0], [550, 620, 766, 3, 1], [583, 622, 842, 0, 2], [616, 620, 776, 8, 0], [651, 624, 830, 8, 1], [688, 632, 742, 1, 2], [727, 634, 790, 6, 0], [762, 634, 726, 2, 1],
    [797, 636, 728, 5, 2], [831, 634, 816, 5, 0], [869, 632, 778, 1, 1], [909, 632, 832, 6, 2], [968, 624, 776, 4, 0], [1010, 620, 778, 4, 1], [1049, 620, 718, 4, 2],
    [1163, 620, 768, 1, 1], [1198, 620, 766, 6, 2], [1232, 624, 796, 4, 0], [1256, 626, 730, 2, 1], [1283, 628, 762, 2, 2], [1316, 630, 776, 0, 0], [1350, 630, 748, 3, 1],
    [1389, 634, 772, 1, 2], [1424, 634, 772, 1, 0], [1461, 632, 808, 6, 1], [1498, 630, 756, 8, 2], [1537, 628, 836, 8, 0], [1575, 624, 792, 0, 1], [1620, 620, 790, 4, 2], [1666, 618, 732, 4, 0],
  ]
  const DEPTHS = [-0.02, -0.09, -0.15]
  inner.forEach(([px, py0, py1, kind, d], i) => hung(px, py0, py1, 40, kind, DEPTHS[d], Math.sin(i * 7.3) * 0.02, px === 1537 ? '#ff9ad0' : '#ffffff'))
  hung(1612, 790, 896, 32, 7, -0.05, 0, '#ecf6e9')
  hung(1190, 620, 740, 30, 7, -0.2, 0, '#eff6ec')
  hung(1303, 700, 820, 30, 7, -0.22, 0, '#dfdcd9')
  // outside the frame
  const outer: [number, number, number, number, number, string?][] = [
    [303, 700, 895, 0, 0.07], [342, 698, 978, 8, 0.1], [391, 712, 1036, 1, 0.13], [440, 714, 964, 0, 0.09], [473, 716, 892, 4, 0.06, '#ffd7ca'],
    [1728, 722, 1028, 1, 0.1], [1768, 718, 938, 1, 0.07], [1827, 710, 990, 2, 0.13], [1880, 694, 1042, 8, 0.15], [1917, 704, 978, 7, 0.09],
  ]
  for (const [px, py0, py1, kind, z, colour] of outer) hung(px, py0, py1, px === 1917 ? 44 : 50, kind, z, Math.sin(px) * 0.03, colour)

  // ---------------------------------------------------------------- front goods

  // cartons with the tied sack on top
  const lower = Y(1380, 0.55)
  boxed(kit, 'carton', X(213, 0.55), X(332, 0.55), 0, lower, 0.55, 0.34)
  boxed(kit, 'carton', X(233, 0.54), X(332, 0.54), lower, Y(1295, 0.54), 0.54, 0.3)
  flourSack(kit, { x: X(298, 0.45), y: Y(1295, 0.54), z: 0.42, w: X(345) - X(262), h: Y(1210) - Y(1300), seed: 3 })
  // the ice cream chest
  const fz = 0.7
  icebox(kit, { x0: X(335, fz), x1: X(694, fz), z0: fz - 0.56, z1: fz, tint: 0 })
  // two crates of bottles with the water pack on them
  const crz = 0.74
  const [cx0, cx1, cyt] = [X(712, crz), X(852, crz), Y(1256, crz)]
  // the lower one holds cola: the same picture with its bottles darkened
  boxed(kit, 'crate-green', cx0, cx1, 0, cyt / 2, crz, 0.3, ['front', 'left', 'right', 'back'], 'front', 2)
  boxed(kit, 'crate-green', cx0, cx1, cyt / 2, cyt, crz, 0.3)
  waterPack(kit, X(722, 0.71), X(846, 0.71), cyt, Y(1176, 0.71), 0.71, 0.24)
  // open sacks, behind the jugs
  const sack = (px0: number, px1: number, py0: number, z: number, name: 'sack-rice' | 'sack-lentil', seed: number) => {
    const foot = Y(1360, 0.12)
    riceOrLentil(kit, name, { x: X((px0 + px1) / 2, z), y: foot, z, w: X(px1, z) - X(px0, z), h: Y(py0, z) - foot, seed })
  }
  sack(842, 960, 1198, 0.0, 'sack-rice', 1)
  sack(952, 1078, 1208, 0.02, 'sack-lentil', 2)
  // twenty-litre jugs, each turned a little differently
  const water = (px: number, z: number, h: number, yaw: number) => waterJug(kit, { x: X(px, z), y: z > 0.6 ? 0 : 0.03, z, w: X(px + 98, z) - X(px, z), h, yaw })
  water(924, 0.52, 0.46, 0.1)
  water(1022, 0.5, 0.46, -0.5)
  water(1105, 0.5, 0.465, 0.9)
  water(886, 0.8, 0.47, -0.15)
  water(984, 0.82, 0.47, 0.35)
  water(1086, 0.81, 0.475, -0.3)
  // the gas cylinder at the right end, before the counter
  lpg(kit, { x: X(1600, 0.45), y: 0, z: 0.45, w: 0.31, h: 0.6, yaw: Math.PI / 2 })

  // ---------------------------------------------------------------- tin awning

  const awning = { x0: -2.31, x1: 2.22, wallY: 3.15, lipY: 3.03, out: 1.14 }
  tinAwning(kit, { ...awning, tints: ['#d2d3d3', '#d0d1d1', '#d5d3d0', '#dbc9bf', '#d1d3d3', '#d3d3d3'] })
  awningTimber(kit, { ...awning, rafters: [-1.87, -0.95, -0.01, 0.93, 1.83], braces: [-1.87, 1.83], braceFoot: Y(418) })
  const under = underSlope(awning)

  // ---------------------------------------------------------------- lamps

  const bulb = TARGET_LAMPS[0]
  bulbFitting(kit, bulb)
  kit.bar([bulb.x, bulb.y + 0.09, bulb.z], [bulb.x, under(bulb.z, 0.02), bulb.z], 0.01, flat('#222222'))
  tubeFitting(kit, TARGET_LAMPS[1], 0.45)

  return b.build()
}
