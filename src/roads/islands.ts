// The road's protection round the viaduct's pillars: from a list of footprints, the kerbed island
// each one stands on and the railing round it. mesh.ts draws the islands (BuildOptions.islands),
// props.ts the railings and keeps everything else out (PropOptions.islands), decals.ts keeps its
// litter off them. No road is made wider or narrower: an island in a carriageway is reported
// (`intrudes`). Pure data.
import { lineToWorld, type RoadSections } from './section.ts'
import { type RoadEdge, type RoadNetwork, widthsAlong } from './types.ts'

/** One pillar foot at chainage s, its centre u metres right of the line centre. */
export type PillarFootprint = {
  s: number
  u: number
  /** Size across the line and along it, metres. */
  width: number
  length: number
}

export type Island = {
  pillar: PillarFootprint
  /** Centre of the footprint, and the direction of increasing chainage, in the corridor's frame. */
  x: number
  z: number
  dx: number
  dz: number
  /** What the footprint stands on. */
  ground: 'carriageway' | 'median' | 'footpath' | 'open'
  /** The kerb line, x, z pairs, convex, either way round. */
  ring: Float32Array
  /** Lines the railing follows, x, z pairs, just inside the kerb. */
  rails: Float32Array[]
  /** Metres of carriageway width the island takes, 0 for none. */
  intrudes: number
}

/** Kerb round the footprint; on a footpath only a slim surround. */
const MARGIN = 0.5,
  SURROUND = 0.15
/** The railing stands this far inside the kerb line. */
const INSET = 0.18
/** A support group within this of one chainage is a frame with a crossbeam. */
const FRAME = 0.75

type Median = { centre: number; half: number; rail: boolean }

/** The raised median at or beside (x, z), with its centre's offset across the pillar (+ right). */
function medianAt(edges: RoadEdge[], x: number, z: number, nx: number, nz: number, halfWidth: number): Median | undefined {
  let best: Median | undefined,
    near = Infinity
  for (const edge of edges) {
    const p = edge.points,
      widths = widthsAlong(edge)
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

/** The islands round a list of pillar footprints. */
export function pillarIslands(network: RoadNetwork, sections: RoadSections, pillars: PillarFootprint[]): Island[] {
  const medians = network.edges.filter((e) => e.profile.median > 0 && e.profile.medianType !== 'none')
  return pillars.map((pillar) => {
    const { x, z, dirX, dirZ } = lineToWorld(pillar.s, pillar.u)
    const nx = -dirZ,
      nz = dirX
    const world = (a: number, b: number): [number, number] => [x + dirX * a + nx * b, z + dirZ * a + nz * b]
    const hl = pillar.length / 2,
      hw = pillar.width / 2
    // The worst ground under the footprint, sampled every half metre or so.
    let ground: Island['ground'] = 'open'
    const rank = { open: 0, footpath: 1, median: 2, carriageway: 3 }
    for (let a = 0; a <= Math.ceil(pillar.length * 2); a++)
      for (let b = 0; b <= Math.ceil(pillar.width * 2); b++) {
        const at = world(((a / Math.ceil(pillar.length * 2)) * 2 - 1) * hl, ((b / Math.ceil(pillar.width * 2)) * 2 - 1) * hw)
        const found = sections.groundAt(at[0], at[1])
        if (rank[found] > rank[ground]) ground = found
      }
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
