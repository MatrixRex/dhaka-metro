// The road solver: centreline chains in, cross-sections, junction outlines and edges out, as the
// bytes of public/route/roads.bin (gunzipped; src/roads/network.ts describes the layout).
// Moved unchanged from scripts/osm/roads-bake.mjs lines 601-1689; the module state became the
// state of one call, and the chains are read from the map data instead of the highway download.
import { BUILDING } from '../../src/corridor.ts'
import {
  FOOT,
  JUNCTIONS,
  LINK_WIDTH,
  METRO,
  OVERRIDES,
  PRESETS,
} from '../../src/roads/presets.ts'
import { MEDIAN_SHORT, widthsAt } from '../../src/roads/types.ts'
import { chainsOf } from '../../src/worldmap/roadchain.ts'
import { NOSE_LEAST, beside as bySideOf, middleWidth, noseRing } from '../../src/worldmap/nose.ts'
import { arcLine, capOf, cornerLine, roundRing } from '../../src/worldmap/corner.ts'
import { Grid, VIADUCT, add, closest, cross, dist, dot, leftOf, onTrack, pierPoint, rightOf, sub, unit } from './road-geom.mjs'

/** The junctions did not settle; `where` holds the centres of those that changed in the last round. */
export class SettleError extends Error {
  constructor(message, where) {
    super(message)
    this.name = 'SettleError'
    this.where = where
  }
}

/** The chains to solve: one per road, its points the line of the road (src/worldmap/roadchain.ts). */
export function layerToChains(nodesLayer, roadsLayer) {
  const made = chainsOf(nodesLayer.features, roadsLayer.features)
  passNoses(nodesLayer, made.chains)
  return made
}

/** A break this far off a road's finished line is not on it; two this close along it are one, metres. */
const BROKEN_NEAR = 6,
  BROKEN_JOIN = 6
/** The smoothing moves a point no further than this from the drawn line, metres: with what simplifying adds, under half a metre. */
const ROOM = 0.3
/** The cosine of a turn that no bend made: an arc turns at most 10 degrees at a point. */
const SHARP = Math.cos((15 * Math.PI) / 180)
/** An end point is handed on no further than this along the roads that carry on from its own, metres. */
const HANDED = 100
/**
 * A dead end's cap: the road is cut this far short of its end, the kerb across a square end stands CAP_PAST
 * beyond the end (so that the end is inside the cap), its corners are rounded by CAP_TURN, and its points
 * are no further apart than CAP_STEP, metres.
 */
const CAP_BACK = 1,
  CAP_PAST = 0.1,
  CAP_TURN = 1,
  CAP_STEP = 0.7
/**
 * A crossing can take in a whole short road. The end point that is set on it then holds for the road that
 * carries on from it, with the line of the short one (`over`) from the crossing's node to there.
 */
function passNoses(nodesLayer, chains) {
  const set = chains.filter((c) => c.noses)
  if (!set.length) return
  const at = new Map()
  for (const c of chains) for (const n of c.ends) at.set(n, [...(at.get(n) ?? []), c])
  const handed = []
  for (const first of set)
    first.noses.forEach((nose, end) => {
      if (!nose) return
      const node = first.ends[end],
        over = []
      let c = first,
        from = end
      for (let far = 0; ; ) {
        const line = from ? c.points.slice().reverse() : c.points
        const on = c.ends[1 - from],
          list = at.get(on)
        far += line.reduce((sum, p, i) => sum + (i ? dist(line[i - 1], p) : 0), 0)
        over.push(...line.slice(0, -1))
        const next = list.length === 2 && list.find((x) => x !== c)
        if (!next || next === first || far > HANDED || nodesLayer.features[on]?.roundabout) return
        from = next.ends[0] === on ? 0 : 1
        c = next
        handed.push([c, from, { ...nose, node, over: over.slice() }])
      }
    })
  for (const [c, end, nose] of handed) if (!c.noses?.[end]) (c.noses ??= [undefined, undefined])[end] = nose
}

/**
 * What one solve leaves for the next: chains by their content (`ids`), their smoothed lines, and their
 * cross-sections with the neighbours they were worked out beside; for each crossing its cuts and outline, and for
 * each road its finished pieces, by the cross-sections they come from. Handing the same cache to a later
 * solve changes how long it takes, never the result.
 */
export function createSolveCache() {
  return { corridor: undefined, walls: undefined, ids: new Map(), next: 1, smooth: new Map(), wants: new Map(), sections: new Map(), arms: new Map(), cuts: new Map(), outlines: new Map(), edges: new Map() }
}

/** Solve the road network. Returns the bytes of roads.bin and numbers about them. */
export function solveRoads(nodesLayer, roadsLayer, corridor, cache = createSolveCache(), shapes = {}) {
  const ids = new Map() // those this solve used; the others are forgotten at the end
  const seen = new Set() // the same for the cross-sections
  const kept = new Map([cache.arms, cache.cuts, cache.outlines, cache.edges].map((map) => [map, new Set()])) // and for what comes from them
  /** What a map of the cache has under a key, made now when it is not there. */
  function remembered(map, key, make) {
    kept.get(map).add(key)
    let value = map.get(key)
    if (value === undefined) map.set(key, (value = make()))
    return value
  }
  /** The number of a content: the same text always gives the same one. */
  function idOf(text) {
    let id = cache.ids.get(text)
    if (id === undefined) cache.ids.set(text, (id = cache.next++))
    ids.set(text, id)
    return id
  }
  const { nodes, chains: first } = layerToChains(nodesLayer, roadsLayer)
  let chains = first
  const stats = {}
  const handCorners = shapes.corners?.features ?? []
  const halfOf = (a) => {
    if (a.metro) return METRO.total / 2
    return (a.link ? LINK_WIDTH : a.type === 'footway' ? PRESETS.footway.width : PRESETS[a.type].width) / 2
  }

  const lengths = (points) => {
    const out = [0]
    for (let i = 1; i < points.length; i++) out.push(out[i - 1] + dist(points[i - 1], points[i]))
    return out
  }
  /** Resample every 3 m (finer with a tight bend) and even out the joints. The line stays the drawn one: nothing but a bend's radius rounds a road. */
  function smooth(chain) {
    // The line as mapped, for a later join: smoothed again and again, a road would drift off it.
    chain.mapped = { points: chain.points, info: chain.info }
    const done = cache.smooth.get(chain.id)
    if (done) {
      chain.points = done.points
      chain.info = done.info
      return
    }
    const { points, info } = chain
    const along = lengths(points),
      total = along.at(-1)
    const count = Math.max(1, Math.ceil(total / (chain.step ?? 3)))
    const out = [],
      meta = []
    // A sharp corner of the line is a point of its own: a chord from one even step to the next would cut it off.
    const places = Array.from({ length: count + 1 }, (_, k) => (total * k) / count)
    for (let i = 1; i < points.length - 1; i++) {
      // A joined chain has its node in it twice.
      if (dist(points[i], points[i - 1]) < 0.01) continue
      let next = i + 1
      while (next < points.length - 1 && dist(points[next], points[i]) < 0.01) next++
      const u = sub(points[i], points[i - 1]),
        v = sub(points[next], points[i])
      if (dot(u, v) >= SHARP * Math.hypot(...u) * Math.hypot(...v)) continue
      if (places.every((s) => Math.abs(s - along[i]) > 0.25)) places.push(along[i])
    }
    places.sort((a, b) => a - b)
    for (let k = 0, i = 0; k < places.length; k++) {
      const s = places[k]
      while (i < points.length - 2 && along[i + 1] < s) i++
      const f = along[i + 1] > along[i] ? (s - along[i]) / (along[i + 1] - along[i]) : 0
      out.push(add(points[i], sub(points[i + 1], points[i]), f))
      const near = info[f < 0.5 ? i : i + 1],
        [x, y] = [info[i].a.sides, info[i + 1].a.sides]
      meta.push(near.a.uneven && x && y ? { ...near, a: { ...near.a, sides: x.map((v, k) => Math.round((v + (y[k] - v) * f) * 1000) / 1000) } } : near)
    }
    const p = out.map((q) => q.slice())
    for (let pass = 0; pass < 300; pass++)
      for (let i = 1; i < p.length - 1; i++) {
        const q = p[i],
          a = p[i - 1],
          b = p[i + 1]
        q[0] += 0.35 * (a[0] + b[0] - 2 * q[0])
        q[1] += 0.35 * (a[1] + b[1] - 2 * q[1])
        const dx = q[0] - out[i][0],
          dz = q[1] - out[i][1]
        // Well inside its room it needs no root.
        if (dx * dx + dz * dz < 0.999 * ROOM * ROOM) continue
        const off = dist(q, out[i])
        if (off > ROOM) p[i] = add(out[i], sub(q, out[i]), ROOM / off)
      }
    chain.points = p
    chain.info = meta
    cache.smooth.set(chain.id, { points: p, info: meta })
  }

  // ---- Cross-sections --------------------------------------------------------
  if (cache.corridor !== corridor) {
    cache.corridor = corridor
    cache.walls = undefined
    for (const map of [cache.sections, ...kept.keys()]) map.clear()
  }
  const walls = cache.walls ?? new Grid(32)
  for (let j = 0; !cache.walls && j < corridor.count; j++)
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
  cache.walls = walls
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
    walls.each(add(p, d, reach / 2), reach / 2 + 1, ([a, b]) => {
      const t = rayHit(p, d, a, b)
      if (t < best) best = t
    })
    return best
  }

  /** Metres off the pier line at a point, Infinity far from the track. */
  function offPiers(p) {
    const at = onTrack(p, 60)
    return at ? Math.abs(at.u - VIADUCT) : Infinity
  }
  /** The wanted cross-section at one point, before buildings. */
  function wanted({ a }, p, metro) {
    const preset = PRESETS[a.type]
    const at = onTrack(p, 60)
    a = { ...a, metro }
    // By width points: the narrower side counts as the width, what the other has more comes on top.
    if (a.sides) a.width = 2 * Math.min(...a.sides)
    const match = (o) => at && at.s >= o.from && at.s <= o.to && a.rank <= o.maxRank && (!o.metro || a.metro)
    const override = OVERRIDES.find(match)
    const own = middleWidth(a)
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
      if (override) {
        if (override.total) side = override.total / 2
        foot = override.foot ?? foot
      }
      if (own && a.width !== undefined) {
        median = own
        medianType = a.fence ? 'fence' : 'wall'
      }
    }
    if (a.width !== undefined) side = Math.max(1, (a.width - median) / 2)
    const more = a.sides?.map((v) => Math.max(0, Math.max(1, v - median / 2) - side)) ?? [0, 0]
    // An internal road is private: no public footpath beside it, and nothing painted on it.
    if (a.internal) foot = 0
    foot = a.foot ?? foot
    // Set at one end of a road only: part of the way from the automatic footpath to that one.
    if (a.footBlend) foot += (a.footBlend[0] - foot) * a.footBlend[1]
    return {
      // Set by hand: the buildings do not narrow the carriageway, and it keeps to its own stretch.
      hand: a.width !== undefined,
      // A median set by hand on a road of automatic width: put in last (withMedian), between the
      // kerbs the road has without it, so that they do not move.
      own: a.width === undefined && !a.metro && own ? { median: own, medianType: a.fence ? 'fence' : 'wall' } : undefined,
      rank: a.rank,
      median,
      medianType,
      side,
      // More on one side than on the other, for a road with width points.
      more,
      uneven: a.uneven,
      blend: a.blend,
      foot,
      floor: Math.min(foot, a.metro ? FOOT.metroFloor : (FOOT.floor[a.rank] ?? 0)),
      paintedKerb: preset.paintedKerb && !a.internal,
      marked: preset.marked && !a.link && !a.internal,
      surface: a.surface,
      internal: a.internal,
      barrier: a.barrier,
      corner: preset.corner,
    }
  }

  /**
   * Footpath widths along a chain: isolated dips ignored, then tapered, never wider than found. A main
   * road's footpath gives way to a road beside it gently and well ahead of it, so that its back does not wave.
   */
  function taper(raw, along, want) {
    const out = raw.map((v, i) => {
      const window = raw.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b)
      return Math.max(v, window[window.length >> 1])
    })
    const lost = out.map((v, i) => Math.max(0, want[i].foot - v))
    // A dip filled by the median must not widen the path beyond what its neighbours have.
    for (let i = 1; i < out.length; i++) out[i] = Math.min(out[i], out[i - 1] + FOOT.taper * (along[i] - along[i - 1]))
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] + FOOT.taper * (along[i + 1] - along[i]))
    lost.forEach((v, j) => {
      if (v < 0.05 || want[j].rank > 1) return
      const reach = FOOT.level + v / FOOT.gentle
      for (const step of [-1, 1])
        for (let i = j; i >= 0 && i < out.length && Math.abs(along[i] - along[j]) < reach; i += step) {
          const w = want[i]
          if (w.rank <= 1) out[i] = Math.min(out[i], Math.max(w.floor, w.foot - v + FOOT.gentle * Math.max(0, Math.abs(along[i] - along[j]) - FOOT.level)))
        }
    })
    return out
  }
  /** A side of a road is not made narrower than this by its median, metres. */
  const LANE_LEAST = 2.5
  /** The profile with its median set by hand; the kerbs stay, unless that leaves too little to drive on. */
  function withMedian(profile, own) {
    if (!own || profile.rank === 4) return profile
    const side = (v) => Math.max(Math.min(LANE_LEAST, v), v - own.median / 2)
    return { ...profile, ...own, left: side(profile.left), right: side(profile.right), hand: true }
  }
  function crossSections() {
    for (const chain of chains) {
      const known = cache.wants.get(chain.id)
      if (known) {
        Object.assign(chain, known)
        continue
      }
      // The road of the viaduct is what the data says it is, wherever it is drawn: the piers follow the road.
      chain.on = chain.points.map((_, i) => chain.info[i].a.metro === true)
      chain.want = chain.points.map((p, i) => wanted(chain.info[i], p, chain.on[i]))
      const xs = chain.points.map((p) => p[0]),
        zs = chain.points.map((p) => p[1])
      chain.box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
      cache.wants.set(chain.id, { on: chain.on, want: chain.want, box: chain.box })
    }
    // A cross-section depends on the chain, the walls and the roads within 40 m of it: only chains
    // that are new, or have other roads beside them than before, are worked out again.
    const beside = neighbours()
    const fresh = [],
      wantedBeside = new Set()
    chains.forEach((chain, k) => {
      const sign = beside[k].map((c) => c.id).sort((a, b) => a - b).join()
      const key = chain.id + '|' + sign
      seen.add(key)
      chain.sectionKey = key
      const known = cache.sections.get(key)
      if (known) {
        chain.foot = known.foot
        chain.profile = known.profile
        return
      }
      fresh.push(chain)
      for (const c of beside[k]) wantedBeside.add(c)
    })
    const roadGrid = new Grid(32)
    for (const chain of wantedBeside) {
      for (let i = 1; i < chain.points.length; i++) {
        const w = chain.want[i],
          item = { a: chain.points[i - 1], b: chain.points[i], half: w.more.map((v) => w.median / 2 + w.side + v), chain }
        roadGrid.insert(...item.a, ...item.b, item)
      }
    }
    for (const chain of fresh) {
      const n = chain.points.length
      const feet = [[], []],
        sides = [[], []]
      for (let i = 0; i < n; i++) {
        const w = chain.want[i],
          p = chain.points[i]
        const d = unit(sub(chain.points[Math.min(n - 1, i + 1)], chain.points[Math.max(0, i - 1)]))
        ;[leftOf(d), rightOf(d)].forEach((normal, k) => {
          let side = w.side
          // Buildings narrow the carriageway of a minor road, never a footpath: that keeps its width.
          if (w.rank >= 2 && !w.hand) {
            const reach = w.median / 2 + w.side + w.foot + 2
            const room = Math.min(
              wallDistance(p, normal, reach),
              wallDistance(add(p, d, 1.5), normal, reach),
              wallDistance(add(p, d, -1.5), normal, reach),
            )
            side = Math.max(Math.min(1.25, w.side), Math.min(w.side, room - w.median / 2 - 0.2))
          }
          let foot = w.foot
          // A road running alongside gets half of the ground between.
          roadGrid.each(add(p, normal, 20), 20, (o) => {
            if (o.chain === chain) return
            const t = rayHit(p, normal, o.a, o.b)
            const run = unit(sub(o.b, o.a))
            // Up to the side of the other road that faces this one.
            const half = o.half[dot(normal, leftOf(run)) < 0 ? 0 : 1]
            if (t < 40 && Math.abs(dot(d, run)) >= 0.8) foot = Math.min(foot, (t - half - w.median / 2 - side - w.more[k]) / 2)
          })
          sides[k].push(Math.floor(side * 4 + 0.01) / 4)
          feet[k].push(Math.max(w.floor, Math.min(w.foot, foot)))
        })
      }
      // One carriageway width from junction to junction, so that the kerb never steps: the
      // narrower end of what the buildings leave. Sized apart: on the piers, off them with a median,
      // and off them without one.
      const kind = (i) => (chain.on[i] ? 0 : chain.want[i].median ? 1 : 2)
      const sideOf = [0, 1, 2].map((which) =>
        sides.map((v) => {
          const mine = v.filter((_, i) => kind(i) === which && !chain.want[i].hand).sort((a, b) => a - b)
          return mine[Math.floor(mine.length / 5)]
        }),
      )
      const along = lengths(chain.points)
      chain.foot = feet.map((v) => taper(v, along, chain.want))
      // A road with uneven widths, and those set by hand that it runs on into: their kerbs are followed point by point.
      const flows = chain.want.some((w) => w.uneven)
      chain.profile = chain.points.map((_, i) => {
        const w = chain.want[i]
        const [sideL, sideR] = sideOf[kind(i)]
        // A width set at one end only changes evenly to the automatic one, from the middle line to the kerb.
        const blended = (auto, [v, share]) => (share ? Math.max(1, auto + w.median / 2 + (v - auto - w.median / 2) * share - w.median / 2) : auto)
        const blend = w.hand || w.rank === 4 ? undefined : w.blend
        const profile = {
          rank: w.rank,
          corner: w.corner,
          median: w.median,
          medianType: w.median ? w.medianType : 'none',
          left: w.hand ? w.side + w.more[0] : w.rank === 4 ? PRESETS.footway.width / 2 : blend ? blended(sideL ?? w.side, blend.left) : sideL,
          right: w.hand ? w.side + w.more[1] : w.rank === 4 ? PRESETS.footway.width / 2 : blend ? blended(sideR ?? w.side, blend.right) : sideR,
          paintedKerb: w.paintedKerb,
          marked: w.marked,
          surface: w.surface,
          internal: w.internal,
          barrier: w.barrier,
          ...(w.hand || blend || chain.info[i].a.traced ? { hand: true } : {}),
          // Its width is set by hand, not only its line.
          sized: w.hand || !!blend,
          ...(flows && (w.hand || blend) && w.rank !== 4 ? { flows: w.uneven ?? 'plain' } : {}),
        }
        return withMedian(profile, w.own)
      })
      cache.sections.set(chain.sectionKey, { foot: chain.foot, profile: chain.profile })
    }
  }
  /** For each chain, the others with a point within reach of its cross-sections (by bounding box). */
  function neighbours() {
    const REACH = 41,
      cell = 128,
      grid = new Map()
    const cells = ([x0, z0, x1, z1], pad, use) => {
      for (let i = Math.floor((x0 - pad) / cell); i <= Math.floor((x1 + pad) / cell); i++)
        for (let j = Math.floor((z0 - pad) / cell); j <= Math.floor((z1 + pad) / cell); j++) use(i * 100000 + j)
    }
    for (const c of chains)
      cells(c.box, 0, (key) => {
        const list = grid.get(key)
        if (list) list.push(c)
        else grid.set(key, [c])
      })
    return chains.map((c) => {
      const [x0, z0, x1, z1] = c.box,
        found = new Set()
      cells(c.box, REACH, (key) => {
        for (const o of grid.get(key) ?? [])
          if (o !== c && o.box[0] <= x1 + REACH && o.box[2] >= x0 - REACH && o.box[1] <= z1 + REACH && o.box[3] >= z0 - REACH) found.add(o)
      })
      return [...found]
    })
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
  /** The sides at distance s of a road whose kerbs are followed point by point, beside a median of this width. */
  function sidesOn(profile, along, s, median) {
    let i = 0
    while (i < along.length - 2 && along[i + 1] <= s) i++
    const len = along[i + 1] - along[i],
      f = len > 1e-6 ? Math.max(0, Math.min(1, (s - along[i]) / len)) : 0
    const p = profile[i],
      q = profile[i + 1]
    // Over a change that eases, or into a road of automatic width, there is nothing even in between.
    const [x, y] = p.flows && q?.flows && !steps(p, q) ? [p, q] : f < 0.5 || !q ? [p, p] : [q, q]
    const kerb = (k) => x.median / 2 + x[k] + (y.median / 2 + y[k] - x.median / 2 - x[k]) * f
    return { left: Math.round((kerb('left') - median / 2) * 1000) / 1000, right: Math.round((kerb('right') - median / 2) * 1000) / 1000 }
  }
  /** Whether the road is another one from this point to the next, and the kerbs jump by more than they do along either; points are 3 m apart. */
  const steps = (p, q) => p.median !== q.median || (p.flows !== q.flows && Math.max(Math.abs(p.left - q.left), Math.abs(p.right - q.right)) > 0.3)
  /** A footpath at a junction mouth is either wide enough to meet a corner, or none. */
  const atMouth = (w) => (w < FOOT.min ? 0 : Math.round(w * 100) / 100)
  function armOf(chain, end) {
    return { chain, end, ...remembered(cache.arms, chain.sectionKey + (end ? '>' : '<'), () => readFrom(chain, end)) }
  }
  function readFrom(chain, end) {
    const points = end ? chain.points.slice().reverse() : chain.points
    const profile = end ? chain.profile.slice().reverse() : chain.profile
    // Profiles and footpaths are written along the chain; an arm read backwards swaps sides.
    const foot = end ? [chain.foot[1].slice().reverse(), chain.foot[0].slice().reverse()] : chain.foot
    return { points, along: lengths(points), profile, foot }
  }
  /** The content of the arms of a crossing, in their order: the same text, the same crossing. */
  const armsKey = (arms) => arms.map((a) => a.chain.sectionKey + (a.end ? '>' : '<') + arms.findIndex((b) => b.chain === a.chain)).join(';')
  /** The arm's cross-section where it is cut, in the outward sense; `own`: with these widths, read along the chain. */
  function mouth(arm, t, own) {
    const { p, i } = pointAt(arm.points, arm.along, t)
    const q = pointAt(arm.points, arm.along, Math.min(arm.along.at(-1), t + 2)).p
    const d = unit(dist(p, q) > 0.01 ? sub(q, p) : sub(arm.points[i + 1], arm.points[i]))
    let w = arm.profile[nearest(arm.along, t + 1)]
    // As wide as the road is at the cut itself.
    if (w.flows) w = { ...w, ...sidesOn(arm.profile, arm.along, t, w.median) }
    if (own) w = { ...w, ...own }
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
    const used = new Set()
    return straightPairs(mouths).filter(({ i, j }) => !used.has(i) && !used.has(j) && used.add(i) && used.add(j))
  }
  /** Every pair of arms that could be one road, the best matches first. */
  function straightPairs(mouths) {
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
    return found.sort((x, y) => x.score - y.score)
  }
  /** Of a through pair, the two arms in the order that has arm k between them, going round. */
  const around = ({ i, j }, k, n) => ((k - i + n) % n < (j - i + n) % n ? [i, j] : [j, i])

  /** The opening set by hand in the median at a junction; undefined when none of its nodes has one. */
  const gapAt = (r) => {
    const set = membersOf(r).map((n) => nodesLayer.features[n]?.gap).filter((v) => v !== undefined)
    return set.length ? Math.max(...set) : undefined
  }
  /**
   * The road whose median can run on through a junction: the arms i and j, both with one. Unless it is
   * set by hand (`gap`), not where main roads come in from both sides: that is a crossing. Lanes that
   * meet it from both sides are two T junctions.
   */
  function dividedPair(mouths, gap) {
    const n = mouths.length
    return straightPairs(mouths).find(({ i, j }) => {
      if (![i, j].every((k) => mouths[k].w.median >= 0.8 || mouths[k].w.medianType === 'fence')) return false
      const sides = mouths.flatMap((_, k) => (k === i || k === j || mouths[k].w.rank > 1 ? [] : [(k - i + n) % n < (j - i + n) % n]))
      return gap !== undefined || sides.every((v) => v === sides[0])
    })
  }

  /**
   * Where a kerb that comes in along m turns onto the outer edge of a roundabout, on its left or right side
   * seen going out: the place on the kerb's line, `s` out from the mouth, and on the circle. Nothing when the
   * road runs past it.
   */
  function flare({ x, z, r, ring }, m, left, radius) {
    const start = left ? m.L : m.R,
      away = left ? leftOf(m.d) : rightOf(m.d),
      outer = r + ring
    const rel = sub(add(start, away, radius), [x, z]),
      b = dot(rel, m.d),
      room = b * b - dot(rel, rel) + (outer + radius) ** 2
    if (room < 0) return
    const s = -b + Math.sqrt(room),
      q = add(rel, m.d, s)
    return { s, centre: add([x, z], q), onKerb: add(start, m.d, s), onCircle: add([x, z], q, outer / (outer + radius)) }
  }
  /** The radius a kerb turns with there, with room behind it for the footpath. */
  const flareRadius = (m, left) => Math.max(m.w.corner, 4, (left ? m.footL : m.footR) + 1)
  /** Metres over which a road may change its width at a roundabout. */
  const EASING = 15
  /** How far out along an arm its mouth is clear of the roundabout. */
  function clearOf(circle, arm) {
    const far = Math.min(arm.along.at(-1), circle.r + circle.ring + 45)
    for (let s = 0; s < far; s += 0.5) {
      // The finished road may still be easing here from or into the width it has close by: there is room for the widest.
      const near = [-1, -0.5, 0, 0.5, 1].map((k) => mouth(arm, Math.max(0, Math.min(far, s + k * EASING)))),
        [hl, hr] = ['hl', 'hr'].map((k) => Math.max(...near.map((v) => v[k])))
      const m = mouth(arm, s, { median: 0, medianType: 'none', left: arm.end ? hr : hl, right: arm.end ? hl : hr })
      if (dist(m.p, [circle.x, circle.z]) < circle.r + circle.ring + 0.5) continue
      if ([true, false].every((left) => (flare(circle, m, left, flareRadius(m, left))?.s ?? 0) <= 0)) return s
    }
    return far
  }
  /** The kerb from one mouth round the outer edge of a roundabout to the next, and the back of its footpath. */
  function ringKerb(circle, a, b) {
    const c = [circle.x, circle.z],
      outer = circle.r + circle.ring
    const angle = (p) => Math.atan2(p[1] - c[1], p[0] - c[0])
    // Arms are in order against the clock seen from above, where z points down.
    const turn = (from, to) => (((from - to) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    let [f, g] = [flare(circle, a, true, flareRadius(a, true)), flare(circle, b, false, flareRadius(b, false))]
    let from = angle(f?.onCircle ?? a.L),
      to = angle(g?.onCircle ?? b.R)
    let sweep = turn(from, to)
    // A road that runs past the circle, or flares that meet before they reach it: a plain corner, unless that
    // would cut into the road round the island.
    if (a !== b && (!f || !g || sweep > turn(angle(a.p), angle(b.p)) + 0.5)) {
      const plain = curve(a.L, a.d, b.R, b.d, Math.min(a.w.corner, b.w.corner) * EASY)
      if (plain.every((p, k) => !k || closest(c, plain[k - 1], p).d >= outer - 0.3)) return
      if (f && g) f = g = undefined
      from = angle(f?.onCircle ?? a.L)
      to = angle(g?.onCircle ?? b.R)
      sweep = turn(from, to)
      if (sweep > Math.PI) {
        from = (from + to) / 2 + (Math.abs(from - to) > Math.PI ? Math.PI : 0)
        sweep = 0
      }
    }
    const run = [] // each with the way to the back of the footpath
    const side = (e, m, left) => {
      const straight = { p: left ? m.L : m.R, out: left ? leftOf(m.d) : rightOf(m.d) }
      if (!e) return [straight]
      const radius = dist(e.onKerb, e.centre),
        u = unit(sub(e.onKerb, e.centre)),
        v = unit(sub(e.onCircle, e.centre))
      const bend = Math.atan2(cross(u, v), dot(u, v))
      const arc = Array.from({ length: 9 }, (_, k) => {
        const w = (bend * k) / 8,
          d = [u[0] * Math.cos(w) - u[1] * Math.sin(w), u[0] * Math.sin(w) + u[1] * Math.cos(w)]
        // The footpath is on the side of the bend's middle.
        return { p: add(e.centre, d, radius), out: [-d[0], -d[1]] }
      })
      return [straight, ...arc]
    }
    run.push(...side(f, a, true))
    const steps = Math.max(2, Math.ceil((sweep * outer) / 1.5))
    for (let k = 1; k < steps; k++) {
      const w = from - (sweep * k) / steps,
        d = [Math.cos(w), Math.sin(w)]
      run.push({ p: add(c, d, outer), out: d })
    }
    run.push(...side(g, b, false).reverse())
    const kerb = run.map((q) => q.p),
      along = lengths(kerb),
      total = along.at(-1) || 1
    const [wa, wb] = [a.footL || FOOT.min, b.footR || FOOT.min]
    return { kerb, back: run.map(({ p, out }, k) => add(p, out, wa + ((wb - wa) * along[k]) / total)) }
  }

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
      // A footpath keeps its width up to the other road: that one is cut behind it, with room for the
      // back of the corner to turn when it has a footpath of its own.
      const feet = [base[i].footL, base[j].footR]
      ;[i, j].forEach((k, side) => {
        const past = angle > 0.8 && hit[side] > 0 && feet[1 - side] ? Math.max(fillet, feet[1 - side] + (feet[side] ? 1 : 0.3)) : fillet
        if (hit[side] > -5) t[k] = Math.max(t[k], Math.min(45, Math.max(0, hit[side])) + past)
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
    const mapped = ({ chain, end }, back) => {
      const c = { ...chain, ...chain.mapped }
      return !!end === back ? reverseChain(c) : c
    }
    const a = mapped(x, false),
      b = mapped(y, true)
    const chain = {
      // The node is in it twice, with what holds on each side of it.
      points: [...a.points, ...b.points],
      info: [...a.info, ...b.info],
      ends: [a.ends[0], b.ends[1]],
      ...((a.step || b.step) && { step: Math.min(a.step ?? 3, b.step ?? 3) }),
      noses: [a.noses?.[0], b.noses?.[1]],
      ...((a.breaks || b.breaks) && { breaks: [...(a.breaks ?? []), ...(b.breaks ?? [])] }),
      id: idOf(`join ${x.chain.id} ${x.end} ${y.chain.id} ${y.end}`),
    }
    return chain
  }
  /** What a point says of its road, seen from the other end: left is right. */
  const turnedInfo = (i) => (i.a.sides ? { ...i, a: { ...i.a, sides: i.a.sides.slice().reverse() } } : i)
  function reverseChain(c) {
    return { points: c.points.slice().reverse(), info: c.info.map(turnedInfo).reverse(), ends: [c.ends[1], c.ends[0]], noses: c.noses?.slice().reverse(), ...(c.breaks && { breaks: c.breaks }), ...(c.step && { step: c.step }) }
  }

  // ---- Corners by hand --------------------------------------------------------
  /** How far from a road's kerb the end of a corner may lie, and how far ahead of the road's end, metres. */
  const NEAR = 12,
    AHEAD = 60,
    /** More than the widest road there may be, metres. */
    WIDEST = 60
  const heading = (angle) => [Math.cos(angle), Math.sin(angle)]
  /**
   * The arms whose kerb a corner's end lies on: the chain, its end towards the crossing, the distance s
   * from that end (negative past it), and whether it is the left kerb seen going out.
   */
  function kerbsAt(p, dir) {
    const found = []
    for (const chain of chains) {
      if (chain.profile[0].rank === 4) continue
      // No kerb is further from its line than this.
      const [x0, z0, x1, z1] = chain.box,
        far = AHEAD + NEAR + WIDEST
      if (p[0] < x0 - far || p[0] > x1 + far || p[1] < z0 - far || p[1] > z1 + far) continue
      const n = chain.points.length
      let best
      for (let i = 1; i < n; i++) {
        const a = chain.points[i - 1],
          b = chain.points[i],
          len = dist(a, b)
        if (len < 1e-6) continue
        const d = unit(sub(b, a)),
          t = dot(sub(p, a), d)
        // The first and the last piece run on past the road's ends.
        const lo = i === 1 ? -AHEAD : 0,
          hi = i === n - 1 ? len + AHEAD : len
        const past = Math.max(0, i === 1 ? -t : 0, i === n - 1 ? t - len : 0),
          miss = Math.max(0, lo - t, t - hi)
        const u = cross(d, sub(p, a)) // positive on the right
        const w = chain.profile[t < len / 2 ? i - 1 : i]
        const off = Math.abs(Math.abs(u) - w.median / 2 - (u > 0 ? w.right : w.left)) + miss
        if (off > NEAR || Math.abs(dot(d, dir)) < 0.8) continue
        const forward = dot(d, dir) > 0
        // Past the end it must be the end the corner is ahead of.
        if (past && forward !== t > len / 2) continue
        const score = off + past * 0.1
        if (!best || score < best.score)
          best = { chain, end: forward ? 1 : 0, score, off, i, t, left: forward ? u > 0 : u < 0, q: add(a, d, Math.max(0, Math.min(len, t))), past }
      }
      if (!best) continue
      const along = lengths(chain.points)
      const s = along[best.i - 1] + best.t
      found.push({ ...best, s: best.end ? along.at(-1) - s : s })
    }
    return found
  }
  /** Distance of p from a convex ring, 0 inside. */
  function outside(ring, p) {
    const turns = ring.map((a, i) => cross(sub(ring[(i + 1) % ring.length], a), sub(p, a)))
    if (ring.length > 2 && (turns.every((v) => v >= 0) || turns.every((v) => v <= 0))) return 0
    return Math.min(...ring.map((a, i) => closest(p, a, ring[(i + 1) % ring.length]).d))
  }
  /**
   * Each corner with the two arms it joins, `from` the one with its left kerb on the corner. The crossing
   * nodes between them become one crossing, and `area` is the ground they were found on.
   */
  function placeCorners() {
    const placed = []
    for (const c of handCorners) {
      const ends = [
        { p: [c.ax, c.az], dir: heading(c.adir) },
        { p: [c.bx, c.bz], dir: heading(c.bdir) },
      ]
      const [as, bs] = ends.map((e) => kerbsAt(e.p, e.dir))
      let best
      for (const a of as)
        for (const b of bs) {
          if (a.left === b.left || (a.chain === b.chain && a.end === b.end)) continue
          const [x, y] = [a, b].map((h) => nodes[h.chain.ends[h.end]])
          if (dist(x, y) > 130) continue
          const score = a.score + b.score + dist(x, y) * 0.02
          if (!best || score < best.score) best = { a, b, score }
        }
      if (!best) continue
      const { a, b } = best
      // The ground from the kerb to the two centrelines and where they cross.
      const hit = meet(a.q, ends[0].dir, b.q, ends[1].dir)
      const corners = [ends[0].p, a.q, b.q, ends[1].p]
      if (hit && hit.every((v) => v > 0 && v < 90)) corners.push(add(a.q, ends[0].dir, hit[0]))
      const area = hull(corners)
      const x = a.chain.ends[a.end]
      union(b.chain.ends[b.end], x)
      const [xs, zs] = [0, 1].map((k) => area.map((q) => q[k]))
      const [x0, z0, x1, z1] = [Math.min(...xs) - 3, Math.min(...zs) - 3, Math.max(...xs) + 3, Math.max(...zs) + 3]
      for (const chain of chains)
        for (const n of chain.ends) {
          const [px, pz] = nodes[n]
          if (px >= x0 && px <= x1 && pz >= z0 && pz <= z1 && find(n) !== find(x) && outside(area, nodes[n]) < 3) union(n, x)
        }
      const [from, to] = a.left ? [{ ...a, ...ends[0] }, { ...b, ...ends[1] }] : [{ ...b, ...ends[1] }, { ...a, ...ends[0] }]
      placed.push({ id: c.id, r: c.r, from, to, area })
    }
    return placed
  }

  const overrideNodes = [] // { override, node }
  function applyOverrides() {
    const used = new Set(chains.flatMap((c) => c.ends))
    // Set by hand first; the fixed ones give way to them.
    const circles = nodesLayer.features.filter((n) => n.roundabout).map(({ x, z, roundabout: c }) => ({ circle: { x, z, ...c }, centre: [x, z], radius: c.r + c.ring }))
    const fixed = JUNCTIONS.map((o) => ({ ...o, centre: pierPoint(o.s, o.off) })).filter((o) => circles.every((c) => dist(c.centre, o.centre) > o.radius))
    // Chains that pass through an overridden junction are cut where they are nearest.
    for (const o of [...circles, ...fixed]) {
      const { centre } = o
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
          { points: chain.points.slice(0, best + 1), info: chain.info.slice(0, best + 1), ends: [chain.ends[0], node], noses: [chain.noses?.[0]], breaks: chain.breaks, step: chain.step, id: idOf(`head ${chain.id} ${best}`) },
          { points: chain.points.slice(best), info: chain.info.slice(best), ends: [node, chain.ends[1]], noses: [undefined, chain.noses?.[1]], breaks: chain.breaks, step: chain.step, id: idOf(`tail ${chain.id} ${best}`) })
      }
      overrideNodes.push({ o, node: inside[0] })
    }
  }

  for (const c of chains) c.id = idOf(JSON.stringify([c.points, c.info, c.step]))
  chains.forEach(smooth)
  // Roads end at every point. What carries on is one road before anything is
  // asked of it: roundabouts, corners by hand and doubled roads go by whole roads.
  for (let joined = true; joined; ) {
    joined = false
    const taken = new Set()
    for (const [n, list] of gather()) {
      if (list.length !== 2 || list[0].chain === list[1].chain || nodesLayer.features[n]?.roundabout) continue
      if (list.some((x) => taken.has(x.chain))) continue
      const chain = join(list[0], list[1])
      smooth(chain)
      for (const x of list) taken.add(x.chain)
      chains = chains.filter((c) => c !== list[0].chain && c !== list[1].chain)
      chains.push(chain)
      joined = true
    }
  }
  applyOverrides()
  const overrideAt = () => new Map(overrideNodes.map(({ o, node }) => [find(node), o]))
  let junctions
  let placed = []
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
    placed = placeCorners()
    const overrides = overrideAt()
    const gone = new Set()
    // A road from a junction back into itself that stays within the junction.
    const between = new Map()
    for (const c of chains) {
      const [x, y] = c.ends.map(find)
      if (x === y) {
        const centre = centreOf(x)
        // A loop drawn by hand with ground inside it is a road of its own, however small.
        const ring = c.points
        const inside = Math.abs(ring.reduce((sum, p, i) => sum + cross(p, ring[(i + 1) % ring.length]), 0)) / 2
        const meant = c.info.some((i) => i.a.traced) && inside > lengths(ring).at(-1) * halfOf(c.info[0].a, -1)
        if (
          !meant &&
          (
          lengths(c.points).at(-1) < 60 ||
          c.points.every((p) => dist(p, centre) < 60) ||
          placed.some((h) => find(h.from.chain.ends[h.from.end]) === x && c.points.every((p) => outside(h.area, p) < 8)))
        )
          gone.add(c)
      }
      const key = Math.min(x, y) + ':' + Math.max(x, y)
      if (!between.has(key)) between.set(key, [])
      between.get(key).push(c)
    }
    // Two roads between the same ends and on top of one another are one.
    for (const list of between.values()) {
      if (list.length < 2) continue
      // The main road stays rather than the slip road beside it, though that is longer.
      const slip = (c) => (c.info.every((i) => i.a.link) ? 1 : 0)
      list.sort((a, b) => a.info[0].a.rank - b.info[0].a.rank || slip(a) - slip(b) || lengths(b.points).at(-1) - lengths(a.points).at(-1))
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
      if (list.length !== 2 || list[0].chain === list[1].chain || overrides.get(root)?.circle) continue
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
      const circle = overrides.get(root)?.circle
      if (list.length < (circle ? 1 : 3)) continue
      const centre = circle ? [circle.x, circle.z] : centreOf(root)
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
          // Nor does it when a corner by hand closes the ground between them.
          const is = (h, x) => h.chain === x.chain && h.end === x.end
          if (placed.some((h) => (is(h.from, a) && is(h.to, b)) || (is(h.from, b) && is(h.to, a)))) continue
          const near = dist(a.points[0], b.points[0]) < 8
          if (near && dot(heading(a), heading(b)) > 0.92) doubled.add(a.chain)
        }
      const t = remembered(cache.cuts, armsKey(arms) + JSON.stringify(override), () => cut(arms, override)).slice()
      if (circle) arms.forEach((arm, i) => (t[i] = Math.max(t[i], clearOf(circle, arm))))
      // A corner by hand that begins further out takes the mouth with it, with room to ease over to it.
      for (const h of placed)
        for (const { chain, end, s, off } of [h.from, h.to]) {
          const i = arms.findIndex((a) => a.chain === chain && a.end === end)
          if (i >= 0) t[i] = Math.max(t[i], Math.min(s + 0.2 + (off > 0.3 ? 3 * off : 0), arms[i].along.at(-1) - 6))
        }
      // An opening set by hand is all inside the crossing.
      const gap = gapAt(root)
      if (gap) {
        const pair = dividedPair(arms.map((a, i) => mouth(a, t[i])), gap)
        if (pair) for (const i of [pair.i, pair.j]) t[i] = Math.max(t[i], Math.min(gap / 2 + 0.3, arms[i].along.at(-1) - 6))
      }
      // So is the end point of a road that is set by hand, and with it the end of its median.
      const noses = arms.map((arm, i) => {
        const set = arm.chain.noses?.[arm.end]
        if (!set || (set.over && find(set.node) !== find(root))) return
        const over = set.over ?? [],
          before = over.length ? lengths([...over, arm.points[0]]).at(-1) : 0,
          line = [...over, ...arm.points]
        const at = bySideOf(line, set)
        // On the line as mapped it is on the road's finished line too, which may run up to 2 m beside that.
        const { points } = arm.chain.mapped
        if (Math.abs(bySideOf([...over, ...(arm.end ? points.slice().reverse() : points)], set).off) < 0.3) at.off = 0
        t[i] = Math.max(t[i], Math.min(at.s - before + mouth(arm, t[i]).w.median / 2 + 0.5, arm.along.at(-1) - 6))
        return { line, before, at }
      })
      junctions.set(root, { arms, t, override, gap, noses })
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
  /** Automatic corners at a wide crossing turn with this many times the radius of their road type. */
  const EASY = 1.5
  const pairs = (flat) => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]])
  const bezier = (a, b, c, d, steps = 8) =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps,
        u = 1 - t
      return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k])
    })
  /**
   * Whether the kerbs run straight on into the junction before a corner of this radius turns:
   * no when the mouths stand no further out than the corner needs.
   */
  function runsStraight(a, d, b, e, radius) {
    const hit = meet(a, [-d[0], -d[1]], b, [-e[0], -e[1]])
    if (!hit || hit.some((v) => v <= 0)) return
    const turn = Math.acos(Math.max(-1, Math.min(1, -dot(d, e))))
    const needs = radius * Math.tan(turn / 2)
    // A mouth a little too close makes the corner tighter, down to the radius of the road type.
    return Math.min(...hit) * EASY >= needs && Math.max(...hit) - needs > 3
  }
  /** A rounded kerb from a (road running back along -d) to b (-e). */
  function curve(a, d, b, e, radius, steps) {
    const chord = dist(a, b)
    if (radius && runsStraight(a, d, b, e, radius)) return pairs(arcLine({ ax: a[0], az: a[1], adir: Math.atan2(-d[1], -d[0]), bx: b[0], bz: b[1], bdir: Math.atan2(-e[1], -e[0]), r: radius }))
    const hit = meet(a, [-d[0], -d[1]], b, [-e[0], -e[1]])
    // One end close to the corner and the other far from it: a straight kerb and as round an arc as there
    // is room for. One curve from end to end would cut the corner off.
    if (radius && hit && Math.min(...hit) > 0.5 && Math.abs(hit[0] - hit[1]) > 3) {
      const turn = Math.acos(Math.max(-1, Math.min(1, -dot(d, e))))
      if (turn > 0.7) {
        const r = Math.min(radius, (0.98 * Math.min(...hit)) / Math.tan(turn / 2))
        return pairs(arcLine({ ax: a[0], az: a[1], adir: Math.atan2(-d[1], -d[0]), bx: b[0], bz: b[1], bdir: Math.atan2(-e[1], -e[0]), r }))
      }
    }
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

  /** A ring that crosses itself, without the smaller of the two loops at each place where it does. */
  function unlooped(ring) {
    for (let pass = 0; pass < 40; pass++) {
      const n = ring.length
      let cut
      for (let i = 0; i < n && !cut; i++)
        for (let j = i + 2; j < n && !cut; j++) {
          if (i === 0 && j === n - 1) continue
          const a = ring[i],
            r = sub(ring[(i + 1) % n], a),
            b = ring[j],
            q = sub(ring[(j + 1) % n], b),
            den = cross(r, q)
          if (Math.abs(den) < 1e-9) continue
          const t = cross(sub(b, a), q) / den,
            w = cross(sub(b, a), r) / den
          if (t > 1e-6 && t < 1 - 1e-6 && w > 1e-6 && w < 1 - 1e-6) cut = { i, j, p: add(a, r, t) }
        }
      if (!cut) return ring
      const inner = [cut.p, ...ring.slice(cut.i + 1, cut.j + 1)],
        outer = [...ring.slice(0, cut.i + 1), cut.p, ...ring.slice(cut.j + 1)]
      ring = tidy(Math.abs(areaOf(inner)) > Math.abs(areaOf(outer)) ? inner : outer)
    }
    return ring
  }

  const outlines = []
  const islands = []
  const strips = [] // medians that run on through a junction
  const circles = [] // the islands of roundabouts
  const usedCorners = new Set()
  let hulls = 0
  /**
   * A median goes on past the mouth as far as the kerbs beside it still run straight on, with a round nose.
   */
  function medianNoses(mouths, kerbs, hands, through, arms, t, noses) {
    const n = mouths.length
    mouths.forEach((m, i) => {
      if (through && (i === through.i || i === through.j)) return
      const half = m.w.median / 2
      if (noses[i]) {
        // By hand, along the road's own line; a fence just stops there. Without a median it is only how far out
        // the crossing begins.
        const fence = m.w.medianType === 'fence',
          { line, before, at } = noses[i]
        if (m.w.median < NOSE_LEAST && !fence) return
        const ring = noseRing(line, before + t[i] + 0.05, at, half, fence)
        if (ring && fence) strips.push({ ring, type: 'fence', painted: false })
        else if (ring) islands.push(ring)
        return
      }
      if (half < 0.4) return
      const run = (line, end) => {
        // A corner by hand may stand beside the road's own kerb.
        const aside = 0.5 + (end ? Math.abs(cross(m.d, sub(end.p, line[0]))) : 0)
        let far = 0
        for (const p of line) {
          const v = sub(p, line[0])
          if (Math.abs(cross(m.d, v)) > aside) break
          far = Math.max(far, -dot(m.d, v))
        }
        return far
      }
      const length = Math.min(run(kerbs[i], hands[i]?.from), run(kerbs[(i + n - 1) % n].slice().reverse(), hands[(i + n - 1) % n]?.to)) - half - 2
      if (length < 3) return
      const side = leftOf(m.d),
        tip = add(m.p, m.d, -length),
        back = add(m.p, m.d, 0.05)
      const nose = Array.from({ length: 9 }, (_, k) => {
        const v = (k / 8) * Math.PI
        return add(add(tip, side, half * Math.cos(v)), m.d, -half * Math.sin(v))
      })
      islands.push([add(back, side, half), ...nose, add(back, side, -half)])
    })
  }
  /** The median of the arms i and j on through the junction: whole, or with an opening `gap` metres wide at `centre`. */
  function medianThrough({ i, j }, mouths, gap, centre) {
    const a = mouths[i],
      b = mouths[j],
      reach = dist(a.p, b.p) / 3
    const line = bezier(a.p, add(a.p, a.d, -reach), add(b.p, b.d, -reach), b.p, Math.max(2, Math.ceil((reach * 3) / 3)))
    const along = lengths(line),
      length = along.at(-1)
    const halfAt = (s) => (a.w.median + ((b.w.median - a.w.median) * s) / (length || 1)) / 2
    const at = (s) => {
      const { p, i: k } = pointAt(line, along, s)
      const before = line[Math.max(0, k - 1)],
        after = line[Math.min(line.length - 1, k + 2)]
      const d = s <= 0 ? unit([-a.d[0], -a.d[1]]) : s >= length ? b.d : unit(sub(after, before))
      return { p, d, half: halfAt(s) }
    }
    const sides = (list) => [...list.map((q) => add(q.p, leftOf(q.d), q.half)), ...list.map((q) => add(q.p, rightOf(q.d), q.half)).reverse()]
    if (!gap) {
      strips.push({ ring: sides(along.map(at)), type: a.w.medianType, painted: !!a.w.paintedKerb })
      return
    }
    // A fence just stops at the mouths.
    if (a.w.medianType === 'fence' || b.w.medianType === 'fence') return
    let middle = 0,
      least = Infinity
    for (let s = 0; s <= length; s += 0.25) {
      const d = dist(at(s).p, centre)
      if (d < least) [least, middle] = [d, s]
    }
    // What is left on either side ends in a round nose.
    for (const [m, room, sign] of [
      [a, middle - gap / 2, 1],
      [b, length - middle - gap / 2, -1],
    ]) {
      const half = m.w.median / 2,
        straight = room - half
      if (straight < 0.3) continue
      const steps = Math.ceil(straight / 3)
      const run = Array.from({ length: steps + 1 }, (_, k) => {
        const s = (straight * k) / steps
        const q = at(sign > 0 ? s : length - s)
        return { p: q.p, d: sign > 0 ? q.d : [-q.d[0], -q.d[1]], half: q.half }
      })
      const tip = run.at(-1),
        side = leftOf(tip.d)
      const nose = Array.from({ length: 7 }, (_, k) => {
        const v = ((k + 1) / 8) * Math.PI
        return add(add(tip.p, side, tip.half * Math.cos(v)), tip.d, tip.half * Math.sin(v))
      })
      islands.push([...run.map((q) => add(q.p, leftOf(q.d), q.half)), ...nose, ...run.map((q) => add(q.p, rightOf(q.d), q.half)).reverse()])
    }
  }
  /** The kerb set by hand from arm i to the next: straight on from each mouth to the corner's ends, and round. */
  function handKerb(hand, a, b) {
    /** The line from one mouth to the other, `out` metres behind the kerb at each. */
    const line = (outA, outB, r) => {
      const [f, t] = [
        [hand.from, a, a.L, leftOf(a.d), outA],
        [hand.to, b, b.R, rightOf(b.d), outB],
      ].map(([h, m, kerb, away, out]) => {
        const start = add(kerb, away, out),
          behind = h === hand.from ? rightOf(h.dir) : leftOf(h.dir)
        // An end further out than the mouth could go: the corner begins at the mouth.
        if (dot(sub(h.p, kerb), m.d) > -0.1) return { p: start, dir: h.dir, lead: [] }
        const p = add(h.p, behind, out),
          reach = dist(start, p) / 3
        const aside = Math.abs(cross(m.d, sub(p, start))) > 0.15
        return { p, dir: h.dir, lead: aside ? bezier(start, add(start, m.d, -reach), add(p, h.dir, -reach), p, 8).slice(0, -1) : [start] }
      })
      const corner = cornerLine({ ax: f.p[0], az: f.p[1], adir: Math.atan2(f.dir[1], f.dir[0]), bx: t.p[0], bz: t.p[1], bdir: Math.atan2(t.dir[1], t.dir[0]), r })
      return [...f.lead, ...pairs(corner), ...t.lead.reverse()]
    }
    let footA = a.footL || FOOT.min,
      footB = b.footR || FOOT.min
    // Round the end of a narrow strip between two roads the footpaths meet in the middle.
    const [f, t] = [hand.from, hand.to]
    const cap = capOf({ ax: f.p[0], az: f.p[1], adir: Math.atan2(f.dir[1], f.dir[0]), bx: t.p[0], bz: t.p[1], bdir: Math.atan2(t.dir[1], t.dir[0]) })
    if (cap && footA + footB > cap.wide - 1.2) {
      const share = Math.max(0, cap.wide - 1.2) / (footA + footB)
      footA *= share
      footB *= share
    }
    return { kerb: line(0, 0, hand.r), back: line(footA, footB, Math.max(0.5, hand.r - (footA + footB) / 2)) }
  }
  /** Which kerbs' lines cross one another in the outline made of them. */
  function crossing(mouths, kerbs) {
    const parts = mouths.flatMap((m, i) => {
      const all = [m.R, ...kerbs[i]]
      return all.slice(1).map((q, k) => ({ i: k ? i : -1, p: all[k], q })).filter((e) => dist(e.p, e.q) > 0.01)
    })
    const found = new Set()
    for (let x = 0; x < parts.length; x++)
      for (let y = x + 2; y < parts.length; y++) {
        const a = parts[x],
          b = parts[y],
          r = sub(a.q, a.p),
          q = sub(b.q, b.p),
          den = cross(r, q)
        if (Math.abs(den) < 1e-9) continue
        const t = cross(sub(b.p, a.p), q) / den,
          w = cross(sub(b.p, a.p), r) / den
        if (t > 1e-6 && t < 1 - 1e-6 && w > 1e-6 && w < 1 - 1e-6) for (const e of [a, b]) if (e.i >= 0) found.add(e.i)
      }
    return found
  }
  /** Works out one crossing: adds to the outlines, islands, medians and numbers. */
  function outlineAt(root, { arms, t, override, gap, noses, own }, handsOf) {
    const mouths = arms.map((a, i) => mouth(a, t[i], own[i]))
    const hands = handsOf.slice()
    const backs = []
    const roads = through(mouths),
      walls = []
    // A kerb may not bow into a road that runs through the junction.
    const kerbs = mouths.map((m, i) => {
      const next = mouths[(i + 1) % mouths.length]
      if (hands[i]) {
        const { kerb, back } = handKerb(hands[i], m, next)
        backs[i] = back
        return kerb
      }
      const round = override?.circle && ringKerb(override.circle, m, next)
      if (round) {
        backs[i] = round.back
        return round.kerb
      }
      const radius = override?.corner ?? Math.min(m.w.corner, next.w.corner)
      const plain = curve(m.L, m.d, next.R, next.d, radius * EASY)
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
    else {
      // Only the kerbs that cross another give way, those by hand last: to a wider curve, then to a straight line.
      const wide = new Set(hands.flatMap((h, i) => (h ? [i] : [])))
      for (const byHand of [false, true])
        for (let pass = 0; pass <= 2 * mouths.length && crosses(outline); pass++) {
          const wrong = [...crossing(mouths, kerbs)].filter((i) => kerbs[i].length > 2 && !hands[i] === !byHand)
          if (!wrong.length) break
          for (const i of wrong) {
            const m = mouths[i],
              next = mouths[(i + 1) % mouths.length]
            if (!wide.has(i)) {
              wide.add(i)
              kerbs[i] = keptOut(mouths, roads, i, curve(m.L, m.d, next.R, next.d), override?.corner ?? Math.min(m.w.corner, next.w.corner)).kerb
              continue
            }
            kerbs[i] = [m.L, next.R]
            hands[i] = backs[i] = walls[i] = undefined
            stats.straightened = (stats.straightened ?? 0) + 1
          }
          outline = outlineOf()
        }
      if (crosses(outline)) {
        // Unless the roads are tangled past telling, only the loops go and the other corners stay.
        const simple = unlooped(outline)
        if (simple.length > 2 && !crosses(simple) && Math.abs(areaOf(simple)) > 0.3 * Math.abs(areaOf(tidy(hull(outline))))) {
          outline = simple
          stats.unlooped = (stats.unlooped ?? 0) + 1
        }
      }
      if (crosses(outline)) {
        mouths.forEach((m, i) => (kerbs[i] = [m.L, mouths[(i + 1) % mouths.length].R]))
        hands.fill(undefined)
        backs.length = 0
        outline = outlineOf()
      }
      if (crosses(outline)) {
        outline = tidy(hull(outline))
        hulls++
      }
    }
    for (const h of hands) if (h) usedCorners.add(h.id)
    if (override?.circle) circles.push(override.circle)
    const pair = !override?.circle && dividedPair(mouths, gap)
    if (pair) medianThrough(pair, mouths, gap, gap ? nodes[membersOf(root).find((n) => nodesLayer.features[n]?.gap === gap)] : undefined)
    medianNoses(mouths, kerbs, hands, pair, arms, t, noses)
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
      // A footpath beside a road without one keeps its width up to that road's edge.
      if (!a.footL !== !b.footR && !walls[i] && !backs[i]) {
        const [m, out, bare] = a.footL ? [a, from, b] : [b, to, a]
        const start = bare === b ? b.R : a.L
        const hit = meet(out, [-m.d[0], -m.d[1]], start, [-bare.d[0], -bare.d[1]])
        const x = hit && hit[0] > 0 && hit[1] > -0.05 && dot(m.d, bare.d) > -0.7 && dot(m.d, bare.d) < 0.7 ? add(out, m.d, -hit[0]) : undefined
        const line = bare === b ? kerb : kerb.slice().reverse()
        // Where the footpath's back comes to the other road's edge, looked for from that road's end.
        let at = -1,
          q
        for (let k = line.length - 1; x && k > 0 && at < 0; k--) {
          const c = closest(x, line[k - 1], line[k])
          if (c.d < 0.15) [at, q] = [k, c.q]
        }
        if (at > 0) {
          const run = tidy([...line.slice(0, at), q])
          const ring = tidy(bare === b ? [...run, out] : [...run.slice().reverse(), out])
          if (run.length >= 2 && ring.length === run.length + 1 && !crosses(ring) && Math.abs(areaOf(ring)) >= 0.3) {
            corners.push({ ring, kerb: run.length })
            return
          }
        }
      }
      const x = meet(a.L, sub(from, a.L), b.R, sub(to, b.R))
      const crossing = x && x.every((v) => v > 0 && v < 1) ? add(a.L, sub(from, a.L), x[0]) : undefined
      const outer = walls[i] && round(from, a.d, to, b.d, behind(walls[i]), Math.min(a.w.corner, b.w.corner))
      const radius = Math.max(0.5, (override?.corner ?? Math.min(a.w.corner, b.w.corner)) * EASY - (dist(a.L, from) + dist(b.R, to)) / 2)
      let ring =
        (backs[i] && build(backs[i].slice().reverse())) ??
        (outer && build(outer.reverse())) ??
        build(curve(from, a.d, to, b.d, radius).reverse()) ??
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
  const NOSE = 1.2,
    /** A stretch of automatic width with less than this at its own width, between two eases, is no more than a pinch. */
    PINCH = 40
  /** The widths of a profile without its median: its kerbs where they are. */
  const outer = ({ median, left, right }) => ({ median: 0, left: median / 2 + left, right: median / 2 + right })
  /** How far apart two sets of kerbs are. */
  const apart = (a, b) => Math.max(Math.abs(a.median / 2 + a.left - b.median / 2 - b.left), Math.abs(a.median / 2 + a.right - b.median / 2 - b.right))
  /**
   * Where a width set by hand, a road drawn by hand or an automatic median begins or ends on a road that runs on: half the ease on each side.
   * A median beside none does not ease: it is noted in `noses` with the way to the bare side, and only the kerbs ease, on that side.
   */
  function handEase(chain, along, from, to, i, noses) {
    const p = chain.profile[i - 1],
      q = chain.profile[i]
    if (!p.hand && !q.hand && !!p.median === !!q.median) return
    if (p.rank === 4 || q.rank === 4) return
    if (p.flows && q.flows && p.medianType === q.medianType && !steps(p, q)) return
    const cut = (along[i - 1] + along[i]) / 2
    const both = { rank: p.rank, marked: p.marked && q.marked, surface: p.surface && q.surface, internal: (p.internal && q.internal) || undefined, barrier: (p.barrier && q.barrier) || undefined }
    const widths = ({ median, left, right }) => ({ median, left, right })
    if (!p.median !== !q.median) {
      const dir = p.median ? 1 : -1
      noses.push({ s: cut, dir })
      const [full, bare] = p.median ? [p, q] : [q, p]
      const change = apart(full, bare)
      if (change < 0.05) return
      const length = Math.max(12, Math.min(60, 10 * change))
      const [first, last] = dir > 0 ? [outer(full), widths(bare)] : [widths(bare), outer(full)]
      return { cut, nose: dir > 0 ? 'from' : 'to', sized: [p.sized, q.sized], from: Math.max(from, dir > 0 ? cut : cut - length), to: Math.min(to, dir > 0 ? cut + length : cut), profile: { ...bare, ...both, ...first, medianType: 'none', end: last } }
    }
    const change = Math.max(apart(p, q), Math.abs(p.median - q.median) / 2)
    if (change < 0.05) return
    const length = Math.max(12, Math.min(60, 10 * change))
    return { cut, sized: [p.sized, q.sized], from: Math.max(from, cut - length / 2), to: Math.min(to, cut + length / 2), profile: { ...(p.median ? p : q), ...both, ...widths(p), end: widths(q) } }
  }
  /** The changes by hand put in where the piers' road leaves room: two that are close share what is between them, or become one. */
  function layHand(hands, out, noses) {
    const piers = out.slice()
    const laid = []
    for (const e of hands) {
      clip(e, noses, e.cut)
      if (piers.some((o) => (e.cut > o.from && e.cut < o.to) || o.over === e.cut)) continue
      for (const o of piers) {
        if (e.from >= o.to || e.to <= o.from) continue
        if (o.from >= e.cut) e.to = o.from
        else e.from = o.to
      }
      const last = laid.at(-1)
      // An automatic width between two set by hand has to have some length to be more than a pinch.
      const pinch = last && last.sized[0] && !last.sized[1] && !e.sized[0] && e.sized[1] && e.from - last.to < PINCH
      // A median ends between the two: each keeps to its own side of that.
      const parted = last && noses.some((n) => n.s > last.from + 1e-6 && n.s < e.to - 1e-6)
      if (last && !parted && (pinch || e.from < last.to)) {
        const half = (last.cut + e.cut) / 2
        // Too little between them for the width there to be reached: straight from the first to the last.
        if (pinch || half - last.from < 4 || e.to - half < 4 || e.cut - last.cut < 8) {
          last.to = e.to
          last.cut = half
          last.sized = [last.sized[0], e.sized[1]]
          last.profile = { ...last.profile, end: e.profile.end }
          last.nose = last.nose === 'from' ? 'from' : e.nose === 'to' ? 'to' : undefined
          continue
        }
        last.to = e.from = half
      }
      laid.push(e)
    }
    for (const { from, to, profile, nose } of laid) {
      if (to - from < 4) continue
      out.push({ from, to, profile, nose })
      stats.eased = (stats.eased ?? 0) + 1
    }
  }
  /** Keeps an ease to the side of every end of a median that its own change, at `cut`, is on. */
  function clip(e, noses, cut) {
    for (const n of noses) {
      if (!(n.s > e.from && n.s < e.to)) continue
      if (cut > n.s) e.from = n.s
      else e.to = n.s
    }
  }
  /** The stretches of a chain, between from and to, over which the piers' road eases into another, and where medians end. */
  function easesOf(chain, along, from, to) {
    const out = [],
      hands = [],
      noses = []
    for (let i = 1; i < chain.points.length; i++) {
      if (chain.on[i] === chain.on[i - 1]) {
        const ease = handEase(chain, along, from, to, i, noses)
        if (ease) hands.push(ease)
        continue
      }
      const pier = chain.profile[chain.on[i] ? i : i - 1]
      let other = chain.profile[chain.on[i] ? i - 1 : i]
      if (other.rank === 4) continue
      const cut = (along[i - 1] + along[i]) / 2
      const widths = ({ median, left, right }) =>
        median ? { median, left, right } : { median: NOSE, left: left - NOSE / 2, right: right - NOSE / 2 }
      const changeTo = (o) =>
        Math.max(
          Math.abs(pier.median / 2 + pier.left - o.median / 2 - o.left),
          Math.abs(pier.median / 2 + pier.right - o.median / 2 - o.right),
          Math.abs(pier.median - o.median) / 2,
        )
      const lengthTo = (o) => Math.max(24, Math.min(60, 10 * changeTo(o)))
      // A short stretch of automatic width between the piers and a road set by hand is passed over:
      // the road would pinch there, and has no room to ease twice. One set by hand keeps half of its room.
      const back = chain.on[i] ? -1 : 1
      let over,
        room = Infinity
      for (let j = chain.on[i] ? i - 1 : i; j + back >= 0 && j + back < along.length && !chain.on[j + back]; j += back) {
        const at = (along[j] + along[j + back]) / 2,
          far = Math.abs(cut - at),
          next = chain.profile[j + back]
        if (far > lengthTo(other) + (other.sized ? 0 : PINCH) || at <= from || at >= to || next.rank === 4) break
        if (other.sized ? next === other || changeTo(next) === changeTo(other) : !next.sized) continue
        if (other.sized && far >= 16) room = far / 2
        else {
          over = at
          other = next
        }
        break
      }
      // No median beside the piers' road: its median ends here, and only the kerbs ease.
      const bare = !other.median && !chain.profile[chain.on[i] ? i - 1 : i].median
      if (bare) noses.push({ s: cut, dir: chain.on[i] ? -1 : 1 })
      if (bare ? apart(pier, other) < 0.05 && over === undefined : changeTo(other) < 0.05 && over === undefined) continue
      const length = Math.min(room, Math.max(lengthTo(other), over === undefined ? 0 : Math.abs(cut - over)))
      // Off the piers: before the change where they begin, after it where they end.
      let a = Math.max(from, chain.on[i] ? cut - length : cut),
        b = Math.min(to, chain.on[i] ? cut : cut + length)
      // No stub is left beside the road's end: the ease runs right up to it, to the widths there.
      if (chain.on[i] ? a - from < 8 : to - b < 8) {
        if (chain.on[i]) a = from
        else b = to
        other = chain.profile[nearest(along, chain.on[i] ? from : to)]
      }
      // Too little road beyond the change, as before a junction: the ease runs back over the piers' side, so that nothing steps.
      if (b - a < length / 2) {
        if (chain.on[i]) b = Math.min(to, a + length)
        else a = Math.max(from, b - length)
      }
      if (b - a < 3 || out.some((e) => a < e.to && b > e.from)) continue
      // Widths reached at the road's end may have a median again.
      const plain = bare && !other.median
      const sides = plain ? outer : widths
      const [first, last] = chain.on[i] ? [sides(other), sides(pier)] : [sides(pier), sides(other)]
      out.push({
        from: a,
        to: b,
        over,
        cut,
        nose: plain ? (chain.on[i] ? 'to' : 'from') : undefined,
        profile: { ...pier, ...first, medianType: plain ? 'none' : 'metro-rail', marked: pier.marked && other.marked, end: last },
      })
      stats.eased = (stats.eased ?? 0) + 1
    }
    for (const e of out) clip(e, noses, e.cut)
    layHand(hands, out, noses)
    // Beside kerbs that are followed point by point, an ease begins and ends with the widths there.
    for (const e of out) {
      const end = { ...e.profile.end }
      let { median, left, right } = e.profile
      if (e.nose !== 'from' && chain.profile[nearest(along, e.from)].flows) ({ left, right } = sidesOn(chain.profile, along, e.from, median))
      if (e.nose !== 'to' && chain.profile[nearest(along, e.to)].flows) Object.assign(end, sidesOn(chain.profile, along, e.to, end.median))
      e.profile = { ...e.profile, left, right, end }
    }
    return { eases: out.filter((e) => e.to - e.from > 0.5), noses }
  }
  /**
   * The stretches of a finished line, between from and to, where the median is cut out by hand: s0 and s1,
   * in order, and the ends of medians that are left to do with.
   */
  function breaksOn(chain, along, from, to, noses, profile) {
    if (!chain.breaks) return { cuts: [], noses }
    const found = []
    for (const places of chain.breaks) {
      let lo = Infinity,
        hi = -Infinity
      for (const p of places) {
        let best = BROKEN_NEAR,
          s
        for (let i = 1; i < chain.points.length; i++) {
          const c = closest(p, chain.points[i - 1], chain.points[i])
          if (c.d <= best) [best, s] = [c.d, along[i - 1] + dist(chain.points[i - 1], c.q)]
        }
        if (s === undefined) continue
        lo = Math.min(lo, s)
        hi = Math.max(hi, s)
      }
      if (hi > lo) found.push([lo, hi])
    }
    found.sort((a, b) => a[0] - b[0])
    const cuts = []
    for (const [lo, hi] of found) {
      const last = cuts.at(-1)
      if (last && lo - last[1] < BROKEN_JOIN) last[1] = Math.max(last[1], hi)
      else cuts.push([lo, hi])
    }
    let left = noses
    for (const cut of cuts) {
      // Too little is left before a mouth for a median: cut it out as well.
      if (cut[0] - from < profile(from).median + MEDIAN_SHORT) cut[0] = Math.min(cut[0], from)
      if (to - cut[1] < profile(to).median + MEDIAN_SHORT) cut[1] = Math.max(cut[1], to)
      // A median that ends by itself in or beside the break ends where the break says.
      left = left.filter((n) => {
        const [a, b] = n.dir > 0 ? [cut[0] - 0.5, cut[1] + MEDIAN_SHORT] : [cut[0] - MEDIAN_SHORT, cut[1] + 0.5]
        if (!(n.s > a && n.s < b)) return true
        if (n.dir > 0) cut[1] = Math.max(cut[1], n.s + MEDIAN_SHORT)
        else cut[0] = Math.min(cut[0], n.s - MEDIAN_SHORT)
        return false
      })
    }
    return { cuts: cuts.filter(([lo, hi]) => hi > from && lo < to), noses: left }
  }
  /** A profile inside a break: no median, its half on either carriageway, the kerbs where they are. */
  const opened = (p) => {
    const half = ({ median, left, right }) => ({ median: 0, left: median / 2 + left, right: median / 2 + right })
    return { ...p, ...half(p), medianType: 'none', ...(p.end && { end: half(p.end) }) }
  }
  /** An ease that is cut at other places has to be in straight parts: its own stops, and those places. */
  function straightened(ease, places) {
    const length = ease.to - ease.from,
      count = Math.ceil(length / 3)
    const at = [...Array.from({ length: count + 1 }, (_, k) => ease.from + (length * k) / count), ...places.filter((s) => s > ease.from && s < ease.to)].sort((a, b) => a - b)
    return at.slice(1).flatMap((to, i) => {
      if (to - at[i] < 1e-3) return []
      const a = widthsAt(ease.profile, at[i] - ease.from, length)
      return [{ from: at[i], to, profile: { ...ease.profile, ...a, end: widthsAt(ease.profile, to - ease.from, length), even: true } }]
    })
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
  const KEYS = ['median', 'medianType', 'left', 'right', 'paintedKerb', 'marked', 'surface', 'internal', 'barrier']
  const profiles = [],
    profileIds = new Map(),
    edges = []
  /** The finished pieces of a road between its crossings; x and y: whether there is one at its start and at its end. */
  function piecesOf(chain, x, y) {
    const pieces = []
    const along = lengths(chain.points)
    const [a, b] = chain.trim,
      from = a,
      to = along.at(-1) - b
    if (to - from < 0.3) return pieces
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
    const eased = easesOf(chain, along, from, to)
    let { eases } = eased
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
    const unbroken = (s) => eases.find((e) => s > e.from && s < e.to)?.profile ?? chain.profile[nearest(along, s)]
    const { cuts, noses } = breaksOn(chain, along, from, to, eased.noses, unbroken)
    // A median is drawn short of where its edge ends, so the edge runs that much on into the bare side: past
    // the place where it ends by itself, and into a break.
    const open = cuts.map(([a, b]) => [a > from ? a + MEDIAN_SHORT : a, b < to ? b - MEDIAN_SHORT : b]).filter(([a, b]) => b > a)
    eases = eases.flatMap((e) => (open.some(([a, b]) => e.from < b && e.to > a) ? straightened(e, open.flat()) : [e]))
    for (const s of [...noses.map((n) => n.s + n.dir * MEDIAN_SHORT), ...open.flat()]) {
      if (!(s > from + 0.5 && s < to - 0.5)) continue
      for (let i = stops.length - 2; i > 0; i--) if (Math.abs(stops[i].s - s) < 1) stops.splice(i, 1)
      stops.push(stop(s))
      stops.sort((a, b) => a.s - b.s)
    }
    /** For a place in that run-on, the place on the median's side that it goes by. */
    const held = (s) => {
      const n = noses.find((n) => (s - n.s) * n.dir > -1e-6 && (s - n.s) * n.dir < MEDIAN_SHORT + 1e-6)
      return n ? n.s - n.dir * 0.01 : s
    }
    const profileAt = (s) => {
      const p = eases.find((e) => held(s) > e.from && held(s) < e.to)?.profile ?? chain.profile[nearest(along, held(s))]
      return open.some(([a, b]) => s > a && s < b) ? opened(p) : p
    }
    let run = [stops[0]],
      current
    const key = (p) => p.rank + '|' + KEYS.map((k) => (p.flows && !p.end && (k === 'left' || k === 'right') ? 'flows' : p[k])).join('|') + '|' + JSON.stringify(p.end)
    /** Cuts a run whose kerbs are followed point by point where they bend: between two cuts both change evenly. */
    const flowing = () => {
      const { flows: _, ...plain } = current
      const all = run,
        at = all.map((x) => ({ s: x.s, ...sidesOn(chain.profile, along, current.median ? held(x.s) : x.s, current.median) }))
      const cuts = [0, all.length - 1]
      const split = (i, j) => {
        let far = 0.12,
          worst = -1
        for (let k = i + 1; k < j; k++) {
          const f = (at[k].s - at[i].s) / (at[j].s - at[i].s || 1)
          const off = Math.max(...['left', 'right'].map((v) => Math.abs(at[k][v] - at[i][v] - (at[j][v] - at[i][v]) * f)))
          if (off > far) [far, worst] = [off, k]
        }
        if (worst < 0) return
        cuts.push(worst)
        split(i, worst)
        split(worst, j)
      }
      split(0, all.length - 1)
      cuts.sort((a, b) => a - b)
      for (let k = 1; k < cuts.length; k++) {
        const [a, b] = [at[cuts[k - 1]], at[cuts[k]]]
        const even = Math.max(Math.abs(a.left - b.left), Math.abs(a.right - b.right)) < 0.02
        run = all.slice(cuts[k - 1], cuts[k] + 1)
        current = { ...plain, left: a.left, right: a.right, ...(even ? {} : { even: true, end: { median: current.median, left: b.left, right: b.right } }) }
        flush()
      }
    }
    const flush = () => {
      if (run.length < 2) return
      if (current.flows && !current.end) return flowing()
      // Keep the end segments as they are and simplify between them.
      const points = run.map((x) => x.p)
      // On a tight bend no kept segment may turn more than 10 degrees.
      const tolerance = chain.step ? Math.min(0.12, 0.022 * chain.step) : 0.12
      // An easing edge keeps its points: the widths curve along it.
      let line =
        points.length > 4 && !current.end
          ? [points[0], ...simplify(points.slice(1, -1), tolerance), points.at(-1)]
          : points.slice()
      const dense = [line[0]]
      for (let i = 1; i < line.length; i++) {
        const n = Math.max(1, Math.ceil(dist(line[i - 1], line[i]) / 20))
        for (let k = 1; k <= n; k++)
          dense.push(line[i - 1].map((v, c) => v + (line[i][c] - v) * (k / n)))
      }
      const body = Object.fromEntries(KEYS.map((k) => [k, current[k]]))
      if (current.end) body.end = current.end
      if (current.even) body.even = true
      pieces.push({ points: dense, along: run[0].s - from, rank: current.rank, body, id: JSON.stringify(body) })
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
    return pieces
  }
  // ---- Dead ends -------------------------------------------------------------
  // A road point with one road, unless it is set to be open: the road stops short and a cap closes it.
  const degree = new Map()
  for (const r of roadsLayer.features) for (const id of [r.a, r.b]) degree.set(id, (degree.get(id) ?? 0) + 1)
  const capped = new Map() // chain -> whether its start and its end are capped
  const reached = gather()
  for (const chain of chains)
    chain.ends.forEach((n, end) => {
      const node = nodesLayer.features[n],
        root = find(n)
      if (!node || degree.get(node.id) !== 1 || node.cap === 'open' || junctions.has(root) || reached.get(root).length !== 1) return
      if (chain.profile[0].rank === 4 || lengths(chain.points).at(-1) - chain.trim[0] - chain.trim[1] < CAP_BACK + 1) return
      chain.trim[end] = CAP_BACK
      if (!capped.has(chain)) capped.set(chain, [false, false])
      capped.get(chain)[end] = node.cap === 'round' ? 'round' : 'square'
    })
  const finished = new Map() // the pieces of each road
  for (const chain of chains) {
    const [x, y] = chain.ends.map((n, end) => junctions.has(find(n)) || !!capped.get(chain)?.[end])
    const { pieces, eased } = remembered(cache.edges, [chain.sectionKey, ...chain.trim, x, y, chain.breaks ? JSON.stringify(chain.breaks) : ''].join('|'), () => {
      const was = stats.eased ?? 0
      const pieces = piecesOf(chain, x, y)
      const eased = (stats.eased ?? 0) - was
      if (eased) stats.eased = was
      return { pieces, eased }
    })
    if (eased) stats.eased = (stats.eased ?? 0) + eased
    finished.set(chain, pieces)
    for (const e of pieces) {
      if (!profileIds.has(e.id)) profileIds.set(e.id, profiles.push(e.body) - 1)
      edges.push(e)
    }
  }
  // The crossings come last: they take up the roads as those are finished.
  for (const [root, junction] of junctions) {
    const { arms, t, override, gap, noses } = junction
    // As wide as the finished road is where it begins: it may just be easing into another width there.
    const own = arms.map((arm, i) => {
      const e = finished.get(arm.chain)?.at(arm.end ? -1 : 0)
      if (!e) return
      const { median, left, right } = arm.end && e.body.end ? e.body.end : e.body
      const w = mouth(arm, t[i]).w
      if (Math.max(Math.abs(w.median / 2 + w.left - median / 2 - left), Math.abs(w.median / 2 + w.right - median / 2 - right), Math.abs(w.median - median)) < 0.05) return
      return { median, left, right, medianType: median ? e.body.medianType : 'none', paintedKerb: e.body.paintedKerb }
    })
    junction.own = own
    const hands = arms.map((_, i) => {
      const next = arms[(i + 1) % arms.length]
      const is = (h, arm) => h.chain === arm.chain && h.end === arm.end
      return placed.findLast((h) => is(h.from, arms[i]) && is(h.to, next))
    })
    // What is set by hand there is not in the key.
    if (gap !== undefined || hands.some(Boolean) || noses.some(Boolean)) {
      outlineAt(root, junction, hands)
      continue
    }
    const lists = [outlines, strips, circles, islands]
    const before = lists.map((l) => l.length)
    const done = remembered(cache.outlines, armsKey(arms) + '|' + t.join() + JSON.stringify(override) + (own.some(Boolean) ? JSON.stringify(own) : ''), () => {
      const was = { ...stats },
        hullsWere = hulls
      outlineAt(root, junction, hands)
      const counted = Object.keys(stats).filter((k) => stats[k] !== was[k]).map((k) => [k, stats[k] - (was[k] ?? 0)])
      const made = lists.map((l, k) => l.splice(before[k]))
      for (const [k, v] of counted) stats[k] -= v
      const more = hulls - hullsWere
      hulls = hullsWere
      return { made, counted, hulls: more }
    })
    lists.forEach((l, k) => l.push(...done.made[k]))
    for (const [k, v] of done.counted) stats[k] = (stats[k] ?? 0) + v
    hulls += done.hulls
  }

  // The caps of the dead ends, after the crossings: each a junction of one arm.
  /** The line of a cap's kerb, seen going out: u to the left of the road, v on from where it is cut, with the way off the kerb. */
  function capLine(hl, hr, shape) {
    const out = []
    const put = (u, v, nu, nv) => {
      const last = out.at(-1)
      if (!last || Math.hypot(u - last.u, v - last.v) > 0.06) out.push({ u, v, nu, nv })
    }
    const straight = (a, b, nu, nv) => {
      const n = Math.max(1, Math.ceil(dist(a, b) / CAP_STEP))
      for (let k = 0; k <= n; k++) put(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, nu, nv)
    }
    /** At most 10 degrees a step. */
    const arc = (u, v, r, from, to) => {
      const n = Math.ceil((to - from) / 10 - 1e-9)
      for (let k = 0; k <= n; k++) {
        const w = ((from + ((to - from) * k) / n) * Math.PI) / 180
        put(u + r * Math.cos(w), v + r * Math.sin(w), Math.cos(w), Math.sin(w))
      }
    }
    put(hl, 0, 1, 0)
    if (shape === 'round') {
      // A half circle on the road's end, as wide as the carriageway; its middle half way between the kerbs.
      arc((hl - hr) / 2, CAP_BACK, (hl + hr) / 2, 0, 180)
    } else {
      const far = CAP_BACK + CAP_PAST,
        r = Math.min(CAP_TURN, (hl + hr) / 2)
      arc(hl - r, far - r, r, 0, 90)
      straight([hl - r, far], [r - hr, far], 0, 1)
      arc(r - hr, far - r, r, 90, 180)
    }
    put(-hr, 0, -1, 0)
    return out
  }
  let caps = 0
  for (const [chain, shapes] of capped)
    shapes.forEach((shape, end) => {
      const e = shape && finished.get(chain)?.at(end ? -1 : 0)
      if (!e) return
      const pts = e.points,
        p = pts.at(end ? -1 : 0),
        d = unit(sub(p, pts.at(end ? -2 : 1)))
      const w = end && e.body.end ? e.body.end : e.body
      // Read going out: at its first point the edge's left is on the right.
      const [hl, hr] = (end ? [w.left, w.right] : [w.right, w.left]).map((v) => w.median / 2 + v)
      const [fl, fr] = (end ? [p[2], p[3]] : [p[3], p[2]]).map((v) => v || FOOT.min)
      const line = capLine(hl, hr, shape),
        left = leftOf(d)
      const at = (u, v) => [0, 1].map((k) => Math.round((p[k] + left[k] * u + d[k] * v) * 100) / 100)
      const kerb = line.map((q) => at(q.u, q.v))
      const along = lengths(kerb),
        total = along.at(-1) || 1
      // With no footpath there is still the kerb across.
      const back = line.map((q, i) => {
        const wide = fl + ((fr - fl) * along[i]) / total
        return at(q.u + q.nu * wide, q.v + q.nv * wide)
      })
      const outline = kerb.slice()
      if (areaOf(outline) > 0) outline.reverse()
      outlines.push({ outline, corners: [{ ring: [...kerb, ...back.reverse()], kerb: kerb.length }], rank: e.rank })
      caps++
    })

  // ---- Write -----------------------------------------------------------------
  let words = []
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
  /** What write puts down, kept with the thing itself for the next solve. */
  const parts = []
  function put(thing, write) {
    if (!thing.words) {
      words = []
      write()
      thing.words = Int16Array.from(words)
    }
    parts.push(thing.words)
  }
  for (const e of edges) {
    parts.push([profileIds.get(e.id)])
    put(e, () => {
      word(e.rank)
      long(Math.round(e.along * 100))
      line(e.points)
      for (let i = 0; i < e.points.length; i++) word(0) // height above GROUND, cm
      for (const c of [2, 3]) for (const p of e.points) word(Math.round(p[c] * 100))
    })
  }
  for (const j of outlines)
    put(j, () => {
      word(j.rank)
      line(j.outline)
      word(j.corners.length)
      for (const c of j.corners) {
        word(c.kerb)
        line(c.ring)
      }
    })
  words = []
  for (const f of shapes.islands?.features ?? []) islands.push(pairs(roundRing(f.ring, f.r)))
  for (const { ring } of strips) line(ring)
  for (const { x, z, r } of circles) {
    const n = Math.max(24, Math.ceil(2 * Math.PI * r))
    line(Array.from({ length: n }, (_, k) => [x + r * Math.cos((k / n) * 2 * Math.PI), z + r * Math.sin((k / n) * 2 * Math.PI)]))
  }
  for (const ring of islands) line(ring)
  const rings = strips.length + circles.length + islands.length
  let header = JSON.stringify({ version: 2, edges: edges.length, junctions: outlines.length, ...(caps ? { caps } : {}), ...(rings ? { islands: rings } : {}), ...(strips.length ? { strips: strips.map(({ type, painted }) => ({ type, painted })) } : {}), ...(circles.length ? { circles } : {}), profiles })
  while (header.length % 4) header += ' '
  const head = new TextEncoder().encode(header)
  if (head.length !== header.length) throw new Error('The header is not plain ASCII')
  parts.push(words)
  const all = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.length
  }
  const raw = new Uint8Array(4 + head.length + all.length * 2)
  new DataView(raw.buffer).setUint32(0, head.length, true)
  raw.set(head, 4)
  raw.set(new Uint8Array(all.buffer), 4 + head.length)
  // Forget what this solve did not use.
  const used = new Set(ids.values())
  for (const text of cache.ids.keys()) if (!ids.has(text)) cache.ids.delete(text)
  for (const map of [cache.smooth, cache.wants]) for (const id of map.keys()) if (!used.has(id)) map.delete(id)
  for (const [map, used] of [[cache.sections, seen], ...kept]) for (const key of map.keys()) if (!used.has(key)) map.delete(key)
  const km = edges.reduce((sum, e) => sum + lengths(e.points).at(-1), 0) / 1000
  const sizes = outlines.map((j) => {
    const xs = j.outline.map((p) => p[0]),
      zs = j.outline.map((p) => p[1])
    return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
  })
  sizes.sort((a, b) => b - a)
  return {
    raw,
    /** Corners set by hand that join no two roads side by side at a crossing. */
    ignored: handCorners.filter((c) => !usedCorners.has(c.id)).map((c) => c.id),
    stats: { ...stats, islands: islands.length, closedMedians: strips.length, edges: edges.length, junctions: outlines.length - caps, caps, profiles: profiles.length, hulls, dropped, km, largest: sizes.slice(0, 8) },
  }

}
