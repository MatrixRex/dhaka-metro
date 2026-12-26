// Editing a station of the line: sliding it along the line, changing its length, and fitting the
// pillars in the two gaps beside it again. A station has no rotation: the line gives its direction.
// Places are arc lengths of the viaduct centre. Pure.
import { snapAlong } from '../stationgen/entrance-shape.ts'
import { METRO_LIMITS, type MetroApproach, type MetroPillar, type MetroStation } from '../worldmap/types.ts'
import { SPACING, arcOf, baysOf, defaultType, geometryOf, retype, spanOfArc, type MetroData, type NewPillar } from './edit.ts'
import type { MetroGeometry } from './plan-input.ts'
import { frameAt, nearest } from './spline.ts'

/** The least girder between the boxes of two stations. */
const APART = 30
/** The bay from a station end to its first pillar is left alone between these (or what it was already). */
const BAY_LEAST = 15
const BAY_MOST = 1.3

const r2 = (v: number) => Math.round(v * 100) / 100 || 0
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export const stationArc = (g: MetroGeometry, st: Pick<MetroStation, 'x' | 'z'>) => nearest(g.centre, st.x, st.z).s

export type StationEdit = { station: MetroStation; changed: MetroPillar[]; added: NewPillar[]; removed: string[] }

/**
 * A station with its centre at another arc, of another length, or both. It stays clear of its neighbours
 * and on the line. A crossover beside it stays where it is on the line. Null when there is no such station.
 */
export function editStation(d: MetroData, id: string, to: { arc?: number; length?: number }): StationEdit | null {
  const st = d.stations.find((s) => s.id === id)
  if (!st) return null
  const g = geometryOf(d)
  const others = d.stations.filter((s) => s !== st).map((s) => ({ s, arc: stationArc(g, s) }))
  const was = stationArc(g, st)
  const before = others.filter((o) => o.arc < was).sort((a, b) => b.arc - a.arc)[0],
    after = others.filter((o) => o.arc > was).sort((a, b) => a.arc - b.arc)[0]
  const floor = before ? before.arc + before.s.length / 2 + APART : 0,
    ceiling = after ? after.arc - after.s.length / 2 - APART : g.centre.length
  const [short, long] = METRO_LIMITS.length
  const room = Math.floor(2 * Math.min(was - floor, ceiling - was))
  const length = to.length === undefined ? st.length : clamp(Math.round(to.length), short, Math.max(st.length, Math.min(long, room)))
  const lo = floor + length / 2,
    hi = ceiling - length / 2
  // Where it already stands is always allowed.
  const arc = to.arc === undefined ? was : clamp(to.arc, Math.min(lo, was), Math.max(hi, was))
  const moved = Math.abs(arc - was) >= 0.05
  const now = moved ? arc : was

  // The start and end of its box, as they moved along the line.
  const startBy = now - length / 2 - (was - st.length / 2),
    endBy = now + length / 2 - (was + st.length / 2)
  const gapped = (list: MetroApproach[], by: number) => list.map((p) => (p.type === 'crossover' ? { ...p, gap: Math.max(0, Math.round((p.gap + by) * 10) / 10) } : p))
  const f = moved ? frameAt(g.centre, now) : null
  const station: MetroStation = {
    ...st,
    ...(f && { x: r2(f.x), z: r2(f.z) }),
    length,
    // The entrances move out or in with the ends, each still in the middle of a bay.
    ...(length !== st.length && { entrances: st.entrances.map((e) => ({ ...e, along: snapAlong((e.along * length) / st.length, length) })) }),
    north: gapped(st.north, startBy),
    south: gapped(st.south, -endBy),
  }
  const out: StationEdit = { station, changed: [], added: [], removed: [] }

  const pillars = d.pillars.flatMap((p) => {
    const a = arcOf(g, p)
    return a === null ? [] : [{ p, arc: a }]
  })
  for (const dir of [-1, 1] as const) {
    const old = was + (dir * st.length) / 2,
      end = now + (dir * length) / 2
    /** How far the end went into the gap. */
    const by = dir * (end - old)
    if (Math.abs(by) < 0.05) continue
    const next = dir < 0 ? before : after
    /** From the new end to the next station's. */
    const far = next ? dir * (next.arc - end) - next.s.length / 2 : Infinity
    // The pillars of this gap, the nearest to the station first, by how far they are from the new end.
    const list = pillars
      .map((e) => ({ ...e, old: dir * (e.arc - old) }))
      .filter((e) => e.old >= -0.5 && e.old <= far + by + 0.5)
      .sort((a, b) => a.old - b.old)
      .map((e) => ({ ...e, off: e.old - by }))
    const spacing = spanOfArc(g, d.spans, end).span.spacing ?? SPACING
    if (list.length) {
      const bay = list[0].off
      if (bay >= Math.min(list[0].old, BAY_LEAST) - 1e-6 && bay <= Math.max(list[0].old, spacing * BAY_MOST) + 1e-6) continue
    } else if (!Number.isFinite(far) || far <= Math.max(spacing * BAY_MOST, far + by)) continue
    // Those with a whole bay of room stay; from the first of them, the ones nearer are laid again.
    const k = list.findIndex((e) => e.off >= spacing - 1e-6)
    const tail = k >= 0 ? list.slice(0, k) : list
    const anchor = k >= 0 ? list[k] : list.at(-1)
    const reach = k >= 0 ? list[k].off : Number.isFinite(far) ? far : spacing
    const places: number[] = []
    let at = reach
    for (const bay of baysOf(reach, spacing).slice(0, -1)) places.push((at -= bay))
    // At an end of the line nothing stands beyond: the far place is a pillar too.
    if (k < 0 && !Number.isFinite(far)) places.unshift(reach)
    // From the anchor towards the station, so that the types keep their order.
    const own = tail.reverse()
    out.removed.push(...own.slice(places.length).map((e) => e.p.id))
    places.forEach((off, i) => {
      const a = end + dir * off
      const span = spanOfArc(g, d.spans, a)
      const along = r2(a - span.from)
      const mine = own[i]?.p
      if (mine) {
        if (mine.span !== span.span.id || Math.abs(mine.along - along) >= 0.05) out.changed.push({ ...mine, span: span.span.id, along })
      } else if (span.span.pier !== undefined || !anchor) out.added.push(retype({ span: span.span.id, along, type: 'pier' }, defaultType(span.span)))
      else {
        // A span with no type of its own: like the pillar beside it.
        const { id: _, ...like } = (own.at(-1) ?? anchor).p
        out.added.push({ ...like, span: span.span.id, along })
      }
    })
  }
  return out
}
