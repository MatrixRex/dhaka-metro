// The mapped trees around the train, instanced from the generated models: full detail close to the
// camera, thinner further out and a baked billboard beyond, cross-fading between them.
import * as T from 'three'
import { BUILDING, TREE, type Corridor } from './corridor'
import { line6 } from './route'
import { GROUND } from './city'
import type { TreeModels } from './kits'
import type { View } from './kits'
import { SPECIES, lookAt, planMedianBush, planTree } from './treeplan.ts'
import { packLook, readTree } from './treeparam.ts'
import { chainageAt } from './worldmap/viaduct.ts'
import type { MedianSpot } from './roads/props'
import { LOD_PX, boundingRadius, screenPx } from './treegen/lod'
import {
  createFadeState,
  createInstancedLevel,
  fadeDitherPair,
  flushInstancedLevel,
  getActiveProfile,
  getFadeDuration,
  pickScreenPxLod,
  pushInstancedItem,
  resetInstancedLevel,
  shouldSkipLod0,
  stepFade,
  type InstancedLevelSlot,
  type LodFadeState,
  type LodQualityProfile,
} from './lod/index.ts'
import { KERB as FOOTPATH_H } from './roads/mesh'
import type { Ground } from './roads/section'

/** Instances of one model at once: near, mid, far. */
const CAPS = [40, 220, 1500]
/** Trees this close are drawn even out of view, for their shadows. */
const AROUND = 60

type TreeRec = {
  /** Where it is planted, and what the map says of it; -1 for a median's own bush. */
  x: number
  z: number
  param: number
  model: number
  matrix: T.Matrix4
  centre: T.Vector3
  radius: number
  fade: LodFadeState
}

/** A copy that whoever drops this scene may free, even when the source is kept for the next one. */
function ownCopy(source: T.BufferGeometry) {
  const copy = source.clone()
  // clone() hands on the source's userData object itself, so its `shared` flag is not edited in place.
  copy.userData = { ...source.userData, shared: false }
  return copy
}

export function createTrees(
  scene: T.Object3D,
  corridor: Corridor,
  models: TreeModels,
  groundAt?: (x: number, z: number) => Ground,
  medianBushes: MedianSpot[] = [],
) {
  const { kit } = models
  const group = new T.Group()
  group.name = 'Trees'
  // The meshes say for themselves what casts and receives.
  group.userData.ownShadows = true
  group.userData.noSpot = true
  scene.add(group)

  const levels: InstancedLevelSlot[][] = models.assets.map((asset) => {
    const detail = (lod: 'near' | 'mid', cap: number) =>
      createInstancedLevel(
        group,
        cap,
        [
          { geometry: asset[lod].foliage, material: kit.foliageMaterialFor(asset.species), depth: kit.foliageDepthMaterialFor(asset.species) },
          {
            geometry: asset[lod].bark,
            material: kit.barkMaterialFor(asset.species),
            depth: kit.barkDepthMaterialFor(asset.species),
            receiveShadow: true,
          },
        ],
        () => warming,
      )
    return [
      detail('near', CAPS[0]),
      detail('mid', CAPS[1]),
      createInstancedLevel(group, CAPS[2], [{ geometry: ownCopy(asset.far!.geometry), material: asset.far!.material }], () => warming),
    ]
  })

  const cache = new Map<number, TreeRec[]>()
  /** What stood in a chunk whose trees have changed: those that stay are taken over from it. */
  const before = new Map<number, Map<string, TreeRec>>()
  const keyOf = (x: number, z: number, param: number) => `${x},${z},${param}`
  const wallsOf = new Map<number, number[]>()
  // The median bushes by corridor chunk, with their chainage.
  const chunk = corridor.count > 1 ? corridor.middle(1) - corridor.middle(0) : 1,
    first = corridor.middle(0) - chunk / 2
  const bushesBy = new Map<number, { spot: MedianSpot; s: number }[]>()
  function fileBushes(spots: MedianSpot[]) {
    bushesBy.clear()
    for (const spot of spots) {
      const s = chainageAt(spot.x, spot.z)
      const j = Math.min(corridor.count - 1, Math.max(0, Math.floor((s - first) / chunk)))
      const list = bushesBy.get(j)
      if (list) list.push({ spot, s })
      else bushesBy.set(j, [{ spot, s }])
    }
  }
  fileBushes(medianBushes)
  const quat = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0),
    pos = new T.Vector3(),
    scl = new T.Vector3()
  /** The walls near chunk j, as flat x1, z1, x2, z2. */
  function walls(j: number) {
    const known = wallsOf.get(j)
    if (known) return known
    const out: number[] = []
    wallsOf.set(j, out)
    for (let k = Math.max(0, j - 1); k <= Math.min(corridor.count - 1, j + 1); k++)
      for (const f of corridor.features(k)) {
        if (f.kind !== BUILDING) continue
        const ring = f.rings[0]
        for (let i = 0; i < ring.length; i += 2) {
          const n = (i + 2) % ring.length
          out.push(ring[i], ring[i + 1], ring[n], ring[n + 1])
        }
      }
    return out
  }
  /** Distance to the nearest of those walls, as far as it matters to a crown. */
  function room(x: number, z: number, w: number[]) {
    let best = 15
    for (let i = 0; i < w.length; i += 4) {
      const ax = w[i],
        az = w[i + 1]
      if (Math.abs(ax - x) > 60 || Math.abs(az - z) > 60) continue
      const dx = w[i + 2] - ax,
        dz = w[i + 3] - az
      const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      best = Math.min(best, Math.hypot(x - ax - dx * u, z - az - dz * u))
    }
    return best
  }
  function treesOf(j: number) {
    let list = cache.get(j)
    if (list) return list
    list = []
    const at = corridor.middle(j),
      near = walls(j),
      old = before.get(j)
    before.delete(j)
    for (const f of corridor.features(j)) {
      if (f.kind !== TREE) continue
      for (const ring of f.rings)
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i],
            z = ring[i + 1]
          const same = old?.get(keyOf(x, z, f.param))
          if (same) {
            list.push(same)
            continue
          }
          let y = GROUND,
            median = false
          if (groundAt) {
            const g = groundAt(x, z)
            if (g === 'carriageway') continue
            // A median gets a bush by default (treeplan.ts), on the kerb-high bed like a footpath.
            median = g === 'median'
            if (g === 'footpath' || median) y = GROUND + FOOTPATH_H
          }
          const { park, species, look } = readTree(f.param)
          const tree = planTree(x, z, +park, at, models.sizes, species, median, look)
          if (!tree) continue
          const asset = models.assets[tree.model]
          // A crown may brush a wall, but a tree beside one grows smaller, to a limit.
          const reach = models.sizes[tree.model].radius * tree.scale,
            clear = room(x, z, near) + 1.5
          if (reach > clear) tree.scale *= Math.max(0.6, clear / reach)
          list.push({
            x,
            z,
            param: f.param,
            model: tree.model,
            matrix: new T.Matrix4().compose(
              pos.set(x, y, z),
              quat.setFromAxisAngle(up, tree.rot),
              scl.setScalar(tree.scale),
            ),
            centre: new T.Vector3(x, y + asset.height * 0.5 * tree.scale, z),
            radius: boundingRadius(asset) * tree.scale,
            fade: createFadeState(-2),
          })
        }
    }
    for (const { spot, s } of bushesBy.get(j) ?? []) {
      const bush = planMedianBush(spot.x, spot.z, s, spot.room, models.sizes)
      if (!bush) continue
      const asset = models.assets[bush.model],
        y = GROUND + spot.y
      list.push({
        x: spot.x,
        z: spot.z,
        param: -1,
        model: bush.model,
        matrix: new T.Matrix4().compose(pos.set(spot.x, y, spot.z), quat.setFromAxisAngle(up, bush.rot), scl.setScalar(bush.scale)),
        centre: new T.Vector3(spot.x, y + asset.height * 0.5 * bush.scale, spot.z),
        radius: boundingRadius(asset) * bush.scale,
        fade: createFadeState(-2),
      })
    }
    cache.set(j, list)
    return list
  }

  let around: TreeRec[] = [],
    builtAt = Infinity,
    builtRange = 0
  /** Gathers the trees around the train. */
  function update(at: number, view: number) {
    const range = Math.min(820, Math.max(450, view + 80))
    if (Math.abs(at - builtAt) <= 5 && Math.abs(range - builtRange) <= 60) return
    builtAt = at
    builtRange = range
    const here = line6.frame(at),
      near: { d2: number; t: TreeRec }[] = []
    for (let j = 0; j < corridor.count; j++) {
      if (Math.abs(corridor.middle(j) - at) > range + 160) continue
      for (const t of treesOf(j)) {
        const d2 = (t.centre.x - here.x) ** 2 + (t.centre.z - here.z) ** 2
        if (d2 < range * range) near.push({ d2, t })
      }
    }
    // Should a level fill up, it is the furthest that go without.
    around = near.sort((a, b) => a.d2 - b.d2).map((n) => n.t)
  }

  let profile: LodQualityProfile = getActiveProfile(),
    snapNext = true,
    warming = false,
    animating = false,
    debugOn = false,
    debugMats: T.MeshLambertMaterial[] | undefined
  function getDebugMat(lvl: number) {
    if (!debugMats) {
      debugMats = ['#33c25b', '#f2c230', '#e5483d'].map((c) => new T.MeshLambertMaterial({ color: c }))
    }
    return debugMats[lvl]
  }
  function applyDebug(on: boolean) {
    for (const set of levels) {
      set.forEach((slot, L) => {
        for (const m of slot.meshes) {
          if (!m.userData.origMat) m.userData.origMat = m.material
          m.material = on ? getDebugMat(L) : (m.userData.origMat as T.Material)
        }
      })
    }
  }
  const sphere = new T.Sphere()
  function show() {
    for (const set of levels) for (const l of set) flushInstancedLevel(l, warming)
  }
  const seeing: { d: number; t: TreeRec }[] = []
  /** Picks what to draw, at which detail, with timer-based cross-fades that always complete. */
  function present(seen: View, dt = 0): boolean {
    kit.update(performance.now() / 1000)
    for (const set of levels) for (const l of set) resetInstancedLevel(l)
    seeing.length = 0
    for (const t of around) {
      const d = seen.eye.distanceTo(t.centre)
      if (d > AROUND && !seen.frustum.intersectsSphere(sphere.set(t.centre, t.radius))) continue
      seeing.push({ d, t })
    }
    // Nearest first, so that each shadow cascade can stop early.
    seeing.sort((a, b) => a.d - b.d)
    const minLod = shouldSkipLod0('trees', profile) ? 1 : 0
    const fadeDur = getFadeDuration()
    const snap = snapNext
    snapNext = false
    let stillFading = false
    for (const { d, t } of seeing) {
      const cfg = LOD_PX[models.assets[t.model].species]
      const px = screenPx(t.radius, d, seen.projScale)
      const target = pickScreenPxLod(px, t.fade.to, [cfg.near, cfg.mid], 0.1, profile, minLod, 3)
      if (stepFade(t.fade, target, dt, fadeDur, snap)) stillFading = true
      const pair = fadeDitherPair(t.fade)
      const set = levels[t.model]
      if (pair.primary !== null) {
        const capLimit = Math.max(1, Math.round(set[pair.primary].cap * (pair.primary === 2 ? profile.density : 1)))
        pushInstancedItem(set[pair.primary], t.matrix, pair.primaryFade, d, capLimit)
      }
      if (pair.secondary !== null) {
        const capLimit = Math.max(1, Math.round(set[pair.secondary].cap * (pair.secondary === 2 ? profile.density : 1)))
        pushInstancedItem(set[pair.secondary], t.matrix, pair.secondaryFade, d, capLimit)
      }
    }
    show()
    animating = stillFading
    return animating
  }

  /** The tree planted at a place, if one is. */
  function standing(x: number, z: number) {
    for (const t of around) if (t.param >= 0 && Math.abs(t.x - x) < 0.06 && Math.abs(t.z - z) < 0.06) return t
  }
  const probe = new T.Mesh<T.BufferGeometry, T.Material>(undefined, new T.MeshBasicMaterial({ side: T.DoubleSide })),
    toLocal = new T.Matrix4(),
    ray = new T.Raycaster(),
    hits: T.Intersection[] = []

  return {
    update,
    present,
    /** The trees of these corridor chunks have changed; those that did not stay as they are. */
    setLand(chunks: Iterable<number>) {
      for (const j of chunks) {
        const old = cache.get(j)
        if (!old) continue
        before.set(j, new Map(old.filter((t) => t.param >= 0).map((t) => [keyOf(t.x, t.z, t.param), t])))
        cache.delete(j)
      }
      builtAt = Infinity
      // A tree that is being moved is a new one at every step: it must not fade in each time.
      snapNext = true
    },
    /** The buildings of these corridor chunks have changed: the crowns beside them have other room. */
    setWalls(chunks: Iterable<number>) {
      for (const j of new Set([...chunks].flatMap((j) => [j - 1, j, j + 1]))) for (const map of [wallsOf, cache, before]) map.delete(j)
      builtAt = Infinity
      snapNext = true
    },
    /** The tree a ray meets first, in the frame of the scene: where it is planted, and whether it is a median's own bush. */
    pick(rays: T.Raycaster): { x: number; z: number; bush: boolean; point: T.Vector3; distance: number } | null {
      let best: { x: number; z: number; bush: boolean; point: T.Vector3; distance: number } | null = null
      ray.set(rays.ray.origin, rays.ray.direction)
      ray.ray.applyMatrix4(toLocal.copy(group.matrixWorld).invert())
      for (const t of around) {
        if (!ray.ray.intersectsSphere(sphere.set(t.centre, t.radius))) continue
        const asset = models.assets[t.model]
        probe.matrixWorld.copy(t.matrix)
        for (const geometry of [asset.mid.foliage, asset.mid.bark]) {
          probe.geometry = geometry
          hits.length = 0
          probe.raycast(ray, hits)
          for (const h of hits)
            if (!best || h.distance < best.distance) best = { x: t.x, z: t.z, bush: t.param < 0, point: h.point.clone().applyMatrix4(group.matrixWorld), distance: h.distance }
        }
      }
      return best
    },
    /** What is planted at a place: its species and its look as a number of its own; null when no tree is. */
    lookOf(x: number, z: number) {
      const t = standing(x, z)
      if (!t) return null
      const own = readTree(t.param).look
      return { species: SPECIES[t.model >> 1], look: own >= 0 ? own : packLook(lookAt(t.x, t.z)) }
    },
    /** Why nothing is planted at a place: it is on a carriageway, or there is no room beside the line. */
    whyNot(x: number, z: number): 'road' | 'room' | null {
      if (groundAt?.(x, z) === 'carriageway') return 'road'
      return standing(x, z) ? null : 'room'
    },
    /** The roads changed: trees leave the carriageways and the medians get their bushes again, where `near` says so of a chainage. */
    setRoads(nextGround: (x: number, z: number) => Ground, spots: MedianSpot[], near: (s: number) => boolean = () => true) {
      groundAt = nextGround
      fileBushes(spots)
      // Trees taken over from before stood on the old roads.
      before.clear()
      for (const j of [...cache.keys()]) if (near(corridor.middle(j))) cache.delete(j)
      builtAt = Infinity
      snapNext = true
    },
    setQuality(next: LodQualityProfile) {
      profile = next
      snapNext = true
    },
    setLow(on: boolean) {
      profile = { ...profile, skipLod0: { ...profile.skipLod0, trees: on } }
      snapNext = true
    },
    setDebug(on: boolean) {
      if (on === debugOn) return
      debugOn = on
      applyDebug(on)
    },
    lodCounts() {
      let n = 0,
        m = 0,
        f = 0
      for (const set of levels) {
        n += set[0].count
        m += set[1].count
        f += set[2].count
      }
      return { near: n, mid: m, far: f }
    },
    get animating() {
      return animating
    },
    /** While warming, every mesh draws, so that all are compiled and uploaded while loading. */
    set warm(on: boolean) {
      warming = on
      if (on) show()
    },
  }
}
