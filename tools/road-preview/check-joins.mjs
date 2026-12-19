// Seams, median ends and rail posts of the road meshes over the whole line.
//   node tools/road-preview/check-joins.mjs
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const bundled = await build({
  stdin: {
    contents: ['mesh', 'network', 'props', 'types'].map((f) => `export * from './src/roads/${f}.ts'`).join('\n'),
    resolveDir: '.',
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  logLevel: 'error',
  define: { 'import.meta.env.BASE_URL': '"./"' },
})
const R = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'))
const packed = gunzipSync(readFileSync('public/route/roads.bin.gz'))
const net = R.decodeRoads(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength))
const { Layer } = R

/** Items by position, found again within a small reach. */
function grid(cell) {
  const map = new Map()
  const at = (x, z) => Math.floor(x / cell) * 1000003 + Math.floor(z / cell)
  return {
    add(x, z, item) {
      const k = at(x, z)
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(item)
    },
    *near(x, z, reach) {
      for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) yield* map.get(at(x + i * reach, z + k * reach)) ?? []
    },
  }
}

const results = {}
const examples = {}
const note = (name, x, z) => {
  results[name] = (results[name] ?? 0) + 1
  ;(examples[name] ??= []).length < 4 && examples[name].push([+x.toFixed(2), +z.toFixed(2)])
}

// Joints where the baked road itself is wider on one side than the other: the kerb steps there.
const steps = grid(12)
{
  const joints = new Map()
  for (const e of net.edges)
    for (const end of [0, 1]) {
      const i = end ? e.points.length - 2 : 0,
        x = e.points[i],
        z = e.points[i + 1],
        key = Math.round(x * 20) + ',' + Math.round(z * 20),
        half = [e.profile.median / 2 + e.profile.left, e.profile.median / 2 + e.profile.right],
        foot = [e.footLeft[i / 2], e.footRight[i / 2]]
      if (!joints.has(key)) joints.set(key, [])
      joints.get(key).push({ x, z, end, half, foot })
    }
  for (const [a, b, c] of joints.values()) {
    if (!b || c) continue
    const k = a.end === b.end ? [1, 0] : [0, 1]
    if ([0, 1].every((s) => Math.abs(a.half[s] - b.half[k[s]]) < 0.05 && Math.abs(a.foot[s] - b.foot[k[s]]) < 0.05)) continue
    steps.add(a.x, a.z, a)
    results['joints where the baked widths step (not counted below)'] = (results['joints where the baked widths step (not counted below)'] ?? 0) + 1
  }
}
const atStep = (x, z) => [...steps.near(x, z, 12)].some((o) => Math.hypot(o.x - x, o.z - z) < Math.max(...o.half) + Math.max(...o.foot) + 1)

for (const lod of ['near', 'mid']) {
  // Built one road and junction at a time, so that each vertex is known to be whose.
  const g = { position: [], uv: [], normal: [], road: [], index: [], source: [] }
  const parts = [
    ...net.edges.map((e, i) => ({ spans: [{ edge: i, from: 0, to: e.points.length / 2 - 1 }], junctions: [] })),
    ...net.junctions.map((_, i) => ({ spans: [], junctions: [i] })),
  ]
  parts.forEach((part, source) => {
    const one = R.buildRoadGeometry(net, lod, { part, maxRank: 4 }),
      base = g.source.length
    for (let v = 0; v < one.position.length / 3; v++) g.source.push(source)
    for (const k of ['position', 'uv', 'normal', 'road']) for (const x of one[k]) g[k].push(x)
    for (const i of one.index) g.index.push(base + i)
  })
  const P = g.position,
    U = g.uv,
    N = g.normal
  results[lod + ' triangles'] = g.index.length / 3

  // ---------------------------------------------------------------- texture coordinates at joins
  // A join is a side that triangles of two roads or junctions share: its texture coordinates are
  // compared at both of its ends.
  const count = P.length / 3
  const corner = grid(0.05),
    spot = new Int32Array(count).fill(-1),
    spots = []
  const spotOf = (v) => {
    if (spot[v] >= 0) return spot[v]
    const x = P[v * 3],
      y = P[v * 3 + 1],
      z = P[v * 3 + 2]
    // Tight fans may have several distinct back vertices within a millimetre.
    const tolerance = g.road[v * 4] === Layer.pavers ? 1e-6 : 0.012
    for (const o of corner.near(x, z, 0.015))
      if (Math.hypot(spots[o][0] - x, spots[o][1] - y, spots[o][2] - z) < tolerance) return (spot[v] = o)
    const n = spots.push([x, y, z]) - 1
    corner.add(x, z, n)
    return (spot[v] = n)
  }
  const shared = new Map()
  for (let i = 0; i < g.index.length; i += 3) {
    const tri = [g.index[i], g.index[i + 1], g.index[i + 2]]
    const layer = g.road[tri[0] * 4]
    if (layer !== Layer.pavers && layer !== Layer.kerb) continue
    for (let k = 0; k < 3; k++) {
      let a = tri[k],
        b = tri[(k + 1) % 3]
      if (spotOf(a) === spotOf(b)) continue
      if (spot[a] > spot[b]) [a, b] = [b, a]
      const key = `${layer}:${N[a * 3 + 1] > 0.5}:${spot[a]}:${spot[b]}`
      if (!shared.has(key)) shared.set(key, [])
      shared.get(key).push({ a, b, third: tri[(k + 2) % 3], source: g.source[a] })
    }
  }
  // Find each transverse end independently. A cracked pair will never appear as a
  // shared side, and rounding endpoints into the same spot can hide smaller gaps.
  const arms = grid(1), bends = grid(1)
  const dist = (v, x, z) => Math.hypot(P[v * 3] - x, P[v * 3 + 2] - z)
  for (const list of shared.values()) for (const side of list) {
    let { a, b, source } = side
    if (g.road[a * 4] !== Layer.pavers || U[a * 2 + 1] !== U[b * 2 + 1]) continue
    if (list.some((o) => o !== side && o.source === source)) continue
    if (U[a * 2] > U[b * 2]) [a, b] = [b, a]
    if (U[a * 2] !== 0) continue
    const index = source < net.edges.length ? arms : bends
    index.add(P[a * 3], P[a * 3 + 2], { a, b, source })
  }
  for (const [j, junction] of net.junctions.entries()) for (const { ring, kerb } of junction.corners) {
    for (const [i, k] of [[0, ring.length - 2], [2 * kerb - 2, 2 * kerb]]) {
      const x = ring[i], z = ring[i + 1], dx = ring[k] - x, dz = ring[k + 1] - z
      const width = Math.hypot(dx, dz)
      if (width < R.SLIM) continue
      const find = (index, test) => {
        const score = ({ a, b }) => dist(a, x + dx * 0.5 / width, z + dz * 0.5 / width) + dist(b, x + dx, z + dz)
        return [...index.near(x, z, 1)].filter(o => test(o) && score(o) < 0.35).sort((a,b) => score(a) - score(b))[0]
      }
      const arm = find(arms, () => true)
      const bend = find(bends, o => o.source === net.edges.length + j)
      // The last row can be cut at the back, but the kerb-anchored grid
      // must stay metric at both mouths, including where their widths differ.
      if (bend && Math.abs(U[bend.b * 2] - (width - R.TREAD - R.BLOCK)) > 0.04)
        note(lod + ' stretched corner rows', x, z)
      if (!arm) continue
      const label = lod + ' arm-corner'
      results[label + ' ends tested'] = (results[label + ' ends tested'] ?? 0) + 1
      if (!bend || ['a','b'].some(key => [0,1,2].some(d => P[arm[key]*3+d] !== P[bend[key]*3+d])))
        note(label + ' gaps', x, z)
      if (bend && Math.abs(U[arm.b * 2] - U[bend.b * 2]) > 0.001) note(label + ' mismatched grids', x, z)
    }
  }
  const mouthsMet = new Set()
  for (const [key, list] of shared) {
    const [layer, top] = key.split(':')
    const pave = +layer === Layer.pavers,
      name = pave ? 'paver' : 'kerb',
      period = pave ? R.PAVER : R.KERB_BLOCK
    for (let i = 0; i < list.length; i++)
      for (let k = i + 1; k < list.length; k++) {
        const p = list[i],
          q = list[k]
        if (p.source === q.source) continue
        const x = P[p.a * 3],
          z = P[p.a * 3 + 2]
        if (pave && p.source < net.edges.length !== q.source < net.edges.length) mouthsMet.add(p.source < net.edges.length ? `${p.source}:${spot[p.a]}` : `${q.source}:${spot[q.a]}`)
        if (atStep(x, z)) continue
        const label = `${lod} ${name} joins`
        results[label + ' checked'] = (results[label + ' checked'] ?? 0) + 1
        const ends = [
          [p.a, q.a],
          [p.b, q.b],
        ]
        if (ends.every(([u, v]) => Math.abs(U[u * 2 + 1] - U[v * 2 + 1]) < 0.004 && Math.abs(U[u * 2] - U[v * 2]) < 0.02)) continue
        // Kerb blocks are picked at random along the road only: a difference across does not show.
        if (pave && ends.some(([u, v]) => Math.abs(U[u * 2] - U[v * 2]) > 0.03)) note(label + ' with a break across', x, z)
        const off = (w) => Math.abs(w / period - Math.round(w / period)) * period
        // The shared side itself has to lie on a joint of the pavers or blocks, on both sides.
        if (ends.some(([u, v]) => off(U[u * 2 + 1]) > 0.01 || off(U[v * 2 + 1]) > 0.01)) note(label + ' off the grid', x, z)
        else if (!pave && top === 'true') {
          const block = (t) => Math.floor((U[t.a * 2 + 1] + Math.sign(U[t.third * 2 + 1] - U[t.a * 2 + 1]) * 0.05) / period) & 1
          if (block(p) === block(q)) note(label + ' with two blocks of one colour', x, z)
        }
      }
  }
  results[lod + ' road ends whose pavers meet a corner or junction, side to side'] = mouthsMet.size

  // ---------------------------------------------------------------- hairlines in the asphalt
  const ids = new Int32Array(count).fill(-1),
    points = [],
    weld = grid(0.02)
  const id = (v) => {
    if (ids[v] >= 0) return ids[v]
    const x = P[v * 3],
      y = P[v * 3 + 1],
      z = P[v * 3 + 2]
    for (const o of weld.near(x, z, 0.008)) if (Math.hypot(points[o].x - x, points[o].z - z) < 0.006) return (ids[v] = o)
    const n = points.push({ x, y, z }) - 1
    weld.add(x, z, n)
    return (ids[v] = n)
  }
  const sides = new Map()
  for (let i = 0; i < g.index.length; i += 3) {
    const tri = [g.index[i], g.index[i + 1], g.index[i + 2]]
    if (g.road[tri[0] * 4] !== Layer.asphalt || tri.some((v) => Math.abs(P[v * 3 + 1]) > 0.005)) continue
    const t = tri.map(id)
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3]
      if (a === b) continue
      const key = a < b ? a * 1e7 + b : b * 1e7 + a
      sides.set(key, sides.has(key) ? null : [a, b, t[(k + 2) % 3]])
    }
  }
  const open = [...sides.values()].filter(Boolean)
  const ends = grid(1),
    from = new Map()
  for (const side of open)
    for (const v of side.slice(0, 2)) {
      if (!from.has(v)) from.set(v, []), ends.add(points[v].x, points[v].z, v)
      from.get(v).push(side)
    }
  for (const [a, b, third] of open) {
    const p = points[a],
      dx = points[b].x - p.x,
      dz = points[b].z - p.z,
      l2 = dx * dx + dz * dz,
      steps = Math.ceil(Math.sqrt(l2))
    const off = (v) => ((points[v].x - p.x) * dz - (points[v].z - p.z) * dx) / Math.sqrt(l2)
    const found = new Set()
    for (let s = 0; s <= steps; s++)
      for (const v of ends.near(p.x + (dx * s) / steps, p.z + (dz * s) / steps, 1)) {
        if (v === a || v === b) continue
        const t = ((points[v].x - p.x) * dx + (points[v].z - p.z) * dz) / l2
        if (t < 0.002 || t > 0.998 || Math.abs(off(v)) > 0.004) continue
        // A crack only where asphalt goes on beyond the line: an open side along it from the other hand.
        const other = from.get(v).some(([c, d, e]) => Math.abs(off(c === v ? d : c)) < 0.004 && off(e) * off(third) < 0)
        if (other) found.add(v)
      }
    for (const v of found) {
      note(`${lod} hairlines (asphalt vertex standing on the side of the next surface)`, points[v].x, points[v].z)
      if (process.argv.includes('--sides')) console.log(points[v], p, points[b], from.get(v).map((s) => s.slice(0, 3).map((i) => points[i])))
    }
  }
}

// ---------------------------------------------------------------- corners folding over themselves
const area = (ring) => {
  let a = 0
  for (let i = 0; i < ring.length; i += 2) {
    const k = (i + 2) % ring.length
    a += (ring[i] - ring[0]) * (ring[k + 1] - ring[1]) - (ring[k] - ring[0]) * (ring[i + 1] - ring[1])
  }
  return Math.abs(a) / 2
}
for (const junction of net.junctions)
  for (const corner of junction.corners) {
    results.corners = (results.corners ?? 0) + 1
    const g = R.buildRoadGeometry({ edges: [], junctions: [{ ...junction, corners: [corner] }] }, 'near', { maxRank: 4 })
    let paved = 0
    for (let i = 0; i < g.index.length; i += 3) {
      const [a, b, c] = [g.index[i], g.index[i + 1], g.index[i + 2]]
      if (g.road[a * 4] !== Layer.pavers) continue
      const P = g.position
      paved += Math.abs((P[b * 3] - P[a * 3]) * (P[c * 3 + 2] - P[a * 3 + 2]) - (P[c * 3] - P[a * 3]) * (P[b * 3 + 2] - P[a * 3 + 2])) / 2
    }
    if (paved > area(corner.ring) * 1.02 + 0.2) note('corners whose pavers overlap', corner.ring[0], corner.ring[1])
  }

// ---------------------------------------------------------------- median ends
net.edges.forEach((edge, e) => {
  const run = R.medianRun(net, e)
  for (const nose of run.nose) if (nose) results['median ends with a nose'] = (results['median ends with a nose'] ?? 0) + 1
})

// ---------------------------------------------------------------- rails end on a post
const chunkOf = (x, z) => Math.floor(x / 100) * 100000 + Math.floor(z / 100)
const pieces = R.placeProps(net, {})
const bays = pieces.filter((p) => p.run)
for (const part of R.splitRoads(net, chunkOf).values()) {
  const inPart = (p) => part.spans.some((s) => s.edge === p.edge && p.seg >= s.from && p.seg < s.to)
  const mine = bays.filter(inPart)
  if (!mine.length) continue
  const starts = grid(0.2)
  for (const p of mine) starts.add(p.run.from.x, p.run.from.z, p.run.from)
  for (const lod of ['near', 'mid']) {
    const g = R.buildPropGeometry(net, lod, { part })
    const feet = grid(0.2)
    for (let i = 0; i < g.position.length; i += 3) feet.add(g.position[i], g.position[i + 2], i)
    for (const { run } of mine) {
      const { to } = run
      if ([...starts.near(to.x, to.z, 0.1)].some((q) => q.distanceTo(to) < 0.02)) continue
      results[lod + ' rail run ends'] = (results[lod + ' rail run ends'] ?? 0) + 1
      const post = [...feet.near(to.x, to.z, 0.1)].some(
        (i) => Math.hypot(g.position[i] - to.x, g.position[i + 2] - to.z) < 0.08 && Math.abs(g.position[i + 1] - to.y) < 0.02,
      )
      if (!post) note(lod + ' rail run ends without a post', to.x, to.z)
    }
  }
}
for (const name of [
  ...['near', 'mid'].flatMap((l) => [
    `${l} arm-corner gaps`,
    `${l} arm-corner mismatched grids`,
    `${l} stretched corner rows`,
    `${l} paver joins with a break across`,
    `${l} paver joins off the grid`,
    `${l} kerb joins off the grid`,
    `${l} kerb joins with two blocks of one colour`,
    `${l} hairlines (asphalt vertex standing on the side of the next surface)`,
    `${l} rail run ends without a post`,
  ]),
  'corners whose pavers overlap',
])
  results[name] ??= 0
console.log(Object.entries(results).map(([k, v]) => `${k}: ${v}`).join('\n'))
if (process.argv.includes('--where')) console.log(examples)

for (const lod of ['near', 'mid']) {
  if (!results[lod + ' arm-corner ends tested'] || results[lod + ' arm-corner gaps'] ||
      results[lod + ' arm-corner mismatched grids'] || results[lod + ' stretched corner rows'])
    process.exitCode = 1
}
