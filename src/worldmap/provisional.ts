// A stand-in for the finished roads where they are not yet as the map data has them: while something is
// dragged, and until the solver answers. The finished edges of those roads are taken out and each is drawn
// from its line, with the widths the solver gave it where they were not changed. The crossings at their
// ends are the finished ones, moved along. For the 2D map. Pure and tested.
import { LINK_WIDTH, METRO, PRESETS } from '../roads/presets.ts'
import { type Junction, type Profile, type RoadEdge, type RoadIsland, type RoadNetwork, widthsAt } from '../roads/types.ts'
import { bandOf, spaced } from './band.ts'
import { inside } from './hold.ts'
import { middleWidth, noseRing } from './nose.ts'
import { chain, placeAt, project } from './roadedit.ts'
import { footAt, medianOf, sidesAt } from './roadwidth.ts'
import { openOf, opened, type Retouched, sameShape } from './trial.ts'
import type { Ring, Road } from './types.ts'

/** A road as the network has it (was) and as it is to be shown (now); one of them is missing for a road that is new or gone. */
export type Stale = { id: string; was?: Road; wasLine?: Ring; now?: Road; line?: Ring }
export type Provisional = {
  /** What is taken out of the network, and what is left of it: the same object for as long as the same roads are stale. */
  base: Retouched
  /** The stale roads and their crossings as they are now. */
  live: RoadNetwork
}

const NEAR = 2.5,
  NEAR_METRO = 6
/** Metres between the places where an edge is held against a line. */
const STEP = 2
/** Metres between the points of a stand-in edge: how exactly it stops at a crossing. */
const FINE = 1
/** Ends this close that head into one another are one place on the road. */
const MEET = 2.5
/** Metres over which a stand-in edge eases into what it meets. */
const EASE = 15
/** Metres of the last bit of a stand-in edge that is turned so that both sides are cut at one angle. */
const MITRE = 0.05
/** How far a stand-in's kerbs may be off a straight taper before it is cut there, metres. */
const BENT = 0.1

const sameLine = (a: Ring, b: Ring) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.01)
const mouthsSet = (r: Road) => `${r.ends?.a?.at}/${r.ends?.b?.at}`
export function changedRoad(was: Road | undefined, wasLine: Ring | undefined, now: Road | undefined, line: Ring | undefined): boolean {
  if (!wasLine || !line) return !!wasLine !== !!line
  return !sameLine(wasLine, line) || (!!was && !!now && was !== now && (!sameShape(was, now) || mouthsSet(was) !== mouthsSet(now)))
}

/** A measure of the finished road at a share of its old line, left and right as the road runs. */
type Sample = { f: number; median: number; left: number; right: number; footLeft: number; footRight: number }
type Box = [number, number, number, number]
const boxOf = (p: ArrayLike<number>): Box => {
  const out: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 2) {
    out[0] = Math.min(out[0], p[i])
    out[1] = Math.min(out[1], p[i + 1])
    out[2] = Math.max(out[2], p[i])
    out[3] = Math.max(out[3], p[i + 1])
  }
  return out
}
const overlaps = (a: Box, b: Box, pad: number) => a[2] >= b[0] - pad && a[0] <= b[2] + pad && a[3] >= b[1] - pad && a[1] <= b[3] + pad
const middleOf = (island: RoadIsland): [number, number] => {
  const p = island.strip?.points ?? island.ring,
    k = 2 * (p.length >> 2)
  return [p[k], p[k + 1]]
}
const endOf = (line: Ring, end: 'a' | 'b'): [number, number] => (end === 'a' ? [line[0], line[1]] : [line[line.length - 2], line[line.length - 1]])

type Base = Retouched & {
  samples: Map<string, Sample[]>
  /** The crossings at the ends of the stale roads, and the islands to be put back by hand. */
  junctions: Junction[]
  islands_: RoadIsland[]
}

export function createProvisional() {
  let network: RoadNetwork | null = null,
    boxes: Box[] = [],
    junctionBoxes: Box[] = []
  let key = '',
    base: Base | null = null
  const empty: Base = { gone: new Set(), edges: [], islands: [], samples: new Map(), junctions: [], islands_: [] }

  const junctionAt = (x: number, z: number) => network!.junctions.find((j, i) => x >= junctionBoxes[i][0] && x <= junctionBoxes[i][2] && z >= junctionBoxes[i][1] && z <= junctionBoxes[i][3] && inside(j.outline, x, z))

  /** Takes the stretches that run along the old lines out of the network, and notes how wide they were. */
  function cut(stale: readonly Stale[]): Base {
    const net = network!
    const old = stale.flatMap((s) => (s.wasLine ? [{ id: s.id, line: s.wasLine, at: chain(s.wasLine), box: boxOf(s.wasLine) }] : []))
    const gone = new Set<RoadEdge | RoadIsland>(),
      edges: RoadEdge[] = [],
      samples = new Map<string, Sample[]>(old.map((r) => [r.id, []]))
    net.edges.forEach((e, index) => {
      const reach = e.profile.medianType === 'metro-rail' ? NEAR_METRO : NEAR
      const close = old.filter((r) => overlaps(boxes[index], r.box, reach))
      if (!close.length) return
      const p = e.points
      const { pts, s, seg } = spaced(p, STEP)
      const total = s[s.length - 1]
      const at = (list: Float32Array, i: number) => {
        const j = seg[i],
          len = Math.hypot(p[2 * j + 2] - p[2 * j], p[2 * j + 3] - p[2 * j + 1]) || 1
        const t = Math.min(1, Math.hypot(pts[2 * i] - p[2 * j], pts[2 * i + 1] - p[2 * j + 1]) / len)
        return list[j] + (list[j + 1] - list[j]) * t
      }
      const on: boolean[] = []
      for (let i = 0; i + 1 < s.length; i++) {
        const x = (pts[2 * i] + pts[2 * i + 2]) / 2,
          z = (pts[2 * i + 1] + pts[2 * i + 3]) / 2,
          dx = (pts[2 * i + 2] - pts[2 * i]) / (s[i + 1] - s[i]),
          dz = (pts[2 * i + 3] - pts[2 * i + 1]) / (s[i + 1] - s[i])
        let hit = false
        for (const r of close) {
          const q = project(r.line, x, z),
            length = r.at[r.at.length - 1] || 1
          // Past the end of a line is the road that carries on from there.
          if (q.d > (q.s > 0.01 && q.s < length - 0.01 ? reach : 0.5)) continue
          const tx = r.line[2 * q.seg + 2] - r.line[2 * q.seg],
            tz = r.line[2 * q.seg + 3] - r.line[2 * q.seg + 1],
            dot = tx * dx + tz * dz
          if (Math.abs(dot) < 0.8 * Math.hypot(tx, tz)) continue
          hit = true
          const w = widthsAt(e.profile, (s[i] + s[i + 1]) / 2, total)
          const l = at(e.footLeft, i),
            rt = at(e.footRight, i)
          samples.get(r.id)!.push({ f: q.s / length, median: w.median, left: dot < 0 ? w.right : w.left, right: dot < 0 ? w.left : w.right, footLeft: dot < 0 ? rt : l, footRight: dot < 0 ? l : rt })
          break
        }
        on.push(hit)
      }
      if (!on.includes(true)) return
      gone.add(e)
      for (let from = 0; from < on.length; ) {
        let to = from + 1
        while (to < on.length && on[to] === on[from]) to++
        if (!on[from]) {
          const list = (make: (i: number) => number) => Float32Array.from({ length: to - from + 1 }, (_, k) => make(from + k))
          const a = widthsAt(e.profile, s[from], total),
            b = widthsAt(e.profile, s[to], total)
          edges.push({
            ...e,
            points: Float32Array.from(pts.slice(2 * from, 2 * to + 2)),
            heights: list((i) => at(e.heights, i)),
            footLeft: list((i) => at(e.footLeft, i)),
            footRight: list((i) => at(e.footRight, i)),
            along: e.along + s[from],
            profile: e.profile.end ? { ...e.profile, median: a.median, left: a.left, right: a.right, end: b } : e.profile,
          })
        }
        from = to
      }
    })
    for (const list of samples.values()) list.sort((a, b) => a.f - b.f)

    const junctions = new Set<Junction>()
    for (const s of stale)
      for (const end of ['a', 'b'] as const) {
        const line = s.wasLine ?? s.line!
        const j = junctionAt(...endOf(line, end))
        if (j) junctions.add(j)
      }
    const islands_ = net.islands.filter((island) => {
      if (island.circle) return false
      const [x, z] = middleOf(island)
      return [...junctions].some((j) => inside(j.outline, x, z)) || old.some((r) => project(r.line, x, z).d <= NEAR)
    })
    for (const j of junctions) gone.add(j as unknown as RoadIsland)
    for (const i of islands_) gone.add(i)
    return { gone, edges, islands: [], samples, junctions: [...junctions], islands_ }
  }

  /** The widths a stale road has at a share of its way: the finished ones where its data says the same. */
  function measurer(s: Stale, b: Base) {
    const was = s.was,
      now = s.now!
    const samples = was ? b.samples.get(s.id) : undefined
    return (f: number): Sample => {
      let found: Sample | null = null
      if (samples?.length) {
        let i = samples.findIndex((v) => v.f >= f)
        if (i < 0) i = samples.length - 1
        found = i && f - samples[i - 1].f < samples[i].f - f ? samples[i - 1] : samples[i]
      }
      const preset = PRESETS[now.type] ?? PRESETS.residential
      const same = (of: (r: Road) => unknown) => !!found && !!was && JSON.stringify(of(was)) === JSON.stringify(of(now))
      const kind = same((r) => [r.type, r.link])
      const keepMedian = same(medianOf) && !was?.inset && !now.inset
      const mid = keepMedian ? found!.median : now.metro ? METRO.median : middleWidth(now)
      let left: number, right: number
      if (keepMedian && kind && same((r) => [r.ends?.a?.left, r.ends?.a?.right, r.ends?.b?.left, r.ends?.b?.right])) ({ left, right } = found!)
      else {
        const sides = sidesAt(now, f)
        const auto = now.link && !sides.set ? { left: (LINK_WIDTH + mid) / 2, right: (LINK_WIDTH + mid) / 2 } : sides
        left = Math.max(1, auto.left - mid / 2)
        right = Math.max(1, auto.right - mid / 2)
      }
      let footLeft: number, footRight: number
      if (kind && same((r) => [r.internal, r.ends?.a?.foot, r.ends?.b?.foot])) ({ footLeft, footRight } = found!)
      else {
        const set = now.ends?.a?.foot !== undefined || now.ends?.b?.foot !== undefined
        footLeft = footRight = set ? footAt(now, f) : now.internal ? 0 : now.metro ? METRO.foot : now.link ? Math.min(2, preset.foot) : preset.foot
      }
      return { f, median: mid, left, right, footLeft, footRight }
    }
  }

  /** An end of an edge as seen going out of it: where it is, which way it goes, its kerbs and footpaths. */
  type Section = { x: number; z: number; dx: number; dz: number; kl: number; kr: number; fl: number; fr: number }
  const section = (p: ArrayLike<number>, at: number, from: number, w: { median: number; left: number; right: number }, footLeft: number, footRight: number, back: boolean): Section => {
    const x = p[2 * at],
      z = p[2 * at + 1],
      l = Math.hypot(x - p[2 * from], z - p[2 * from + 1]) || 1
    const left = w.median / 2 + w.left,
      right = w.median / 2 + w.right
    // Going out of an edge's first point, its left is on the right.
    const [kl, kr, fl, fr] = back ? [right, left, footRight, footLeft] : [left, right, footLeft, footRight]
    return { x, z, dx: (x - p[2 * from]) / l, dz: (z - p[2 * from + 1]) / l, kl, kr, fl, fr }
  }
  const meets = (a: Section, b: Section) => Math.hypot(a.x - b.x, a.z - b.z) < MEET && a.dx * b.dx + a.dz * b.dz < -0.8

  /** The ends of the finished edges that stay, near a place. */
  function keptAt(b: Base, x: number, z: number): Section[] {
    const near = [...network!.edges.filter((e, i) => !b.gone.has(e) && overlaps(boxes[i], [x, z, x, z], MEET)), ...b.edges]
    return near.flatMap((e) => {
      const p = e.points,
        n = p.length / 2
      let total = 0
      for (let i = 1; i < n; i++) total += Math.hypot(p[2 * i] - p[2 * i - 2], p[2 * i + 1] - p[2 * i - 1])
      return [
        section(p, 0, 1, widthsAt(e.profile, 0, total), e.footLeft[0], e.footRight[0], true),
        section(p, n - 1, n - 2, widthsAt(e.profile, total, total), e.footLeft[n - 1], e.footRight[n - 1], false),
      ]
    })
  }

  type Drawn = { now: Road; line: Ring; pts: number[]; s: number[]; feet: Sample[]; first: number; last: number; ends: ('a' | 'b')[]; mitre: { a?: [number, number]; b?: [number, number] } }

  /**
   * Makes the stand-ins share their end cross-sections: with a finished edge that stays, or half way with
   * another stand-in. The change in place, kerbs and footpaths fades out along the road.
   */
  function stitch(drawn: readonly Drawn[], b: Base) {
    const sectionOf = (d: Drawn, end: 'a' | 'b') => {
      const [at, from] = end === 'a' ? [d.first, d.first + 1] : [d.last, d.last - 1]
      const f = d.feet[at - d.first]
      return section(d.pts, at, from, f, f.footLeft, f.footRight, end === 'a')
    }
    const made = drawn.flatMap((d) => d.ends.map((end) => ({ d, end, at: sectionOf(d, end) })))
    const moves = made.flatMap((m) => {
      const kept = keptAt(b, m.at.x, m.at.z)
      const other = kept.find((v) => meets(m.at, v)) ?? made.find((v) => v.d !== m.d && meets(m.at, v.at))?.at
      if (!other) return []
      const share = kept.includes(other) ? 1 : 0.5
      // What is on the left going out of one is on the right going out of the other.
      const by = (mine: number, theirs: number) => (theirs - mine) * share
      // Out of this one, the same way for both: their ends are cut at one angle.
      const tx = share === 1 ? -other.dx : m.at.dx - other.dx,
        tz = share === 1 ? -other.dz : m.at.dz - other.dz,
        l = Math.hypot(tx, tz) || 1
      m.d.mitre[m.end] = [tx / l, tz / l]
      return [{ ...m, x: by(m.at.x, other.x), z: by(m.at.z, other.z), kl: by(m.at.kl, other.kr), kr: by(m.at.kr, other.kl), fl: by(m.at.fl, other.fr), fr: by(m.at.fr, other.fl) }]
    })
    for (const { d, end, x, z, kl, kr, fl, fr } of moves) {
      const back = end === 'a',
        from = back ? d.s[d.first] : d.s[d.last],
        // Two ends of a short road each keep to their own half.
        over = Math.min(EASE, (d.s[d.last] - d.s[d.first]) / d.ends.length)
      for (let i = d.first; i <= d.last; i++) {
        const w = Math.max(0, 1 - Math.abs(d.s[i] - from) / (over || 1))
        if (!w) continue
        d.pts[2 * i] += x * w
        d.pts[2 * i + 1] += z * w
        const f = d.feet[i - d.first]
        d.feet[i - d.first] = {
          ...f,
          left: f.left + (back ? kr : kl) * w,
          right: f.right + (back ? kl : kr) * w,
          footLeft: Math.max(0, f.footLeft + (back ? fr : fl) * w),
          footRight: Math.max(0, f.footRight + (back ? fl : fr) * w),
        }
      }
    }
  }

  /** Where to cut a run of widths so that between two cuts each changes about evenly. */
  function cutsOf(feet: readonly Sample[], s: readonly number[]): number[] {
    const cuts = [0, feet.length - 1]
    const split = (i: number, j: number) => {
      let far = BENT,
        worst = -1
      for (let k = i + 1; k < j; k++) {
        const f = (s[k] - s[i]) / (s[j] - s[i] || 1)
        const off = Math.max(...(['median', 'left', 'right'] as const).map((v) => Math.abs(feet[k][v] - feet[i][v] - (feet[j][v] - feet[i][v]) * f)))
        if (off > far) [far, worst] = [off, k]
      }
      if (worst < 0) return
      cuts.push(worst)
      split(i, worst)
      split(worst, j)
    }
    split(0, feet.length - 1)
    return cuts.sort((a, b) => a - b)
  }

  function draw(stale: readonly Stale[], b: Base): RoadNetwork {
    type End = { s: Stale; end: 'a' | 'b'; j: Junction; dx: number; dz: number }
    const ends: End[] = []
    for (const s of stale)
      for (const end of ['a', 'b'] as const) {
        const from = endOf(s.wasLine ?? s.line!, end)
        const j = b.junctions.find((v) => inside(v.outline, ...from))
        if (!j) continue
        const to = s.line ? endOf(s.line, end) : from
        ends.push({ s, end, j, dx: to[0] - from[0], dz: to[1] - from[1] })
      }

    /** Each crossing as it is now: moved with its point, and drawn out to a mouth that was moved. */
    const moved = new Map<Junction, Junction>(),
      shifts = new Map<Junction, [number, number]>()
    for (const j of b.junctions) {
      const e = ends.find((v) => v.j === j && Math.hypot(v.dx, v.dz) > 0.02)
      const [dx, dz] = e ? [e.dx, e.dz] : [0, 0]
      shifts.set(j, [dx, dz])
      const stretches: ((x: number, z: number) => [number, number])[] = []
      for (const v of ends) {
        const { was, wasLine, now, line } = v.s
        if (v.j !== j || !was || !wasLine || !now || !line || was === now) continue
        const out = leaves(wasLine, v.end, j.outline)
        const samples = b.samples.get(v.s.id)
        if (!out || !samples?.length) continue
        // How far the mouth and each of its kerbs have gone.
        const to = now.ends?.[v.end]?.at,
          by = to === undefined || was.ends?.[v.end]?.at === to ? 0 : to - (was.ends?.[v.end]?.at ?? out.s)
        const old = samples[v.end === 'a' ? 0 : samples.length - 1],
          length = chain(wasLine).at(-1)!,
          made = measurer(v.s, b)(v.end === 'a' ? out.s / length : 1 - out.s / length)
        const half = (m: Sample, side: 'left' | 'right') => m.median / 2 + m[side]
        const wider = { left: half(made, 'left') - half(old, 'left'), right: half(made, 'right') - half(old, 'right') }
        if (!by && Math.abs(wider.left) < 0.05 && Math.abs(wider.right) < 0.05) continue
        const reach = Math.max(half(old, 'left') + old.footLeft, half(old, 'right') + old.footRight) + 1.5
        stretches.push((x, z) => {
          const along = (x - out.x) * out.tx + (z - out.z) * out.tz,
            across = (x - out.x) * out.tz - (z - out.z) * out.tx
          if (Math.abs(along) >= 1.5 || Math.abs(across) >= reach) return [0, 0]
          // Seen going out, the left of a road's second end is its right.
          const d = wider[across > 0 === (v.end === 'a') ? 'left' : 'right'] * Math.sign(across)
          return [out.tx * by + out.tz * d, out.tz * by - out.tx * d]
        })
      }
      const shift = (ring: Float32Array) => {
        const out = ring.slice()
        for (let i = 0; i < ring.length; i += 2) {
          let x = ring[i],
            z = ring[i + 1]
          for (const f of stretches) {
            const [ax, az] = f(ring[i], ring[i + 1])
            x += ax
            z += az
          }
          out[i] = x + dx
          out[i + 1] = z + dz
        }
        return out
      }
      // The cap of a dead end turns with its road, about the road's end.
      const dead = j.cap ? ends.find((v) => v.j === j && v.s.wasLine && v.s.line) : undefined
      let place = shift
      if (dead) {
        const before = dead.s.wasLine!,
          after = dead.s.line!
        const heading = (l: Ring) => (dead.end === 'a' ? Math.atan2(l[1] - l[3], l[0] - l[2]) : Math.atan2(l[l.length - 1] - l[l.length - 3], l[l.length - 2] - l[l.length - 4]))
        const turn = heading(after) - heading(before),
          cos = Math.cos(turn),
          sin = Math.sin(turn),
          [ox, oz] = endOf(before, dead.end),
          [nx, nz] = endOf(after, dead.end)
        place = (ring) => {
          const out = shift(ring)
          for (let i = 0; i < out.length; i += 2) {
            const x = out[i] - dx - ox,
              z = out[i + 1] - dz - oz
            out[i] = nx + x * cos - z * sin
            out[i + 1] = nz + x * sin + z * cos
          }
          return out
        }
      }
      moved.set(j, { ...j, outline: place(j.outline), corners: j.corners.map((c) => ({ ...c, ring: place(c.ring) })) })
    }

    const edges: RoadEdge[] = [],
      islands: RoadIsland[] = [],
      drawn: Drawn[] = []
    for (const s of stale) {
      const { now, line, was } = s
      if (!now || !line || line.length < 4) continue
      const spots = spaced(line, FINE)
      const total = spots.s[spots.s.length - 1]
      const crossing = (end: 'a' | 'b') => {
        const found = ends.find((e) => e.s === s && e.end === end)
        return found && moved.get(found.j)!.outline
      }
      const ja = crossing('a'),
        jb = crossing('b')
      let first = 0,
        last = spots.s.length - 1
      if (ja) while (first < last && inside(ja, spots.pts[2 * first], spots.pts[2 * first + 1])) first++
      if (jb) while (last > first && inside(jb, spots.pts[2 * last], spots.pts[2 * last + 1])) last--
      // A point further in, so that no gap shows between the road and its crossing.
      if (ja && first) first--
      if (jb && last < spots.s.length - 1) last++

      // The median that runs on into a crossing to a place set by hand.
      const median = medianOf(now)
      for (const end of ['a', 'b'] as const) {
        const tip = now.ends?.[end]?.at,
          from = end === 'a' ? spots.s[first] : total - spots.s[last]
        if (tip === undefined || !median) continue
        const pairs: [number, number][] = []
        for (let i = 0; i < line.length; i += 2) pairs.push([line[i], line[i + 1]])
        const ring = noseRing(end === 'a' ? pairs : pairs.reverse(), from, { s: tip, off: 0 }, median / 2)
        if (ring) islands.push({ ring: Float32Array.from(ring.flat()) })
      }
      if (last <= first) continue

      const measure = measurer(s, b)
      const feet = Array.from({ length: last - first + 1 }, (_, k) => measure(spots.s[first + k] / total))
      drawn.push({ now, line, pts: spots.pts.slice(), s: spots.s, feet, first, last, mitre: {}, ends: [...(ja ? [] : (['a'] as const)), ...(jb ? [] : (['b'] as const))] })
    }
    stitch(drawn, b)

    for (const { now, line, pts, s, feet, first, last, mitre } of drawn) {
      const preset = PRESETS[now.type] ?? PRESETS.residential
      const open = openOf(now, line)
      const isOpen = (v: number) => open.some(([a, c]) => v > a && v < c)
      for (let from = first; from < last; ) {
        const shut = isOpen((s[from] + s[from + 1]) / 2)
        let end = from + 1
        while (end < last && isOpen((s[end] + s[end + 1]) / 2) === shut) end++
        const cuts = cutsOf(feet.slice(from - first, end - first + 1), s.slice(from, end + 1))
        for (let n = 1; n < cuts.length; n++) {
          const i = from + cuts[n - 1],
            j = from + cuts[n]
          const list = (make: (k: number) => number) => Float32Array.from({ length: j - i + 1 }, (_, k) => make(i + k))
          const a = feet[i - first],
            c = feet[j - first]
          let profile: Profile = {
            median: a.median,
            left: a.left,
            right: a.right,
            medianType: now.metro ? 'metro-rail' : a.median || c.median ? (now.fence ? 'fence' : 'wall') : 'none',
            paintedKerb: preset.paintedKerb && !now.internal,
            marked: preset.marked && !now.link && !now.internal,
            surface: now.surface,
            internal: now.internal,
            end: { median: c.median, left: c.left, right: c.right },
            even: true,
          }
          if (shut) profile = opened(profile)
          const points = pts.slice(2 * i, 2 * j + 2),
            footLeft = [...list((k) => feet[k - first].footLeft)],
            footRight = [...list((k) => feet[k - first].footRight)]
          if (i === first && mitre.a) {
            const [tx, tz] = mitre.a
            points.splice(2, 0, points[0] - tx * MITRE, points[1] - tz * MITRE)
            footLeft.splice(1, 0, footLeft[0])
            footRight.splice(1, 0, footRight[0])
          }
          if (j === last && mitre.b) {
            const [tx, tz] = mitre.b,
              n = points.length
            points.splice(n - 2, 0, points[n - 2] - tx * MITRE, points[n - 1] - tz * MITRE)
            footLeft.splice(-1, 0, footLeft.at(-1)!)
            footRight.splice(-1, 0, footRight.at(-1)!)
          }
          edges.push({
            id: edges.length,
            points: Float32Array.from(points),
            heights: new Float32Array(footLeft.length),
            footLeft: Float32Array.from(footLeft),
            footRight: Float32Array.from(footRight),
            along: s[i],
            rank: preset.rank,
            profile,
          })
        }
        from = end
      }
    }

    for (const island of b.islands_) {
      const [x, z] = middleOf(island)
      const j = b.junctions.find((v) => inside(v.outline, x, z))
      const [dx, dz] = (j && shifts.get(j)) || [0, 0]
      const near = stale.find((s) => s.wasLine && project(s.wasLine, x, z).d <= NEAR)
      const was = near?.was,
        now = near?.now
      const shift = (p: Float32Array) => p.map((v, i) => v + (i % 2 ? dz : dx))
      const { strip } = island
      // A road moved away from under it, and no crossing to take it along.
      if (!dx && !dz && near && (!near.line || !sameLine(near.wasLine!, near.line))) continue
      if (strip && strip.type !== 'metro-rail' && was && now && middleWidth(was) !== middleWidth(now)) {
        const half = middleWidth(now) / 2
        if (!half) continue
        const points = shift(strip.points)
        const { left, right } = bandOf(points, () => ({ left: half, right: half, footLeft: 0, footRight: 0 }))
        const back: number[] = []
        for (let i = right.length - 2; i >= 0; i -= 2) back.push(right[i], right[i + 1])
        islands.push({ ring: Float32Array.from([...left, ...back]), strip: { ...strip, points, half: new Float32Array(strip.half.length).fill(half), type: now.fence ? 'fence' : 'wall' } })
      } else islands.push({ ...island, ring: shift(island.ring), ...(strip && { strip: { ...strip, points: shift(strip.points) } }) })
    }
    return { edges, junctions: [...moved.values()], islands }
  }

  return (next: RoadNetwork, stale: readonly Stale[]): Provisional => {
    if (next !== network) {
      network = next
      boxes = next.edges.map((e) => boxOf(e.points))
      junctionBoxes = next.junctions.map((j) => boxOf(j.outline))
      base = null
    }
    const ids = stale.map((s) => s.id).join()
    if (!base || ids !== key) {
      key = ids
      base = stale.length ? cut(stale) : empty
    }
    return { base, live: stale.length ? draw(stale, base) : { edges: [], junctions: [], islands: [] } }
  }
}

/** Where a road's line comes out of the crossing at one of its ends: how far along from that end, and the way it runs there. */
function leaves(line: Ring, end: 'a' | 'b', outline: ArrayLike<number>) {
  const at = chain(line),
    length = at[at.length - 1]
  for (let s = 0; s <= length; s += 0.5) {
    const p = placeAt(line, at, end === 'a' ? s : length - s)
    if (inside(outline, p.x, p.z)) continue
    const q = placeAt(line, at, end === 'a' ? Math.min(length, s + 1) : Math.max(0, length - s - 1)),
      l = Math.hypot(q.x - p.x, q.z - p.z) || 1
    return { s, x: p.x, z: p.z, tx: (q.x - p.x) / l, tz: (q.z - p.z) / l }
  }
  return null
}
