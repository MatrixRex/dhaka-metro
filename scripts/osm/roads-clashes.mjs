// Where the baked roads leave the viaduct too little room. Rewrites the generated part of
// Docs/Features/roads/VIADUCT.md. Run after a re-bake:
//   node scripts/osm/roads-clashes.mjs
// Given another bake (`... roads-clashes.mjs old.bin.gz`) it prints the figures and writes nothing.
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const bundled = await build({
  stdin: {
    contents: [
      "export * from './src/roads/network.ts'",
      "export * from './src/roads/section.ts'",
      "export * from './src/roads/islands.ts'",
      "export * from './src/roads/props.ts'",
      "export * from './src/roads/types.ts'",
      "export * from './src/roads/presets.ts'",
      "export * from './src/corridor.ts'",
      "export * from './src/route.ts'",
      "export * from './src/stationsite.ts'",
    ].join('\n'),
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
const FILE = process.argv[2]
const packed = gunzipSync(readFileSync(FILE ?? 'public/route/roads.bin.gz'))
const net = R.decodeRoads(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength))
const sections = R.createRoadSections(net)
const { line6 } = R

// The viaduct's rules.
const PIER_MEDIAN = 3.7,
  LEG_PATH = 2.5,
  STATION_ROAD = 17.6,
  STAIR = [19.6, 23.5]
/** Where along a station the street stairs run, from its middle (stationgen/entrance.ts). */
const STAIRS = [21, 48]

/** The passenger line, end to end. */
const FROM = 0,
  TO = Math.round(line6.stations.at(-1).at)
const names = line6.stations.map((s) => ({ name: s.en, at: R.centreS(s.at) }))
function near(s) {
  const best = names.reduce((a, b) => (Math.abs(b.at - s) < Math.abs(a.at - s) ? b : a))
  const d = Math.round(s - best.at)
  return Math.abs(d) <= 92 ? best.name : `${best.name} ${d > 0 ? '+' : '-'}${Math.abs(d)} m`
}
const km = (m) => (m / 1000).toFixed(2) + ' km'

/** Runs of chainage where `test` gives something, joined across gaps of up to `gap` metres. */
function runs(test, gap = 5, from = FROM, to = TO) {
  const out = []
  for (let s = from; s <= to; s++) {
    const found = test(s)
    if (!found) continue
    let last = out.at(-1)
    if (!last || s - last.to > gap) out.push((last = { from: s, to: s, metres: 0, found: [] }))
    last.to = s
    last.metres++
    last.found.push(found)
  }
  return out
}
const total = (list) => list.reduce((n, r) => n + r.metres, 0)
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')

const inJunction = new Set()
for (const j of sections.junctionRanges) for (let s = j.from; s <= j.to; s++) inJunction.add(s)

// ---- How well the road sits on the line
const centres = []
for (let s = FROM; s <= TO; s++) {
  const r = sections.roadSectionAt(s)
  if (r && r.median > 0 && !inJunction.has(s)) centres.push(Math.abs(r.offset + r.medianOffset))
}
centres.sort((a, b) => a - b)
const percentile = (p) => centres[Math.floor((centres.length - 1) * p)].toFixed(2)

const noRoad = runs((s) => !sections.roadSectionAt(s))
const noMedian = runs((s) => sections.roadSectionAt(s)?.median === 0, 1)
const widePier = runs((s) => sections.roadSectionAt(s)?.median >= PIER_MEDIAN)

// ---- 1. Neither a centre pier nor a portal fits
const tight = runs((s) => {
  const r = sections.roadSectionAt(s),
    f = sections.footpathAt(s)
  if (!r || r.median >= PIER_MEDIAN) return
  if (f.left >= LEG_PATH && f.right >= LEG_PATH) return
  return { left: f.left, right: f.right, junction: inJunction.has(s), width: r.width }
})
const tightOpen = runs((s) => {
  const r = sections.roadSectionAt(s),
    f = sections.footpathAt(s)
  return r && r.median < PIER_MEDIAN && !inJunction.has(s) && (f.left < LEG_PATH || f.right < LEG_PATH)
})
const tightRows = tight
  .filter((r) => r.metres >= 3)
  .map((r) => {
    const sides = ['left', 'right'].filter((k) => r.found.some((v) => v[k] < LEG_PATH))
    const share = r.found.filter((v) => v.junction).length / r.found.length
    return [
      `${r.from}–${r.to}`,
      near((r.from + r.to) / 2),
      sides.map((k) => `${k} ${Math.min(...r.found.map((v) => v[k])).toFixed(1)}`).join(', '),
      Math.max(...r.found.map((v) => v.width)).toFixed(1),
      share > 0.6 ? 'junction' : share > 0 ? 'partly junction' : '',
    ]
  })

// ---- 2. and 3. Stations
const OUTER = 10, // the side station's outer piers, half width 0.68 with clearance 0.5
  PIER_HALF = 0.68 + 0.5
const wide = [],
  stairs = []
for (const station of line6.stations) {
  const [from, to] = R.stationSpan(station.at).map(Math.round)
  const centre = R.centreS(station.at)
  let widest = 0,
    over = 0,
    piers = 0
  for (let s = from; s <= to; s++) {
    const r = sections.roadSectionAt(s)
    if (r) {
      widest = Math.max(widest, r.width)
      if (r.width > STATION_ROAD) over++
    }
    const cw = sections.zonesAt(s).carriageway
    if ([-OUTER, OUTER].some((x) => cw.some(([a, b]) => b > x - PIER_HALF && a < x + PIER_HALF))) piers++
  }
  if (over || piers) wide.push([station.en, `${from}–${to}`, widest.toFixed(1), over, piers])

  for (const [side, sign] of [['left', -1], ['right', 1]]) {
    const [lo, hi] = sign > 0 ? STAIR : [-STAIR[1], -STAIR[0]]
    const covered = (list) => list.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, hi) - Math.max(a, lo)), 0)
    let samples = 0,
      paved = 0,
      road = 0
    for (let s = from; s <= to; s++) {
      const d = Math.abs(s - centre)
      if (d < STAIRS[0] || d > STAIRS[1]) continue
      const z = sections.zonesAt(s)
      samples++
      if (covered(z.footpath) > hi - lo - 0.1) paved++
      if (covered(z.carriageway) > 0.1) road++
    }
    if (paved < samples) stairs.push([station.en, side, samples - paved, road, samples])
  }
}

// ---- 4. Taller than 5 m over the carriageway, from the road system's own props
function tall(options) {
  const hits = []
  const onLine = R.alongLine(FROM, TO, 20)
  const g = R.buildPropGeometry(net, 'near', options)
  for (let i = 0; i < g.position.length; i += 3) {
    const x = g.position[i],
      y = g.position[i + 1],
      z = g.position[i + 2]
    if (y > 5.01 && onLine(x, z) && sections.groundAt(x, z) === 'carriageway') hits.push([x, y, z])
  }
  return hits
}
/** Chainage and offset of a place, by the nearest sample of the line centre. */
const samples = []
for (let s = FROM; s <= TO; s += 2) samples.push([s, R.lineToWorld(s)])
function chainage(x, z) {
  let best
  for (const [s, c] of samples) {
    const d = (x - c.x) ** 2 + (z - c.z) ** 2
    if (!best || d < best.d) best = { d, s, u: (x - c.x) * -c.dirZ + (z - c.z) * c.dirX }
  }
  return best
}
function summarise(hits) {
  const places = new Map()
  let deck = 0
  for (const [x, , z] of hits) {
    const at = chainage(x, z)
    if (Math.abs(at.u) < 5.125) deck++
    places.set(Math.round(at.s / 20) * 20, true)
  }
  return { vertices: hits.length, deck, places: places.size }
}
const plain = summarise(tall({}))
const underLine = R.alongLine(FROM, TO)
const kept = summarise(tall({ underLine }))

// ---- Does a centre pier fit on the line centre?
/** Half the single pier: the median has to hold this much either side of the line centre. */
const HALF_PIER = PIER_MEDIAN / 2
const open = []
for (let s = FROM; s <= TO; s++) {
  if (inJunction.has(s) || !sections.roadSectionAt(s)) continue
  // The median that comes nearest to holding it; how far it falls short, and which way it lies.
  let best
  for (const [a, b] of sections.zonesAt(s).median) {
    const short = Math.max(0, a + HALF_PIER, HALF_PIER - b)
    if (Math.abs(a + b) < 16 && (!best || short < best.short)) best = { s, short, centre: (a + b) / 2, width: b - a }
  }
  open.push(best ?? { s, short: Infinity })
}
const fits = open.filter((v) => v.short <= 0.05).length
const shortBy = (lo, hi) => open.filter((v) => v.short > lo && v.short <= hi).length
const misfit = runs((s) => open.find((v) => v.s === s && v.short > 0.15 && v.short < Infinity), 5).filter((r) => r.metres >= 10)
const misfitRows = misfit.map((r) => {
  const worst = r.found.reduce((a, b) => (b.short > a.short ? b : a))
  return [
    `${r.from}–${r.to}`,
    near((r.from + r.to) / 2),
    worst.short.toFixed(2),
    `${worst.centre > 0 ? '+' : ''}${worst.centre.toFixed(2)}`,
    worst.width.toFixed(1),
  ]
})

// ---- Buildings on the road under the line
const corridor = await (async () => {
  globalThis.metroFiles = {
    './route/corridor.bin.gz': 'data:application/octet-stream;base64,' + readFileSync('public/route/corridor.bin.gz').toString('base64'),
  }
  return R.loadCorridor()
})()
const CELL = 32,
  walls = new Map()
for (let j = 0; j < corridor.count; j++)
  for (const { kind, rings } of corridor.features(j)) {
    if (kind !== R.BUILDING) continue
    for (const ring of rings)
      for (let i = 0; i < ring.length; i += 2) {
        const k = (i + 2) % ring.length
        const wall = [ring[i], ring[i + 1], ring[k], ring[k + 1]]
        for (let x = Math.floor(Math.min(wall[0], wall[2]) / CELL); x <= Math.floor(Math.max(wall[0], wall[2]) / CELL); x++)
          for (let z = Math.floor(Math.min(wall[1], wall[3]) / CELL); z <= Math.floor(Math.max(wall[1], wall[3]) / CELL); z++) {
            const key = x * 100000 + z
            if (!walls.has(key)) walls.set(key, [])
            walls.get(key).push(wall)
          }
      }
  }
/** Distance from (x, z) along (dx, dz) to the first building wall, at most `reach`. */
function wallAt(x, z, dx, dz, reach) {
  let best = reach
  for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++)
    for (let k = Math.floor((z - reach) / CELL); k <= Math.floor((z + reach) / CELL); k++)
      for (const [ax, az, bx, bz] of walls.get(i * 100000 + k) ?? []) {
        const ex = bx - ax,
          ez = bz - az,
          den = dx * ez - dz * ex
        if (Math.abs(den) < 1e-9) continue
        const t = ((ax - x) * ez - (az - z) * ex) / den,
          w = ((ax - x) * dz - (az - z) * dx) / den
        if (t >= 0 && w >= 0 && w <= 1 && t < best) best = t
      }
  return best
}
/** Metres of kerb, each side counted by itself, on the road on the piers. */
const built = { kerb: 0, footpath: 0, half: 0, narrow: 0, road: 0 }
for (const edge of net.edges) {
  if (edge.profile.medianType !== 'metro-rail') continue
  const p = edge.points,
    widths = R.widthsAlong(edge)
  for (let i = 0; i + 3 < p.length; i += 2) {
    const row = i / 2,
      ex = p[i + 2] - p[i],
      ez = p[i + 3] - p[i + 1],
      length = Math.hypot(ex, ez)
    for (let at = 0.5; at < length; at++) {
      const f = at / length,
        x = p[i] + ex * f,
        z = p[i + 1] + ez * f
      for (const [sign, side, foot] of [
        [1, 'left', edge.footLeft],
        [-1, 'right', edge.footRight],
      ]) {
        const kerb = widths[row].median / 2 + widths[row][side],
          path = foot[row] + (foot[row + 1] - foot[row]) * f
        const wall = wallAt(x, z, (sign * ez) / length, (-sign * ex) / length, kerb + path)
        built.kerb++
        if (wall < kerb - 0.25) built.road++
        else if (wall < kerb + path - 0.5) {
          built.footpath++
          if (wall - kerb < path / 2) built.half++
          if (wall - kerb < 1.5) built.narrow++
        }
      }
    }
  }
}

// ---- Junction pinches: the road under the line narrows to less than 20 m inside the metro road
const metro = (s) => sections.roadSectionAt(s)?.width >= 24
const pinch = runs((s) => {
  const r = sections.roadSectionAt(s)
  if (!r || r.width >= 20 || !inJunction.has(s)) return
  for (let d = 10; d <= 60; d += 5) if (metro(s - d)) for (let e = 10; e <= 60; e += 5) if (metro(s + e)) return r.width
})

const crossings = sections.junctionRanges.filter((j) => j.from >= FROM && j.to <= TO)
const major = crossings.filter((j) => (j.left !== null && j.left <= 1) || (j.right !== null && j.right <= 1))

const text = `<!-- clashes:start -->
_Generated by \`node scripts/osm/roads-clashes.mjs\` from \`public/route/roads.bin.gz\`; do not edit by hand. Chainage ${FROM}–${TO} m._

### Headlines
- Median 3.7 m or wider (room for a single centre pier): **${km(total(widePier))}** of ${km(TO - FROM)}. The road on the piers has a ${R.METRO.median} m median (\`METRO.median\`, src/roads/presets.ts).
- A ${PIER_MEDIAN} m pier centred on the line centre stands wholly in the median for **${km(fits)}** of the ${km(open.length)} with a road outside junctions. Short by up to 0.15 m: ${km(shortBy(0.05, 0.15))}; 0.15–0.5 m: ${km(shortBy(0.15, 0.5))}; 0.5–2 m: ${km(shortBy(0.5, 2))}; over 2 m: ${km(shortBy(2, 1e9))}; no median there: ${km(shortBy(1e9, Infinity) + open.filter((v) => v.short === Infinity).length)}.
- Buildings on the road on the piers, both sides counted: of ${km(built.kerb)} of kerb, a footprint stands on the footpath beside ${km(built.footpath)} (over half of it ${km(built.half)}, leaving under 1.5 m ${km(built.narrow)}) and over the carriageway beside ${km(built.road)}.
- Neither a centre pier nor a portal fits (median < 3.7 m and under 2.5 m of footpath on either side): **${km(total(tight))}**, of which **${km(total(tightOpen))}** is outside junctions.
- Stations with a road wider than 17.6 m: **${wide.filter((w) => w[3]).length} of ${line6.stations.length}**.
- Station sides where the 19.6–23.5 m stair band is not all footpath: **${stairs.length} of ${line6.stations.length * 2}**.
- Median centre from the line centre, outside junctions (large where the line leaves the road): half within ${percentile(0.5)} m, 95 % within ${percentile(0.95)} m, worst ${percentile(1)} m.
- No road under the line: ${noRoad.map((r) => `${r.from}–${r.to}`).join(', ') || 'none'}.
- No median in the section (mostly junctions): ${km(total(noMedian))}.
- Junctions under the deck: ${crossings.length} ranges, ${km(crossings.reduce((n, j) => n + j.to - j.from, 0))}; ${major.length} have a main or secondary road leaving to a side.

### 1. Too narrow for either support
Ranges of 3 m and more. "left/right" is the paved width outside that kerb (0 in a side road mouth).

${table(['chainage', 'near', 'footpath, m', 'widest road, m', ''], tightRows)}

### 2. Wider than 17.6 m under stations
"over" counts metres of the station where the section is wider than 17.6 m; "piers" metres where a carriageway reaches the fixed outer piers at ±10 m.

${table(['station', 'chainage', 'widest, m', 'over, m', 'piers in road, m'], wide)}

### 3. Footpath missing at the stairs
Metres of the stair zone (${STAIRS[0]}–${STAIRS[1]} m either way along from the station's middle) where 19.6–23.5 m from the line centre is not fully paved; "in road" is where a carriageway reaches into it. The rest is bare ground or buildings past the back of the footpath.

${table(['station', 'side', 'not paved, m', 'in road, m', 'of, m'], stairs)}

### 4. Over 5 m on the carriageway under the line
Vertices of the road system's own near props above 5 m over a carriageway within 20 m of the line centre (lamp heads, pole arms, wires). What is left with \`underLine\` is pole cross arm ends clipping a carriageway at a bend of a side road.

${table(['', 'vertices', 'under the deck (±5.1 m)', '20 m stretches'], [
  ['without `underLine`', plain.vertices, plain.deck, plain.places],
  ['with `underLine`', kept.vertices, kept.deck, kept.places],
])}

### 5. Pinched carriageway at junctions
Where the road under the line reads under 20 m between stretches of the full road on the piers.
\`tools/road-preview/check-kerbs.mjs\` is the check for kerbs that bow into a road.

${pinch.length ? table(['chainage', 'near', 'narrowest, m'], pinch.map((r) => [`${r.from}–${r.to}`, near((r.from + r.to) / 2), Math.min(...r.found).toFixed(1)])) : 'None.'}

### 6. Where the median cannot hold a pier on the line centre
Ranges of 10 m and more outside junctions, short by over 0.15 m. "centre" is the median's middle from the line centre, + right.

${misfitRows.length ? table(['chainage', 'near', 'short by, m', 'centre, m', 'median, m'], misfitRows) : 'None.'}
<!-- clashes:end -->`

const DOC = 'Docs/Features/roads/VIADUCT.md'
if (!FILE) {
  const doc = readFileSync(DOC, 'utf8')
  const marked = /<!-- clashes:start -->[\s\S]*<!-- clashes:end -->/
  if (!marked.test(doc)) throw new Error(DOC + ' has no clash markers')
  writeFileSync(DOC, doc.replace(marked, () => text))
}
console.log(text.split('\n### 1.')[0])
console.log(text.slice(text.indexOf('### 6.')))
console.log({ tight: tightRows.length, wide: wide.length, stairs: stairs.length, plain, kept, pinch: pinch.length })
