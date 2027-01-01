// Game integration for the 3D road system (src/roads/*).
// Streams chunked road & prop meshes with three LODs, manages the bounded decal grid
// (< 768 m span, <= 32,767 decals), feeds real pier/station footprints to pillarIslands,
// and keeps weathering/decals locked to surveyed metres across floating-origin rebases.
import * as T from 'three'
import { assetUrl } from '../assets'
import { line6 } from '../route'
import { spotless } from '../spotless'
import { CHUNK, createRoadBuilder, makeChainageLookup, originOf, type RoadLayout } from './chunks'
import type { Decal } from './decals'
import { islandCircles, type PillarFootprint } from './islands'
import { createRoadMaterial } from './material'
import { toBufferGeometry, type Lod, type RoadGeometry, type RoadPart } from './mesh'
import { loadRoads } from './network'
import { createPropMaterial, toPropBufferGeometry, type MedianSpot, type PropGeometry } from './props'
import { createRoadSections, type RoadSections } from './section'
import type { RoadNetwork } from './types'
import type { IslandObstacle } from '../traffic/types'
import { LOD_CONFIG, getActiveProfile, scaleStreamWindow } from '../lod/index.ts'

export type RoadsMode = 'old' | 'mirpur' | 'new'

/** Chainage range replaced in Stage 1 ('mirpur') mode. */
export const MIRPUR_FROM = 6700
export const MIRPUR_TO = 7000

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
    islands: network.islands.filter((i) => touches(i.ring)),
  }
}

type LodEntry = {
  group: T.Group
  roadTris: number
  propTris: number
  /** Built from roads that have changed since: shown until its replacement is there. */
  stale?: boolean
}

export type ChunkMeshes = { road: RoadGeometry; props?: PropGeometry; decals?: Decal[] }
/** Roads worked out elsewhere (the Studio's live view has a worker for it): the layout, and meshes on demand. */
export type RoadSource = {
  layout: RoadLayout
  medianBushes: MedianSpot[]
  /** Asks for the meshes of a chunk (and its decals, for near); the answer comes through `supply`. False when busy. */
  request(id: number, lod: Lod): boolean
}
/** A new network for a running world. `changed` are the chunks whose meshes are no longer right. */
export type RoadUpdate = { network: RoadNetwork; sections: RoadSections; layout: RoadLayout; changed: ReadonlySet<number> }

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
  /** What the roads and their props are drawn with. */
  materials: T.Material[]
  /** The pier and road islands as circles, for the traffic to steer round. */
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
  /** Puts another network in place of this one; what changed is shown as before until it is built again. Only with a source. */
  replace: (next: RoadUpdate) => void
  /** The answer of the source to a request; nothing when it has no such chunk any more. */
  supply: (id: number, lod: Lod, meshes?: ChunkMeshes) => void
  dispose: () => void
}

export async function createGameRoads(
  parent: T.Object3D,
  mode: RoadsMode,
  shared?: { network?: RoadNetwork; sections?: RoadSections; pillars?: PillarFootprint[]; source?: RoadSource },
): Promise<GameRoads> {
  const fullNetwork = shared?.network ?? (await loadRoads('./route/roads.bin.gz'))
  const chainageAt = makeChainageLookup()

  let activeNetwork =
    mode === 'mirpur' ? filterNetworkRange(fullNetwork, chainageAt, MIRPUR_FROM, MIRPUR_TO) : fullNetwork

  // Use shared sections when available; compute over fullNetwork so Stage 3 queries work everywhere.
  let sections = shared?.sections ?? createRoadSections(activeNetwork)

  const source = shared?.source
  const chunkSize = mode === 'mirpur' ? 100 : CHUNK
  const builder = source
    ? undefined
    : createRoadBuilder(
        activeNetwork,
        sections,
        shared?.pillars,
        chainageAt,
        mode === 'mirpur'
          ? { chunkSize, from: MIRPUR_FROM - 80, to: MIRPUR_TO + 80, keep: (p) => p.s >= MIRPUR_FROM - 80 && p.s <= MIRPUR_TO + 80 }
          : undefined,
      )
  let layout = (source ?? builder!).layout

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

  const newChunk = (id: number, part: RoadPart): RoadChunk => ({
    id,
    s: (id + 0.5) * chunkSize,
    origin: originOf(activeNetwork, part, layout.islands),
    part,
  })
  let chunks = [...layout.parts].map(([id, part]) => newChunk(id, part)).sort((a, b) => a.id - b.id)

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

  /** The meshes of a chunk, worked out here. */
  function meshesOf(chunk: RoadChunk, lod: Lod): ChunkMeshes {
    return { road: builder!.road(chunk.part, chunk.origin, lod), props: builder!.props(chunk.part, chunk.origin, lod) }
  }

  function buildLod(chunk: RoadChunk, lod: Lod, { road: rData, props: pData }: ChunkMeshes): LodEntry {
    const group = new T.Group()
    group.name = `road-${chunk.id}-${lod}`
    group.position.set(chunk.origin[0], 0, chunk.origin[1])
    group.matrixAutoUpdate = false
    group.updateMatrix()

    let roadTris = 0
    let propTris = 0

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

    if (pData) {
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

  /** Shows a chunk's new meshes in place of the ones it had. */
  function put(chunk: RoadChunk, lod: Lod, meshes: ChunkMeshes) {
    const old = chunk[lod]
    const entry = (chunk[lod] = buildLod(chunk, lod, meshes))
    if (old) {
      entry.group.visible = old.group.visible
      disposeEntry(old)
    }
    if (debugOn) applyDebugEntry(entry, lod)
    if (meshes.decals) chunk.decals = meshes.decals
    if (lod === 'near') decalsDirty = true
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
      // From a source they come with the near meshes.
      if (!c.decals && builder) c.decals = builder.decals(c.part)
      for (const d of c.decals ?? []) {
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

  /** Asked of the source and not answered yet. */
  const asked = new Set<string>()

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
        if ((c[lod] && !c[lod].stale) || !within(c, at, lod) || asked.has(c.id + lod)) continue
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
      for (const lod of ['near', 'mid', 'far'] as const) if ((!c[lod] || c[lod].stale) && within(c, at, lod)) n++
    }
    return n
  }

  function update(at: number, view: number, budgetMs: number) {
    // Dispose far chunks beyond their keep slack.
    for (const c of chunks) {
      for (const lod of ['near', 'mid', 'far'] as Lod[]) {
        if (c[lod] && !within(c, at, lod, c[lod].stale ? 0 : roadWin(lod)[2])) {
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
      if (source) {
        if (!source.request(job.chunk.id, job.lod)) break
        asked.add(job.chunk.id + job.lod)
        continue
      }
      put(job.chunk, job.lod, meshesOf(job.chunk, job.lod))
      built++
      if (budgetMs <= 0) break
    } while (performance.now() - start < budgetMs)

    // Update chunk LOD visibility: show the highest built LOD that covers its range.
    // Road props switch to mid sooner than the carriageway itself (AGENTS.md size-class rule).
    const maxVis = view + 180
    const prof = getActiveProfile()
    const isLow = prof.distanceScale < 0.65
    // Near utility poles average 2,559 tris vs 376 tris on mid; always use mid props on Low/iGPU.
    const propsNearMax = isLow ? -1 : 150 * Math.min(1, prof.distanceScale + 0.1)
    const propsCullMax = isLow ? 190 : Infinity
    for (const c of chunks) {
      const dist = Math.abs(c.s - at)
      const visible = mode === 'mirpur' ? true : dist < maxVis
      const wantNear = visible && within(c, at, 'near') && !!c.near
      const wantMid = visible && !wantNear && within(c, at, 'mid') && !!c.mid
      const wantFar = visible && !wantNear && !wantMid && !!c.far
      const hideProps = dist > propsCullMax
      const useMidProps = !hideProps && wantNear && dist > propsNearMax && !!c.mid
      if (c.near) {
        c.near.group.visible = wantNear
        // Only cast prop shadows on Balanced/High within close range (skip noisy sub-texel pole shadows on Low).
        const shadowRange = 160 * prof.distanceScale
        const castProps = !hideProps && wantNear && !useMidProps && prof.shadowMaxLod > 0 && dist <= shadowRange
        for (const ch of c.near.group.children) {
          if ((ch as T.Mesh).material === propMat.material) {
            ch.visible = !hideProps && !useMidProps
            ch.castShadow = castProps
          }
        }
      }
      if (c.mid) {
        c.mid.group.visible = wantMid || useMidProps
        for (const ch of c.mid.group.children) {
          const isProp = (ch as T.Mesh).material === propMat.material
          ch.visible = isProp ? !hideProps && (wantMid || useMidProps) : wantMid
        }
      }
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
    get network() {
      return activeNetwork
    },
    get sections() {
      return sections
    },
    mode,
    root,
    materials: [roadMat.material, propMat.material],
    // Traffic is the only one to ask, and a live network has none.
    islands: source ? [] : islandCircles(layout.islands),
    medianBushes: source ? source.medianBushes : builder!.medianBushes(),
    replace(next) {
      activeNetwork = next.network
      sections = next.sections
      layout = next.layout
      const before = new Map(chunks.map((c) => [c.id, c]))
      chunks = [...layout.parts]
        .map(([id, part]) => {
          const c = before.get(id)
          if (!c) return newChunk(id, part)
          before.delete(id)
          c.part = part
          if (next.changed.has(id)) {
            c.origin = originOf(activeNetwork, part, layout.islands)
            for (const lod of ['near', 'mid', 'far'] as const) if (c[lod]) c[lod].stale = true
          }
          return c
        })
        .sort((a, b) => a.id - b.id)
      // No road is left in these.
      for (const c of before.values()) for (const lod of ['near', 'mid', 'far'] as const) if (c[lod]) disposeEntry(c[lod])
      decalsDirty = true
    },
    supply(id, lod, meshes) {
      asked.delete(id + lod)
      const chunk = meshes && chunks.find((c) => c.id === id)
      if (chunk) put(chunk, lod, meshes)
    },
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
      return { chunks: chunks.length, near, mid, far, decals: uploadedDecals, islands: layout.islands.length }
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
