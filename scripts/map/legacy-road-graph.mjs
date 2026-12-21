// ONE-TIME: the first half of the old road bake (scripts/osm/roads-bake.mjs lines 1-599), moved
// unchanged. It reads the cached highway download in .cache/osm-roads and cleans it up into a
// centreline graph: nodes, and chains between them with type, link, metro, oneway and the gap
// (`sep`) to the paired carriageway. scripts/map/import.mjs turns that into mapdata/ once;
// after that nothing reads .cache/osm-roads any more.
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { LINK_WIDTH, MEDIAN, METRO, PRESETS } from '../../src/roads/presets.ts'
import { Grid, REACH, VIADUCT, add, closest, cross, dist, dot, leftOf, onTrack, pierPoint, rightOf, sub, unit } from './road-geom.mjs'

const LAT = 23.78195,
  LON = 90.38343
const phi = (LAT * Math.PI) / 180
const perLat = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi)
const perLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi)
const CACHE = fileURLToPath(new URL('../../.cache/osm-roads/', import.meta.url))

/** The cleaned graph: node positions, and the chains with their ends as node indices. */
export function readLegacyRoadGraph() {
  // ---- The graph -------------------------------------------------------------
  const nodes = [] // [x, z]
  const segments = [] // { u, v, a } in the way's direction
  const elements = new Map()
  for (const name of readdirSync(CACHE).sort())
    for (const e of JSON.parse(readFileSync(CACHE + name, 'utf8')).elements) elements.set(e.id, e)

  const stats = { ways: 0, flyovers: 0, pierSegments: 0, pairedNodes: 0, snappedEnds: 0, crossings: 0, overlapped: 0 }
  const nodeIds = new Map()
  const local = (g) => [(g.lon - LON) * perLon, (LAT - g.lat) * perLat]
  function osmNode(id, g) {
    let n = nodeIds.get(id)
    if (n === undefined) {
      n = nodes.push(local(g)) - 1
      nodeIds.set(id, n)
    }
    return n
  }

  for (const e of [...elements.values()].sort((a, b) => a.id - b.id)) {
    const t = e.tags
    if (!e.geometry || !e.nodes) continue
    if ((t.tunnel && t.tunnel !== 'no') || t.area === 'yes') continue
    const link = t.highway.endsWith('_link'),
      type = t.highway.replace('_link', '')
    const preset = PRESETS[type]
    if (!preset) continue // motorway: the elevated expressway
    if (preset.rank === 4 && (t.bridge || t.footway === 'sidewalk' || t.footway === 'crossing')) continue
    if (t.bridge && t.bridge !== 'no') {
      let length = 0
      for (let i = 1; i < e.geometry.length; i++) length += dist(local(e.geometry[i - 1]), local(e.geometry[i]))
      if (length > 100) {
        stats.flyovers++
        continue
      }
    }
    stats.ways++
    const a = {
      type,
      rank: preset.rank,
      link,
      name: t.name ?? '',
      oneway: t.oneway === 'yes',
      round: t.junction === 'roundabout',
    }
    for (let i = 1; i < e.nodes.length; i++) {
      const u = osmNode(e.nodes[i - 1], e.geometry[i - 1]),
        v = osmNode(e.nodes[i], e.geometry[i])
      const mid = [(nodes[u][0] + nodes[v][0]) / 2, (nodes[u][1] + nodes[v][1]) / 2]
      if (u !== v && onTrack(mid)) segments.push({ u, v, a })
    }
  }

  const alive = () => segments.filter((s) => !s.dead)
  function remap(map) {
    for (const s of segments) {
      if (s.dead) continue
      s.u = map.get(s.u) ?? s.u
      s.v = map.get(s.v) ?? s.v
      if (s.u === s.v) s.dead = true
    }
  }
  /** One segment per node pair, the best road winning. */
  function dedupe() {
    const seen = new Map()
    for (const s of alive()) {
      const key = Math.min(s.u, s.v) + ':' + Math.max(s.u, s.v)
      const other = seen.get(key)
      if (!other) seen.set(key, s)
      else if (s.a.rank < other.a.rank) {
        other.dead = true
        seen.set(key, s)
      } else s.dead = true
    }
  }

  // A small roundabout is one node; its arms become one junction.
  {
    const parent = new Map()
    const find = (n) => {
      while (parent.has(n)) n = parent.get(n)
      return n
    }
    for (const s of alive())
      if (s.a.round) {
        const u = find(s.u),
          v = find(s.v)
        if (u !== v) parent.set(u, v)
      }
    const groups = new Map()
    for (const s of alive())
      if (s.a.round)
        for (const n of [s.u, s.v]) {
          const root = find(n)
          if (!groups.has(root)) groups.set(root, new Set())
          groups.get(root).add(n)
        }
    const map = new Map()
    for (const members of groups.values()) {
      const points = [...members].map((n) => nodes[n])
      const c = [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length)
      if (points.some((p) => dist(p, c) > 40)) continue
      const n = nodes.push(c) - 1
      for (const m of members) map.set(m, n)
    }
    remap(map)
    dedupe()
  }

  // Short segments, so that pairing and collapsing have nodes to work with.
  for (const s of alive()) {
    const a = nodes[s.u],
      b = nodes[s.v]
    const count = Math.ceil(dist(a, b) / 5)
    if (count < 2) continue
    s.dead = true
    let from = s.u
    for (let k = 1; k <= count; k++) {
      const to = k === count ? s.v : nodes.push(add(a, sub(b, a), k / count)) - 1
      segments.push({ u: from, v: to, a: s.a })
      from = to
    }
  }

  // ---- Under the metro: every main road collapses onto the pier line ---------
  {
    const STEP = 5
    const collapse = new Map() // node -> key
    const running = []
    for (const s of alive()) {
      if (s.a.rank > 1) continue
      const d = unit(sub(nodes[s.v], nodes[s.u]))
      for (const n of [s.u, s.v]) {
        const at = onTrack(nodes[n], 40)
        if (at && Math.abs(at.u - VIADUCT) < METRO.reach && Math.abs(dot(d, at.dir)) > 0.85)
          collapse.set(n, Math.round(at.s / STEP))
      }
    }
    const pier = new Map()
    const pierNode = (k) => {
      if (!pier.has(k)) pier.set(k, nodes.push(pierPoint(k * STEP)) - 1)
      return pier.get(k)
    }
    const made = new Map()
    for (const s of alive()) {
      const ku = collapse.get(s.u),
        kv = collapse.get(s.v)
      if (ku === undefined || kv === undefined) continue
      const d = unit(sub(nodes[s.v], nodes[s.u]))
      const at = onTrack(nodes[s.u], 40)
      s.dead = true
      if (Math.abs(dot(d, at.dir)) < 0.6) continue // across the median
      if (Math.abs(ku - kv) > 8) continue
      for (let k = Math.min(ku, kv); k < Math.max(ku, kv); k++) {
        const a = { ...s.a, metro: true, oneway: false, link: false }
        const old = made.get(k)
        if (!old || a.rank < old.a.rank || (old.a.link && !s.a.link)) made.set(k, { a })
      }
    }
    const map = new Map([...collapse].map(([n, k]) => [n, pierNode(k)]))
    remap(map)
    for (const [k, { a }] of made) segments.push({ u: pierNode(k), v: pierNode(k + 1), a })
    stats.pierSegments = made.size
    dedupe()
  }

  // ---- Dual carriageways: one road with a median -----------------------------
  const sep = new Map() // node -> distance between the two carriageway centres
  {
    const candidates = alive().filter((s) => s.a.oneway && s.a.rank <= 2 && !s.a.metro && !s.a.round)
    const grid = new Grid(32)
    const out = new Map(),
      dirs = new Map()
    for (const s of candidates) {
      grid.insert(...nodes[s.u], ...nodes[s.v], s)
      const d = unit(sub(nodes[s.v], nodes[s.u]))
      if (!out.has(s.u)) out.set(s.u, [])
      out.get(s.u).push(s)
      for (const n of [s.u, s.v]) dirs.set(n, add(dirs.get(n) ?? [0, 0], d))
    }
    for (const [n, d] of dirs) dirs.set(n, unit(d))
    const partner = new Map()
    for (const [n, d] of dirs) {
      const p = nodes[n]
      let best
      for (const s of grid.near(p, 30)) {
        if (s.u === n || s.v === n) continue
        const e = unit(sub(nodes[s.v], nodes[s.u]))
        if (dot(d, e) > -0.85) continue
        const c = closest(p, nodes[s.u], nodes[s.v])
        const rel = sub(c.q, p)
        // Traffic keeps left, so the other carriageway is on the right.
        if (c.d < 3 || c.d > 30 || dot(rel, rightOf(d)) < 0.8 * c.d) continue
        if (!best || c.d < best.d) best = { d: c.d, q: c.q }
      }
      if (best) partner.set(n, best)
    }
    // Follow each one-way road, longest first; it becomes the centre and eats its partner.
    const next = (s) =>
      (out.get(s.v) ?? []).slice().sort((a, b) => {
        const d = sub(nodes[s.v], nodes[s.u])
        return dot(unit(sub(nodes[b.v], nodes[b.u])), d) - dot(unit(sub(nodes[a.v], nodes[a.u])), d)
      })[0]
    const hasIn = new Set(candidates.map((s) => s.v))
    const used = new Set(),
      chains = []
    for (const first of [...candidates].sort((a, b) => hasIn.has(a.u) - hasIn.has(b.u))) {
      if (used.has(first)) continue
      const list = [first.u]
      for (let s = first; s && !used.has(s); s = next(s)) {
        used.add(s)
        list.push(s.v)
      }
      chains.push(list)
    }
    const length = (l) => l.reduce((sum, n, i) => (i ? sum + dist(nodes[l[i - 1]], nodes[n]) : 0), 0)
    chains.sort((a, b) => length(b) - length(a))
    const consumed = new Set(),
      moved = new Map(),
      map = new Map(),
      eaten = new Set()
    const nodeGrid = new Grid(32)
    for (const n of dirs.keys()) nodeGrid.insert(...nodes[n], ...nodes[n], n)
    for (const chain of chains) {
      const runs = [[]]
      for (const n of chain)
        if (partner.has(n) && !consumed.has(n)) runs.at(-1).push(n)
        else if (runs.at(-1).length) runs.push([])
      for (const run of runs) {
        if (run.length < 4) continue
        const own = new Set(chain)
        const middle = run.map((n) => {
          const { q } = partner.get(n)
          return [(nodes[n][0] + q[0]) / 2, (nodes[n][1] + q[1]) / 2]
        })
        run.forEach((n, i) => {
          consumed.add(n)
          moved.set(n, middle[i])
          sep.set(n, partner.get(n).d)
        })
        const reach = Math.max(...run.map((n) => partner.get(n).d)) / 2 + 3
        for (let i = 0; i < run.length; i++)
          for (const m of nodeGrid.near(middle[i], reach)) {
            if (own.has(m) || consumed.has(m) || !partner.has(m)) continue
            if (dot(dirs.get(m), dirs.get(run[i])) > -0.8) continue
            let best,
              d = reach
            run.forEach((n, k) => {
              const e = dist(nodes[m], middle[k])
              if (e < d) {
                d = e
                best = n
              }
            })
            if (best === undefined || d > partner.get(best).d / 2 + 3) continue
            consumed.add(m)
            eaten.add(m)
            map.set(m, best)
          }
        // Ease the chain into the centre over the last 40 m either side of the run.
        for (const [end, step] of [
          [chain.indexOf(run[0]), -1],
          [chain.indexOf(run.at(-1)), 1],
        ]) {
          const offset = sub(moved.get(chain[end]), nodes[chain[end]])
          let gone = 0
          for (let i = end + step; i >= 0 && i < chain.length; i += step) {
            gone += dist(nodes[chain[i - step]], nodes[chain[i]])
            if (gone >= 40 || consumed.has(chain[i]) || moved.has(chain[i])) break
            moved.set(chain[i], add(nodes[chain[i]], offset, 1 - gone / 40))
          }
        }
      }
    }
    for (const s of candidates) if (eaten.has(s.u) && eaten.has(s.v)) s.dead = true
    for (const [n, p] of moved) nodes[n] = p
    remap(map)
    dedupe()
    // Cross-over links now run along the median; they would double the centre line.
    stats.pairedNodes = sep.size
  }

  // ---- Tidy the graph --------------------------------------------------------
  function adjacency() {
    const adj = new Map()
    for (const s of alive()) {
      for (const n of [s.u, s.v]) if (!adj.has(n)) adj.set(n, [])
      adj.get(s.u).push(s)
      adj.get(s.v).push(s)
    }
    return adj
  }
  function segmentGrid() {
    const grid = new Grid(32)
    for (const s of alive()) grid.insert(...nodes[s.u], ...nodes[s.v], s)
    return grid
  }
  function splitSegment(s, n, grid) {
    s.dead = true
    for (const half of [
      { u: s.u, v: n, a: s.a },
      { u: n, v: s.v, a: s.a },
    ]) {
      segments.push(half)
      grid.insert(...nodes[half.u], ...nodes[half.v], half)
    }
  }
  /** Join dead ends that stop just short of another road. */
  function snapEnds(reach) {
    const adj = adjacency(),
      grid = segmentGrid()
    for (const [n, list] of adj) {
      if (list.filter((s) => !s.dead).length !== 1) continue
      const own = list[0]
      const p = nodes[n],
        from = nodes[own.u === n ? own.v : own.u]
      // Not the roads within two steps of this end.
      const close = new Set([n])
      let frontier = [n]
      for (let step = 0; step < 6; step++) {
        const further = []
        for (const m of frontier)
          for (const s of adj.get(m) ?? [])
            for (const o of [s.u, s.v])
              if (!close.has(o)) {
                close.add(o)
                further.push(o)
              }
        frontier = further
      }
      let best
      for (const s of grid.near(p, reach)) {
        if (s.dead || close.has(s.u) || close.has(s.v)) continue
        const c = closest(p, nodes[s.u], nodes[s.v])
        if (c.d > reach || (c.d > 2 && dot(sub(c.q, p), unit(sub(p, from))) < 0)) continue
        if (!best || c.d < best.d) best = { ...c, s }
      }
      if (!best) continue
      const { s, f, q } = best
      let m
      if (dist(q, nodes[s.u]) < 2) m = s.u
      else if (dist(q, nodes[s.v]) < 2) m = s.v
      else {
        m = nodes.push(add(nodes[s.u], sub(nodes[s.v], nodes[s.u]), f)) - 1
        splitSegment(s, m, grid)
      }
      const link = { u: n, v: m, a: own.a }
      segments.push(link)
      grid.insert(...nodes[n], ...nodes[m], link)
      stats.snappedEnds++
    }
    dedupe()
  }
  /** Give roads that cross without a shared node one. */
  function planarise() {
    const grid = segmentGrid()
    const queue = alive()
    for (let i = 0; i < queue.length; i++) {
      const s = queue[i]
      if (s.dead) continue
      const a = nodes[s.u],
        r = sub(nodes[s.v], a)
      for (const o of grid.near(a, Math.hypot(...r) + 1)) {
        if (o.dead || o === s || o.u === s.u || o.u === s.v || o.v === s.u || o.v === s.v) continue
        const b = nodes[o.u],
          q = sub(nodes[o.v], b),
          den = cross(r, q)
        if (Math.abs(den) < 1e-9) continue
        const t = cross(sub(b, a), q) / den,
          w = cross(sub(b, a), r) / den
        if (t <= 0 || t >= 1 || w <= 0 || w >= 1) continue
        const n = nodes.push(add(a, r, t)) - 1
        const before = segments.length
        splitSegment(s, n, grid)
        splitSegment(o, n, grid)
        queue.push(...segments.slice(before))
        stats.crossings++
        break
      }
    }
  }
  const halfOf = (a, n) => {
    if (a.metro) return METRO.total / 2
    if (sep.has(n)) {
      const side = PRESETS[a.type].side
      return Math.max(MEDIAN.min, Math.min(MEDIAN.max, sep.get(n) - side)) / 2 + side
    }
    return (a.link ? LINK_WIDTH : a.type === 'footway' ? PRESETS.footway.width : PRESETS[a.type].width) / 2
  }
  /** Minor roads and paths drawn inside a bigger road's width would only overlap it. */
  function dropOverlapped() {
    const grid = segmentGrid()
    for (const s of alive().sort((a, b) => b.a.rank - a.a.rank)) {
      if (s.a.metro || (s.a.rank < 2 && !s.a.link)) continue
      const mid = add(nodes[s.u], sub(nodes[s.v], nodes[s.u]), 0.5)
      const d = unit(sub(nodes[s.v], nodes[s.u]))
      for (const o of grid.near(mid, 30)) {
        if (o.dead || o === s) continue
        const better = o.a.rank < s.a.rank || (s.a.link && !o.a.link && o.a.rank <= s.a.rank)
        if (!better) continue
        const c = closest(mid, nodes[o.u], nodes[o.v])
        if (s.a.rank === 4) {
          if (c.d > halfOf(o.a, o.u) + 5) continue
        } else if (
          c.d > halfOf(o.a, o.u) + halfOf(s.a, s.u) * 0.7 ||
          Math.abs(dot(d, unit(sub(nodes[o.v], nodes[o.u])))) < 0.85
        )
          continue
        s.dead = true
        stats.overlapped++
        break
      }
    }
  }
  /** Short stubs, and little networks joined to nothing. */
  function prune() {
    for (let round = 0; round < 3; round++) {
      const adj = adjacency()
      for (const [n, list] of adj) {
        if (list.length !== 1 || list[0].dead) continue
        const path = []
        let at = n,
          s = list[0],
          length = 0
        for (;;) {
          path.push(s)
          length += dist(nodes[s.u], nodes[s.v])
          at = s.u === at ? s.v : s.u
          const onward = adj.get(at)
          if (onward.length !== 2 || length > 40) break
          s = onward[0] === s ? onward[1] : onward[0]
        }
        const limit = path[0].a.rank >= 2 ? 16 : 10
        if (length < limit && adj.get(at).length > 2 && !path[0].a.metro) for (const p of path) p.dead = true
      }
    }
    const adj = adjacency(),
      seen = new Set()
    for (const start of adj.keys()) {
      if (seen.has(start)) continue
      const stack = [start],
        group = new Set()
      let length = 0
      seen.add(start)
      while (stack.length) {
        const n = stack.pop()
        for (const s of adj.get(n)) {
          if (!group.has(s)) length += dist(nodes[s.u], nodes[s.v])
          group.add(s)
          const m = s.u === n ? s.v : s.u
          if (!seen.has(m)) {
            seen.add(m)
            stack.push(m)
          }
        }
      }
      if (length < 60) for (const s of group) s.dead = true
    }
  }
  planarise()
  dropOverlapped()
  snapEnds(12)
  planarise()
  prune()
  dedupe()

  // ---- Chains ----------------------------------------------------------------
  /** A chain: points, one source per point, and the node at either end. */
  let chains = []
  {
    const adj = adjacency(),
      done = new Set()
    const walk = (start, first) => {
      const list = [start],
        attrs = []
      let at = start,
        s = first
      for (;;) {
        done.add(s)
        at = s.u === at ? s.v : s.u
        list.push(at)
        attrs.push(s)
        const onward = adj.get(at)
        if (onward.length !== 2) break
        s = onward[0] === s ? onward[1] : onward[0]
        if (done.has(s)) break
      }
      const points = list.map((n) => nodes[n].slice())
      const info = list.map((n, i) => {
        const s = attrs[Math.min(i, attrs.length - 1)]
        const gap = sep.get(n) ?? sep.get(s.u) ?? sep.get(s.v)
        return { a: s.a, sep: gap }
      })
      chains.push({ points, info, ends: [start, at] })
    }
    for (const [n, list] of adj) if (list.length !== 2) for (const s of list) if (!done.has(s)) walk(n, s)
    for (const [n, list] of adj) for (const s of list) if (!done.has(s)) walk(n, s)
  }
  return { nodes, chains, stats }
}

/**
 * Chains to the layer files, at full precision. Nodes are the chain ends in order of first use;
 * a road's spans are the runs of equal attributes along it.
 */
export function chainsToLayer(chains, nodes) {
  const ids = new Map()
  const nodeFeatures = []
  const idOf = (n) => {
    if (!ids.has(n)) {
      const id = 'n' + (nodeFeatures.length + 1)
      ids.set(n, id)
      nodeFeatures.push({ id, x: nodes[n][0], z: nodes[n][1] })
    }
    return ids.get(n)
  }
  const roads = chains.map((chain, k) => {
    const a = idOf(chain.ends[0]),
      b = idOf(chain.ends[1])
    const spans = []
    let last
    chain.info.forEach(({ a: attrs }, i) => {
      const span = { from: i, type: attrs.type }
      if (attrs.link) span.link = true
      if (attrs.metro) span.metro = true
      if (attrs.oneway) span.oneway = true
      if (attrs.name) span.name = attrs.name
      const key = JSON.stringify([span.type, span.link, span.metro, span.oneway, span.name])
      if (key !== last) spans.push(span)
      last = key
    })
    const road = { id: 'r' + (k + 1), a, b, pts: chain.points.slice(1, -1).flat(), spans }
    if (chain.info.some((m) => m.sep !== undefined)) road.sep = chain.info.map((m) => m.sep ?? null)
    return road
  })
  return {
    roadNodes: { layer: 'road-nodes', version: 1, nextId: nodeFeatures.length + 1, features: nodeFeatures },
    roads: { layer: 'roads', version: 1, nextId: roads.length + 1, features: roads },
  }
}
