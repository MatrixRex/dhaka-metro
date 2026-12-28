// What the World Map does to a crossover or scissors: make one where the pointer is, slide it,
// change its length, turn it round, and take it along with the tracks it lies on. Pure.
import { LINK_LIMITS, type MetroLink, type TrackJoin } from '../worldmap/types.ts'
import { OFFSET } from './line.ts'
import { frameAt, type Pt, type Sampled } from './spline.ts'
import { footOn, placeOn, type Yard, type YardParent } from './yard.ts'
import type { TrackEdit } from './yard-edit.ts'

/** A new link takes a track this near the pointer, metres. */
const REACH = 8

export type LinkEdit = { id: string; after: MetroLink | null }

const r2 = (v: number) => Math.round(v * 100) / 100

/** The curve a link's `from` or `to` lies on. */
export function linkTrack(yard: Yard, line: Sampled | undefined, to: TrackJoin['to']): YardParent | undefined {
  if (to === 0 || to === 1) return line && { curve: line, u0: to ? OFFSET : -OFFSET }
  const t = yard.tracks.get(to)
  return t && { curve: t.curve, u0: 0 }
}

const placed = (link: MetroLink, on: YardParent, toe: number): MetroLink => {
  const [x, z] = placeOn(on.curve, toe, on.u0)
  return { ...link, x: r2(x), z: r2(z) }
}

/** The link a click at `point` adds: the track under it and the one beside it, on the pointer's side
 *  if there is one there. Null where no two tracks lie side by side. */
export function linkAt(yard: Yard, line: Sampled | undefined, point: Pt, kind: MetroLink['kind']): Omit<MetroLink, 'id'> | null {
  const tracks: TrackJoin['to'][] = [...(line ? [0 as const, 1 as const] : []), ...yard.tracks.keys()]
  let from: { to: TrackJoin['to']; on: YardParent; s: number; side: number; d: number } | null = null
  for (const to of tracks) {
    const on = linkTrack(yard, line, to)!,
      f = footOn(on.curve, ...point)
    const d = Math.hypot(f.along, f.u - on.u0)
    if (d <= (from?.d ?? REACH)) from = { to, on, s: f.s, side: f.u < on.u0 ? -1 : 1, d }
  }
  if (!from) return null
  const at = placeOn(from.on.curve, from.s, from.on.u0)
  let next: { to: TrackJoin['to']; near: boolean; d: number } | null = null
  for (const to of tracks) {
    if (to === from.to) continue
    const on = linkTrack(yard, line, to)!,
      g = footOn(on.curve, ...at)
    if (Math.abs(g.along) > 1) continue
    const u = footOn(from.on.curve, ...placeOn(on.curve, g.s, on.u0)).u - from.on.u0,
      d = Math.abs(u)
    if (d < 2 || d > 40) continue
    const near = u < 0 === from.side < 0
    if (!next || (near && !next.near) || (near === next.near && d < next.d)) next = { to, near, d }
  }
  return next && { kind, from: from.to, to: next.to, x: r2(at[0]), z: r2(at[1]), dir: 1 }
}

/** The link with its middle beside `point`; `length` is what it is laid with. */
export function slideLink(link: MetroLink, on: YardParent, point: Pt, length: number): MetroLink {
  return placed(link, on, footOn(on.curve, ...point).s - (link.dir * length) / 2)
}

/** The link with one end dragged to `point`, the other where it was. */
export function resizeLink(link: MetroLink, on: YardParent, end: 'toe' | 'far', point: Pt, length: number): MetroLink {
  const toe = footOn(on.curve, link.x, link.z).s,
    held = end === 'far' ? toe : toe + link.dir * length
  const d = footOn(on.curve, ...point).s - held
  const long = Math.max(LINK_LIMITS.length[0], Math.min(LINK_LIMITS.length[1], Math.abs(d)))
  const away: 1 | -1 = d < 0 ? -1 : d > 0 ? 1 : end === 'far' ? link.dir : link.dir === 1 ? -1 : 1
  if (end === 'far') return { ...link, dir: away, length: r2(long) }
  return { ...placed(link, on, held + away * long), dir: away === 1 ? -1 : 1, length: r2(long) }
}

/** The link run the other way over the same place. */
export function flipLink(link: MetroLink, on: YardParent, length: number): MetroLink {
  const toe = footOn(on.curve, link.x, link.z).s
  return { ...placed(link, on, toe + link.dir * length), dir: link.dir === 1 ? -1 : 1 }
}

/**
 * What goes along with track or line edits: a link keeps its toe's arc place on `from`; one whose
 * track is deleted is deleted with it.
 */
export function followLinks(
  links: readonly MetroLink[],
  trackEdits: readonly TrackEdit[],
  before: { yard: Yard; line: Sampled | undefined },
  after: { yard: Yard; line: Sampled | undefined },
): LinkEdit[] {
  const gone = new Set(trackEdits.filter((e) => !e.after).map((e) => e.id))
  return links.flatMap((link): LinkEdit[] => {
    if ([link.from, link.to].some((to) => typeof to === 'string' && gone.has(to))) return [{ id: link.id, after: null }]
    const was = linkTrack(before.yard, before.line, link.from),
      now = linkTrack(after.yard, after.line, link.from)
    if (!was || !now || was.curve === now.curve) return []
    const f = footOn(was.curve, link.x, link.z)
    const a = frameAt(was.curve, f.s)
    // Where the track is as it was (counted from either end), nothing moves.
    const stays = [f.s, f.s + now.curve.length - was.curve.length].some((s) => {
      const b = frameAt(now.curve, s)
      return Math.hypot(a.x - b.x, a.z - b.z) < 0.05 && a.dx * b.dx + a.dz * b.dz > 0.9999
    })
    if (stays) return []
    const [x, z] = placeOn(now.curve, f.s, f.u, f.along)
    return r2(x) === link.x && r2(z) === link.z ? [] : [{ id: link.id, after: { ...link, x: r2(x), z: r2(z) } }]
  })
}
