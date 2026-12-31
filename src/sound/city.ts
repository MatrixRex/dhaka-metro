// Builds a CityDescription (src/sound/soundscape.ts) from the baked Line 6 route, corridor, and
// road network so the positioned city soundscape plays over the real Dhaka map.
import { GREEN, WATER, type Corridor } from '../corridor.ts'
import type { RoadNetwork } from '../roads/types.ts'
import { line6 } from '../route.ts'
import { stations } from '../sim.ts'
import { dimsFor } from '../stationgen/types.ts'
import { roadsOf } from '../traffic.ts'
import type { CityDescription, CityJunction, CityRoad, Ring } from './soundscape.ts'

const RANK_TRAFFIC = [0.95, 0.65, 0.35, 0.15]

function centroid(ring: ArrayLike<number>): [number, number] | null {
  const n = Math.floor(ring.length / 2)
  if (!n) return null
  let x = 0
  let z = 0
  for (let i = 0; i < n; i++) {
    x += ring[i * 2]
    z += ring[i * 2 + 1]
  }
  return [x / n, z / n]
}

export function buildCityDescription(corridor: Corridor, network?: RoadNetwork): CityDescription {
  const cityStations = stations.map(({ at, length }) => {
    const f = line6.frame(at - 60)
    const y = line6.grade(at - 60) + dimsFor('side', length).yDeck
    return { x: f.x - f.dirZ * 2.15, z: f.z + f.dirX * 2.15, dirX: f.dirX, dirZ: f.dirZ, length, y }
  })

  const roads: CityRoad[] = []
  const junctions: CityJunction[] = []

  if (network) {
    for (const edge of network.edges) {
      if (edge.rank >= 4 || edge.points.length < 4) continue
      const pts: number[] = new Array(edge.points.length)
      for (let i = 0; i < edge.points.length; i++) pts[i] = edge.points[i]
      roads.push({ pts, traffic: RANK_TRAFFIC[edge.rank] ?? 0.2 })
    }
    for (const j of network.junctions) {
      if (j.cap || j.rank >= 3) continue
      const c = centroid(j.outline)
      if (!c) continue
      junctions.push({ x: c[0], z: c[1], size: j.rank === 0 ? 1 : j.rank === 1 ? 0.6 : 0.3 })
    }
  } else {
    for (const r of roadsOf(corridor)) {
      const n = r.x.length
      if (n < 2) continue
      const pts: number[] = new Array(n * 2)
      for (let i = 0; i < n; i++) {
        pts[i * 2] = r.x[i]
        pts[i * 2 + 1] = r.z[i]
      }
      roads.push({ pts, traffic: r.lanes >= 4 ? 0.9 : 0.55 })
    }
  }

  const water: Ring[] = []
  const open: Ring[] = []
  for (let j = 0; j < corridor.count; j++) {
    for (const f of corridor.features(j)) {
      if (!f.rings.length) continue
      if (f.kind === WATER) water.push(f.rings[0])
      else if (f.kind === GREEN) open.push(f.rings[0])
    }
  }

  return { junctions, stations: cityStations, roads, sites: [], water, open }
}
