// What carries a drawn track (metro/yard.ts) above the ground, decided per 30 m bay: ballast bank,
// girder on a solid ramp, or girder on piers, which tracks share a deck, where the piers stand and
// what to warn about. Pure; yard-structure.ts draws it.
import { heightAt, PILLAR_FROM } from '../metro/height.ts'
import { frameAt, nearest } from '../metro/spline.ts'
import { EDGE } from '../metro/tracks.ts'
import { fillHeights, type Yard, type YardTrack, type YardWarning } from '../metro/yard.ts'

/** Rail height under which a track lies on a ballast bank. */
export const BANK_UNDER = 1.5
export const BAY = 30
/** Tracks share one deck when closer than this, about level and about parallel. */
export const SHARE_APART = 5.9
const SHARE_HEIGHT = 0.3,
  SHARE_ANGLE = (10 * Math.PI) / 180
/** A track further off than this is on no deck with this one. */
const SHARE_REACH = 14
/** A stretch shorter than this left beside a deck goes to it (the stations of a bay are about this far apart). */
const SLIVER = 3.5
/** Room wanted between tracks that cross. */
export const CLEAR = 6

export type Band = 'bank' | 'ramp' | 'piers'
export const bandOf = (h: number): Band => (h < BANK_UNDER ? 'bank' : h <= PILLAR_FROM ? 'ramp' : 'piers')

export type Interval = [number, number]

/** A turnout on a deck: its tracks share the deck over their lengths given, and draw their own rails there. */
export type YardZone = { owner: string; a: number; b: number; tracks: { id: string; a: number; b: number }[] }

export type Cross = { s: number; l: number; r: number }
export type DeckBay = {
  owner: string
  band: 'ramp' | 'piers'
  /** along the owner */
  a: number
  b: number
  /** the tracks on it, the owner first; `rails`: where it draws its own, outside the turnout plans */
  members: { id: string; a: number; b: number; rails: Interval[] }[]
  /** the outermost tracks right of the owner, along the bay */
  cross: Cross[]
  /** one width for two or more tracks */
  shared: boolean
  /** another girder carries the line on before the start, after the end */
  joinA: boolean
  joinB: boolean
}

export type DeckPier = {
  owner: string
  ids: string[]
  s: number
  x: number
  z: number
  /** where its girders bear: along the owner, and across it */
  bearings: { s: number; u: number; depth: number }[]
}

export type Decks = {
  bays: DeckBay[]
  piers: DeckPier[]
  /** the parts of each track that are on a deck, merged */
  deck: Map<string, Interval[]>
}

/** Girder depth below the deck top. */
export const depthOf = (shared: boolean) => (shared ? 2.2 : 2.0)
export const halfOf = (bay: Pick<DeckBay, 'shared'>, c: Cross) => (bay.shared ? (c.r - c.l) / 2 + EDGE.shared : EDGE.lone)

export function crossAt(bay: DeckBay, s: number): Cross {
  const c = bay.cross
  let i = 0
  while (i + 2 < c.length && c[i + 1].s < s) i++
  const p = c[i],
    q = c[i + 1] ?? p
  const f = Math.max(0, Math.min(1, (s - p.s) / (q.s - p.s || 1)))
  return { s, l: p.l + (q.l - p.l) * f, r: p.r + (q.r - p.r) * f }
}

function merge(list: Interval[], join = 0.05): Interval[] {
  const out: Interval[] = []
  for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + join) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

export function subtract(from: Interval, cut: readonly Interval[]): Interval[] {
  let out: Interval[] = [from]
  for (const [c, d] of cut)
    out = out.flatMap(([a, b]): Interval[] => (d <= a || c >= b ? [[a, b]] : ([[a, c], [d, b]] as Interval[]).filter(([p, q]) => q > p)))
  return out
}

/** The parts of a track that are not on the bank, by band. */
function raised(t: YardTrack): { a: number; b: number; band: 'ramp' | 'piers' }[] {
  const L = t.curve.length,
    at = (s: number) => bandOf(heightAt(t.curve, s))
  const n = Math.max(1, Math.ceil(L))
  const out: { a: number; b: number; band: 'ramp' | 'piers' }[] = []
  let from = 0,
    band = at(0)
  for (let i = 1, p = 0; i <= n; i++) {
    const q = (L * i) / n
    if (at(q) !== band) {
      let lo = p,
        hi = q
      for (let k = 0; k < 10; k++) {
        const mid = (lo + hi) / 2
        if (at(mid) === band) lo = mid
        else hi = mid
      }
      if (band !== 'bank' && hi - from > 0.3) out.push({ a: from, b: hi, band })
      from = hi
      band = at(q)
    }
    p = q
  }
  if (band !== 'bank' && L - from > 0.3) out.push({ a: from, b: L, band })
  return out
}

/** Which tracks have samples near a place, by 16 m square. */
function indexOf(tracks: readonly YardTrack[]) {
  const at = new Map<string, Set<YardTrack>>()
  for (const t of tracks) {
    const xz = t.curve.xz
    for (let i = 0; i < xz.length; i += 2) {
      const k = `${Math.floor(xz[i] / 16)},${Math.floor(xz[i + 1] / 16)}`
      let set = at.get(k)
      if (!set) at.set(k, (set = new Set()))
      set.add(t)
    }
  }
  return (x: number, z: number) => {
    const out = new Set<YardTrack>()
    for (let cx = Math.floor(x / 16) - 1; cx <= Math.floor(x / 16) + 1; cx++)
      for (let cz = Math.floor(z / 16) - 1; cz <= Math.floor(z / 16) + 1; cz++) for (const t of at.get(`${cx},${cz}`) ?? []) out.add(t)
    return out
  }
}

/** A track seen across the owner at one of its places. */
type Beside = { s: number; u: number; h: number; angle: number }

function besideAt(owner: YardTrack, o: YardTrack, s: number): Beside | null {
  const f = frameAt(owner.curve, s)
  const near = nearest(o.curve, f.x, f.z)
  if (near.d > SHARE_REACH) return null
  const g = frameAt(o.curve, near.s)
  const vx = g.x - f.x,
    vz = g.z - f.z,
    along = Math.abs(vx * f.dx + vz * f.dz)
  const end = near.s < 0.01 || near.s > o.curve.length - 0.01
  if (along > (end ? 0.5 : 2.5)) return null
  return { s: near.s, u: vz * f.dx - vx * f.dz, h: heightAt(o.curve, near.s), angle: Math.acos(Math.min(1, Math.abs(f.dx * g.dx + f.dz * g.dz))) }
}

/**
 * The decks of a yard. Turnout zones first, then each track from the longest: what it has above the
 * bank and not yet on a deck is cut into bays in its own frame, taking the tracks beside it along.
 */
export function planDecks(yard: Yard, zones: readonly YardZone[] = [], gone: ReadonlyMap<string, readonly Interval[]> = new Map()): Decks {
  const tracks = [...yard.tracks.values()].sort((p, q) => q.curve.length - p.curve.length || (p.id < q.id ? -1 : 1))
  const near = indexOf(tracks)
  const taken = new Map<string, Interval[]>()
  const took = (id: string, a: number, b: number) => taken.set(id, merge([...(taken.get(id) ?? []), [a, b]]))
  // What the line's deck carries (yard-handover.ts) is not the yard's.
  for (const [id, list] of gone) for (const [a, b] of list) took(id, a, b)
  const has = (id: string, s: number) => (taken.get(id) ?? []).some(([a, b]) => s > a + 0.05 && s < b - 0.05)
  const bays: DeckBay[] = []

  function lay(owner: YardTrack, a: number, b: number, band: 'ramp' | 'piers', zone?: YardZone) {
    const n = Math.max(1, Math.ceil((b - a) / BAY - 1e-6))
    for (let k = 0; k < n; k++) bay(owner, a + ((b - a) * k) / n, a + ((b - a) * (k + 1)) / n, band, zone)
  }

  function bay(owner: YardTrack, a: number, b: number, band: 'ramp' | 'piers', zone?: YardZone) {
    const n = Math.max(1, Math.ceil((b - a) / 3))
    const stations = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)
    const others = new Set<YardTrack>()
    for (const s of stations) {
      const f = frameAt(owner.curve, s)
      for (const o of near(f.x, f.z)) if (o !== owner) others.add(o)
    }
    const seen = new Map<YardTrack, (Beside | null)[]>()
    for (const o of others)
      seen.set(
        o,
        stations.map((s) => {
          const at = besideAt(owner, o, s)
          return at && !has(o.id, at.s) ? at : null
        }),
      )
    const own = stations.map((s): Beside => ({ s, u: 0, h: heightAt(owner.curve, s), angle: 0 }))
    const rows: (Beside | null)[][] = [own]
    const on: YardTrack[] = [owner]
    const forced = new Set(zone?.tracks.map((t) => t.id))
    for (let grown = true; grown; ) {
      grown = false
      for (const [o, row] of seen) {
        if (on.includes(o)) continue
        const close = row.some(
          (p, i) => !!p && rows.some((r) => !!r[i] && Math.abs(r[i]!.u - p.u) < SHARE_APART && Math.abs(r[i]!.h - p.h) <= SHARE_HEIGHT + 1e-6 && p.angle <= SHARE_ANGLE),
        )
        if (!close && !(forced.has(o.id) && row.some(Boolean))) continue
        on.push(o)
        rows.push(row)
        grown = true
      }
    }
    const members: DeckBay['members'] = []
    on.forEach((o, k) => {
      const at = rows[k].flatMap((p) => (p ? [p.s] : []))
      let lo = k ? Math.min(...at) : a,
        hi = k ? Math.max(...at) : b
      // No slivers left at an end, or between this and a deck already there.
      if (lo < SLIVER) lo = 0
      if (hi > o.curve.length - SLIVER) hi = o.curve.length
      for (const [p, q] of taken.get(o.id) ?? []) {
        if (Math.abs(lo - q) < SLIVER) lo = q
        if (Math.abs(hi - p) < SLIVER) hi = p
      }
      if (hi - lo < 0.05) return
      const planned = zones.flatMap((z) => z.tracks.filter((t) => t.id === o.id).map((t): Interval => [t.a, t.b]))
      members.push({ id: o.id, a: lo, b: hi, rails: subtract([lo, hi], planned).filter(([p, q]) => q - p > 0.01) })
    })
    // Where a track does not reach, the width it last had is kept.
    const filled = rows.map((row) => {
      let last = row.find(Boolean)?.u ?? 0
      return row.map((p) => (last = p ? p.u : last))
    })
    const cross = stations.map((s, i): Cross => ({ s, l: Math.min(...filled.map((r) => r[i])), r: Math.max(...filled.map((r) => r[i])) }))
    for (const m of members) took(m.id, m.a, m.b)
    bays.push({ owner: owner.id, band, a, b, members, cross, shared: members.length > 1, joinA: false, joinB: false })
  }

  for (const zone of zones) {
    const owner = yard.tracks.get(zone.owner)
    if (!owner) continue
    for (const r of raised(owner)) {
      const a = Math.max(r.a, zone.a),
        b = Math.min(r.b, zone.b)
      if (b - a < 0.3) continue
      for (const [p, q] of subtract([a, b], taken.get(owner.id) ?? [])) lay(owner, p, q, r.band, zone)
    }
  }
  // A link's way is on its tracks' decks only.
  for (const t of tracks)
    for (const r of t.link ? [] : raised(t))
      for (const [a, b] of subtract([r.a, r.b], taken.get(t.id) ?? []))
        if (b - a >= 0.6) lay(t, a, b, r.band)
        else took(t.id, a, b)

  const carries = (id: string, s: number, not: DeckBay) =>
    !!gone.get(id)?.some(([a, b]) => s >= a - 0.01 && s <= b + 0.01) || bays.some((o) => o !== not && o.members.some((m) => m.id === id && s >= m.a - 0.01 && s <= m.b + 0.01))
  for (const bay of bays) {
    bay.joinA = bay.a > 0.6 && !!carries(bay.owner, bay.a - 0.5, bay)
    bay.joinB = bay.b < yard.tracks.get(bay.owner)!.curve.length - 0.6 && !!carries(bay.owner, bay.b + 0.5, bay)
  }
  return { bays, piers: piersOf(yard, bays), deck: taken }
}

/** A pier at both ends of every bay on piers, one where girders meet; none where a ramp holds the end. */
function piersOf(yard: Yard, bays: readonly DeckBay[]): DeckPier[] {
  const world = (t: YardTrack, s: number, u: number) => {
    const f = frameAt(t.curve, s)
    return { x: f.x - f.dz * u, z: f.z + f.dx * u }
  }
  const onRamp: { x: number; z: number; h: number }[] = []
  for (const bay of bays)
    if (bay.band === 'ramp')
      for (const s of [bay.a, bay.b]) {
        const t = yard.tracks.get(bay.owner)!
        onRamp.push({ ...world(t, s, 0), h: heightAt(t.curve, s) })
      }
  type End = { bay: DeckBay; t: YardTrack; s: number; dir: 1 | -1; x: number; z: number; h: number }
  const groups: End[][] = []
  for (const bay of bays) {
    if (bay.band !== 'piers') continue
    const t = yard.tracks.get(bay.owner)!
    for (const [s, dir] of [
      [bay.a, 1],
      [bay.b, -1],
    ] as const) {
      // Where it goes on from a station's service line the station carries the deck.
      if (t.ports?.some((p) => (p.end === 'start' ? s < 0.5 : s > t.curve.length - 0.5))) continue
      const c = crossAt(bay, s)
      const end: End = { bay, t, s, dir, ...world(t, s, (c.l + c.r) / 2), h: heightAt(t.curve, s) }
      if (onRamp.some((r) => Math.abs(r.h - end.h) < 1 && Math.hypot(r.x - world(t, s, 0).x, r.z - world(t, s, 0).z) < 1)) continue
      // One pier where ends of the same track meet, however much wider one deck is than the other.
      const g = groups.find(
        (g) =>
          Math.abs(g[0].h - end.h) < 1 &&
          g.some((o) =>
            o.bay.members.some((m) => {
              if (!bay.members.some((q) => q.id === m.id)) return false
              const c = yard.tracks.get(m.id)!.curve
              return Math.abs(nearest(c, o.x, o.z).s - nearest(c, end.x, end.z).s) < 2.5 && Math.hypot(o.x - end.x, o.z - end.z) < SHARE_REACH
            }),
          ),
      )
      if (g) g.push(end)
      else groups.push([end])
    }
  }
  return groups.map((g) => {
    // In the frame of the widest deck that ends here.
    g.sort((p, q) => q.bay.members.length - p.bay.members.length)
    const { t, s: q, dir, bay } = g[0]
    // A lone girder end has its pier wholly under it.
    const s = g.length === 1 ? q + dir * Math.min(0.9, (bay.b - bay.a) / 2) : q
    const f = frameAt(t.curve, s)
    const bearings: DeckPier['bearings'] = []
    for (const e of g) {
      const at = e.s + e.dir * 0.55
      const c = crossAt(e.bay, at),
        e2 = halfOf(e.bay, c)
      const b = e.bay.shared ? e2 - 2.485 : 1.25
      const half = b > 1.5 ? b - 0.9 : Math.max(0.4, b - 0.55)
      const n = e.bay.shared ? Math.max(1, Math.ceil((2 * half) / 6 - 1e-6)) : 1
      for (let k = 0; k <= n; k++) {
        const w = world(e.t, at, (c.l + c.r) / 2 - half + (2 * half * k) / n)
        const along = (w.x - f.x) * f.dx + (w.z - f.z) * f.dz,
          u = (w.z - f.z) * f.dx - (w.x - f.x) * f.dz
        const p = { s: s + along, u, depth: depthOf(e.bay.shared) }
        if (!bearings.some((o) => Math.hypot(o.s - p.s, o.u - p.u) < 0.3)) bearings.push(p)
      }
    }
    const us = bearings.map((b) => b.u),
      mid = (Math.min(...us) + Math.max(...us)) / 2
    const ids = [...new Set(g.flatMap((e) => e.bay.members.map((m) => m.id)))]
    return { owner: t.id, ids, s, x: f.x - f.dz * mid, z: f.z + f.dx * mid, bearings }
  })
}

/** Is a carriageway within `r` of the place? */
export type OnRoad = (x: number, z: number, r: number) => boolean

/** Piers on a road, and tracks that cross with too little room between. `only`: just that track's. */
export function structureWarnings(yard: Yard, decks: Decks, onRoad?: OnRoad, only?: string): YardWarning[] {
  const out: YardWarning[] = []
  if (onRoad)
    for (const p of decks.piers)
      for (const id of p.ids)
        if ((!only || id === only) && onRoad(p.x, p.z, 1.35)) out.push({ id, x: p.x, z: p.z, text: 'pier on a carriageway' })
  overlaps(yard, decks, out, only)
  type Seg = { t: YardTrack; a: number; b: number; x0: number; z0: number; x1: number; z1: number }
  const cells = new Map<string, Seg[]>()
  const done = new Set<string>()
  for (const t of yard.tracks.values()) {
    const c = t.curve,
      n = c.xz.length / 2
    const own: [string, Seg][] = []
    for (let i = 0; i + 1 < n; i += 4) {
      const j = Math.min(n - 1, i + 4)
      const seg: Seg = { t, a: i * c.step, b: Math.min(c.length, j * c.step), x0: c.xz[2 * i], z0: c.xz[2 * i + 1], x1: c.xz[2 * j], z1: c.xz[2 * j + 1] }
      const keys = new Set([`${Math.floor(seg.x0 / 16)},${Math.floor(seg.z0 / 16)}`, `${Math.floor(seg.x1 / 16)},${Math.floor(seg.z1 / 16)}`])
      for (const key of keys)
        for (const o of cells.get(key) ?? []) {
          const pair = o.t.id + ' ' + t.id
          if (done.has(pair) || (only && only !== t.id && only !== o.t.id)) continue
          const rx = seg.x1 - seg.x0,
            rz = seg.z1 - seg.z0,
            sx = o.x1 - o.x0,
            sz = o.z1 - o.z0
          const den = rx * sz - rz * sx
          // Nearly parallel is running together, not crossing.
          if (Math.abs(den) < 0.05 * Math.hypot(rx, rz) * Math.hypot(sx, sz)) continue
          const f = ((o.x0 - seg.x0) * sz - (o.z0 - seg.z0) * sx) / den,
            g = ((o.x0 - seg.x0) * rz - (o.z0 - seg.z0) * rx) / den
          if (f < 0 || f > 1 || g < 0 || g > 1) continue
          const s = seg.a + (seg.b - seg.a) * f,
            q = o.a + (o.b - o.a) * g
          // An end on another track is a join.
          if (s < 3 || s > c.length - 3 || q < 3 || q > o.t.curve.length - 3) continue
          const between = Math.abs(heightAt(c, s) - heightAt(o.t.curve, q))
          if (between >= CLEAR) continue
          done.add(pair)
          const x = seg.x0 + rx * f,
            z = seg.z0 + rz * f
          for (const [id, other] of [
            [t.id, o.t.id],
            [o.t.id, t.id],
          ])
            if (!only || id === only) out.push({ id, x, z, text: `crosses ${other} with ${between.toFixed(1)} m between, under ${CLEAR} m` })
        }
      for (const key of keys) own.push([key, seg])
    }
    for (const [key, seg] of own) {
      let list = cells.get(key)
      if (!list) cells.set(key, (list = []))
      list.push(seg)
    }
  }
  return out
}

/** Decks side by side at other heights run into each other: they are not one deck. */
function overlaps(yard: Yard, decks: Decks, out: YardWarning[], only?: string) {
  const done = new Set<string>()
  for (const p of decks.bays)
    for (const q of decks.bays) {
      const pair = p.owner + ' ' + q.owner
      if (p === q || p.owner === q.owner || done.has(pair) || done.has(q.owner + ' ' + p.owner)) continue
      if (only && only !== p.owner && only !== q.owner) continue
      if (p.members.some((m) => q.members.some((n) => n.id === m.id && m.a < n.b - 0.5 && m.b > n.a + 0.5))) continue
      const a = yard.tracks.get(p.owner)!,
        b = yard.tracks.get(q.owner)!
      for (const f of [0.25, 0.5, 0.75]) {
        const s = p.a + (p.b - p.a) * f
        const at = besideAt(a, b, s)
        if (!at || at.angle > 3 * SHARE_ANGLE || at.s < q.a || at.s > q.b) continue
        const between = Math.abs(at.h - heightAt(a.curve, s))
        const c = crossAt(p, s),
          off = Math.abs(at.u - (c.l + c.r) / 2)
        if (between <= SHARE_HEIGHT || between >= 2.5 || off > halfOf(p, c) + halfOf(q, crossAt(q, at.s)) - 0.05) continue
        done.add(pair)
        const w = frameAt(a.curve, s)
        for (const [id, other] of [
          [p.owner, q.owner],
          [q.owner, p.owner],
        ])
          if (!only || id === only) out.push({ id, x: w.x, z: w.z, text: `its deck runs into ${other}'s, ${between.toFixed(1)} m apart in height: level them or part them` })
        break
      }
    }
}

/** The track with these points at height `h` (null: inherited); `h` is left out when no point has one. */
export function withHeights<T extends { line: readonly number[]; h?: (number | null)[] }>(t: T, points: readonly number[], h: (was: number) => number | null): T {
  const n = t.line.length / 2
  const was = fillHeights(t.line, t.h)
  const next: (number | null)[] = Array.from({ length: n }, (_, i) => t.h?.[i] ?? null)
  for (const i of points) if (i >= 0 && i < n) next[i] = h(was[i])
  const out = { ...t, h: next }
  if (next.every((v) => v === null)) delete (out as { h?: unknown }).h
  return out
}
