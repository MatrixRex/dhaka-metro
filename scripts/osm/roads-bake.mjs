// Bake the cached highways (scripts/osm/roads-fetch.mjs) into public/route/roads.bin.gz.
// Offline and deterministic; needs Node 22.18 or later (it imports TypeScript).
// src/roads/network.ts describes the file layout. Widths come from src/roads/presets.ts.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { BUILDING, loadCorridor } from '../../src/corridor.ts'
import { line6 } from '../../src/route.ts'
import {
  FOOT,
  JUNCTIONS,
  LINK_WIDTH,
  MEDIAN,
  METRO,
  OVERRIDES,
  PRESETS,
} from '../../src/roads/presets.ts'

const LAT = 23.78195,
  LON = 90.38343
const VIADUCT = 2.15, // pier line, metres right of the mapped southbound track
  REACH = 300

const phi = (LAT * Math.PI) / 180
const perLat = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi)
const perLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi)

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]]
const unit = (v) => {
  const d = Math.hypot(v[0], v[1]) || 1
  return [v[0] / d, v[1] / d]
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1]
const cross = (a, b) => a[0] * b[1] - a[1] * b[0]
const leftOf = (d) => [d[1], -d[0]]
const rightOf = (d) => [-d[1], d[0]]

/** Items on a square grid, by their bounding box. */
class Grid {
  constructor(cell) {
    this.cell = cell
    this.map = new Map()
  }
  insert(x0, z0, x1, z1, item) {
    const c = this.cell
    for (let i = Math.floor(Math.min(x0, x1) / c); i <= Math.floor(Math.max(x0, x1) / c); i++)
      for (let j = Math.floor(Math.min(z0, z1) / c); j <= Math.floor(Math.max(z0, z1) / c); j++) {
        const key = i * 100000 + j
        let list = this.map.get(key)
        if (!list) this.map.set(key, (list = []))
        list.push(item)
      }
  }
  near([x, z], reach) {
    const c = this.cell,
      out = new Set()
    for (let i = Math.floor((x - reach) / c); i <= Math.floor((x + reach) / c); i++)
      for (let j = Math.floor((z - reach) / c); j <= Math.floor((z + reach) / c); j++)
        for (const item of this.map.get(i * 100000 + j) ?? []) out.add(item)
    return out
  }
}

/** Closest point of segment ab to p: distance and parameter. */
function closest(p, a, b) {
  const v = sub(b, a),
    len2 = dot(v, v)
  const f = len2 ? Math.max(0, Math.min(1, dot(sub(p, a), v) / len2)) : 0
  const q = add(a, v, f)
  return { d: dist(p, q), f, q }
}

// ---- The track -------------------------------------------------------------
const track = []
for (let s = line6.start; s <= line6.length; s += 5) {
  const f = line6.frame(s)
  track.push({ s, p: [f.x, f.z], dir: [f.dirX, f.dirZ] })
}
const trackGrid = new Grid(64)
track.forEach((t) => trackGrid.insert(...t.p, ...t.p, t))
/** Chainage, metres right of the mapped track and its direction, or undefined far away. */
function onTrack(p, reach = REACH) {
  let best,
    d = reach
  for (const t of trackGrid.near(p, reach)) {
    const e = dist(p, t.p)
    if (e < d) {
      d = e
      best = t
    }
  }
  if (!best) return
  const rel = sub(p, best.p)
  return { s: best.s + dot(rel, best.dir), u: dot(rel, rightOf(best.dir)), dir: best.dir, d }
}
function pierPoint(s, off = VIADUCT) {
  const f = line6.frame(s)
  return [f.x - f.dirZ * off, f.z + f.dirX * off]
}

// ---- The graph -------------------------------------------------------------
const nodes = [] // [x, z]
const segments = [] // { u, v, a } in the way's direction
const elements = new Map()
for (const name of readdirSync('.cache/osm-roads').sort())
  for (const e of JSON.parse(readFileSync('.cache/osm-roads/' + name, 'utf8')).elements) elements.set(e.id, e)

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
  for (let pass = 0; pass < 300; pass++)
    for (let i = 1; i < p.length - 1; i++) {
      for (let k = 0; k < 2; k++) p[i][k] += 0.35 * (p[i - 1][k] + p[i + 1][k] - 2 * p[i][k])
      const off = dist(p[i], out[i])
      const tolerance = meta[i].a.metro ? 0.6 : 2
      if (off > tolerance) p[i] = add(out[i], sub(p[i], out[i]), tolerance / off)
    }
  chain.points = p
  chain.info = meta
}

// ---- Cross-sections --------------------------------------------------------
const corridor = await (async () => {
  globalThis.metroFiles = {
    './route/corridor.bin.gz':
      'data:application/octet-stream;base64,' + readFileSync('public/route/corridor.bin.gz').toString('base64'),
  }
  return loadCorridor()
})()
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

/** The wanted cross-section at one point, before buildings. */
function wanted({ a, sep: gap }, p) {
  const preset = PRESETS[a.type]
  const at = onTrack(p, 60)
  // A stub that leaves the piers is an ordinary road.
  if (a.metro && !(at && Math.abs(at.u - VIADUCT) < 1.5)) a = { ...a, metro: false }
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
    chain.want = chain.points.map((p, i) => wanted(chain.info[i], p))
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
    // narrower end of what the buildings leave.
    const [sideL, sideR] = sides.map((v) => v.slice().sort((a, b) => a - b)[Math.floor(v.length / 5)])
    const along = lengths(chain.points)
    chain.foot = feet.map((v) => taper(v, along))
    chain.profile = chain.points.map((_, i) => {
      const w = chain.want[i]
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
for (let round = 0; ; round++) {
  if (round > 60) throw new Error('Junctions did not settle')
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
  chains = chains.filter((c) => !gone.has(c))
  // Two roads at a node are one road.
  let joined = false
  for (const [root, list] of gather()) {
    if (list.length !== 2 || list[0].chain === list[1].chain) continue
    if (list.some((x) => !chains.includes(x.chain))) continue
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
    if (length >= a + b + 4) return true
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
function curve(a, d, b, e) {
  const chord = dist(a, b)
  const hit = meet(a, [-d[0], -d[1]], b, [-e[0], -e[1]])
  const handle = (v) => (v > 0 && v < 1.5 * chord ? 0.6 * v : chord / 3)
  return bezier(a, add(a, d, -handle(hit?.[0])), add(b, e, -handle(hit?.[1])), b)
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
  const kerbs = mouths.map((m, i) => curve(m.L, m.d, mouths[(i + 1) % mouths.length].R, mouths[(i + 1) % mouths.length].d))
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
    let ring = build(curve(from, a.d, to, b.d).reverse()) ?? build([to, from]) ?? (crossing && build([crossing]))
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
  const profileAt = (s) => chain.profile[nearest(along, s)]
  let run = [stops[0]],
    current
  const key = (p) => p.rank + '|' + KEYS.map((k) => p[k]).join('|')
  const flush = () => {
    if (run.length < 2) return
    // Keep the end segments as they are and simplify between them.
    const points = run.map((x) => x.p)
    let line =
      points.length > 4
        ? [points[0], ...simplify(points.slice(1, -1), 0.12), points.at(-1)]
        : points.slice()
    const dense = [line[0]]
    for (let i = 1; i < line.length; i++) {
      const n = Math.max(1, Math.ceil(dist(line[i - 1], line[i]) / 20))
      for (let k = 1; k <= n; k++)
        dense.push(line[i - 1].map((v, c) => v + (line[i][c] - v) * (k / n)))
    }
    const body = Object.fromEntries(KEYS.map((k) => [k, current[k]]))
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
const packed = gzipSync(raw, { level: 9 })
// A dev server or scanner may hold the old file for a moment.
for (let attempt = 0; ; attempt++)
  try {
    writeFileSync('public/route/roads.bin.gz', packed)
    break
  } catch (e) {
    if (attempt > 9) throw e
    await new Promise((r) => setTimeout(r, 1000))
  }

const sizes = outlines.map((j) => {
  const xs = j.outline.map((p) => p[0]),
    zs = j.outline.map((p) => p[1])
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
})
sizes.sort((a, b) => b - a)
console.log('largest junctions, m', sizes.slice(0, 8).map(Math.round).join(', '))
console.log(stats)
const km = edges.reduce((sum, e) => sum + lengths(e.points).at(-1), 0) / 1000
console.log(
  'roads', edges.length, 'edges,', km.toFixed(1), 'km,', outlines.length, 'junctions,', profiles.length,
  'profiles,', hulls, 'hull fallbacks,', dropped, 'short links absorbed,', raw.length, 'bytes,', packed.length, 'gzipped',
)
