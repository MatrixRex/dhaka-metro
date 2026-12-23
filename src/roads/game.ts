// Game integration for the 3D road system (src/roads/*).
// Streams chunked road & prop meshes with three LODs, manages the bounded decal grid
// (< 768 m span, <= 32,767 decals), feeds real pier/station footprints to pillarIslands,
// and keeps weathering/decals locked to surveyed metres across floating-origin rebases.
import * as T from 'three'
import { assetUrl } from '../assets'
import { GROUND } from '../placement'
import { line6 } from '../route'
import { stations } from '../sim'
import { spotless } from '../spotless'
import { frameLines, pierLines } from '../stationgen/structure'
import { stationSpec } from '../stationgen/layout'
import { SITES, centreS, stationSpan } from '../stationsite'
import { placeDecals, type Decal } from './decals'
import { alongLine, crossbeams, pillarIslands, type Island, type PillarFootprint } from './islands'
import { createRoadMaterial } from './material'
import { buildRoadGeometry, splitRoads, toBufferGeometry, type Lod, type RoadPart } from './mesh'
import { loadRoads } from './network'
import { buildPropGeometry, createPropMaterial, medianBushes, toPropBufferGeometry, type MedianSpot, type Obstacle } from './props'
import { createRoadSections, type RoadSections } from './section'
import type { RoadNetwork } from './types'
import type { IslandObstacle } from '../traffic/types'
import { LOD_CONFIG, getActiveProfile, scaleStreamWindow } from '../lod/index.ts'

export type RoadsMode = 'old' | 'mirpur' | 'new'

/** Chainage range replaced in Stage 1 ('mirpur') mode. */
export const MIRPUR_FROM = 6700
export const MIRPUR_TO = 7000

const CHUNK = 250
/** Maximum decals accepted by the shader record table (index 0 is empty). */
const DECAL_CAP = 32767
/** Maximum chunk distance from active chainage for decals (diameter <= 720 m < 768 m grid wrap). */
const DECAL_RADIUS = 240

// Live streaming windows from src/lod/classes.json, scaled by the active quality profile.
const BASE_WINDOWS = LOD_CONFIG.overrides.roads
const roadWin = (lod: Lod) => scaleStreamWindow(BASE_WINDOWS[lod], getActiveProfile(), 50)

/** Reads `?roads=old|mirpur|new` from the page URL. */
export function getRoadsMode(fallback: RoadsMode = 'new'): RoadsMode {
  if (typeof location === 'undefined') return fallback
  const param = new URLSearchParams(location.search).get('roads')?.toLowerCase()
  if (param === 'old' || param === 'mirpur' || param === 'new') return param
  return fallback
}

/** Exact pier and station column footprints (viaduct kit footprints when provided, else legacy guideway piers). */
export function collectPillarFootprints(viaductFootprints?: PillarFootprint[]): PillarFootprint[] {
  const pillars: PillarFootprint[] = []

  if (viaductFootprints) {
    pillars.push(...viaductFootprints)
  } else {
    const spans = stations.map(({ at }) => stationSpan(at))
    const covered = (s: number) => spans.some(([a, b]) => s > a && s < b)
    // Legacy guideway hammerhead piers every 30 m (guideway.ts: 2.5 m wide across, 2.2 m long along).
    for (let s = Math.ceil(-300 / 30) * 30; s <= line6.length + 300; s += 30) {
      if (!covered(s)) pillars.push({ s, u: 0, width: 2.5, length: 2.2 })
    }
  }

  // Station outer piers and inner concourse columns (stationgen/structure.ts).
  const first = stations[0]
  const last = stations[stations.length - 1]
  stations.forEach((st, i) => {
    const site = SITES[i]
    const spec = stationSpec(
      site.kind,
      {
        en: st.en,
        bn: st.bn,
        north: { en: first.en, bn: first.bn },
        south: { en: last.en, bn: last.bn },
      },
      undefined,
      site.lifts,
    )
    const mid = centreS(st.at)
    const outerU = spec.dims.half - 0.2
    for (const p of pierLines(spec)) {
      for (const side of [-1, 1]) {
        pillars.push({ s: mid - p.z, u: side * outerU, width: 1.2, length: p.half * 2 })
      }
    }
    const cols = spec.columns ?? [-4.5, 4.5]
    for (const z of frameLines(spec)) {
      for (const x of cols) {
        pillars.push({ s: mid - z, u: x, width: 1.25, length: 1.25 })
      }
    }
  })

  return pillars
}

/** Fast O(1) lookup from surveyed (x, z) to approximate route chainage. */
function makeChainageLookup() {
  const CELL = 64
  const samples = new Map<number, [number, number, number][]>()
  const key = (i: number, j: number) => i * 100003 + j
  const from = Math.floor(line6.start) - 400
  const to = Math.ceil(line6.length) + 400
  for (let s = from; s <= to; s += 10) {
    const f = line6.frame(s)
    const x = f.x - f.dirZ * 2.15
    const z = f.z + f.dirX * 2.15
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL))
    const list = samples.get(k)
    if (list) list.push([x, z, s])
    else samples.set(k, [[x, z, s]])
  }
  return (x: number, z: number): number => {
    const cx = Math.floor(x / CELL)
    const cz = Math.floor(z / CELL)
    let best = Infinity
    let bestS = 0
    for (let r = 1; r <= 6; r++) {
      for (let a = -r; a <= r; a++) {
        for (let b = -r; b <= r; b++) {
          if (r > 1 && Math.abs(a) < r && Math.abs(b) < r) continue
          const list = samples.get(key(cx + a, cz + b))
          if (!list) continue
          for (const [px, pz, s] of list) {
            const d = (x - px) ** 2 + (z - pz) ** 2
            if (d < best) {
              best = d
              bestS = s
            }
          }
        }
      }
      if (best < Infinity && r >= 2) return bestS
    }
    // Fallback for points far from the line.
    for (let s = from; s <= to; s += 40) {
      const f = line6.frame(s)
      const d = (x - f.x) ** 2 + (z - f.z) ** 2
      if (d < best) {
        best = d
        bestS = s
      }
    }
    return bestS
  }
}

/** Filters a network to edges/junctions touching [from, to] chainage (for Stage 1 Mirpur 10 test). */
function filterNetworkRange(network: RoadNetwork, chainageAt: (x: number, z: number) => number, from: number, to: number): RoadNetwork {
  const touches = (pts: Float32Array) => {
    for (let i = 0; i < pts.length; i += 2) {
      const s = chainageAt(pts[i], pts[i + 1])
      if (s >= from && s <= to) return true
    }
    return false
  }
  return {
    edges: network.edges.filter((e) => touches(e.points)),
    junctions: network.junctions.filter((j) => touches(j.outline)),
  }
}

/** Covers each island's kerb ring with a row of circles, as wide as the island, down its length. */
export function islandCircles(islands: Island[]): IslandObstacle[] {
  return islands.flatMap(({ x, z, dx, dz, ring }) => {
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

function originOf(network: RoadNetwork, part: RoadPart, islands: Island[]): [number, number] {
  const first = part.spans[0]
  if (!first && !part.junctions.length && part.islands?.length) {
    const isl = islands[part.islands[0]]
    return [Math.round(isl.x), Math.round(isl.z)]
  }
  const points = first
    ? network.edges[first.edge].points
    : network.junctions[part.junctions[0]].outline
  const at = first ? first.from : 0
  return [Math.round(points[at * 2]), Math.round(points[at * 2 + 1])]
}

type LodEntry = { group: T.Group; roadTris: number; propTris: number }

type RoadChunk = {
  id: number
  s: number
  origin: [number, number]
  part: RoadPart
  near?: LodEntry
  mid?: LodEntry
  far?: LodEntry
  decals?: Decal[]
}

export type GameRoads = {
  network: RoadNetwork
  sections: RoadSections
  mode: RoadsMode
  root: T.Group
  /** The pier islands as circles, for the traffic to steer round. */
  islands: IslandObstacle[]
  /** Where the medians get a generated bush (src/trees.ts plants them; the props leave the medians to them). */
  medianBushes: MedianSpot[]
  /** Call when the floating origin moves. */
  setOrigin: (origin: { x: number; z: number }) => void
  /** Stream and update visibility for chainage `at` and camera far plane `view`. */
  update: (at: number, view: number, budgetMs: number) => void
  /** How many chunks still need their initial mesh within the active window. */
  pending: (at: number) => number
  /** Toggle visibility of the new road meshes (for live comparison). */
  setVisible: (on: boolean) => void
  /** True where this road system replaces the old flat corridor roads. */
  covers: (x: number, z: number) => boolean
  /** Current decal count uploaded to GPU. */
  decalCount: () => number
  /** Current loaded chunk count and stats. */
  stats: () => { chunks: number; near: number; mid: number; far: number; decals: number; islands: number }
  setDebug: (on: boolean) => void
  dispose: () => void
}

export async function createGameRoads(
  parent: T.Object3D,
  mode: RoadsMode,
  shared?: { network?: RoadNetwork; sections?: RoadSections; pillars?: PillarFootprint[] },
): Promise<GameRoads> {
  const fullNetwork = shared?.network ?? (await loadRoads('./route/roads.bin.gz'))
  const chainageAt = makeChainageLookup()

  const activeNetwork =
    mode === 'mirpur' ? filterNetworkRange(fullNetwork, chainageAt, MIRPUR_FROM, MIRPUR_TO) : fullNetwork

  // Use shared sections when available; compute over fullNetwork so Stage 3 queries work everywhere.
  const sections = shared?.sections ?? createRoadSections(activeNetwork)

  const pillars = collectPillarFootprints(shared?.pillars).filter((p) =>
    mode === 'mirpur' ? p.s >= MIRPUR_FROM - 80 && p.s <= MIRPUR_TO + 80 : true,
  )
  const islands = pillarIslands(activeNetwork, sections, pillars)
  const beams: Obstacle[] = crossbeams(pillars)
  const underLine = alongLine(
    mode === 'mirpur' ? MIRPUR_FROM - 80 : line6.start,
    mode === 'mirpur' ? MIRPUR_TO + 80 : line6.length,
  )

  const chunkSize = mode === 'mirpur' ? 100 : CHUNK
  const chunkOf = (x: number, z: number) => Math.floor(chainageAt(x, z) / chunkSize)
  const parts = splitRoads(activeNetwork, chunkOf, islands)

  const roadMat = createRoadMaterial({ url: (file) => assetUrl('./materials/road/' + file) })
  const propMat = createPropMaterial({ url: (file) => assetUrl('./materials/road/props/' + file) })
  // Roads & props already bind 7 extra samplers; disable spot light loops & shadows so WebGL 2 stays under limits.
  spotless(roadMat.material, true)
  spotless(propMat.material, true)

  const root = new T.Group()
  root.name = 'Roads3D'
  // Manage shadow flags explicitly: roads receive shadows without casting into every cascade.
  root.userData.ownShadows = true
  root.userData.noSpot = true
  parent.add(root)

  const chunks: RoadChunk[] = [...parts.entries()]
    .map(([id, part]) => ({
      id,
      s: (id + 0.5) * chunkSize,
      origin: originOf(activeNetwork, part, islands),
      part,
    }))
    .sort((a, b) => a.id - b.id)

  let decalsDirty = true
  let debugOn = false
  let debugMats: T.MeshLambertMaterial[] | undefined
  const debugColor = (lod: Lod) => {
    if (!debugMats) {
      debugMats = ['#33c25b', '#f2c230', '#e5483d'].map((c) => new T.MeshLambertMaterial({ color: c }))
    }
    return debugMats[lod === 'near' ? 0 : lod === 'mid' ? 1 : 2]
  }
  const applyDebugEntry = (entry: LodEntry | undefined, lod: Lod) => {
    if (!entry) return
    for (const child of entry.group.children) {
      const m = child as T.Mesh
      if (!m.isMesh) continue
      if (!m.userData.origMat) m.userData.origMat = m.material
      m.material = debugOn ? debugColor(lod) : (m.userData.origMat as T.Material)
    }
  }
  let lastDecalAt = -Infinity
  let uploadedDecals = 0
  const originVec = new T.Vector2()

  // Wait for road & prop texture atlases behind the loading screen.
  await Promise.all([roadMat.ready, propMat.ready])

  function within(c: RoadChunk, at: number, lod: Lod, slack = 0) {
    if (mode === 'mirpur') return lod === 'near'
    const [behind, ahead] = roadWin(lod)
    return c.s >= at - behind - slack && c.s <= at + ahead + slack
  }

  function buildLod(chunk: RoadChunk, lod: Lod): LodEntry {
    const group = new T.Group()
    group.name = `road-${chunk.id}-${lod}`
    group.position.set(chunk.origin[0], 0, chunk.origin[1])
    group.matrixAutoUpdate = false
    group.updateMatrix()

    let roadTris = 0
    let propTris = 0

    const rData = buildRoadGeometry(activeNetwork, lod, {
      origin: chunk.origin,
      y: GROUND,
      part: chunk.part,
      islands,
    })
    if (rData.index.length) {
      const geo = toBufferGeometry(rData)
      roadTris = rData.index.length / 3
      const mesh = new T.Mesh(geo, roadMat.material)
      mesh.receiveShadow = true
      mesh.castShadow = false
      // Draw after flat ground (1), parks (2), water (3) and banks (4); writes depth for vehicles/buildings.
      mesh.renderOrder = 6
      mesh.matrixAutoUpdate = false
      group.add(mesh)
    }

    if (lod !== 'far') {
      const pData = buildPropGeometry(activeNetwork, lod, {
        origin: chunk.origin,
        y: GROUND,
        part: chunk.part,
        islands,
        beams,
        underLine,
        // The game has its own street lamps (src/streetlights.ts), and its own bushes in the medians.
        lamps: false,
        bushes: true,
      })
      if (pData.index.length) {
        const geo = toPropBufferGeometry(pData)
        propTris = pData.index.length / 3
        const mesh = new T.Mesh(geo, propMat.material)
        mesh.receiveShadow = true
        mesh.castShadow = lod === 'near'
        if (lod === 'near') {
          // Cast prop shadows only into fine cascades (texel <= 0.04 m) to save shadow draws.
          const total = pData.index.length
          mesh.onBeforeShadow = (_renderer, _object, _camera, shadowCamera) => {
            if ((shadowCamera.userData.texel ?? 0) > 0.04) geo.setDrawRange(0, 0)
          }
          mesh.onAfterShadow = () => {
            geo.setDrawRange(0, total)
          }
        }
        mesh.renderOrder = 6
        mesh.matrixAutoUpdate = false
        group.add(mesh)
      }
    }

    group.visible = false
    root.add(group)
    return { group, roadTris, propTris }
  }

  function disposeEntry(entry: LodEntry) {
    root.remove(entry.group)
    entry.group.traverse((o) => {
      if ((o as T.Mesh).isMesh) (o as T.Mesh).geometry?.dispose()
    })
  }

  function refreshDecals(at: number) {
    const picked: Decal[] = []
    // Nearest chunks first so that if we ever exceed 32,767 we keep the closest decals.
    const candidates = chunks
      .filter((c) => Math.abs(c.s - at) <= DECAL_RADIUS + chunkSize / 2)
      .sort((a, b) => Math.abs(a.s - at) - Math.abs(b.s - at))
    // Enforce strict < 768 m span in X/Z so cells cannot wrap onto opposite edges.
    const ref = line6.frame(at)
    for (const c of candidates) {
      if (!c.decals) c.decals = placeDecals(activeNetwork, { part: c.part, islands })
      for (const d of c.decals) {
        if (Math.abs(d.x - ref.x) > 360 || Math.abs(d.z - ref.z) > 360) continue
        picked.push(d)
        if (picked.length >= DECAL_CAP) break
      }
      if (picked.length >= DECAL_CAP) break
    }
    roadMat.setDecals(picked)
    uploadedDecals = picked.length
    lastDecalAt = at
    decalsDirty = false
  }

  function nextMissing(at: number): { chunk: RoadChunk; lod: Lod } | undefined {
    let best: { chunk: RoadChunk; lod: Lod } | undefined
    let bestScore = Infinity
    for (const c of chunks) {
      // Near first for immediate surroundings, then mid, then far.
      for (const [lod, bias] of [
        ['near', 0],
        ['mid', 20],
        ['far', 60],
      ] as [Lod, number][]) {
        if (c[lod] || !within(c, at, lod)) continue
        const score = Math.abs(c.s - at) + bias
        if (score < bestScore) {
          bestScore = score
          best = { chunk: c, lod }
        }
      }
    }
    return best
  }

  function pending(at: number) {
    let n = 0
    for (const c of chunks) {
      if (!c.near && within(c, at, 'near')) n++
      if (!c.mid && within(c, at, 'mid')) n++
      if (!c.far && within(c, at, 'far')) n++
    }
    return n
  }

  function update(at: number, view: number, budgetMs: number) {
    // Dispose far chunks beyond their keep slack.
    for (const c of chunks) {
      for (const lod of ['near', 'mid', 'far'] as Lod[]) {
        if (c[lod] && !within(c, at, lod, roadWin(lod)[2])) {
          disposeEntry(c[lod]!)
          c[lod] = undefined
          if (lod === 'near') {
            c.decals = undefined
            decalsDirty = true
          }
        }
      }
    }

    // Build missing chunk LODs within frame budget.
    const start = performance.now()
    let built = 0
    do {
      const job = nextMissing(at)
      if (!job) break
      job.chunk[job.lod] = buildLod(job.chunk, job.lod)
      if (debugOn) applyDebugEntry(job.chunk[job.lod], job.lod)
      built++
      if (job.lod === 'near') decalsDirty = true
      if (budgetMs <= 0) break
    } while (performance.now() - start < budgetMs)

    // Update chunk LOD visibility: show the highest built LOD that covers its range.
    const maxVis = view + 220
    for (const c of chunks) {
      const visible = mode === 'mirpur' ? true : Math.abs(c.s - at) < maxVis
      const wantNear = visible && within(c, at, 'near') && !!c.near
      const wantMid = visible && !wantNear && within(c, at, 'mid') && !!c.mid
      const wantFar = visible && !wantNear && !wantMid && !!c.far
      if (c.near) {
        c.near.group.visible = wantNear
        // Only the nearest chunk(s) cast prop shadows.
        const shadowRange = 220 * getActiveProfile().distanceScale
        const castProps = wantNear && getActiveProfile().shadowMaxLod >= 0 && Math.abs(c.s - at) <= shadowRange
        for (const ch of c.near.group.children) {
          if ((ch as T.Mesh).material === propMat.material) ch.castShadow = castProps
        }
      }
      if (c.mid) c.mid.group.visible = wantMid
      if (c.far) c.far.group.visible = wantFar
    }

    // Refresh decals when chunks changed or train moved significantly (no hitch on small steps).
    if (decalsDirty || Math.abs(at - lastDecalAt) > chunkSize * 0.6) {
      // Only spend time refreshing decals when we didn't just burn the whole frame budget building geometry.
      if (budgetMs <= 0 || built === 0 || performance.now() - start < budgetMs + 4) {
        refreshDecals(at)
      }
    }
  }

  return {
    network: activeNetwork,
    sections,
    mode,
    root,
    islands: islandCircles(islands),
    medianBushes: medianBushes(activeNetwork, { islands, beams, underLine, lamps: false }),
    setOrigin(origin) {
      originVec.set(origin.x, origin.z)
      roadMat.setOrigin(origin)
    },
    update,
    pending,
    setVisible(on: boolean) {
      root.visible = on
    },
    covers(x: number, z: number) {
      if (mode === 'new') return true
      if (mode === 'old') return false
      const s = chainageAt(x, z)
      return s >= MIRPUR_FROM - 10 && s <= MIRPUR_TO + 10
    },
    decalCount: () => uploadedDecals,
    stats() {
      let near = 0,
        mid = 0,
        far = 0
      for (const c of chunks) {
        if (c.near?.group.visible) near++
        if (c.mid?.group.visible) mid++
        if (c.far?.group.visible) far++
      }
      return { chunks: chunks.length, near, mid, far, decals: uploadedDecals, islands: islands.length }
    },
    setDebug(on: boolean) {
      if (on === debugOn) return
      debugOn = on
      for (const c of chunks) {
        applyDebugEntry(c.near, 'near')
        applyDebugEntry(c.mid, 'mid')
        applyDebugEntry(c.far, 'far')
      }
    },
    dispose() {
      for (const m of debugMats ?? []) m.dispose()
      for (const c of chunks) {
        for (const lod of ['near', 'mid', 'far'] as Lod[]) {
          if (c[lod]) {
            disposeEntry(c[lod]!)
            c[lod] = undefined
          }
        }
        c.decals = undefined
      }
      roadMat.dispose()
      propMat.dispose()
      root.removeFromParent()
    },
  }
}
