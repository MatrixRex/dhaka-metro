// Bake the OpenStreetMap corridor beside the line into public/route/corridor.bin.gz.
// Footprints stay where they are mapped; the only changes are the clearance drops below.
//
// Layout (little endian, gzipped): uint32 header length, JSON header padded to an even
// number of bytes, then Int16 words. Each chunk is 200 m of chainage and holds features
// [kind, param, height, rings, (points, x, z ...)...] in decimetres from the chunk origin.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

export const BUILDING = 0,
  ROAD = 1,
  WATER = 2,
  GREEN = 3,
  TREE = 4

// Six hand-built landmarks in src/landmarks.ts. Their OSM footprints are kept as the
// placement, size and orientation source, then removed from the generic extrusion.
const LANDMARKS = {
  way435037012: { kind: 'stadium', height: 31 },
  way24448507: { kind: 'conference', height: 27 },
  way32562242: { kind: 'sonargaon', height: 56 },
  relation7392256: { kind: 'museum', height: 17 },
  way264272612: { kind: 'curzon', height: 15.5 },
  way186664126: { kind: 'mosque', height: 38 },
}
const CHUNK = 200,
  REACH = 300, // clip distance either side
  VIADUCT = 2.15, // viaduct centre, metres right of the mapped southbound track
  CLEAR = 9,
  CELL = 64

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** Seeded by the OSM id, so a rebuild gives the same city. */
function random(seed) {
  let s = Number(seed % 4294967291) >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function area(ring) {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length]
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return sum / 2
}
function centroid(ring) {
  const a = area(ring)
  if (Math.abs(a) < 0.5)
    return [0, 1].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / ring.length)
  const c = [0, 0]
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i],
      q = ring[(i + 1) % ring.length],
      w = p[0] * q[1] - q[0] * p[1]
    c[0] += (p[0] + q[0]) * w
    c[1] += (p[1] + q[1]) * w
  }
  return [c[0] / (6 * a), c[1] / (6 * a)]
}
function inside([x, z], ring) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit
  }
  return hit
}

/** Douglas-Peucker on an open line. */
function simplify(points, tolerance) {
  if (points.length < 3) return points
  const a = points[0],
    b = points.at(-1),
    dx = b[0] - a[0],
    dz = b[1] - a[1],
    len = Math.hypot(dx, dz)
  let far = 0,
    at = 0
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]
    const d = len ? Math.abs(dx * (p[1] - a[1]) - dz * (p[0] - a[0])) / len : dist(a, p)
    if (d > far) {
      far = d
      at = i
    }
  }
  if (far <= tolerance) return [a, b]
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)]
}
/** A closed ring without its repeated last point, simplified as two halves. */
function ringOf(points, tolerance) {
  const ring = points.slice()
  if (ring.length > 1 && dist(ring[0], ring.at(-1)) < 0.05) ring.pop()
  if (ring.length < 3) return
  let half = 1
  for (let i = 2; i < ring.length; i++) if (dist(ring[0], ring[i]) > dist(ring[0], ring[half])) half = i
  const out = [
    ...simplify(ring.slice(0, half + 1), tolerance).slice(0, -1),
    ...simplify([...ring.slice(half), ring[0]], tolerance).slice(0, -1),
  ]
  return out.length >= 3 ? out : undefined
}

/** Join the member ways of a multipolygon into closed rings. */
function stitch(ways) {
  const open = ways.map((w) => w.slice()),
    rings = []
  const same = (a, b) => dist(a, b) < 0.05
  while (open.length) {
    const ring = open.pop()
    while (!same(ring[0], ring.at(-1))) {
      const end = ring.at(-1)
      const i = open.findIndex((w) => same(w[0], end) || same(w.at(-1), end))
      if (i < 0) break
      const [next] = open.splice(i, 1)
      if (!same(next[0], end)) next.reverse()
      ring.push(...next.slice(1))
    }
    if (ring.length > 3 && same(ring[0], ring.at(-1))) rings.push(ring)
  }
  return rings
}

/** Sutherland-Hodgman against a square, so coordinates stay within Int16 decimetres. */
function clipBox(ring, [cx, cz], half) {
  let out = ring
  for (const [k, sign] of [
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
  ]) {
    const limit = (k ? cz : cx) * sign + half,
      next = []
    for (let i = 0; i < out.length; i++) {
      const a = out[i],
        b = out[(i + 1) % out.length],
        va = a[k] * sign,
        vb = b[k] * sign
      if (va <= limit) next.push(a)
      if (va <= limit !== vb <= limit) {
        const f = (limit - va) / (vb - va)
        next.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f])
      }
    }
    out = next
  }
  return out
}

export function buildCorridor({ samples, step, start, stations, project }) {
  const names = readdirSync('.cache/osm')
    .filter((n) => /^corridor-\d+\.json$/.test(n))
    .sort()
  if (!names.length) {
    console.log('No corridor cache; run fetch.mjs again to download it. Corridor left unchanged.')
    return
  }
  const seen = new Map()
  for (const name of names)
    for (const e of JSON.parse(readFileSync('.cache/osm/' + name, 'utf8')).elements) seen.set(e.type + e.id, e)
  const elements = [...seen.values()].sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id)

  // Nearest point of the track: distance to the viaduct centre, chainage and offset.
  const cells = new Map()
  samples.forEach((p, i) => {
    const key = Math.floor(p[0] / CELL) + ',' + Math.floor(p[1] / CELL)
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(i)
  })
  function near(p, reach = REACH + 20) {
    let best
    const span = Math.ceil(reach / CELL)
    const cx = Math.floor(p[0] / CELL),
      cz = Math.floor(p[1] / CELL)
    for (let i = -span; i <= span; i++)
      for (let j = -span; j <= span; j++)
        for (const k of cells.get(cx + i + ',' + (cz + j)) ?? []) {
          const d = dist(samples[k], p)
          if (!best || d < best.d) best = { d, k }
        }
    if (!best) return { d: Infinity, s: 0, u: Infinity }
    // Project onto the chord either side of the nearest sample.
    let found
    for (const i of [best.k - 1, best.k]) {
      if (i < 0 || i >= samples.length - 1) continue
      const a = samples[i],
        b = samples[i + 1],
        len = dist(a, b),
        dx = (b[0] - a[0]) / len,
        dz = (b[1] - a[1]) / len
      const f = Math.max(0, Math.min(len, (p[0] - a[0]) * dx + (p[1] - a[1]) * dz))
      const d = Math.hypot(a[0] + dx * f - p[0], a[1] + dz * f - p[1])
      if (!found || d < found.d)
        found = { d, s: start + i * step + f, u: (p[0] - a[0]) * -dz + (p[1] - a[1]) * dx }
    }
    return { d: found.d, s: found.s, u: found.u }
  }
  const points = (geometry) => geometry.filter(Boolean).map((g) => project(g.lat, g.lon))
  /** Outer and inner rings of a closed way or multipolygon relation. */
  function polygons(e) {
    if (e.type === 'way') {
      const p = e.geometry && points(e.geometry)
      return p && p.length > 3 && dist(p[0], p.at(-1)) < 0.05 ? [{ outer: p, holes: [] }] : []
    }
    const role = (r) =>
      stitch((e.members ?? []).filter((m) => m.type === 'way' && m.geometry && (m.role || 'outer') === r).map((m) => points(m.geometry)))
    const inner = role('inner')
    return role('outer').map((outer) => ({ outer, holes: inner.filter((h) => inside(h[0], outer)) }))
  }

  const chunkCount = Math.ceil(((samples.length - 1) * step) / CHUNK)
  const chunkOf = (s) => Math.max(0, Math.min(chunkCount - 1, Math.floor((s - start) / CHUNK)))
  const chunks = Array.from({ length: chunkCount }, (_, j) => {
    const k = Math.min(samples.length - 1, Math.round(((j + 0.5) * CHUNK) / step))
    return { origin: samples[k].map(Math.round), features: [] }
  })
  const add = (s, kind, param, height, rings) =>
    chunks[chunkOf(s)].features.push({ kind, param, height, rings })

  // Landuse gives the zone for guessing heights.
  const zones = []
  for (const e of elements)
    if (e.tags?.landuse)
      for (const { outer } of polygons(e)) {
        const xs = outer.map((p) => p[0]),
          zs = outer.map((p) => p[1])
        zones.push({
          type: e.tags.landuse,
          ring: outer,
          box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
          size: Math.abs(area(outer)),
        })
      }
  zones.sort((a, b) => a.size - b.size)
  const zoneAt = (p) =>
    zones.find((z) => p[0] >= z.box[0] && p[1] >= z.box[1] && p[0] <= z.box[2] && p[1] <= z.box[3] && inside(p, z.ring))
      ?.type ?? ''

  const stats = {
    landmarks: 0,
    buildings: 0,
    heightTag: 0,
    levelsTag: 0,
    guessed: 0,
    droppedLine: 0,
    droppedStationStructure: 0,
    droppedStationEnvelope: 0,
    roads: 0,
    water: 0,
    green: 0,
    trees: 0,
    scattered: 0,
  }
  const platforms = stations.map((s) => {
    const i = Math.round((s.at - 60 - start) / step)
    return samples[i]
  })
  const footprints = [] // kept for placing scattered trees

  // Where a kept building's height came from.
  const source = (tags) =>
    parseFloat(tags.height) > 0 ? 'heightTag' : parseFloat(tags['building:levels']) > 0 ? 'levelsTag' : 'guessed'
  const sites = []
  /** Minimum-area bounding rectangle of a footprint in the ground plane. */
  function orientedBox(ring) {
    let best
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length]
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]),
        ca = Math.cos(angle),
        sa = Math.sin(angle)
      let u0 = Infinity,
        u1 = -Infinity,
        v0 = Infinity,
        v1 = -Infinity
      for (const p of ring) {
        const u = p[0] * ca + p[1] * sa,
          v = -p[0] * sa + p[1] * ca
        if (u < u0) u0 = u
        if (u > u1) u1 = u
        if (v < v0) v0 = v
        if (v > v1) v1 = v
      }
      const box = { area: (u1 - u0) * (v1 - v0), angle, wu: u1 - u0, wv: v1 - v0 }
      if (!best || box.area < best.area) {
        const cu = (u0 + u1) / 2,
          cv = (v0 + v1) / 2
        best = { ...box, cx: cu * ca - cv * sa, cz: cu * sa + cv * ca }
      }
    }
    return best
  }
  function height(e, size, zone) {
    const tagged = parseFloat(e.tags.height)
    if (tagged > 0) return Math.min(150, tagged)
    const levels = parseFloat(e.tags['building:levels'])
    if (levels > 0) return Math.min(45, levels) * 3.2 + 0.8
    const r = random(e.id)
    r()
    const type = e.tags.building
    let low, high
    if (/^(hut|shed|garage|garages|roof|kiosk|toilets|service|carport)$/.test(type)) [low, high] = [1, 1]
    else if (/industrial|warehouse/.test(type) || zone === 'industrial') [low, high] = [2, 3]
    else if (zone === 'military') [low, high] = [2, 4]
    else if (/school|college|university|hospital|public|government/.test(type)) [low, high] = [4, 6]
    else if (/mosque|temple|church/.test(type)) [low, high] = [2, 4]
    else if (size < 45) [low, high] = [1, 2]
    else if (size < 110) [low, high] = [2, 5]
    else if (size < 260) [low, high] = [4, 7]
    else if (size < 900) [low, high] = [5, 8]
    else [low, high] = [4, 9]
    if (high > 2 && (/commercial|office/.test(type) || /commercial|retail/.test(zone))) {
      low += 2
      high += 4
    }
    return (low + Math.floor(r() * (high - low + 1))) * 3.2 + 0.8
  }

  // Facade style 0..6 and one of ten wall tints. Styles 0-2 are residential plaster
  // (balconies, grilles, AC units), 3 and 6 institutional concrete, 4 glass commercial,
  // 5 red brick campuses and civic buildings.
  function style(e, size, tall, zone) {
    const r = random(e.id * 7 + 3)
    r()
    const tags = e.tags,
      type = tags.building || '',
      name = [tags.name, tags['name:en']].filter(Boolean).join(' ')
    const academic =
      /^(university|college|school|academic|dormitory|kindergarten|educational_institution)$/.test(type) ||
      /^(university|college|school|kindergarten)$/.test(tags.amenity || '') ||
      /university|college|school|institute|academy|madrasa|বিদ্যালয়|কলেজ|বিশ্ববিদ্যালয়/i.test(name)
    const civic =
      /^(government|public|courthouse|civic|stadium|grandstand|military)$/.test(type) ||
      /^(courthouse|townhall|public_building|police|prison|post_office|fire_station)$/.test(tags.amenity || '') ||
      tags.office === 'government' ||
      /ministry|secretariat|supreme court|high court|parliament|sangsad|circuit house|jatiya sangsad/i.test(name)
    const health =
      /^hospital$/.test(type) || /hospital|clinic|doctors|health/.test(tags.amenity || '') || /hospital|medical|clinic/i.test(name)
    const worship = /^(mosque|temple|church|place_of_worship|shrine)$/.test(type) || /place_of_worship/.test(tags.amenity || '')
    const commercial =
      /^(commercial|office|retail|hotel|supermarket|mall|shop|bank)$/.test(type) ||
      /^(commercial|office|bank|marketplace)$/.test(tags.office || '') ||
      /commercial|retail/.test(zone)
    let s
    if (academic) s = r() < 0.72 ? 5 : 6
    else if (civic) s = r() < 0.4 ? 5 : 6
    else if (health || worship) s = 6
    else if (commercial && tall > 12 && size > 110 && r() < 0.78) s = 4
    else s = Math.floor(r() * 3)
    return s + 8 * Math.floor(r() * 10)
  }

  for (const e of elements) {
    const tags = e.tags
    if (!tags?.building || tags.building === 'no' || tags.location === 'underground') continue
    for (const polygon of polygons(e)) {
      const outer = ringOf(polygon.outer, 0.3)
      if (!outer) continue
      const size = Math.abs(area(outer))
      if (size < 6) continue
      const c = centroid(outer)
      const at = near(c)
      if (at.d > REACH) continue
      const holes = polygon.holes.map((h) => ringOf(h, 0.3)).filter(Boolean)
      // Walls face outwards with the outer ring clockwise in (x, z), holes the other way.
      if (area(outer) > 0) outer.reverse()
      for (const h of holes) if (area(h) < 0) h.reverse()

      if (
        /^(train_station|roof|transportation)$/.test(tags.building) &&
        platforms.some((p) => outer.some((q) => dist(p, q) < 80))
      ) {
        stats.droppedStationStructure++
        continue
      }
      const tall = height(e, size, zoneAt(c))
      // Walk the outline against the line when it is close enough to matter.
      const radius = Math.max(...outer.map((p) => dist(p, c)))
      let onLine = false,
        inStation = false
      if (at.d < radius + 30) {
        for (let i = 0; i < outer.length && !onLine; i++) {
          const a = outer[i],
            b = outer[(i + 1) % outer.length],
            n = Math.max(1, Math.ceil(dist(a, b)))
          for (let k = 0; k < n; k++) {
            const q = near([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], 64)
            const across = Math.abs(q.u - VIADUCT)
            if (q.d < 40 && across < CLEAR) onLine = true
            // Station roof and platforms reach 10.65 m out and start about 10 m up.
            if (q.d < 40 && across < 10.65 && tall > 10 && stations.some((s) => q.s > s.at - 132 && q.s < s.at + 12))
              inStation = true
          }
        }
        // A footprint that the track runs right through may have no outline point close to it.
        if (!onLine)
          for (let k = Math.max(0, Math.floor((at.s - start - radius) / step)); k < samples.length; k++) {
            if (start + k * step > at.s + radius) break
            if (inside(samples[k], outer)) onLine = true
          }
      }
      if (onLine) {
        stats.droppedLine++
        continue
      }
      if (inStation) {
        stats.droppedStationEnvelope++
        continue
      }
      const key = e.type + e.id
      if (LANDMARKS[key] && !sites.some((q) => q.id === key)) {
        // Keep the mapped centre, footprint size and orientation; face the track.
        const box = orientedBox(outer)
        const tp = samples[Math.max(0, Math.min(samples.length - 1, Math.round((at.s - start) / step)))]
        const tx = tp[0] - box.cx,
          tz = tp[1] - box.cz,
          ca = Math.cos(box.angle),
          sa = Math.sin(box.angle)
        const options = [
          { dx: -sa, dz: ca, yaw: -box.angle, w: box.wu, d: box.wv },
          { dx: sa, dz: -ca, yaw: Math.PI - box.angle, w: box.wu, d: box.wv },
          { dx: ca, dz: sa, yaw: Math.PI / 2 - box.angle, w: box.wv, d: box.wu },
          { dx: -ca, dz: -sa, yaw: -Math.PI / 2 - box.angle, w: box.wv, d: box.wu },
        ].sort((p, q) => q.dx * tx + q.dz * tz - (p.dx * tx + p.dz * tz))
        const face = options[0]
        sites.push({
          id: key,
          kind: LANDMARKS[key].kind,
          x: Math.round(box.cx * 10) / 10,
          z: Math.round(box.cz * 10) / 10,
          yaw: Math.round(face.yaw * 1000) / 1000,
          w: Math.round(face.w * 10) / 10,
          d: Math.round(face.d * 10) / 10,
          h: LANDMARKS[key].height,
          s: Math.round(at.s),
          dist: Math.round(at.d),
        })
        footprints.push({ ring: outer, c, radius })
        stats.landmarks++
        continue
      }
      stats.buildings++
      stats[source(tags)]++
      footprints.push({ ring: outer, c, radius })
      add(at.s, BUILDING, style(e, size, tall, zoneAt(c)), tall, [outer, ...holes])
    }
  }

  // Roads: width in metres and class 0 major, 1 secondary, 2 minor, 3 service, 4 footway.
  const classes = {
    trunk: [0, 11, 16],
    primary: [0, 10, 15],
    secondary: [1, 8, 12],
    tertiary: [1, 7, 9],
    unclassified: [2, 5.5, 5.5],
    residential: [2, 5, 5],
    living_street: [2, 4.5, 4.5],
    service: [3, 3.5, 3.5],
    pedestrian: [3, 4, 4],
    footway: [4, 1.8, 1.8],
  }
  for (const e of elements) {
    const tags = e.tags
    const highway = tags?.highway
    if (!highway || e.type !== 'way' || !e.geometry) continue
    if ((tags.tunnel && tags.tunnel !== 'no') || tags.area === 'yes') continue
    const type = classes[highway.replace('_link', '')]
    if (!type) continue
    const [rank, oneway, twoway] = type
    let width = parseFloat(tags.width)
    if (!(width > 1 && width < 40))
      width = highway.endsWith('_link') ? 6 : tags.oneway === 'yes' ? oneway : twoway
    const line = simplify(points(e.geometry), 0.5)
    const dense = [line[0]]
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i],
        n = Math.max(1, Math.ceil(dist(a, b) / 40))
      for (let k = 1; k <= n; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
    }
    let piece, current
    const flush = () => {
      if (piece?.length > 1) {
        add(start + current * CHUNK, ROAD, rank, width, [piece])
        stats.roads++
      }
      piece = undefined
    }
    for (let i = 1; i < dense.length; i++) {
      const a = dense[i - 1],
        b = dense[i]
      const at = near([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
      if (at.d > REACH) {
        flush()
        continue
      }
      const j = chunkOf(at.s)
      if (piece && j !== current) flush()
      if (!piece) {
        piece = [a]
        current = j
      }
      piece.push(b)
    }
    flush()
  }

  const greens = [],
    waters = []
  for (const e of elements) {
    const t = e.tags
    if (!t) continue
    const water = t.natural === 'water' || t.waterway === 'riverbank' || /^(reservoir|basin)$/.test(t.landuse)
    const green =
      !t.building &&
      (/^(park|garden|pitch|playground)$/.test(t.leisure) ||
        /^(grass|forest|meadow|recreation_ground|cemetery|village_green|farmland|orchard)$/.test(t.landuse))
    if (!water && !green) continue
    for (const polygon of polygons(e)) {
      const outer = ringOf(polygon.outer, 0.8)
      if (!outer) continue
      const c = centroid(outer)
      // Large areas count when any edge reaches into the corridor.
      let closest
      for (let i = 0; i < outer.length; i++) {
        const a = outer[i],
          b = outer[(i + 1) % outer.length],
          n = Math.max(1, Math.ceil(dist(a, b) / 40))
        for (let k = 0; k < n; k++) {
          const q = near([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
          if (!closest || q.d < closest.d) closest = q
        }
      }
      if (closest.d > REACH) continue
      const chunk = chunks[chunkOf(closest.s)]
      const rings = [outer, ...polygon.holes.map((h) => ringOf(h, 0.8)).filter(Boolean)]
        .map((r) => clipBox(r, chunk.origin, 3200))
        .filter((r) => r.length >= 3)
      if (!rings.length) continue
      chunk.features.push({ kind: water ? WATER : GREEN, param: 0, height: 0, rings })
      ;(water ? waters : greens).push({ rings, id: e.id, c, tags: t })
      stats[water ? 'water' : 'green']++
    }
  }

  // Trees: the ones mapped one by one, then a thin scatter inside parks and gardens.
  const trees = new Map()
  const plant = (p, seed) => {
    const at = near(p)
    if (at.d > REACH || (at.d < 40 && Math.abs(at.u - VIADUCT) < CLEAR)) return false
    const j = chunkOf(at.s)
    if (!trees.has(j)) trees.set(j, { mapped: [], scattered: [] })
    trees.get(j)[seed].push(p)
    return true
  }
  for (const e of elements)
    if (e.type === 'node' && e.tags?.natural === 'tree') {
      if (plant(project(e.lat, e.lon), 'mapped')) stats.trees++
    }
  const roadPoints = new Map()
  for (const chunk of chunks)
    for (const f of chunk.features)
      if (f.kind === ROAD)
        for (let i = 1; i < f.rings[0].length; i++) {
          const a = f.rings[0][i - 1],
            b = f.rings[0][i],
            n = Math.max(1, Math.ceil(dist(a, b) / 4))
          for (let k = 0; k <= n; k++) {
            const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]
            const key = Math.floor(p[0] / 16) + ',' + Math.floor(p[1] / 16)
            if (!roadPoints.has(key)) roadPoints.set(key, [])
            roadPoints.get(key).push([...p, f.height / 2 + 1.5])
          }
        }
  const onRoad = (p) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const q of roadPoints.get(Math.floor(p[0] / 16) + i + ',' + (Math.floor(p[1] / 16) + j)) ?? [])
          if (dist(p, q) < q[2]) return true
    return false
  }
  for (const green of greens) {
    if (/pitch|playground/.test(green.tags.leisure ?? '') || green.tags.landuse === 'farmland') continue
    const [outer, ...holes] = green.rings
    const r = random(green.id * 13 + 1)
    const xs = outer.map((p) => p[0]),
      zs = outer.map((p) => p[1])
    const x0 = Math.min(...xs),
      z0 = Math.min(...zs),
      w = Math.max(...xs) - x0,
      d = Math.max(...zs) - z0
    const wanted = Math.min(1500, Math.abs(area(outer)) / 220)
    for (let i = 0, planted = 0; i < wanted * 3 && planted < wanted; i++) {
      const p = [x0 + r() * w, z0 + r() * d]
      if (!inside(p, outer) || holes.some((h) => inside(p, h))) continue
      planted++
      if (waters.some((q) => inside(p, q.rings[0])) || onRoad(p)) continue
      if (footprints.some((f) => dist(p, f.c) < f.radius + 2 && inside(p, f.ring))) continue
      if (plant(p, 'scattered')) stats.scattered++
    }
  }
  for (const [j, { mapped, scattered }] of [...trees].sort((a, b) => a[0] - b[0])) {
    if (mapped.length) chunks[j].features.push({ kind: TREE, param: 0, height: 0, rings: [mapped] })
    if (scattered.length) chunks[j].features.push({ kind: TREE, param: 1, height: 0, rings: [scattered] })
  }

  const words = [],
    index = []
  const word = (v) => {
    if (v < -32768 || v > 32767) throw new Error('Value out of Int16 range: ' + v)
    words.push(v)
  }
  for (const { origin, features } of chunks) {
    const from = words.length
    for (const { kind, param, height, rings } of features) {
      word(kind)
      word(param)
      word(Math.round(height * 10))
      word(rings.length)
      for (const ring of rings) {
        word(ring.length)
        for (const p of ring) {
          word(Math.round((p[0] - origin[0]) * 10))
          word(Math.round((p[1] - origin[1]) * 10))
        }
      }
    }
    index.push([...origin, from, words.length - from])
  }
  let header = JSON.stringify({ chunk: CHUNK, start, chunks: index })
  if (header.length % 2) header += ' '
  const length = Buffer.alloc(4)
  length.writeUInt32LE(header.length)
  const raw = Buffer.concat([length, Buffer.from(header), Buffer.from(new Int16Array(words).buffer)])
  const packed = gzipSync(raw, { level: 9 })
  mkdirSync('public/route', { recursive: true })
  writeFileSync('public/route/corridor.bin.gz', packed)
  writeFileSync(
    'src/landmarks.data.ts',
    [
      '// Generated by scripts/osm/corridor.mjs. Do not edit.',
      '// Map data (c) OpenStreetMap contributors, ODbL.',
      'export type LandmarkSite = {',
      '  id: string',
      '  kind: string',
      '  x: number',
      '  z: number',
      '  yaw: number',
      '  w: number',
      '  d: number',
      '  h: number',
      '  s: number',
      '  dist: number',
      '}',
      'export const landmarkSites: LandmarkSite[] = [',
      ...sites.map((site) => '  ' + JSON.stringify(site) + ','),
      ']',
      '',
    ].join('\n'),
  )
  console.log(stats)
  console.log('corridor', chunkCount, 'chunks,', raw.length, 'bytes,', packed.length, 'gzipped')
}
