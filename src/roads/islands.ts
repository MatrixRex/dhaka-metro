// Kerbed islands: those placed by hand (roads.bin), and the road's protection round the viaduct's
// pillars: from a list of footprints, the kerbed island
// each one stands on and the railing round it. mesh.ts draws the islands (BuildOptions.islands),
// props.ts the railings and keeps everything else out (PropOptions.islands), decals.ts keeps its
// litter off them. No road is made wider or narrower: an island in a carriageway is reported
// (`intrudes`). Pure data.
import type { IslandObstacle } from '../traffic/types.ts'
import { lineToWorld, type RoadSections } from './section.ts'
import { type RoadEdge, type RoadIsland, type RoadNetwork, widthsAlong } from './types.ts'

/** One pillar foot at chainage s, its centre u metres right of the line centre. */
export type PillarFootprint = {
  s: number
  u: number
  /** Size across the line and along it, metres. */
  width: number
  length: number
}

export type Island = {
  /** Absent on a hand-placed road island. */
  pillar?: PillarFootprint
  /** Centre of the footprint (of a road island: a point inside it), and the direction of increasing chainage, in the corridor's frame. */
  x: number
  z: number
  dx: number
  dz: number
  /** What the footprint stands on. */
  ground: 'carriageway' | 'median' | 'footpath' | 'open'
  /** The kerb line, x, z pairs, either way round; convex round a pillar, any simple ring otherwise. */
  ring: Float32Array
  /** Lines the railing follows, x, z pairs, just inside the kerb. */
  rails: Float32Array[]
  /** Metres of carriageway width the island takes, 0 for none. */
  intrudes: number
  /** A median that runs on through a junction: drawn as one. */
  strip?: RoadIsland['strip']
  /** The island of a roundabout. */
  circle?: RoadIsland['circle']
}

/** Kerb round the footprint; on a footpath only a slim surround. */
const MARGIN = 0.5,
  SURROUND = 0.15
/** The railing stands this far inside the kerb line. */
const INSET = 0.18
/** A support group within this of one chainage is a frame with a crossbeam. */
const FRAME = 0.75

type Median = { centre: number; half: number; rail: boolean }

/** An edge with a raised median, its widths, and the box no place beside that median lies outside of. */
type MedianEdge = { edge: RoadEdge; widths: ReturnType<typeof widthsAlong>; box: [number, number, number, number] }

/** `reach`: half the widest pillar that will be asked about. */
function medianEdges(network: RoadNetwork, reach: number): MedianEdge[] {
  return network.edges
    .filter((e) => e.profile.median > 0 && e.profile.medianType !== 'none')
    .map((edge) => {
      const p = edge.points,
        widths = widthsAlong(edge),
        box: MedianEdge['box'] = [Infinity, Infinity, -Infinity, -Infinity]
      let half = 0,
        step = 0
      for (let i = 0; i < p.length; i += 2) {
        box[0] = Math.min(box[0], p[i])
        box[1] = Math.min(box[1], p[i + 1])
        box[2] = Math.max(box[2], p[i])
        box[3] = Math.max(box[3], p[i + 1])
        half = Math.max(half, widths[i / 2].median / 2)
        if (i) step = Math.max(step, Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]))
      }
      // medianAt looks a little past the ends of each segment.
      const pad = half + reach + step * 0.02 + 0.01
      return { edge, widths, box: [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad] }
    })
}

/** The raised median at or beside (x, z), with its centre's offset across the pillar (+ right). */
function medianAt(edges: MedianEdge[], x: number, z: number, nx: number, nz: number, halfWidth: number): Median | undefined {
  let best: Median | undefined,
    near = Infinity
  for (const { edge, widths, box } of edges) {
    if (x < box[0] || z < box[1] || x > box[2] || z > box[3]) continue
    const p = edge.points
    for (let i = 0; i + 3 < p.length; i += 2) {
      const hm = (widths[i / 2].median + widths[i / 2 + 1].median) / 4
      const ax = p[i],
        az = p[i + 1],
        dx = p[i + 2] - ax,
        dz = p[i + 3] - az,
        t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)
      if (t < -0.02 || t > 1.02) continue
      const qx = ax + dx * t - x,
        qz = az + dz * t - z,
        d = Math.hypot(qx, qz)
      if (d > hm + halfWidth || d >= near) continue
      near = d
      best = { centre: qx * nx + qz * nz, half: hm, rail: edge.profile.medianType === 'metro-rail' }
    }
  }
  return best
}

/** Offsets a convex ring of (along, across) points inwards by d. */
function inset(ring: [number, number][], d: number) {
  const n = ring.length
  let area = 0
  for (let i = 0; i < n; i++) area += ring[i][0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * ring[i][1]
  const turn = area > 0 ? 1 : -1
  const inward = ring.map(([a, b], i) => {
    const [c, e] = ring[(i + 1) % n]
    const l = Math.hypot(c - a, e - b) || 1
    return [(-(e - b) / l) * turn, ((c - a) / l) * turn]
  })
  return ring.map(([a, b], i): [number, number] => {
    const [px, py] = inward[(i + n - 1) % n],
      [qx, qy] = inward[i]
    const k = d / Math.max(0.3, 1 + px * qx + py * qy)
    return [a + (px + qx) * k, b + (py + qy) * k]
  })
}

/** Whether x, z is inside a ring of x, z pairs, convex or not. */
function within(x: number, z: number, ring: ArrayLike<number>) {
  let yes = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    if (ring[i + 1] > z !== ring[j + 1] > z && x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) yes = !yes
  return yes
}

/** Metres from x, z to the nearest side of a ring. */
function toRing(x: number, z: number, ring: ArrayLike<number>) {
  let best = Infinity
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j],
      az = ring[j + 1],
      dx = ring[i] - ax,
      dz = ring[i + 1] - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

/** A point well inside a ring: the middle of the widest run of it on a few lines across. */
function interior(ring: Float32Array): [number, number] {
  let z0 = Infinity,
    z1 = -Infinity
  for (let i = 1; i < ring.length; i += 2) {
    z0 = Math.min(z0, ring[i])
    z1 = Math.max(z1, ring[i])
  }
  let best: [number, number] = [ring[0], ring[1]],
    wide = 0
  for (let k = 1; k < 8; k++) {
    const z = z0 + ((z1 - z0) * k) / 8
    const xs: number[] = []
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
      if (ring[i + 1] > z !== ring[j + 1] > z) xs.push(((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i])
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2)
      if (xs[i + 1] - xs[i] > wide) {
        wide = xs[i + 1] - xs[i]
        best = [(xs[i] + xs[i + 1]) / 2, z]
      }
  }
  return best
}

/** The hand-placed islands of the network. */
export function roadIslands(network: RoadNetwork): Island[] {
  return (network.islands ?? []).flatMap(({ ring, strip, circle }) => {
    // No point twice in a row, the last and first included.
    const points: number[] = []
    for (let i = 0; i < ring.length; i += 2) {
      const n = points.length
      if (!n || Math.hypot(ring[i] - points[n - 2], ring[i + 1] - points[n - 1]) > 0.011) points.push(ring[i], ring[i + 1])
    }
    while (points.length > 2 && Math.hypot(points[0] - points[points.length - 2], points[1] - points[points.length - 1]) <= 0.011) points.length -= 2
    if (points.length < 6) return []
    const clean = new Float32Array(points)
    const [x, z] = interior(clean)
    return [{ x, z, dx: 1, dz: 0, ground: 'carriageway' as const, ring: clean, rails: [], intrudes: 0, ...(strip ? { strip } : {}), ...(circle ? { circle } : {}) }]
  })
}

/** Metres the circles of a road island may stick out beyond its kerb. */
const SLACK = 0.25

/**
 * Circles that cover the outline of any ring and stick out at most SLACK: the biggest that fit,
 * the one covering most of what is left first. Returned as a chain, neighbour after neighbour.
 */
function cover(ring: Float32Array): IslandObstacle[] {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity
  for (let i = 0; i < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i])
    x1 = Math.max(x1, ring[i])
    z0 = Math.min(z0, ring[i + 1])
    z1 = Math.max(z1, ring[i + 1])
  }
  // What has to be covered: the kerb every half metre, and the inside coarsely.
  const targets: [number, number][] = []
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const steps = Math.max(1, Math.ceil(Math.hypot(ring[i] - ring[j], ring[i + 1] - ring[j + 1]) / 0.5))
    for (let k = 0; k < steps; k++) targets.push([ring[j] + ((ring[i] - ring[j]) * k) / steps, ring[j + 1] + ((ring[i + 1] - ring[j + 1]) * k) / steps])
  }
  for (let x = x0 + 0.75; x < x1; x += 1.5) for (let z = z0 + 0.75; z < z1; z += 1.5) if (within(x, z, ring)) targets.push([x, z])
  // Where a circle may be centred: a fine grid inside, coarser for a big island.
  const step = Math.max(0.25, Math.min(0.6, Math.sqrt(((x1 - x0) * (z1 - z0)) / 6000)))
  const spots: IslandObstacle[] = []
  for (let x = x0 + step / 2; x < x1; x += step)
    for (let z = z0 + step / 2; z < z1; z += step) if (within(x, z, ring)) spots.push({ x, z, radius: toRing(x, z, ring) + SLACK })

  let left = targets
  const covers = (c: IslandObstacle, [x, z]: [number, number]) => (x - c.x) ** 2 + (z - c.z) ** 2 <= c.radius * c.radius
  const count = (c: IslandObstacle) => left.reduce((n, t) => n + (covers(c, t) ? 1 : 0), 0)
  // Gains only fall, so a spot is counted again only when it could be the best.
  const queue = spots.map((spot) => ({ spot, gain: count(spot) })).sort((a, b) => a.gain - b.gain)
  const chosen: IslandObstacle[] = []
  while (left.length && queue.length) {
    const best = queue.pop()!
    best.gain = count(best.spot)
    if (!best.gain) continue
    if (queue.length && best.gain < queue[queue.length - 1].gain) {
      let lo = 0,
        hi = queue.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (queue[mid].gain < best.gain) lo = mid + 1
        else hi = mid
      }
      queue.splice(lo, 0, best)
      continue
    }
    chosen.push(best.spot)
    left = left.filter((t) => !covers(best.spot, t))
  }
  // A ring too thin for the grid: one small circle where it is widest.
  if (!chosen.length) {
    const [x, z] = interior(ring)
    return [{ x, z, radius: toRing(x, z, ring) + SLACK }]
  }
  // As a chain, so that the traffic can join a straight run of equal circles (../traffic/sim.ts).
  const chain = [chosen.shift()!]
  while (chosen.length) {
    const last = chain[chain.length - 1]
    let next = 0
    for (let i = 1; i < chosen.length; i++)
      if (Math.hypot(chosen[i].x - last.x, chosen[i].z - last.z) < Math.hypot(chosen[next].x - last.x, chosen[next].z - last.z)) next = i
    chain.push(...chosen.splice(next, 1))
  }
  return chain
}

/**
 * The islands as circles, for the traffic: a row as wide as the island down the length of a
 * pillar's, a chain fitted to the outline of a road island.
 */
export function islandCircles(islands: Island[]): IslandObstacle[] {
  return islands.flatMap(({ pillar, x, z, dx, dz, ring, strip, circle }) => {
    // No path crosses a closed median (traffic/graph.ts), and beside one a vehicle keeps its lane.
    if (strip) return []
    if (circle) return [{ x: circle.x, z: circle.z, radius: circle.r }]
    if (!pillar) return cover(ring)
    let a0 = Infinity,
      a1 = -Infinity,
      b0 = Infinity,
      b1 = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      const a = (ring[i] - x) * dx + (ring[i + 1] - z) * dz,
        b = (ring[i + 1] - z) * dx - (ring[i] - x) * dz
      a0 = Math.min(a0, a)
      a1 = Math.max(a1, a)
      b0 = Math.min(b0, b)
      b1 = Math.max(b1, b)
    }
    const radius = (b1 - b0) / 2,
      across = (b0 + b1) / 2,
      span = Math.max(0, a1 - a0 - 2 * radius),
      steps = Math.ceil(span / radius)
    return Array.from({ length: steps + 1 }, (_, i) => {
      const along = steps ? a0 + radius + (span * i) / steps : (a0 + a1) / 2
      return { x: x + dx * along - dz * across, z: z + dz * along + dx * across, radius }
    })
  })
}

/** The islands round a list of pillar footprints. */
export function pillarIslands(network: RoadNetwork, sections: RoadSections, pillars: PillarFootprint[]): Island[] {
  const medians = medianEdges(network, Math.max(0, ...pillars.map((p) => p.width / 2)))
  return pillars.flatMap((pillar) => {
    const { x, z, dirX, dirZ } = lineToWorld(pillar.s, pillar.u)
    const nx = -dirZ,
      nz = dirX
    const world = (a: number, b: number): [number, number] => [x + dirX * a + nx * b, z + dirZ * a + nz * b]
    const hl = pillar.length / 2,
      hw = pillar.width / 2
    // The worst ground under the footprint, sampled every half metre or so.
    let ground: Island['ground'] = 'open',
      sheltered = true
    const rank = { open: 0, footpath: 1, median: 2, carriageway: 3 }
    for (let a = 0; a <= Math.ceil(pillar.length * 2); a++)
      for (let b = 0; b <= Math.ceil(pillar.width * 2); b++) {
        const at = world(((a / Math.ceil(pillar.length * 2)) * 2 - 1) * hl, ((b / Math.ceil(pillar.width * 2)) * 2 - 1) * hw)
        const found = sections.groundAt(at[0], at[1])
        sheltered &&= sections.islandAt(at[0], at[1])
        if (rank[found] > rank[ground]) ground = found
      }
    // Wholly on a road island, which protects it already.
    if (sheltered) return []
    const median = ground === 'carriageway' || ground === 'median' ? medianAt(medians, x, z, nx, nz, hw) : undefined
    const margin = ground === 'footpath' ? SURROUND : MARGIN
    const L = hl + margin,
      W = hw + margin

    // The outline in (along, across), and which of its sides carry a railing.
    let local: [number, number][]
    let railed: [number, number][] = []
    let closed = false
    if (median) {
      // The median swells round the pillar and narrows back into itself.
      const left = median.centre - median.half,
        right = median.centre + median.half
      const lo = Math.min(-W, left),
        hi = Math.max(W, right)
      const over = Math.max(left - lo, hi - right)
      const taper = over > 0.01 ? Math.min(6, Math.max(1.5, over * 3)) : 0.4
      local = [
        [-L - taper, left],
        [-L, lo],
        [L, lo],
        [L + taper, left],
        [L + taper, right],
        [L, hi],
        [-L, hi],
        [-L - taper, right],
      ]
      // Down the two long sides; the tips are left open to the median's own railing.
      if (median.rail)
        railed = [
          [0, 3],
          [4, 7],
        ]
    } else if (ground === 'carriageway') {
      // A traffic island with rounded noses.
      const nose = Math.min(2.5, W * 1.2)
      const arc = (end: 1 | -1) =>
        Array.from({ length: 7 }, (_, i): [number, number] => {
          const t = (i / 6) * Math.PI
          return [end * (L + nose * Math.sin(t)), -end * W * Math.cos(t)]
        })
      local = [...arc(1), ...arc(-1)]
      closed = true
    } else {
      const c = Math.min(0.2, margin)
      local = [
        [-L + c, -W],
        [L - c, -W],
        [L, -W + c],
        [L, W - c],
        [L - c, W],
        [-L + c, W],
        [-L, W - c],
        [-L, -W + c],
      ]
    }
    return finish(inset(local, INSET))

    function finish(inner: [number, number][]): Island {
      const flat = (points: [number, number][]) => new Float32Array(points.flatMap(([a, b]) => world(a, b)))
      const rails = closed ? [flat([...inner, inner[0]])] : railed.map(([from, to]) => flat(inner.slice(from, to + 1)))
      // What the island's width takes of the carriageway square to the route at its middle.
      const us = local.map(([, b]) => pillar.u + b)
      const lo = Math.min(...us),
        hi = Math.max(...us)
      let intrudes = 0
      for (const at of [-hl, 0, hl])
        intrudes = Math.max(
          intrudes,
          sections.zonesAt(pillar.s + at).carriageway.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, hi) - Math.max(a, lo)), 0),
        )
      return { pillar, x, z, dx: dirX, dz: dirZ, ground, ring: flat(local), rails, intrudes: Math.round(intrudes * 100) / 100 }
    }
  })
}

/**
 * Where crossbeams cross the road: a rectangle from leg to leg for every chainage with two or more
 * footprints. Nothing tall may stand or hang there (PropOptions.beams).
 */
export function crossbeams(pillars: PillarFootprint[]) {
  const sorted = [...pillars].sort((a, b) => a.s - b.s)
  const out: { x: number; z: number; dx: number; dz: number; half: number; halfWidth: number }[] = []
  for (let i = 0, k = 1; i < sorted.length; i = k++) {
    while (k < sorted.length && sorted[k].s - sorted[i].s <= FRAME) k++
    const frame = sorted.slice(i, k)
    if (frame.length < 2) continue
    const lo = Math.min(...frame.map((p) => p.u - p.width / 2)),
      hi = Math.max(...frame.map((p) => p.u + p.width / 2))
    const at = lineToWorld((frame[0].s + frame[frame.length - 1].s) / 2, (lo + hi) / 2)
    out.push({ x: at.x, z: at.z, dx: at.dirX, dz: at.dirZ, half: Math.max(...frame.map((p) => p.length / 2)) + 1.5, halfWidth: (hi - lo) / 2 })
  }
  return out
}

/** Whether a place is on the ground the line runs over, within `reach` of the line centre. */
export function alongLine(from: number, to: number, reach = 30) {
  const CELL = 64
  const cells = new Map<string, [number, number][]>()
  for (let s = from; s <= to; s += 5) {
    const { x, z } = lineToWorld(s)
    const k = Math.floor(x / CELL) + ',' + Math.floor(z / CELL)
    const list = cells.get(k)
    if (list) list.push([x, z])
    else cells.set(k, [[x, z]])
  }
  return (x: number, z: number) => {
    const i = Math.floor(x / CELL),
      j = Math.floor(z / CELL)
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (const [px, pz] of cells.get(i + a + ',' + (j + b)) ?? []) if (Math.hypot(x - px, z - pz) < reach) return true
    return false
  }
}
