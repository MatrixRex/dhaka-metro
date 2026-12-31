// Where the viaduct hands a track that leaves the line over to the yard: the line's deck carries it
// to a pillar (the plan's branches), and the yard draws none of it before that. The viaduct's girder
// and rails end square to the line, not to the branch, so the yard's first ring is put on that plane.
import { frameAt, nearest } from '../metro/spline.ts'
import { OFFSET } from '../metro/line.ts'
import { branchCurve, type Branch } from '../metro/tracks.ts'
import type { LaidLink, Yard, YardTrack } from '../metro/yard.ts'
import { line6 } from '../route.ts'
import type { Interval } from './yard-bays.ts'

export type HandoverSegment = { start: number; branches?: Branch[] }

/** The end of the viaduct's deck as a track meets it at `s`: the place, and the line's direction the
 *  way the track's arc length rises. */
export type Seam = { s: number; x: number; z: number; dx: number; dz: number }

export type Handovers = {
  /** the parts of each track the viaduct draws, by track id */
  gone: Map<string, Interval[]>
  seams: Map<string, Seam[]>
}

/** This near a seam the track is taken square to the line. */
const NEAR = 0.05

/** A track's place and direction at `s`, square to the line at a seam. */
export function seamed(t: YardTrack, s: number, seams: readonly Seam[] | undefined) {
  const at = seams?.find((e) => Math.abs(s - e.s) < NEAR)
  if (!at) return frameAt(t.curve, s)
  return { x: at.x + at.dx * (s - at.s), z: at.z + at.dz * (s - at.s), dx: at.dx, dz: at.dz }
}

/** Whether a link between drawn tracks lies where the viaduct carries one of them: it is not built. */
export function handedOver(link: LaidLink, gone: Handovers['gone']) {
  const route = link.routes[0]
  if (!route || typeof link.from !== 'string' || typeof link.to !== 'string') return false
  const on = (id: string, a: number, b: number) => (gone.get(id) ?? []).some(([x, y]) => Math.min(a, b) < y - 0.5 && Math.max(a, b) > x + 0.5)
  return on(link.from, link.toe, link.far) || on(link.to, route.end.toe, route.end.toe + route.end.dir * link.length)
}

export function handovers(segments: readonly HandoverSegment[], yard: Yard): Handovers {
  const gone = new Map<string, Interval[]>(),
    seams = new Map<string, Seam[]>()
  for (const seg of segments)
    for (const b of seg.branches ?? []) {
      // One that stays on the deck is the viaduct's from end to end.
      if (b.stop !== undefined) {
        const t = yard.tracks.get(b.id)
        if (t) gone.set(b.id, [[0, t.curve.length]])
        continue
      }
      const second = b.id.endsWith(':end'),
        id = second ? b.id.slice(0, -4) : b.id
      const t = yard.tracks.get(id)
      const lead = t?.leads.find((l) => typeof l.to === 'number' && (!second || l.end === 'end'))
      if (!t || !lead) continue
      // The viaduct's centre is OFFSET right of the route's track.
      const c = line6.frame(seg.start + b.end)
      const u = OFFSET + branchCurve(b.pts, b.dir)(b.end)
      const x = c.x - c.dirZ * u,
        z = c.z + c.dirX * u
      const hit = nearest(t.curve, x, z)
      // A plan from before the track was moved elsewhere says nothing about it.
      if (hit.d > 8) continue
      // Where the track crosses the deck's end plane.
      let s = hit.s,
        way = 1
      for (let i = 0; i < 4; i++) {
        const f = frameAt(t.curve, s)
        const along = f.dx * c.dirX + f.dz * c.dirZ
        way = along < 0 ? -1 : 1
        s = Math.max(0, Math.min(t.curve.length, s - ((f.x - x) * c.dirX + (f.z - z) * c.dirZ) / (along || 1)))
      }
      s = Math.round(s * 1000) / 1000
      gone.set(id, [...(gone.get(id) ?? []), lead.end === 'start' ? [0, s] : [s, t.curve.length]])
      // Only while the plan fits the track as it is now.
      if (hit.d < 0.5) seams.set(id, [...(seams.get(id) ?? []), { s, x, z, dx: c.dirX * way, dz: c.dirZ * way }])
    }
  return { gone, seams }
}
