// Drawing and snapping shared by the viaduct section layer, the select tool's handles and the section tool:
// the band of a section along the viaduct centre, the tick across it at a boundary, and where a chainage
// snaps to. Chainage runs along the track; the band follows the viaduct centre, 2.15 m right of it.
import { line6 } from '../../../src/route'
import { VIADUCT } from '../../../src/worldmap/layout.ts'
import { SECTION_HALF } from '../../../src/worldmap/spatial.ts'
import { chainageAt, sectionRing, stationRanges } from '../../../src/worldmap/viaduct.ts'
import type { ViaductSection } from '../../../src/worldmap/types.ts'
import { PALETTE } from './palette'
import type { DrawContext, Point } from './view'

export const TYPE_LABEL: Record<ViaductSection['type'], string> = { pier: 'Pier', portal: 'Portal', heavy: 'Heavy', bridge: 'Bridge' }

/** The viaduct centre at chainage s, u metres to the right of it. */
export function centreAt(s: number, u = 0): Point {
  const f = line6.frame(s)
  return { x: f.x - f.dirZ * (VIADUCT + u), z: f.z + f.dirX * (VIADUCT + u) }
}

/** Adds the outline of the band of [start, end] to the path. */
export function bandPath(path: Path2D, start: number, end: number, half = SECTION_HALF) {
  const ring = sectionRing(start, end, half)
  for (let i = 0; i < ring.length; i += 2) {
    if (i) path.lineTo(ring[i], ring[i + 1])
    else path.moveTo(ring[i], ring[i + 1])
  }
  path.closePath()
}

/** Adds the centre line of [start, end] to the path. */
export function centrePath(path: Path2D, start: number, end: number) {
  const n = Math.max(1, Math.ceil((end - start) / 10))
  for (let i = 0; i <= n; i++) {
    const p = centreAt(start + ((end - start) * i) / n)
    if (i) path.lineTo(p.x, p.z)
    else path.moveTo(p.x, p.z)
  }
}

/** Adds the tick across the band at chainage s to the path. */
export function tickPath(path: Path2D, s: number, half = SECTION_HALF + 1.5) {
  const a = centreAt(s, -half),
    b = centreAt(s, half)
  path.moveTo(a.x, a.z)
  path.lineTo(b.x, b.z)
}

/** Fills and outlines a band, and shows its type and length when the view is close enough. */
export function drawBand(g: DrawContext, f: Pick<ViaductSection, 'type' | 'start' | 'end'>, opts: { dash?: boolean; label?: boolean } = {}) {
  const { ctx } = g
  const c = PALETTE.section[f.type] ?? PALETTE.section.pier
  const path = new Path2D()
  bandPath(path, f.start, f.end)
  ctx.fillStyle = c.fill
  ctx.fill(path)
  ctx.strokeStyle = c.stroke
  ctx.lineWidth = g.px
  ctx.setLineDash(opts.dash ? [6 * g.px, 4 * g.px] : [])
  ctx.stroke(path)
  ctx.setLineDash([])
  if (opts.label !== false) labelBand(g, f)
}

/** "Type 123.4 m" at the middle of a band that is long enough on screen. */
export function labelBand(g: DrawContext, f: Pick<ViaductSection, 'type' | 'start' | 'end'>) {
  if ((f.end - f.start) * g.cam.scale < 90) return
  const m = centreAt((f.start + f.end) / 2)
  if (m.x < g.lo.x || m.x > g.hi.x || m.z < g.lo.z || m.z > g.hi.z) return
  const c = PALETTE.section[f.type] ?? PALETTE.section.pier
  g.label(`${TYPE_LABEL[f.type]} ${(f.end - f.start).toFixed(0)} m`, m.x, m.z, { dy: -14, size: 11, fill: c.stroke })
}

export type ChainageSnap = { s: number; kind: 'station' | 'boundary' | 'step' | 'free' }

/**
 * Where a chainage lands: on a station edge or a boundary of another section within 8 px (when `edges`), otherwise
 * on a whole metre, or a tenth of a metre when `fine` (Alt).
 */
export function snapChainage(s: number, scale: number, fine: boolean, edges: boolean, list: readonly Pick<ViaductSection, 'start' | 'end'>[], skip: ReadonlySet<number> = new Set()): ChainageSnap {
  const tol = 8 / scale
  let best: ChainageSnap | null = null
  let bestD = tol
  const consider = (c: number, kind: ChainageSnap['kind']) => {
    const d = Math.abs(c - s)
    if (d <= bestD) {
      bestD = d
      best = { s: Math.round(c * 10) / 10, kind }
    }
  }
  if (edges) {
    for (const [a, b] of stationRanges()) {
      consider(a, 'station')
      consider(b, 'station')
    }
    list.forEach((f, i) => {
      if (skip.has(i)) return
      consider(f.start, 'boundary')
      consider(f.end, 'boundary')
    })
  }
  if (best) return best
  return { s: fine ? Math.round(s * 10) / 10 : Math.round(s), kind: fine ? 'free' : 'step' }
}

/** The chainage of the viaduct centre nearest to a point. */
export const chainageOf = (at: Point) => chainageAt(at.x, at.z)

/** A small marker at a boundary: a square handle, or a ring for a snap. */
export function drawHandle(g: DrawContext, at: Point, active: boolean, colour: string) {
  const { ctx } = g
  const h = 4 * g.px
  ctx.lineWidth = g.px
  ctx.strokeStyle = PALETTE.handle.outline
  ctx.fillStyle = active ? colour : PALETTE.handle.vertex
  ctx.fillRect(at.x - h, at.z - h, h * 2, h * 2)
  ctx.strokeRect(at.x - h, at.z - h, h * 2, h * 2)
}
