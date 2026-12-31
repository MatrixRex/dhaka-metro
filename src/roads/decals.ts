// Where the decals of public/materials/road/decals-{color,normal}.webp lie on a RoadNetwork:
// cracks, repairs, potholes, manholes, drain covers, leaves and litter. Seeded and deterministic.
// The road material draws them (./material.ts setDecals), so they cost no draw calls, and each
// is kept wholly on the surface it belongs to.
import type { Island } from './islands.ts'
import { BLOCK, MEDIAN, TREAD, type RoadPart } from './mesh.ts'
import { hash01 } from './props-kit.ts'
import { chainOf, distanceToRing, inside, lateral, sampleAt } from './props.ts'
import { type RoadEdge, type RoadNetwork, widthsAt } from './types.ts'
import { placeMarkingsAndPuddles, PROC_DECAL } from './markings.ts'
export { PROC_DECAL } from './markings.ts'

/** The atlas cells in their order (4 a row), as tools/road-textures/process.mjs packs them. */
export const DECAL_NAMES = [
  'crack-a', 'crack-b', 'crack-c', 'patch-a', 'patch-b', 'pothole-a', 'pothole-b',
  'leaves-a', 'leaves-b', 'litter-a', 'litter-b', 'manhole', 'drain',
] as const
type Name = (typeof DECAL_NAMES)[number]

export type Decal = {
  /** Centre in the corridor's frame, and the direction of the image's right-hand side. */
  x: number
  z: number
  cos: number
  sin: number
  /** Half size along that direction and across it. */
  halfU: number
  halfV: number
  type: number
  /** A layered drift, with local +V pointing away from the kerb. */
  drift?: boolean
  /** 0 carriageway, 1 footpath and median bed. */
  surface: 0 | 1
}

/** Drawn in this order, lowest first; the last are dropped where too many meet. */
export function decalOrder(type: number) {
  if (type >= PROC_DECAL.zebraStop && type <= PROC_DECAL.arrowUturn) return 0
  if (type === PROC_DECAL.puddle) return 1
  const name = DECAL_NAMES[type]
  if (!name) return 6
  return name.startsWith('crack') ? 2 : name.startsWith('patch') ? 3 : name.startsWith('pothole') ? 4 : name === 'manhole' || name === 'drain' ? 5 : 6
}

export type DecalOptions = {
  seed?: number
  part?: RoadPart
  /** The pillar and road islands (./islands.ts): no decal lies on one. */
  islands?: Island[]
}

const LANE = 3.5

/** Drops the decals that would show on an island. */
function keepOff(decals: Decal[], islands: Island[]) {
  const CELL = 16
  const cells = new Map<string, Island[]>()
  // In every cell its ring reaches: a road island may be far longer than one.
  for (const island of islands) {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < island.ring.length; i += 2) {
      x0 = Math.min(x0, island.ring[i])
      x1 = Math.max(x1, island.ring[i])
      z0 = Math.min(z0, island.ring[i + 1])
      z1 = Math.max(z1, island.ring[i + 1])
    }
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const list = cells.get(i + ',' + j)
        if (list) list.push(island)
        else cells.set(i + ',' + j, [island])
      }
  }
  return decals.filter((d) => {
    const i = Math.floor(d.x / CELL),
      j = Math.floor(d.z / CELL),
      reach = Math.min(d.halfU, d.halfV)
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++)
        for (const { ring } of cells.get(a + ',' + b) ?? [])
          if (inside(d.x, d.z, ring) || distanceToRing(d.x, d.z, ring) < reach) return false
    return true
  })
}

export function placeDecals(network: RoadNetwork, options: DecalOptions = {}): Decal[] {
  const { seed = 1, part } = options
  const out: Decal[] = []
  // Covers, holes and repairs do not lie on one another.
  const taken = new Map<string, [number, number, number][]>()
  const free = (x: number, z: number, r: number) => {
    const i = Math.floor(x / 8),
      j = Math.floor(z / 8)
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++)
        for (const [px, pz, pr] of taken.get(a + ',' + b) ?? []) if (Math.hypot(x - px, z - pz) < r + pr) return false
    const key = i + ',' + j
    const list = taken.get(key)
    if (list) list.push([x, z, r])
    else taken.set(key, [[x, z, r]])
    return true
  }
  const add = (name: Name, x: number, z: number, angle: number, width: number, height = width, surface: 0 | 1 = 0) =>
    out.push({ x, z, cos: Math.cos(angle), sin: Math.sin(angle), halfU: width / 2, halfV: height / 2, type: DECAL_NAMES.indexOf(name), surface })

  // One ground-grid entry covers many overlapping scraps. Its local -V edge
  // starts just under the kerb, so adjacent strips can follow a bend.
  function drift(x: number, z: number, angle: number, length: number, depth: number, pick: number, surface: 0 | 1) {
    const name = pick < 0.28 ? 'leaves-b' : pick < 0.5 ? 'leaves-a' : pick < 0.74 ? 'litter-a' : 'litter-b'
    const offset = depth * 0.5 - 0.09
    add(name, x - Math.sin(angle) * offset, z + Math.cos(angle) * offset, angle, length, depth, surface)
    out[out.length - 1].drift = true
  }

  const spans = part && new Map(part.spans.map((s) => [s.edge, part.spans.filter((o) => o.edge === s.edge)]))
  network.edges.forEach((edge, e) => {
    if (edge.rank > 3 || edge.points.length < 4 || edge.profile.surface === 'concrete') return
    if (spans && !spans.has(e)) return
    edgeDecals(edge, spans?.get(e))
  })

  function edgeDecals(edge: RoadEdge, only?: { from: number; to: number }[]) {
    const chain = chainOf(edge),
      length = chain[chain.length - 1]
    const pr = edge.profile,
      split = pr.median > 0 && pr.medianType !== 'none'
    /** Half the median and the carriageways, at chainage c. */
    const widthsHere = (c: number) => widthsAt(pr, c, length)
    /** The carriageways there, each from its right kerb to its left. */
    const waysAt = (c: number): [number, number][] => {
      const w = widthsHere(c),
        hm = w.median / 2
      return split
        ? [
            [hm, hm + w.left],
            [-(hm + w.right), -hm],
          ]
        : [[-(hm + w.right), hm + w.left]]
    }
    // Seeds come from where the edge is, not from its index, so a re-bake moves little.
    const who = Math.round(edge.points[0] * 3) * 7 + Math.round(edge.points[1] * 3) * 13 + Math.round(edge.along)

    /** Every `step` metres of the whole spline, jittered; kind and lane make the choices differ. */
    function* every(step: number, kind: number, lane: number) {
      for (let k = Math.ceil(edge.along / step); k * step - edge.along <= length; k++) {
        const rand = (n: number) => hash01(seed, kind, lane, k, who, n)
        const c = k * step - edge.along + (rand(1) - 0.5) * step * 0.9
        if (c < 0 || c > length) continue
        const a = sampleAt(edge, chain, c)
        if (only && !only.some((s) => a.seg >= s.from && a.seg < s.to)) continue
        const end = Math.min(c, length - c)
        yield { a, c, rand, end, along: Math.atan2(a.tz, a.tx) }
      }
    }

    // On an edge that eases between widths, places are chosen across the narrower end and carried
    // over to the width where they fall.
    const narrow = waysAt(0).map((way, w) => (way[1] - way[0] <= waysAt(length)[w][1] - waysAt(length)[w][0] ? way : waysAt(length)[w]))

    narrow.forEach(([low, high], w) => {
      const width = high - low
      const lanes = Math.max(1, Math.round(width / LANE)),
        lane = width / lanes
      const main = edge.rank <= 1
      /** A point of this carriageway, kept `r` clear of both kerbs, or nothing. */
      const carried = (c: number, s: number) => {
        const [a, b] = waysAt(c)[w]
        return a + ((s - low) * (b - a)) / (width || 1)
      }
      const at = (a: Parameters<typeof lateral>[0], c: number, s: number, r: number) => {
        if (width < r * 2 + 0.1) return
        return lateral(a, carried(c, Math.min(high - r - 0.05, Math.max(low + r + 0.05, s))))
      }

      // In the lanes: cracks, repairs, holes and manholes. Buses stop in the kerb lane short of
      // a junction, so those stretches are the worst.
      for (let l = 0; l < lanes; l++) {
        const middle = low + (l + 0.5) * lane
        const kerbLane = l === 0 || l === lanes - 1
        const stop = (end: number) => main && kerbLane && end > 15 && end < 55
        const rough = (end: number) => (end < 25 || stop(end) ? 1 : 0)
        const id = w * 16 + l

        if (main || edge.rank === 2)
          for (const { a, c, rand, end } of every(36, 1, id)) {
            if (rand(2) > 0.55) continue
            const q = at(a, c, middle + (rand(3) - 0.5) * 0.7, 0.55)
            if (q && end > 1 && free(q.x, q.z, 0.6)) add('manhole', q.x, q.z, rand(4) * 6.283, 0.9 + rand(5) * 0.2)
          }
        for (const { a, c, rand, end } of every(30, 2, id)) {
          if (rand(2) > (rough(end) ? 0.4 : 0.11)) continue
          const size = 0.7 + rand(5) * 0.6
          const q = at(a, c, middle + (rand(3) - 0.5) * (lane - size - 0.3), size / 2)
          if (q && end > size && free(q.x, q.z, size / 2)) add(rand(6) < 0.6 ? 'pothole-a' : 'pothole-b', q.x, q.z, rand(4) * 6.283, size)
        }
        for (const { a, c, rand, end, along } of every(19, 3, id)) {
          if (rand(2) > (rough(end) ? 0.55 : 0.24)) continue
          const pale = rand(6) < 0.45
          const across = Math.min(lane - 0.35, 1.1 + rand(5) * 1.5),
            long = across * (pale ? 0.9 + rand(7) * 0.5 : 0.8 + rand(7) * 1.7)
          const q = at(a, c, middle + (rand(3) - 0.5) * Math.max(0, lane - across - 0.3), across / 2)
          if (!q || end < long / 2 + 0.2 || !free(q.x, q.z, Math.max(long, across) * 0.4)) continue
          if (pale) add('patch-b', q.x, q.z, along + (rand(4) < 0.5 ? 0 : Math.PI) + (rand(8) - 0.5) * 0.3, long, across)
          else add('patch-a', q.x, q.z, along + (rand(4) < 0.5 ? 0 : Math.PI), long, across)
        }
        for (const { a, c, rand, end, along } of every(9, 4, id)) {
          if (rand(2) > (rough(end) ? 0.55 : 0.27)) continue
          const kind = rand(6)
          const size = 1.6 + rand(5) * 1.3
          const q = at(a, c, middle + (rand(3) - 0.5) * lane, size * 0.42)
          if (!q || end < size / 2) continue
          const name = kind < 0.4 ? 'crack-a' : kind < 0.75 ? 'crack-b' : 'crack-c'
          // The long crack runs on its image's diagonal: turned to lie along or across the road.
          const angle = name === 'crack-b' ? along - 0.785 + (rand(7) < 0.25 ? 1.571 : 0) : along + Math.floor(rand(4) * 4) * 1.571
          add(name, q.x, q.z, angle, name === 'crack-c' ? size * 0.75 : size)
        }
      }

      // The gutters: drain covers, then what the rain and the sweepers leave against the kerb.
      for (const [edgeAt, inward, g] of [
        [low, 1, 0],
        [high, -1, 1],
      ]) {
        const id = w * 16 + g
        const flip = inward > 0 ? Math.PI : 0
        if (edge.rank <= 2)
          for (const { a, c, rand, end, along } of every(24, 5, id)) {
            if (rand(2) > 0.6) continue
            const q = lateral(a, carried(c, edgeAt) + inward * 0.42)
            if (end > 1 && width > 2 && free(q.x, q.z, 0.45)) add('drain', q.x, q.z, along, 0.7)
          }
        for (const { a, c, rand, end, along } of every(4.6, 6, id)) {
          const busy = hash01(seed, 61, id, who, Math.floor((edge.along + c) / 16))
          if (end < 0.6 || rand(2) > 0.12 + 0.74 * busy + (end < 14 ? 0.26 : 0)) continue
          const q = lateral(a, carried(c, edgeAt))
          drift(q.x, q.z, along + flip, Math.min(2 * end, 4 + rand(5) * 4), Math.min(width * 0.55, 1.7 + rand(3) * 0.55), rand(6), 0)
        }
        // A stray scrap further out.
        for (const { a, c, rand, end } of every(17, 7, id)) {
          if (rand(2) > 0.16) continue
          const size = 0.18 + rand(5) * 0.26
          const q = at(a, c, edgeAt + inward * (1 + rand(3) * 2.5), size / 2)
          if (q && end > size) add('litter-a', q.x, q.z, rand(4) * 6.283, size)
        }
      }
    })

    // Footpaths.
    for (const side of [1, -1]) {
      for (const { a, c, rand, end, along } of every(8, 8, side + 1)) {
        const w = widthsHere(c),
          half = w.median / 2 + (side > 0 ? w.left : w.right)
        const foot = side > 0 ? a.footL : a.footR
        if (rand(2) > 0.46 || foot < 1.4 || end < 1) continue
        const back = rand(3) > 0.5
        const q = lateral(a, side * (half + (back ? foot : TREAD + BLOCK)))
        drift(q.x, q.z, along + ((side > 0) !== back ? Math.PI : 0), Math.min(2 * end, 2 + rand(5) * 3),
          Math.min(foot - TREAD - BLOCK, 0.7 + rand(7) * 0.6), rand(6), 1)
      }
    }

    if (split) {
      const bedAt = (c: number) => widthsHere(c).median / 2 - MEDIAN[pr.medianType === 'none' ? 'metro-rail' : pr.medianType].width
      if (Math.max(bedAt(0), bedAt(length)) > 0.25)
        for (const { a, c, rand, end, along } of every(5, 9, 0)) {
          const bed = bedAt(c)
          if (bed <= 0.25) continue
          if (rand(2) > 0.68 || end < 1.5) continue
          const side = rand(3) < 0.5 ? -1 : 1
          const q = lateral(a, side * bed)
          drift(q.x, q.z, along + (side > 0 ? 0 : Math.PI), Math.min(2 * end, 3 + rand(5) * 4),
            Math.min(2 * bed, 1.6), rand(6), 1)
        }
    }
  }

  // Junctions: turning and braking wear them most.
  for (const j of part?.junctions ?? network.junctions.map((_, i) => i)) {
    const junction = network.junctions[j]
    const ring = junction.outline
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
    const room = (x: number, z: number, r: number) => inside(x, z, ring) && distanceToRing(x, z, ring) > r
    const STEPS = 4.5
    for (let i = Math.floor(x0 / STEPS); i <= x1 / STEPS; i++)
      for (let k = Math.floor(z0 / STEPS); k <= z1 / STEPS; k++) {
        const rand = (n: number) => hash01(seed, 10, i, k, n)
        const x = (i + rand(1)) * STEPS,
          z = (k + rand(2)) * STEPS
        const pick = rand(3)
        const turn = rand(4) * 6.283
        if (pick < 0.06) {
          const size = 0.8 + rand(5) * 0.5
          if (room(x, z, size / 2) && free(x, z, size / 2)) add(rand(6) < 0.5 ? 'pothole-a' : 'pothole-b', x, z, turn, size)
        } else if (pick < 0.2) {
          const size = 1.4 + rand(5) * 1.8
          const name = rand(6) < 0.5 ? 'patch-a' : 'patch-b'
          if (room(x, z, size * 0.6) && free(x, z, size * 0.45)) add(name, x, z, turn, size, size * (0.6 + rand(7) * 0.4))
        } else if (pick < 0.45) {
          const size = 1.8 + rand(5) * 1.4
          if (room(x, z, size / 2)) add(rand(6) < 0.4 ? 'crack-a' : rand(6) < 0.7 ? 'crack-b' : 'crack-c', x, z, turn, size)
        } else if (pick < 0.48) {
          if (room(x, z, 0.6) && free(x, z, 0.6)) add('manhole', x, z, turn, 1)
        }
      }
    // Sweepings round the corners.
    junction.corners.forEach((corner, c) => {
      const pts = corner.ring
      for (let i = 0; i + 1 < corner.kerb; i++) {
        const ax = pts[i * 2],
          az = pts[i * 2 + 1],
          dx = pts[i * 2 + 2] - ax,
          dz = pts[i * 2 + 3] - az,
          length = Math.hypot(dx, dz)
        if (length < 0.2) continue
        for (let d = Math.min(length / 2, 1.5); d < length; d += 3) {
          const rand = (n: number) => hash01(seed, 11, Math.round(ax * 3), Math.round(az * 3), c, Math.round(d * 3), n)
          if (rand(1) > 0.85 * Math.min(1, length / 2.2)) continue
          const size = 2.6 + rand(2) * 2.4
          let nx = -dz / length,
            nz = dx / length
          const px = ax + (dx * d) / length,
            pz = az + (dz * d) / length
          if (inside(px + nx * 0.3, pz + nz * 0.3, pts)) {
            nx = -nx
            nz = -nz
          }
          if (inside(px + nx * 0.3, pz + nz * 0.3, ring))
            drift(px, pz, Math.atan2(-nx, nz), size, 1.8 + rand(5) * 0.5, rand(3), 0)
        }
      }
    })
  }
  const surfaceDecals = options.islands?.length ? keepOff(out, options.islands) : out
  const markings = placeMarkingsAndPuddles(network, { seed, part, islands: options.islands })
  // Crossings and box junctions run on under a road island; arrows and puddles on one are dropped.
  const hand = options.islands?.filter((i) => !i.pillar) ?? []
  const painted = hand.length
    ? keepOff(
        markings.filter((d) => d.type >= PROC_DECAL.arrowStraight),
        hand,
      )
    : []
  const clear = new Set<Decal>(painted)
  return [...surfaceDecals, ...(hand.length ? markings.filter((d) => d.type < PROC_DECAL.arrowStraight || clear.has(d)) : markings)]
}
