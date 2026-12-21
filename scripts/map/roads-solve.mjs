// The road solver: centreline chains in, cross-sections, junction outlines and edges out, as the
// bytes of public/route/roads.bin (gunzipped; src/roads/network.ts describes the layout).
// Moved unchanged from scripts/osm/roads-bake.mjs lines 601-1689; the module state became the
// state of one call, and the chains are read from the map data instead of the highway download.
import { BUILDING } from '../../src/corridor.ts'
import {
  FOOT,
  JUNCTIONS,
  LINK_WIDTH,
  MEDIAN,
  METRO,
  OVERRIDES,
  PRESETS,
} from '../../src/roads/presets.ts'
import { Grid, VIADUCT, add, closest, cross, dist, dot, leftOf, onTrack, pierPoint, rightOf, sub, unit } from './road-geom.mjs'

/** The junctions did not settle; `where` holds the centres of those that changed in the last round. */
export class SettleError extends Error {
  constructor(message, where) {
    super(message)
    this.name = 'SettleError'
    this.where = where
  }
}

/**
 * The chains to solve: one per road, its points the two nodes and the points between, one
 * attribute set and one gap per point.
 */
export function layerToChains(nodesLayer, roadsLayer) {
  const nodes = nodesLayer.features.map((n) => [n.x, n.z])
  const index = new Map(nodesLayer.features.map((n, i) => [n.id, i]))
  const chains = roadsLayer.features.map((road) => {
    const a = index.get(road.a),
      b = index.get(road.b)
    const points = [nodes[a].slice()]
    for (let i = 0; i < road.pts.length; i += 2) points.push([road.pts[i], road.pts[i + 1]])
    points.push(nodes[b].slice())
    const info = points.map((_, i) => {
      let span = road.spans[0]
      for (const s of road.spans) if (s.from <= i) span = s
      const attrs = {
        type: span.type,
        rank: PRESETS[span.type].rank,
        link: !!span.link,
        name: span.name ?? '',
        oneway: !!span.oneway,
      }
      if (span.metro) attrs.metro = true
      return { a: attrs, sep: road.sep?.[i] ?? undefined }
    })
    return { points, info, ends: [a, b] }
  })
  return { nodes, chains }
}

/** Solve the road network. Returns the bytes of roads.bin and numbers about them. */
export function solveRoads(nodesLayer, roadsLayer, corridor) {
  const { nodes, chains: first } = layerToChains(nodesLayer, roadsLayer)
  let chains = first
  const stats = {}
  // Where two one-way carriageways were paired, the gap is carried by each point's sep; the road
  // itself is already one, so no per-node gap is needed here.
  const halfOf = (a) => {
    if (a.metro) return METRO.total / 2
    return (a.link ? LINK_WIDTH : a.type === 'footway' ? PRESETS.footway.width : PRESETS[a.type].width) / 2
  }

  const lengths = (points) => {
    const out = [0]
    for (let i = 1; i < points.length; i++) out.push(out[i - 1] + dist(points[i - 1], points[i]))
    return out
  }
  /** Resample every 3 m and even out the bends without leaving the mapped line far. */
  function smooth(chain) {
    const { points, info } = chain
    const along = lengths(points),
      total = along.at(-1)
    const count = Math.max(1, Math.ceil(total / 3))
    const out = [],
      meta = []
    for (let k = 0, i = 0; k <= count; k++) {
      const s = (total * k) / count
      while (i < points.length - 2 && along[i + 1] < s) i++
      const f = along[i + 1] > along[i] ? (s - along[i]) / (along[i + 1] - along[i]) : 0
      out.push(add(points[i], sub(points[i + 1], points[i]), f))
      meta.push(info[f < 0.5 ? i : i + 1])
    }
    const p = out.map((q) => q.slice())
    // On the piers' line the median has to stay under the piers. Where that road has turned off it,
    // its bends are rounded harder: a road this wide folds over itself on a sharp one.
    const turning = total < 150 && meta.some((m) => m.a.metro)
    const room = out.map((q, i) =>
      meta[i].a.metro ? Math.min(5, Math.max(0.1, offPiers(q) - 1)) : turning ? Math.min(6, Math.max(2, offPiers(q) - 1)) : 2,
    )
    for (let pass = 0; pass < 300; pass++)
      for (let i = 1; i < p.length - 1; i++) {
        for (let k = 0; k < 2; k++) p[i][k] += 0.35 * (p[i - 1][k] + p[i + 1][k] - 2 * p[i][k])
        const off = dist(p[i], out[i])
        if (off > room[i]) p[i] = add(out[i], sub(p[i], out[i]), room[i] / off)
      }
    chain.points = p
    chain.info = meta
  }

  // ---- Cross-sections --------------------------------------------------------
  const walls = new Grid(32)
  for (let j = 0; j < corridor.count; j++)
    for (const { kind, rings } of corridor.features(j)) {
      if (kind !== BUILDING) continue
      for (const ring of rings)
        for (let i = 0; i < ring.length; i += 2) {
          const k = (i + 2) % ring.length
          const wall = [
            [ring[i], ring[i + 1]],
            [ring[k], ring[k + 1]],
          ]
          walls.insert(...wall[0], ...wall[1], wall)
        }
    }
  /** Distance along the ray to segment ab, or Infinity. */
  function rayHit(p, d, a, b) {
    const e = sub(b, a),
      den = cross(d, e)
    if (Math.abs(den) < 1e-9) return Infinity
    const t = cross(sub(a, p), e) / den,
      w = cross(sub(a, p), d) / den
    return t >= 0 && w >= 0 && w <= 1 ? t : Infinity
  }
  function wallDistance(p, d, reach) {
    let best = reach
    for (const [a, b] of walls.near(add(p, d, reach / 2), reach / 2 + 1)) best = Math.min(best, rayHit(p, d, a, b))
    return best
  }

  /** Metres off the pier line at a point, Infinity far from the track. */
  function offPiers(p) {
    const at = onTrack(p, 60)
    return at ? Math.abs(at.u - VIADUCT) : Infinity
  }
  /** An off-pier stretch shorter than this between two on the piers is on them as well. */
  const DIP = 80,
    /** A stretch on the piers shorter than this is an ordinary road. */
    STUB = 40,
    /** A road this long before its junction has no room to ease from one width to the other. */
    LEAD = 105,
    /** So short a way in from a junction it is the piers' road turning in, however far off. */
    TURN = 45

  /**
   * Which points of a chain carry the viaduct: by stretches, so that the width does not flicker, and
   * so that it only changes where there is room to ease it.
   */
  function onPiers(chain) {
    const off = chain.points.map(offPiers)
    const on = chain.points.map((_, i) => chain.info[i].a.metro === true && off[i] < 1.5)
    const along = lengths(chain.points)
    const stretches = () => {
      const out = []
      on.forEach((v, i) => (i && on[i - 1] === v ? (out.at(-1).to = i) : out.push({ on: v, from: i, to: i })))
      return out
    }
    const span = (s) => along[s.to] - along[s.from]
    const set = (s, v) => {
      for (let i = s.from; i <= s.to; i++) on[i] = v
    }
    const near = (s) => off.slice(s.from, s.to + 1).every((d) => d < 15)
    // Only where it is the lesser part of the chain: a short chain mostly on the piers stays on them.
    const half = along.at(-1) / 2
    for (const s of stretches()) if (s.on && span(s) < STUB && span(s) < half) set(s, false)
    const list = stretches()
    list.forEach((s, k) => {
      if (s.on || list.length < 2) return
      const between = k > 0 && k < list.length - 1
      if (!between && span(s) < TURN) set(s, true)
      else if (near(s) && span(s) < (between ? DIP : LEAD)) set(s, true)
    })
    return on
  }

  /** The wanted cross-section at one point, before buildings. */
  function wanted({ a, sep: gap }, p, metro) {
    const preset = PRESETS[a.type]
    const at = onTrack(p, 60)
    a = { ...a, metro }
    const match = (o) => at && at.s >= o.from && at.s <= o.to && a.rank <= o.maxRank && (!o.metro || a.metro)
    const override = OVERRIDES.find(match)
    let median = 0,
      medianType = 'none',
      side = halfOf({ ...a, metro: false }, -1),
      foot = a.link ? Math.min(2, preset.foot) : preset.foot
    if (a.metro) {
      median = override?.median ?? METRO.median
      medianType = 'metro-rail'
      side = ((override?.total ?? METRO.total) - median) / 2
      foot = override?.foot ?? METRO.foot
    } else {
      if (gap !== undefined) {
        median = Math.max(MEDIAN.min, Math.min(MEDIAN.max, gap - preset.side))
        medianType = 'wall'
        side = preset.side
      }
      if (override) {
        median = override.median ?? median
        if (override.total) side = (override.total - median) / 2
        foot = override.foot ?? foot
      }
    }
    return {
      rank: a.rank,
      median,
      medianType,
      side,
      foot,
      floor: Math.min(foot, a.metro ? FOOT.metroFloor : (FOOT.floor[a.rank] ?? 0)),
      paintedKerb: preset.paintedKerb,
      marked: preset.marked && !a.link,
      corner: preset.corner,
    }
  }

  /** Footpath widths along a chain: isolated dips ignored, then tapered, never wider than found. */
  function taper(raw, along) {
    const out = raw.map((v, i) => {
      const window = raw.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b)
      return Math.max(v, window[window.length >> 1])
    })
    // A dip filled by the median must not widen the path beyond what its neighbours have.
    for (let i = 1; i < out.length; i++) out[i] = Math.min(out[i], out[i - 1] + FOOT.taper * (along[i] - along[i - 1]))
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] + FOOT.taper * (along[i + 1] - along[i]))
    return out
  }
  function crossSections() {
    const roadGrid = new Grid(32)
    for (const chain of chains) {
      chain.on = onPiers(chain)
      chain.want = chain.points.map((p, i) => wanted(chain.info[i], p, chain.on[i]))
      // One median width for the whole of a paired road.
      const medians = chain.want.filter((w) => w.medianType === 'wall').map((w) => w.median)
      if (medians.length) {
        const mid = Math.round(medians.sort((a, b) => a - b)[medians.length >> 1] * 2) / 2
        for (const w of chain.want) if (w.medianType === 'wall') w.median = mid
      }
      for (let i = 1; i < chain.points.length; i++) {
        const item = { a: chain.points[i - 1], b: chain.points[i], half: chain.want[i].median / 2 + chain.want[i].side, chain }
        roadGrid.insert(...item.a, ...item.b, item)
      }
    }
    for (const chain of chains) {
      const n = chain.points.length
      const feet = [[], []],
        sides = [[], []]
      for (let i = 0; i < n; i++) {
        const w = chain.want[i],
          p = chain.points[i]
        const d = unit(sub(chain.points[Math.min(n - 1, i + 1)], chain.points[Math.max(0, i - 1)]))
        ;[leftOf(d), rightOf(d)].forEach((normal, k) => {
          const half = w.median / 2 + w.side
          const reach = half + w.foot + 2
          let room = Math.min(
            wallDistance(p, normal, reach),
            wallDistance(add(p, d, 1.5), normal, reach),
            wallDistance(add(p, d, -1.5), normal, reach),
          )
          let side = w.side
          if (w.rank >= 2) side = Math.max(Math.min(1.25, w.side), Math.min(w.side, room - w.median / 2 - 0.2))
          let foot = Math.min(w.foot, room - w.median / 2 - side - 0.2)
          // A road running alongside gets half of the ground between.
          for (const o of roadGrid.near(add(p, normal, 20), 20)) {
            if (o.chain === chain || Math.abs(dot(d, unit(sub(o.b, o.a)))) < 0.8) continue
            const t = rayHit(p, normal, o.a, o.b)
            if (t < 40) foot = Math.min(foot, (t - o.half - w.median / 2 - side) / 2)
          }
          sides[k].push(Math.floor(side * 4 + 0.01) / 4)
          feet[k].push(Math.max(w.floor, Math.min(w.foot, foot)))
        })
      }
      // One carriageway width from junction to junction, so that the kerb never steps: the
      // narrower end of what the buildings leave. On the piers and off them are sized apart.
      const sideOf = [false, true].map((metro) =>
        sides.map((v) => {
          const mine = v.filter((_, i) => chain.on[i] === metro).sort((a, b) => a - b)
          return mine[Math.floor(mine.length / 5)]
        }),
      )
      const along = lengths(chain.points)
      chain.foot = feet.map((v) => taper(v, along))
      chain.profile = chain.points.map((_, i) => {
        const w = chain.want[i]
        const [sideL, sideR] = sideOf[+chain.on[i]]
        return {
          rank: w.rank,
          corner: w.corner,
          median: w.median,
          medianType: w.median ? w.medianType : 'none',
          left: w.rank === 4 ? PRESETS.footway.width / 2 : sideL,
          right: w.rank === 4 ? PRESETS.footway.width / 2 : sideR,
          paintedKerb: w.paintedKerb,
          marked: w.marked,
        }
      })
    }
  }

  // ---- Junctions -------------------------------------------------------------
  const parent = new Map()
  const find = (n) => {
    while (parent.has(n)) n = parent.get(n)
    return n
  }
  const members = new Map() // root -> node ids
  const membersOf = (r) => members.get(r) ?? [r]
  function union(a, b) {
    a = find(a)
    b = find(b)
    if (a === b) return
    members.set(b, [...membersOf(b), ...membersOf(a)])
    members.delete(a)
    parent.set(a, b)
  }
  const centreOf = (r) => {
    const all = membersOf(r).map((n) => nodes[n])
    return [0, 1].map((k) => all.reduce((sum, p) => sum + p[k], 0) / all.length)
  }

  /** Point and forward direction at distance s along a polyline. */
  function pointAt(points, along, s) {
    let i = 0
    while (i < points.length - 2 && along[i + 1] <= s) i++
    const len = along[i + 1] - along[i]
    return { p: add(points[i], sub(points[i + 1], points[i]), len ? (s - along[i]) / len : 0), i }
  }
  /** Index of the point nearest to distance s. */
  function nearest(along, s) {
    let i = 0
    while (i < along.length - 1 && along[i + 1] - s < s - along[i]) i++
    return i
  }
  /** A per-point value at distance s. */
  function valueAt(values, along, s) {
    let i = 0
    while (i < along.length - 2 && along[i + 1] <= s) i++
    const len = along[i + 1] - along[i]
    const f = len ? Math.max(0, Math.min(1, (s - along[i]) / len)) : 0
    return values[i] + (values[i + 1] - values[i]) * f
  }
  /** A footpath at a junction mouth is either wide enough to meet a corner, or none. */
  const atMouth = (w) => (w < FOOT.min ? 0 : Math.round(w * 100) / 100)
  function armOf(chain, end) {
    const points = end ? chain.points.slice().reverse() : chain.points
    const profile = end ? chain.profile.slice().reverse() : chain.profile
    // Profiles and footpaths are written along the chain; an arm read backwards swaps sides.
    const foot = end ? [chain.foot[1].slice().reverse(), chain.foot[0].slice().reverse()] : chain.foot
    return { chain, end, points, along: lengths(points), profile, foot }
  }
  /** The arm's cross-section where it is cut, in the outward sense. */
  function mouth(arm, t) {
    const { p, i } = pointAt(arm.points, arm.along, t)
    const q = pointAt(arm.points, arm.along, Math.min(arm.along.at(-1), t + 2)).p
    const d = unit(dist(p, q) > 0.01 ? sub(q, p) : sub(arm.points[i + 1], arm.points[i]))
    const w = arm.profile[nearest(arm.along, t + 1)]
    const [l, r] = arm.end ? [w.right, w.left] : [w.left, w.right]
    const [fl, fr] = arm.foot.map((v) => atMouth(valueAt(v, arm.along, t)))
    const hl = w.median / 2 + l,
      hr = w.median / 2 + r
    return { p, d, hl, hr, footL: fl, footR: fr, L: add(p, leftOf(d), hl), R: add(p, rightOf(d), hr), w }
  }
  function meet(p, d, q, e) {
    const den = cross(d, e)
    if (Math.abs(den) < 0.17) return
    return [cross(sub(q, p), e) / den, cross(sub(q, p), d) / den]
  }

  /**
   * Arms that are one road across a junction (tools/road-preview/check-kerbs.mjs has the same rule):
   * pairs of indices with the mouths given, the best matches first, each arm once.
   */
  function through(mouths) {
    const found = []
    mouths.forEach((a, i) =>
      mouths.forEach((b, j) => {
        if (j <= i || (a.w.rank <= 2) !== (b.w.rank <= 2) || a.w.rank > 3 || b.w.rank > 3) return
        const straight = dot(a.d, b.d)
        if (straight > -0.75) return
        // A slip road is not the continuation of a main road.
        if (Math.min(a.hl + a.hr, b.hl + b.hr) < 0.45 * Math.max(a.hl + a.hr, b.hl + b.hr)) return
        const across = sub(b.p, a.p),
          offset = Math.abs(cross(across, unit(sub(a.d, b.d))))
        if (dot(across, a.d) >= 0 || offset > Math.min(a.hl + a.hr, b.hl + b.hr) * 0.6) return
        found.push({ i, j, score: Math.max(a.w.rank, b.w.rank) * 10 + straight * 4 + offset / 10 })
      }),
    )
    const used = new Set()
    return found
      .sort((x, y) => x.score - y.score)
      .filter(({ i, j }) => !used.has(i) && !used.has(j) && used.add(i) && used.add(j))
  }
  /** Of a through pair, the two arms in the order that has arm k between them, going round. */
  const around = ({ i, j }, k, n) => ((k - i + n) % n < (j - i + n) % n ? [i, j] : [j, i])

  function cut(arms, override) {
    const n = arms.length
    const base = arms.map((a) => mouth(a, Math.min(10, a.along.at(-1) / 2)))
    const t = arms.map(() => 1 + (override?.trim ?? 0))
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const a = mouth(arms[i], 0),
        b = mouth(arms[j], 0),
        da = base[i].d,
        db = base[j].d
      const hit = meet(add(a.p, leftOf(da), base[i].hl), da, add(b.p, rightOf(db), base[j].hr), db)
      if (!hit) continue
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(da, db))))
      const radius = override?.corner ?? Math.min(base[i].w.corner, base[j].w.corner)
      const fillet = Math.min(2 * radius, radius / Math.tan(angle / 2 || 0.1))
      ;[i, j].forEach((k, side) => {
        if (hit[side] > -5) t[k] = Math.max(t[k], Math.min(45, Math.max(0, hit[side])) + fillet)
      })
    }
    // A side road with another between it and the through road still needs room to turn in.
    const roads = through(arms.map((a, i) => mouth(a, Math.min(10, a.along.at(-1) / 2))))
    for (const pair of roads)
      for (let k = 0; k < n; k++) {
        if (k === pair.i || k === pair.j) continue
        const [from, to] = around(pair, k, n)
        for (const [i, j, side] of [
          [from, k, 1],
          [k, to, 0],
        ]) {
          const a = mouth(arms[i], 0),
            b = mouth(arms[j], 0),
            da = base[i].d,
            db = base[j].d
          const hit = meet(add(a.p, leftOf(da), base[i].hl), da, add(b.p, rightOf(db), base[j].hr), db)
          // Meeting well behind both mouths, the two lines have nothing to do with one another.
          if (!hit || (hit[0] <= -5 && hit[1] <= -5) || Math.abs(hit[0]) > 60 || Math.abs(hit[1]) > 60) continue
          const angle = Math.acos(Math.max(-1, Math.min(1, dot(da, db))))
          const radius = override?.corner ?? Math.min(base[i].w.corner, base[j].w.corner)
          const fillet = Math.min(2 * radius, radius / Math.tan(angle / 2 || 0.1))
          // The side road clears the through road's kerb, and that kerb reaches past the side road.
          ;[i, j].forEach((arm, end) => {
            if (hit[end] > -5 && (end === side || angle > 0.6)) t[arm] = Math.max(t[arm], Math.min(45, Math.max(0, hit[end])) + fillet)
          })
        }
      }
    // Acute forks would cut for ever; the roads overlap a little there instead.
    const cap = arms.map((_, i) => {
      const others = Math.max(...base.filter((__, j) => j !== i).map((b) => Math.max(b.hl, b.hr)))
      return Math.min(36, 1.5 * others + base[i].w.corner + 3) + (override?.trim ?? 0)
    })
    t.forEach((v, i) => (t[i] = Math.min(v, cap[i])))
    // The road on the piers leaves a junction straight: no mouth in its bend down to a side street.
    arms.forEach((arm, i) => {
      if (!arm.chain.on.every(Boolean)) return
      // Straight means on the pier line at the cut and just beyond it: the mouth is cut square to that.
      const off = (v) => offPiers(pointAt(arm.points, arm.along, v).p),
        straight = (v) => off(v) <= 0.2 && off(Math.min(arm.along.at(-1), v + 2)) <= 0.2
      if (straight(t[i])) return
      for (let v = t[i] + 1; v <= Math.min(cap[i], arm.along.at(-1) - 2); v += 1)
        if (straight(v)) {
          t[i] = v
          break
        }
    })
    // No mouth may stand on another arm's carriageway.
    for (let pass = 0; pass < 25; pass++) {
      let changed = false
      arms.forEach((arm, i) => {
        if (t[i] + 2 > cap[i]) return
        const m = mouth(arm, Math.min(t[i], arm.along.at(-1)))
        const inside = arms.some((other, j) => {
          if (i === j || other.chain === arm.chain) return false
          const h = Math.min(base[j].hl, base[j].hr) - 0.3
          return [m.L, m.R, m.p].some((p) => {
            for (let k = 1; k < other.points.length && other.along[k - 1] < 60; k++)
              if (closest(p, other.points[k - 1], other.points[k]).d < h) return true
            return false
          })
        })
        if (inside && t[i] < arm.along.at(-1)) {
          t[i] += 2
          changed = true
        }
      })
      if (!changed) break
    }
    return t
  }

  /** Chains meeting at each junction, in order round it. */
  function gather() {
    const at = new Map()
    for (const chain of chains)
      chain.ends.forEach((n, end) => {
        const r = find(n)
        if (!at.has(r)) at.set(r, [])
        at.get(r).push({ chain, end })
      })
    return at
  }
  function join(x, y) {
    // Both arms, read towards and then away from the junction.
    const a = x.end ? x.chain : reverseChain(x.chain),
      b = y.end ? reverseChain(y.chain) : y.chain
    const chain = {
      points: [...a.points, ...b.points.filter((p, i) => i || dist(p, a.points.at(-1)) > 0.5)],
      info: [...a.info, ...b.info.filter((_, i) => i || dist(b.points[0], a.points.at(-1)) > 0.5)],
      ends: [a.ends[0], b.ends[1]],
    }
    return chain
  }
  function reverseChain(c) {
    return { points: c.points.slice().reverse(), info: c.info.slice().reverse(), ends: [c.ends[1], c.ends[0]] }
  }

  const overrideNodes = [] // { override, node }
  function applyOverrides() {
    const used = new Set(chains.flatMap((c) => c.ends))
    // Chains that pass through an overridden junction are cut where they are nearest.
    for (const o of JUNCTIONS) {
      const centre = pierPoint(o.s, o.off)
      const inside = [...used].filter((n) => dist(nodes[n], centre) < o.radius)
      if (!inside.length) continue
      for (let i = 1; i < inside.length; i++) union(inside[i], inside[0])
      for (const chain of chains.slice()) {
        if (chain.ends.every((n) => inside.includes(n))) continue
        let best = -1,
          d = o.radius * 0.6
        for (let i = 2; i < chain.points.length - 2; i++) {
          const e = dist(chain.points[i], centre)
          if (e < d && dist(chain.points[0], centre) > o.radius && dist(chain.points.at(-1), centre) > o.radius) {
            d = e
            best = i
          }
        }
        if (best < 0) continue
        const node = nodes.push(chain.points[best].slice()) - 1
        union(node, inside[0])
        chains.splice(chains.indexOf(chain), 1,
          { points: chain.points.slice(0, best + 1), info: chain.info.slice(0, best + 1), ends: [chain.ends[0], node] },
          { points: chain.points.slice(best), info: chain.info.slice(best), ends: [node, chain.ends[1]] })
      }
      overrideNodes.push({ o, node: inside[0] })
    }
  }

  chains.forEach(smooth)
  applyOverrides()
  const overrideAt = () => new Map(overrideNodes.map(({ o, node }) => [find(node), o]))
  let junctions
  let dropped = 0
  let where = [] // centres of the junctions that changed in the last round
  const mark = (ends) =>
    ends.forEach((n) => {
      const [x, z] = centreOf(find(n))
      where.push({ x, z })
    })
  for (let round = 0; ; round++) {
    if (round > 60) throw new SettleError('Junctions did not settle', where)
    where = []
    crossSections()
    const overrides = overrideAt()
    const gone = new Set()
    // A road from a junction back into itself that stays within the junction.
    const between = new Map()
    for (const c of chains) {
      const [x, y] = c.ends.map(find)
      if (x === y) {
        const centre = centreOf(x)
        if (lengths(c.points).at(-1) < 60 || c.points.every((p) => dist(p, centre) < 60)) gone.add(c)
      }
      const key = Math.min(x, y) + ':' + Math.max(x, y)
      if (!between.has(key)) between.set(key, [])
      between.get(key).push(c)
    }
    // Two roads between the same ends and on top of one another are one.
    for (const list of between.values()) {
      if (list.length < 2) continue
      list.sort((a, b) => a.info[0].a.rank - b.info[0].a.rank || lengths(b.points).at(-1) - lengths(a.points).at(-1))
      list.forEach((c, i) => {
        const covered = list.slice(0, i).some((o) => {
          if (gone.has(o)) return false
          const reach = halfOf(o.info[0].a, -1) + halfOf(c.info[0].a, -1)
          return c.points.every((p) => o.points.some((q, k) => k && closest(p, o.points[k - 1], q).d < reach))
        })
        if (covered) gone.add(c)
      })
    }
    for (const c of gone) mark(c.ends)
    chains = chains.filter((c) => !gone.has(c))
    // Two roads at a node are one road.
    let joined = false
    for (const [root, list] of gather()) {
      if (list.length !== 2 || list[0].chain === list[1].chain) continue
      if (list.some((x) => !chains.includes(x.chain))) continue
      mark(list[0].chain.ends)
      const chain = join(list[0], list[1])
      smooth(chain)
      chains = chains.filter((c) => c !== list[0].chain && c !== list[1].chain)
      chains.push(chain)
      joined = true
    }
    if (joined) continue
    junctions = new Map()
    const doubled = new Set()
    for (const [root, list] of gather()) {
      if (list.length < 3) continue
      const centre = centreOf(root)
      const arms = list.map(({ chain, end }) => armOf(chain, end))
      for (const arm of arms) {
        const far = pointAt(arm.points, arm.along, Math.min(18, arm.along.at(-1))).p
        arm.angle = Math.atan2(-(far[1] - centre[1]), far[0] - centre[0])
      }
      arms.sort((a, b) => a.angle - b.angle)
      const override = overrides.get(root)
      // A minor road leaving almost along a bigger one lies on top of it.
      const heading = (a) => unit(sub(pointAt(a.points, a.along, Math.min(14, a.along.at(-1))).p, a.points[0]))
      for (const a of arms)
        for (const b of arms) {
          if (a === b || a.chain === b.chain || doubled.has(a.chain) || doubled.has(b.chain)) continue
          const ra = a.profile[0],
            rb = b.profile[0]
          if (ra.rank < 2 || ra.rank < rb.rank || a.along.at(-1) > 90) continue
          if (ra.rank === rb.rank && a.along.at(-1) > b.along.at(-1)) continue
          const near = dist(a.points[0], b.points[0]) < 8
          if (near && dot(heading(a), heading(b)) > 0.92) doubled.add(a.chain)
        }
      junctions.set(root, { arms, t: cut(arms, override), override })
    }
    if (doubled.size) {
      for (const c of doubled) mark(c.ends)
      chains = chains.filter((c) => !doubled.has(c))
      stats.doubled = (stats.doubled ?? 0) + doubled.size
      continue
    }
    // Roads too short for the cuts at their ends disappear into the junctions.
    const trims = new Map()
    for (const { arms, t } of junctions.values())
      arms.forEach((a, i) => {
        if (!trims.has(a.chain)) trims.set(a.chain, [0, 0])
        trims.get(a.chain)[a.end] = t[i]
      })
    let changed = false
    chains = chains.filter((chain) => {
      const [a, b] = trims.get(chain) ?? [0, 0]
      const length = lengths(chain.points).at(-1)
      chain.trim = [a, b]
      if (!a && !b) return true
      // The road on the piers is wide: a link of it needs more length to read as a road of its own.
      if (length >= a + b + (a && b && chain.on.every(Boolean) ? 8 : 4)) return true
      if (a && b) {
        const x = find(chain.ends[0]),
          y = find(chain.ends[1])
        const all = [...membersOf(x), ...(x === y ? [] : membersOf(y))].map((n) => nodes[n])
        const size = Math.max(...all.map((p) => Math.max(...all.map((q) => dist(p, q)))))
        // Junctions do not grow without end: past this the cuts give way instead.
        if (x !== y && (size > 110 || length > 60)) {
          const room = Math.max(0, length - 2) / (a + b)
          chain.trim = [a * Math.min(1, room), b * Math.min(1, room)]
          chain.trim.forEach((v, end) => {
            const j = junctions.get(end ? y : x)
            j.t[j.arms.findIndex((m) => m.chain === chain && m.end === end)] = v
          })
          return true
        }
        union(x, y)
      }
      mark(chain.ends)
      dropped++
      changed = true
      return false
    })
    if (!changed) break
  }

  // ---- Outlines --------------------------------------------------------------
  const bezier = (a, b, c, d, steps = 8) =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps,
        u = 1 - t
      return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k])
    })
  /** A rounded kerb from a (road running back along -d) to b (-e). */
  function curve(a, d, b, e, steps) {
    const chord = dist(a, b)
    const hit = meet(a, [-d[0], -d[1]], b, [-e[0], -e[1]])
    const handle = (v) => (v > 0 && v < 1.5 * chord ? 0.6 * v : chord / 3)
    return bezier(a, add(a, d, -handle(hit?.[0])), add(b, e, -handle(hit?.[1])), b, steps)
  }
  // ---- Corners beside a road that runs through ------------------------------
  const lengthOf = (line) => lengths(line).at(-1)
  function alongLine(line, s) {
    const along = lengths(line)
    return pointAt(line, along, Math.max(0, Math.min(along.at(-1), s)))
  }
  /** The way the line runs at distance s. */
  const headingAt = (line, s) => unit(sub(alongLine(line, s + 0.6).p, alongLine(line, s - 0.6).p))
  /** Signed distance of p from the line, positive to the given side (+1 right of its direction). */
  function beside(line, p) {
    let best
    for (let i = 1; i < line.length; i++) {
      const c = closest(p, line[i - 1], line[i])
      if (!best || c.d < best.d) best = { ...c, i }
    }
    const d = unit(sub(line[best.i], line[best.i - 1]))
    const s = lengthOf(line.slice(0, best.i)) + dist(line[best.i - 1], best.q)
    return { u: dot(sub(p, best.q), rightOf(d)), s, q: best.q }
  }
  /**
   * The kerb a through road has on the side where arms lie between it, from arm `from` to arm `to`,
   * run on straight a little past both mouths. The side roads are to the right of it (`side` 1) or
   * to the left (-1), as seen going along it.
   */
  function wallOf(mouths, from, to) {
    const a = mouths[from],
      b = mouths[to]
    // An arc from one heading to the other: the two kerb lines of a road running through meet too far
    // off, or not at all, to steer the curve by.
    const turn = Math.acos(Math.max(-1, Math.min(1, -dot(a.d, b.d))))
    const handle = dist(a.L, b.R) / (3 * Math.cos(turn / 4) ** 2)
    const line = bezier(a.L, add(a.L, a.d, -handle), add(b.R, b.d, -handle), b.R, 24)
    const first = unit(sub(line[1], line[0])),
      last = unit(sub(line.at(-1), line.at(-2)))
    const out = [add(a.L, first, -30), ...line, add(b.R, last, 30)]
    // Away from the road: the outward left of the first arm.
    const side = dot(leftOf(a.d), rightOf(unit(sub(out[1], out[0])))) > 0 ? 1 : -1
    return { line: out, side, width: [a.footL || FOOT.min, b.footR || FOOT.min] }
  }
  /**
   * Where the ray from a along d first meets the line, or the nearest point when it starts behind. A
   * ray that runs beside the line never does: it eases over instead, `toward` (+1 or -1) along it.
   */
  function reach(line, a, d, side, toward) {
    const at = beside(line, a)
    if (at.u * side < 0.3) return { s: at.s, p: at.q, run: 0 }
    let best
    for (let i = 1; i < line.length; i++) {
      const e = sub(line[i], line[i - 1]),
        den = cross(d, e)
      if (Math.abs(den) < 1e-9) continue
      const t = cross(sub(line[i - 1], a), e) / den,
        w = cross(sub(line[i - 1], a), d) / den
      if (t >= 0 && w >= 0 && w <= 1 && (!best || t < best.run))
        best = { s: lengthOf(line.slice(0, i)) + w * Math.hypot(...e), p: add(a, d, t), run: t }
    }
    // A grazing ray meets the line so far off that the kerb would run beside it in the road.
    if (best && best.run <= 4 * Math.abs(at.u) + 5) return best
    const ease = Math.max(4, 2.5 * Math.abs(at.u))
    const s = at.s + toward * ease
    return { s, p: alongLine(line, s).p, run: 0, ease }
  }
  /**
   * From a, running into the junction along -d, round onto the wall, along it, and round again out to
   * b along e. Undefined when the two sides meet before the wall: an ordinary corner.
   */
  function round(a, d, b, e, wall, radius) {
    const { line, side } = wall
    const x = reach(line, a, [-d[0], -d[1]], side, 1),
      y = reach(line, b, [-e[0], -e[1]], side, -1)
    if (y.s - x.s < 0.5) return
    /** The turn at one end: from the arm's side to a point on the wall, `dir` 1 forward. */
    const turn = (start, from, out, dir) => {
      const way = headingAt(line, from.s).map((v) => v * dir)
      if (from.ease)
        return { points: bezier(start, add(start, out, -from.ease / 2), add(from.p, way, -from.ease / 2), from.p, 6), s: from.s }
      const into = from.run ? [-out[0], -out[1]] : way
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(into, way))))
      const length = Math.min((y.s - x.s) / 2, Math.min(2 * radius, radius * Math.tan(angle / 2)))
      const before = Math.min(from.run, length)
      const p = add(from.p, into, -before),
        q = alongLine(line, from.s + dir * length).p
      const along = headingAt(line, from.s + dir * length).map((v) => v * dir)
      const points = length > 0.3 ? bezier(p, add(p, into, before * 0.55), add(q, along, -length * 0.55), q, 6) : [from.p]
      return { points, s: from.s + dir * length }
    }
    const one = turn(a, x, d, 1),
      two = turn(b, y, e, -1)
    const straight = [],
      count = Math.ceil((two.s - one.s) / 8)
    for (let k = 1; k < count; k++) straight.push(alongLine(line, one.s + ((two.s - one.s) * k) / count).p)
    return [a, ...one.points, ...straight, ...two.points.reverse(), b].filter(
      (p, i, all) => !i || i === all.length - 1 || (dist(p, all[i - 1]) > 0.25 && dist(p, all.at(-1)) > 0.25),
    )
  }
  /** How far the curve stands inside the road a wall bounds. */
  const intrusion = (points, wall) =>
    Math.max(
      0,
      ...points.slice(1).flatMap((p, i) =>
        [0.25, 0.5, 0.75, 1].map((f) => -beside(wall.line, add(points[i], sub(p, points[i]), f)).u * wall.side),
      ),
    )
  /** The deepest wall, not yet taken into account, that the corner from arm i to the next enters. */
  function wallFor(mouths, roads, i, kerb, taken) {
    const n = mouths.length,
      j = (i + 1) % n
    let worst
    for (const pair of roads) {
      if ((pair.i === i && pair.j === j) || (pair.i === j && pair.j === i)) continue
      if (taken.some((w) => w.pair === pair)) continue
      const [from, to] = around(pair, i, n)
      const wall = wallOf(mouths, from, to)
      const depth = intrusion(kerb, wall)
      if (depth > 0.2 && (!worst || depth > worst.depth)) worst = { ...wall, depth, pair }
    }
    return worst
  }
  /** Where two roads cross: one wall as far as the other, round the corner, and on along that one. */
  function meeting(first, second, radius) {
    for (let i = 1; i < first.line.length; i++)
      for (let k = 1; k < second.line.length; k++) {
        const a = first.line[i - 1],
          r = sub(first.line[i], a),
          b = second.line[k - 1],
          q = sub(second.line[k], b),
          den = cross(r, q)
        if (Math.abs(den) < 1e-9) continue
        const u = cross(sub(b, a), q) / den,
          w = cross(sub(b, a), r) / den
        if (u < 0 || u > 1 || w < 0 || w > 1) continue
        const s = lengthOf(first.line.slice(0, i)) + u * Math.hypot(...r),
          v = lengthOf(second.line.slice(0, k)) + w * Math.hypot(...q)
        const trim = Math.min(radius, s, lengthOf(second.line) - v)
        const from = alongLine(first.line, s - trim).p,
          to = alongLine(second.line, v + trim).p,
          z = add(a, r, u)
        const head = first.line.filter((_, n) => lengthOf(first.line.slice(0, n + 1)) < s - trim - 0.3),
          tail = second.line.filter((_, n) => lengthOf(second.line.slice(0, n + 1)) > v + trim + 0.3)
        const turn = bezier(from, add(from, sub(z, from), 0.55), add(to, sub(z, to), 0.55), to, 6)
        return { side: 1, width: [first.width[0], second.width[1]], line: [...head, ...turn, ...tail] }
      }
  }
  /** The corner from arm i to the next, kept out of every road that runs through beside it. */
  function keptOut(mouths, roads, i, plain, radius) {
    const next = mouths[(i + 1) % mouths.length],
      m = mouths[i]
    const taken = []
    let kerb = plain,
      wall
    for (let pass = 0; pass < 3; pass++) {
      const found = wallFor(mouths, roads, i, kerb, taken)
      if (!found) break
      taken.push(found)
      const choices =
        taken.length === 1
          ? [found]
          : [meeting(taken[0], found, radius), meeting(found, taken[0], radius), found].filter(Boolean)
      let best
      for (const choice of choices) {
        const path = round(m.L, m.d, next.R, next.d, choice, radius)
        if (!path) continue
        const depth = Math.max(...taken.map((w) => intrusion(path, w)))
        if (!best || depth < best.depth - 0.05) best = { path, depth, choice }
      }
      if (!best || best.depth >= Math.max(...taken.map((w) => intrusion(kerb, w)))) break
      ;[kerb, wall] = [best.path, best.choice]
    }
    return { kerb, wall }
  }
  /** The wall moved away from its road by the through footpath's width: the back of the corner. */
  function behind({ line, side, width }) {
    const along = lengths(line)
    const span = along.at(-1) - 60
    return {
      side,
      line: line.map((p, i) => {
        const d = unit(sub(line[Math.min(line.length - 1, i + 1)], line[Math.max(0, i - 1)]))
        const f = Math.max(0, Math.min(1, (along[i] - 30) / (span || 1)))
        return add(p, rightOf(d), side * (width[0] + (width[1] - width[0]) * f))
      }),
    }
  }

  const areaOf = (ring) => ring.reduce((sum, a, i) => sum + cross(a, ring[(i + 1) % ring.length]), 0) / 2
  function crosses(ring) {
    const n = ring.length
    for (let i = 0; i < n; i++)
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue
        const a = ring[i],
          r = sub(ring[(i + 1) % n], a),
          b = ring[j],
          q = sub(ring[(j + 1) % n], b),
          den = cross(r, q)
        if (Math.abs(den) < 1e-9) continue
        const t = cross(sub(b, a), q) / den,
          w = cross(sub(b, a), r) / den
        if (t > 1e-6 && t < 1 - 1e-6 && w > 1e-6 && w < 1 - 1e-6) return true
      }
    return false
  }
  // Tested as stored, in whole centimetres.
  const tidy = (ring) =>
    ring
      .map((p) => p.map((v) => Math.round(v * 100) / 100))
      .filter((p, i, all) => all.length < 2 || dist(p, all[(i + 1) % all.length]) > 0.05)
  function hull(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const half = (list) => {
      const out = []
      for (const q of list) {
        while (out.length > 1 && cross(sub(out.at(-1), out.at(-2)), sub(q, out.at(-2))) <= 0) out.pop()
        out.push(q)
      }
      out.pop()
      return out
    }
    return [...half(p), ...half(p.slice().reverse())]
  }

  const outlines = []
  let hulls = 0
  for (const [, { arms, t, override }] of junctions) {
    const mouths = arms.map((a, i) => mouth(a, t[i]))
    const roads = through(mouths),
      walls = []
    // A kerb may not bow into a road that runs through the junction.
    const kerbs = mouths.map((m, i) => {
      const next = mouths[(i + 1) % mouths.length]
      const plain = curve(m.L, m.d, next.R, next.d)
      const radius = override?.corner ?? Math.min(m.w.corner, next.w.corner)
      const { kerb, wall } = keptOut(mouths, roads, i, plain, radius)
      if (wall) {
        walls[i] = wall
        stats.keptOut = (stats.keptOut ?? 0) + 1
      }
      return kerb
    })
    const outlineOf = () => tidy(mouths.flatMap((m, i) => [m.R, ...kerbs[i].slice(0, -1)]))
    let outline = outlineOf()
    if (override?.outline)
      outline = Array.from({ length: override.outline.length / 2 }, (_, i) => override.outline.slice(2 * i, 2 * i + 2))
    else if (crosses(outline)) {
      // Straight kerbs, for the corners as well.
      mouths.forEach((m, i) => (kerbs[i] = [m.L, mouths[(i + 1) % mouths.length].R]))
      outline = outlineOf()
      if (crosses(outline)) {
        outline = tidy(hull(outline))
        hulls++
      }
    }
    // Counter-clockwise from above, with z pointing down the picture.
    if (areaOf(outline) > 0) outline.reverse()
    const corners = []
    mouths.forEach((a, i) => {
      const b = mouths[(i + 1) % mouths.length]
      if (!a.footL && !b.footR) return
      // Two arms lying on one another have no ground between them for a corner.
      const apart = dot(sub(b.p, a.p), leftOf(a.d))
      if (dot(a.d, b.d) > 0.9 && apart > -a.hr && apart < a.hl + b.hr + 0.3) {
        return
      }
      // A corner with a footpath on one arm only ends bluntly against the other.
      const from = add(a.L, leftOf(a.d), a.footL || FOOT.min),
        to = add(b.R, rightOf(b.d), b.footR || FOOT.min)
      let kerb = tidy(kerbs[i])
      const build = (back) => {
        const ring = tidy([...kerb, ...back])
        return ring.length >= 3 && !crosses(ring) && Math.abs(areaOf(ring)) >= 0.3 ? ring : undefined
      }
      // Where the two footpaths' ends cross, the corner stops at the crossing.
      const x = meet(a.L, sub(from, a.L), b.R, sub(to, b.R))
      const crossing = x && x.every((v) => v > 0 && v < 1) ? add(a.L, sub(from, a.L), x[0]) : undefined
      const outer = walls[i] && round(from, a.d, to, b.d, behind(walls[i]), Math.min(a.w.corner, b.w.corner))
      let ring =
        (outer && build(outer.reverse())) ??
        build(curve(from, a.d, to, b.d).reverse()) ??
        build([to, from]) ??
        (crossing && build([crossing]))
      if (!ring) {
        kerb = [a.L, b.R]
        ring = build([to, from])
        stats.straightCorners = (stats.straightCorners ?? 0) + 1
      }
      if (!ring) {
        stats.lostCorners = (stats.lostCorners ?? 0) + 1
        return
      }
      // The kerb points still in the ring after tidying.
      const kept = ring.filter((p) => kerb.some((q) => dist(p, q) < 0.02)).length
      corners.push({ ring, kerb: kept })
    })
    outlines.push({ outline, corners, rank: Math.min(...mouths.map((m) => m.w.rank)) })
  }

  // ---- Edges -----------------------------------------------------------------
  /** A median this wide ends with a nose where the road goes on without one. */
  const NOSE = 1.2
  /** The stretches of a chain, between from and to, over which the piers' road eases into another. */
  function easesOf(chain, along, from, to) {
    const out = []
    for (let i = 1; i < chain.points.length; i++) {
      if (chain.on[i] === chain.on[i - 1]) continue
      const pier = chain.profile[chain.on[i] ? i : i - 1]
      let other = chain.profile[chain.on[i] ? i - 1 : i]
      if (other.rank === 4) continue
      const widths = ({ median, left, right }) =>
        median ? { median, left, right } : { median: NOSE, left: left - NOSE / 2, right: right - NOSE / 2 }
      const change = Math.max(
        Math.abs(pier.median / 2 + pier.left - other.median / 2 - other.left),
        Math.abs(pier.median / 2 + pier.right - other.median / 2 - other.right),
        Math.abs(pier.median - other.median) / 2,
      )
      if (change < 0.05) continue
      const length = Math.max(24, Math.min(60, 10 * change))
      const cut = (along[i - 1] + along[i]) / 2
      // Off the piers: before the change where they begin, after it where they end.
      let a = Math.max(from, chain.on[i] ? cut - length : cut),
        b = Math.min(to, chain.on[i] ? cut : cut + length)
      // No stub is left beside the road's end: the ease runs right up to it, to the widths there.
      if (chain.on[i] ? a - from < 8 : to - b < 8) {
        if (chain.on[i]) a = from
        else b = to
        other = chain.profile[nearest(along, chain.on[i] ? from : to)]
      }
      if (b - a < 8 || out.some((e) => a < e.to && b > e.from)) continue
      const [first, last] = chain.on[i] ? [widths(other), widths(pier)] : [widths(pier), widths(other)]
      out.push({
        from: a,
        to: b,
        profile: { ...pier, ...first, medianType: 'metro-rail', marked: pier.marked && other.marked, end: last },
      })
      stats.eased = (stats.eased ?? 0) + 1
    }
    return out
  }
  // A point is x, z, left and right footpath width.
  function simplify(points, tolerance) {
    if (points.length < 3) return points
    const a = points[0],
      b = points.at(-1)
    let far = 0,
      at = 0
    for (let i = 1; i < points.length - 1; i++) {
      const { d: off, f } = closest(points[i], a, b)
      // Widths need not be held as closely as the line.
      const d = Math.max(off, ...[2, 3].map((k) => Math.abs(points[i][k] - a[k] - (b[k] - a[k]) * f) * 0.6))
      if (d > far) {
        far = d
        at = i
      }
    }
    if (far <= tolerance) return [a, b]
    return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)]
  }
  const KEYS = ['median', 'medianType', 'left', 'right', 'paintedKerb', 'marked']
  const profiles = [],
    profileIds = new Map(),
    edges = []
  for (const chain of chains) {
    const along = lengths(chain.points)
    const [a, b] = chain.trim,
      from = a,
      to = along.at(-1) - b
    if (to - from < 0.3) continue
    const [x, y] = chain.ends.map((n) => junctions.has(find(n)))
    // Both footpaths at distance s, snapped as the mouths are at a junction end.
    const stop = (s, mouthEnd) => {
      const [l, r] = chain.foot.map((v) => valueAt(v, along, s))
      return { s, p: [...pointAt(chain.points, along, s).p, mouthEnd ? atMouth(l) : l, mouthEnd ? atMouth(r) : r] }
    }
    const stops = [stop(from, x)]
    // The same 2 m points the mouths were measured with, so edge and junction meet exactly.
    if (to - from > 4.2) stops.push(stop(from + 2))
    for (let i = 0; i < chain.points.length; i++)
      if (along[i] > from + 2.1 && along[i] < to - 2.1) stops.push(stop(along[i]))
    if (to - from > 4.2) stops.push(stop(to - 2))
    stops.push(stop(to, y))
    // Where the road on the piers runs on into another width, it eases over on the other's side.
    const eases = easesOf(chain, along, from, to)
    for (const ease of eases) {
      const count = Math.ceil((ease.to - ease.from) / 3)
      for (let k = 0; k <= count; k++) {
        const s = ease.from + ((ease.to - ease.from) * k) / count
        // Its own points, exactly: nothing else may stand close enough to bend it.
        // The two ends of the edge stay: the mouths meet them.
        for (let i = stops.length - 1; i >= 0; i--)
          if (Math.abs(stops[i].s - s) < 1 && stops[i].s > from && stops[i].s < to) stops.splice(i, 1)
        if (s > from + 0.5 && s < to - 0.5) stops.push(stop(s))
      }
      stops.sort((a, b) => a.s - b.s)
    }
    const profileAt = (s) => eases.find((e) => s > e.from && s < e.to)?.profile ?? chain.profile[nearest(along, s)]
    let run = [stops[0]],
      current
    const key = (p) => p.rank + '|' + KEYS.map((k) => p[k]).join('|') + '|' + JSON.stringify(p.end)
    const flush = () => {
      if (run.length < 2) return
      // Keep the end segments as they are and simplify between them.
      const points = run.map((x) => x.p)
      // An easing edge keeps its points: the widths curve along it.
      let line =
        points.length > 4 && !current.end
          ? [points[0], ...simplify(points.slice(1, -1), 0.12), points.at(-1)]
          : points.slice()
      const dense = [line[0]]
      for (let i = 1; i < line.length; i++) {
        const n = Math.max(1, Math.ceil(dist(line[i - 1], line[i]) / 20))
        for (let k = 1; k <= n; k++)
          dense.push(line[i - 1].map((v, c) => v + (line[i][c] - v) * (k / n)))
      }
      const body = Object.fromEntries(KEYS.map((k) => [k, current[k]]))
      if (current.end) body.end = current.end
      const id = JSON.stringify(body)
      if (!profileIds.has(id)) profileIds.set(id, profiles.push(body) - 1)
      edges.push({ points: dense, along: run[0].s - from, rank: current.rank, profile: profileIds.get(id) })
    }
    for (let i = 1; i < stops.length; i++) {
      const p = profileAt((stops[i - 1].s + stops[i].s) / 2)
      if (current && key(p) !== key(current)) {
        flush()
        run = [stops[i - 1]]
      }
      current = p
      run.push(stops[i])
    }
    flush()
  }
  // ---- Write -----------------------------------------------------------------
  const words = []
  const word = (v) => {
    if (v < -32768 || v > 32767) throw new Error('Value out of Int16 range: ' + v)
    words.push(v)
  }
  const long = (v) => {
    word(v >> 16)
    word(((v & 0xffff) << 16) >> 16)
  }
  function line(points) {
    word(points.length)
    let last
    for (const p of points) {
      const q = p.slice(0, 2).map((v) => Math.round(v * 100))
      if (last) q.forEach((v, k) => word(v - last[k]))
      else q.forEach(long)
      last = q
    }
  }
  for (const e of edges) {
    word(e.profile)
    word(e.rank)
    long(Math.round(e.along * 100))
    line(e.points)
    for (let i = 0; i < e.points.length; i++) word(0) // height above GROUND, cm
    for (const c of [2, 3]) for (const p of e.points) word(Math.round(p[c] * 100))
  }
  for (const j of outlines) {
    word(j.rank)
    line(j.outline)
    word(j.corners.length)
    for (const c of j.corners) {
      word(c.kerb)
      line(c.ring)
    }
  }
  let header = JSON.stringify({ version: 2, edges: edges.length, junctions: outlines.length, profiles })
  while (Buffer.byteLength(header) % 4) header += ' '
  const size = Buffer.alloc(4)
  size.writeUInt32LE(header.length)
  const raw = Buffer.concat([size, Buffer.from(header), Buffer.from(new Int16Array(words).buffer)])
  const km = edges.reduce((sum, e) => sum + lengths(e.points).at(-1), 0) / 1000
  const sizes = outlines.map((j) => {
    const xs = j.outline.map((p) => p[0]),
      zs = j.outline.map((p) => p[1])
    return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
  })
  sizes.sort((a, b) => b - a)
  return {
    raw,
    stats: { ...stats, edges: edges.length, junctions: outlines.length, profiles: profiles.length, hulls, dropped, km, largest: sizes.slice(0, 8) },
  }

}
