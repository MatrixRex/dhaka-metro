// What edits do to the joins of the drawn tracks: an end dropped on a track joins it and one
// dragged off it is a buffer again (rejoin), and what joins a track or the line that moved goes with
// it (followTracks). Both take the tracks as they were and the edits, and give edits back, to be
// made in the same step. Pure.
import type { MetroPoint, MetroSpan, MetroStation, MetroTrack, TrackJoin } from '../worldmap/types.ts'
import { centreCurve, chainPoints, offsetCurve, OFFSET } from './line.ts'
import { lineSpreads } from './plan-input.ts'
import { runningParent, type LineCurve } from './running.ts'
import { portCurve, type Port } from './ports.ts'
import { frameAt, type Pt, type Sampled } from './spline.ts'
import { footOn, layYard, placeOn, type Yard } from './yard.ts'

/** An end this near a track, metres, is put on it. */
export const SNAP = 1.5
/** Points this near a parent that changed go with it. */
const WITH = 15

export type TrackEdit = { id: string; after: MetroTrack | null }

/** The last lays, so that a drag lays only what it changes: as saved, and as edited. */
const lays: (Yard | undefined)[] = []
const laid = (slot: number, tracks: Iterable<MetroTrack>, line: Sampled | undefined, ports: readonly Port[]) => (lays[slot] = layYard([...tracks], lays[slot], line, true, [], ports))

const r2 = (v: number) => Math.round(v * 100) / 100

type Made = { of: string; curve?: Sampled }
const held: Made[] = []
const islandsHeld: { of: string; base: Sampled; curve: LineCurve }[] = []
/** What `lineCurve` asks of a station. */
export type CurveStation = Pick<MetroStation, 'x' | 'z' | 'length'> & Partial<Pick<MetroStation, 'kind' | 'split' | 'model'>>
/** The line's centre curve with its running tracks where islands hold them apart; the same object
 *  while the line and the islands are the same, and the plain centre curve without any. */
export function lineCurve(points: readonly MetroPoint[], spans: readonly MetroSpan[], stations: readonly CurveStation[] = []): LineCurve | undefined {
  const base = centreLine(points, spans)
  if (!base || !stations.some((s) => s.kind === 'island' && !s.model)) return base
  const of = JSON.stringify(stations.map((s) => [s.x, s.z, s.length, s.kind, s.split, s.model]))
  const i = islandsHeld.findIndex((m) => m.of === of && m.base === base)
  let made = i < 0 ? undefined : islandsHeld.splice(i, 1)[0]
  if (!made) {
    const { half } = lineSpreads(points, spans, stations as readonly MetroStation[])
    const side = (k: -1 | 1) => offsetCurve(base, (arc) => k * half(arc))
    made = { of, base, curve: { ...base, running: [side(-1), side(1)] } }
  }
  islandsHeld.unshift(made)
  islandsHeld.length = Math.min(islandsHeld.length, 2)
  return made.curve
}

/** The line's centre curve, the same object while the line is the same; undefined when its spans are not one chain. */
function centreLine(points: readonly MetroPoint[], spans: readonly MetroSpan[]): Sampled | undefined {
  const of = JSON.stringify([points.map((p) => [p.id, p.x, p.z, p.h]), spans.map((s) => [s.a, s.b])])
  // The line as it is and as a drag shows it are asked for in turn.
  const i = held.findIndex((m) => m.of === of)
  const made: Made = i < 0 ? { of } : held.splice(i, 1)[0]
  held.unshift(made)
  held.length = Math.min(held.length, 2)
  if (i < 0)
    try {
      if (points.length > 1) made.curve = centreCurve(chainPoints(points, spans))
    } catch {
      // No line to join.
    }
  return made.curve
}

export type Snap = { to: TrackJoin['to']; x: number; z: number; s: number; tx: number; tz: number; d: number; port?: Port }

/** The nearest track within `reach` of (x, z): a drawn one, a running track of the line, or a station's port. */
export function snapTrack(yard: Yard, line: Sampled | undefined, x: number, z: number, reach: number, skip?: (id: string) => boolean, ports: readonly Port[] = []): Snap | null {
  let best: Snap | null = null
  const look = (to: TrackJoin['to'], c: Sampled, u0: number) => {
    const f = footOn(c, x, z)
    const d = Math.hypot(f.along, f.u - u0)
    if (d > (best?.d ?? reach)) return
    const at = placeOn(c, f.s, u0),
      t = frameAt(c, f.s)
    best = { to, x: at[0], z: at[1], s: f.s, tx: t.dx, tz: t.dz, d }
  }
  for (const t of yard.tracks.values()) if (!skip?.(t.id)) look(t.id, t.curve, 0)
  if (line)
    for (const k of [0, 1] as const) {
      const r = runningParent(line, k)
      look(k, r.curve, r.u0)
    }
  for (const port of ports) {
    const d = Math.hypot(port.x - x, port.z - z)
    if (d <= ((best as Snap | null)?.d ?? reach) && !skip?.(port.to)) best = { to: port.to, x: port.x, z: port.z, s: 0, tx: port.tx, tz: port.tz, d, port }
  }
  return best
}

/** The way a branch leaves along the parent: towards its next control point. */
export function joinDir(snap: { x: number; z: number; tx: number; tz: number }, next: Pt): 1 | -1 {
  return (next[0] - snap.x) * snap.tx + (next[1] - snap.z) * snap.tz < 0 ? -1 : 1
}

/** The join of an end put on what `snap` found, leaving towards `next`. */
export const joinOf = (snap: Snap, next: Pt): TrackJoin => (snap.port ? { to: snap.to, dir: snap.port.dir, side: snap.port.side } : { to: snap.to, dir: joinDir(snap, next) })

const pointOf = (t: MetroTrack, i: number): Pt => [t.line[2 * i], t.line[2 * i + 1]]
const samePoint = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[1] - b[1]) < 1e-3

/** Whether `id` is `of` or joins it, directly or through others. */
function joins(byId: ReadonlyMap<string, MetroTrack>, id: string, of: string, seen = new Set<string>()): boolean {
  if (id === of) return true
  if (seen.has(id)) return false
  seen.add(id)
  const t = byId.get(id)
  return [t?.start, t?.end].some((j) => typeof j?.to === 'string' && joins(byId, j.to, of, seen))
}

function applied(before: readonly MetroTrack[], edits: readonly TrackEdit[]) {
  const map = new Map(before.map((t) => [t.id, t]))
  for (const e of edits)
    if (e.after) map.set(e.id, e.after)
    else map.delete(e.id)
  return map
}

/**
 * The edits with the joins of what they moved put right: an end that moved is joined to the track
 * within `reach` of it (and put on it), or to nothing; an end whose next point moved leaves towards
 * it. New tracks and copies are left as they are.
 */
export function rejoin(before: readonly MetroTrack[], edits: readonly TrackEdit[], line: Sampled | undefined, reach = SNAP, ports: readonly Port[] = []): TrackEdit[] {
  const olds = new Map(before.map((t) => [t.id, t]))
  const after = applied(before, edits)
  let yard: Yard | undefined
  return edits.map((e) => {
    const old = olds.get(e.id)
    if (!e.after || !old || e.after.line.length < 4) return e
    const t: MetroTrack = { ...e.after, line: e.after.line.slice() }
    let changed = false
    for (const end of ['start', 'end'] as const) {
      const n = t.line.length / 2,
        m = old.line.length / 2
      const i = end === 'start' ? 0 : n - 1,
        j = end === 'start' ? 0 : m - 1
      const moved = !samePoint(pointOf(t, i), pointOf(old, j))
      const next = end === 'start' ? 1 : n - 2
      if (!moved && (!t[end] || samePoint(pointOf(t, next), pointOf(old, end === 'start' ? 1 : m - 2)))) continue
      yard ??= laid(1, after.values(), line, ports)
      const at = pointOf(t, i)
      const skip = (id: string) => joins(after, id, e.id)
      let snap: Snap | null = null
      const to = t[end]?.to
      if (!moved) {
        // A port is left one way only.
        if (t[end]!.side) continue
        // Only the way it leaves may have turned round.
        const only = to === 0 || to === 1 ? undefined : yard.tracks.get(to!)
        const running = (to === 0 || to === 1) && line ? runningParent(line, to) : undefined
        const c = only ? only.curve : (running?.curve ?? line)
        if (!c) continue
        const u0 = running?.u0 ?? 0
        const f = frameAt(c, footOn(c, ...at).s),
          p = placeOn(c, footOn(c, ...at).s, u0)
        const dir = joinDir({ x: p[0], z: p[1], tx: f.dx, tz: f.dz }, pointOf(t, next))
        if (dir !== t[end]!.dir) ((t[end] = { to: to!, dir }), (changed = true))
        continue
      }
      if (reach > 0) {
        // The track it was on goes first.
        const held = to === undefined ? null : snapTrack(yard, line, at[0], at[1], reach, (id) => id !== to || skip(id), ports)
        snap = held && held.to === to ? held : snapTrack(yard, line, at[0], at[1], reach, skip, ports)
      }
      if (snap) {
        t.line[2 * i] = r2(snap.x)
        t.line[2 * i + 1] = r2(snap.z)
        t[end] = joinOf(snap, pointOf(t, next))
        changed = true
      } else if (t[end]) {
        delete t[end]
        changed = true
      }
    }
    return changed ? { ...e, after: t } : e
  })
}

/**
 * What goes along with the edits: each track joined to one that changed, or to the line when it
 * changed, keeps the arc place and offset of its joined end and of its points within 15 m of the
 * parent; so on down. A deleted parent leaves its branches joined to nothing. `lineBefore` and
 * `lineAfter` are the line's centre curve as it was and as it will be (the same object when it is
 * not edited). Tracks edited themselves are left as the edit has them. An end on a station's port
 * goes with the port (`portsBefore`, `portsAfter`).
 */
export function followTracks(before: readonly MetroTrack[], edits: readonly TrackEdit[], lineBefore: Sampled | undefined, lineAfter: Sampled | undefined, portsBefore: readonly Port[] = [], portsAfter: readonly Port[] = portsBefore): TrackEdit[] {
  const lineMoved = lineBefore !== lineAfter
  if (!edits.length && !lineMoved && JSON.stringify(portsBefore) === JSON.stringify(portsAfter)) return []
  const was = laid(0, before, lineBefore, portsBefore)
  const after = applied(before, edits)
  const own = new Set(edits.map((e) => e.id))
  const changed = new Set(own)
  const out: TrackEdit[] = []
  let now = laid(1, after.values(), lineAfter, portsAfter)
  // Parents first, as laid.
  for (const id of [...was.tracks.keys()]) {
    const t = after.get(id)
    if (!t || own.has(id)) continue
    const next: MetroTrack = { ...t }
    type Parent = { from: Sampled; to: Sampled; u0: number; end: 'start' | 'end'; k?: 0 | 1 }
    const parents: Parent[] = []
    for (const end of ['start', 'end'] as const) {
      const j = t[end]
      if (!j) continue
      if (j.side) {
        const at = (p: Port) => p.to === j.to && p.dir === j.dir && p.side === j.side
        const from = portsBefore.find(at),
          to = portsAfter.find(at)
        if (from && !to) delete next[end]
        else if (from && to && JSON.stringify(from) !== JSON.stringify(to)) parents.push({ from: portCurve(from), to: portCurve(to), u0: 0, end })
      } else if (j.to === 0 || j.to === 1) {
        // Everything follows the centre curve, so that a changed split drags nothing sideways; the joined end its own track.
        if (lineMoved && lineBefore && lineAfter) parents.push({ from: lineBefore, to: lineAfter, u0: j.to ? OFFSET : -OFFSET, end, k: j.to })
      } else if (changed.has(j.to)) {
        const from = was.tracks.get(j.to)?.curve,
          to = now.tracks.get(j.to)?.curve
        if (!after.has(j.to)) delete next[end]
        else if (from && to && from !== to) parents.push({ from, to, u0: 0, end })
      }
    }
    if (parents.length) {
      const n = t.line.length / 2
      const line = t.line.slice()
      for (let i = 0; i < n; i++) {
        const [x, z] = pointOf(t, i)
        // The joined point goes with its own parent, any other with the nearest within reach.
        let best = parents.find((p) => (p.end === 'start' ? i === 0 : i === n - 1)),
          from = WITH
        if (!best && !((i === 0 && t.start) || (i === n - 1 && t.end)))
          for (const p of parents) {
            const f = footOn(p.from, x, z)
            const d = Math.hypot(f.along, f.u - p.u0)
            if (d <= from) ((from = d), (best = p))
          }
        if (!best) continue
        const f = footOn(best.from, x, z)
        const a = frameAt(best.from, f.s)
        // Where the parent is as it was (counted from either end), nothing moves.
        const stays = [f.s, f.s + best.to.length - best.from.length].some((s) => {
          const b = frameAt(best!.to, s)
          return Math.hypot(a.x - b.x, a.z - b.z) < 0.05 && a.dx * b.dx + a.dz * b.dz > 0.9999
        })
        let p: Pt = stays ? [x, z] : placeOn(best.to, f.s, f.u, f.along)
        const joined = best.k !== undefined && i === (best.end === 'start' ? 0 : n - 1) && t[best.end]?.to === best.k
        if (joined && ((lineBefore as LineCurve).running || (lineAfter as LineCurve).running)) {
          const r = runningParent(lineAfter!, best.k!)
          p = placeOn(r.curve, footOn(r.curve, ...p).s, r.u0)
        } else if (stays) continue
        line[2 * i] = r2(p[0])
        line[2 * i + 1] = r2(p[1])
      }
      if (line.some((v, i) => v !== t.line[i])) next.line = line
    }
    const moved = next.line !== t.line || next.start !== t.start || next.end !== t.end
    if (moved) {
      after.set(id, next)
      out.push({ id, after: next })
    }
    // Its curve may have changed with its parents though its points have not.
    if (moved || parents.length) {
      changed.add(id)
      now = laid(1, after.values(), lineAfter, portsAfter)
    }
  }
  return out
}
