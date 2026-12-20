// The mapped trees around the train, instanced from the generated models: full detail close to the
// camera, thinner further out and a baked billboard beyond, cross-fading between them.
import * as T from 'three'
import { BUILDING, TREE, type Corridor } from './corridor'
import { line6 } from './route'
import { GROUND } from './city'
import type { TreeModels } from './kits'
import type { View } from './kits'
import { planTree } from './treeplan.ts'
import { cullCasters } from './casters.ts'
import { LOD_PX, boundingRadius, lodWeights, screenPx } from './treegen/lod'
import { KERB as FOOTPATH_H } from './roads/mesh'
import type { Ground } from './roads/section'

/** Instances of one model at once: near, mid, far. */
const CAPS = [40, 220, 1500]
/** Trees this close are drawn even out of view, for their shadows. */
const AROUND = 60

type TreeRec = { model: number; matrix: T.Matrix4; centre: T.Vector3; radius: number }

/** One level of one model: its meshes share the instance matrices and fades. */
type Level = {
  meshes: T.InstancedMesh[]
  fade: T.InstancedBufferAttribute
  count: number
  /** Distance of each instance from the camera, nearest first. */
  distances: number[]
}

export function createTrees(
  scene: T.Object3D,
  corridor: Corridor,
  models: TreeModels,
  groundAt?: (x: number, z: number) => Ground,
) {
  const { kit } = models
  const group = new T.Group()
  // The meshes say for themselves what casts and receives.
  group.userData.ownShadows = true
  group.userData.noSpot = true
  scene.add(group)

  function level(
    cap: number,
    parts: { geometry: T.BufferGeometry; material: T.Material; depth?: T.Material; shaded?: boolean }[],
  ): Level {
    const fade = new T.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(T.DynamicDrawUsage)
    let matrices: T.InstancedBufferAttribute | undefined
    const distances: number[] = []
    const meshes = parts.map(({ geometry, material, depth, shaded }) => {
      geometry.setAttribute('aFade', fade)
      const mesh = new T.InstancedMesh(geometry, material, cap)
      if (matrices) mesh.instanceMatrix = matrices
      else matrices = mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.count = 0
      mesh.visible = false
      // Instances are culled one by one as they are written.
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      mesh.castShadow = !!depth
      mesh.receiveShadow = !!shaded
      if (depth) {
        mesh.customDepthMaterial = depth
        cullCasters(mesh, distances, () => warming)
      }
      group.add(mesh)
      return mesh
    })
    return { meshes, fade, count: 0, distances }
  }

  const levels = models.assets.map((asset) => {
    const detail = (lod: 'near' | 'mid', cap: number) =>
      level(cap, [
        { geometry: asset[lod].foliage, material: kit.materials.foliage, depth: kit.materials.foliageDepth },
        {
          geometry: asset[lod].bark,
          material: kit.barkMaterialFor(asset.species),
          depth: kit.barkDepthMaterialFor(asset.species),
          shaded: true,
        },
      ])
    return [
      detail('near', CAPS[0]),
      detail('mid', CAPS[1]),
      level(CAPS[2], [{ geometry: asset.far!.geometry.clone(), material: asset.far!.material }]),
    ]
  })

  const cache = new Map<number, TreeRec[]>()
  const quat = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0),
    pos = new T.Vector3(),
    scl = new T.Vector3()
  /** The walls near chunk j, as flat x1, z1, x2, z2. */
  function walls(j: number) {
    const out: number[] = []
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
      near = walls(j)
    for (const f of corridor.features(j)) {
      if (f.kind !== TREE) continue
      for (const ring of f.rings)
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i],
            z = ring[i + 1]
          let y = GROUND
          if (groundAt) {
            const g = groundAt(x, z)
            if (g === 'carriageway' || g === 'median') continue
            if (g === 'footpath') y = GROUND + FOOTPATH_H
          }
          const tree = planTree(x, z, f.param, at, models.sizes)
          if (!tree) continue
          const asset = models.assets[tree.model]
          // A crown may brush a wall, but a tree beside one grows smaller, to a limit.
          const reach = models.sizes[tree.model].radius * tree.scale,
            clear = room(x, z, near) + 1.5
          if (reach > clear) tree.scale *= Math.max(0.6, clear / reach)
          list.push({
            model: tree.model,
            matrix: new T.Matrix4().compose(
              pos.set(x, y, z),
              quat.setFromAxisAngle(up, tree.rot),
              scl.setScalar(tree.scale),
            ),
            centre: new T.Vector3(x, y + asset.height * 0.5 * tree.scale, z),
            radius: boundingRadius(asset) * tree.scale,
          })
        }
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

  let low = false,
    warming = false
  const sphere = new T.Sphere()
  function add(l: Level, t: TreeRec, fade: number, d: number) {
    const i = l.count
    if (i >= l.fade.count) return
    l.count++
    l.distances[i] = d
    l.meshes[0].setMatrixAt(i, t.matrix)
    l.fade.setX(i, fade)
  }
  function show() {
    for (const set of levels)
      for (const l of set) {
        const count = warming ? Math.max(1, l.count) : l.count
        for (const mesh of l.meshes) {
          mesh.count = count
          mesh.visible = count > 0
        }
        if (!count) continue
        for (const attribute of [l.meshes[0].instanceMatrix, l.fade]) {
          attribute.clearUpdateRanges()
          attribute.addUpdateRange(0, count * attribute.itemSize)
          attribute.needsUpdate = true
        }
      }
  }
  const seeing: { d: number; t: TreeRec }[] = []
  /** Picks what to draw, at which detail, once the camera is set. */
  function present(seen: View) {
    kit.update(performance.now() / 1000)
    for (const set of levels) for (const l of set) l.count = l.distances.length = 0
    seeing.length = 0
    for (const t of around) {
      const d = seen.eye.distanceTo(t.centre)
      if (d > AROUND && !seen.frustum.intersectsSphere(sphere.set(t.centre, t.radius))) continue
      seeing.push({ d, t })
    }
    // Nearest first, so that each shadow cascade can stop early.
    seeing.sort((a, b) => a.d - b.d)
    for (const { d, t } of seeing) {
      const w = lodWeights(screenPx(t.radius, d, seen.projScale), LOD_PX[models.assets[t.model].species])
      const set = levels[t.model]
      // The Low quality setting has no near level.
      if (low && w.near !== null) add(set[1], t, 0, d)
      else {
        if (w.near !== null) add(set[0], t, w.near, d)
        if (w.mid !== null) add(set[1], t, w.mid, d)
      }
      if (w.far !== null && !(low && w.near !== null)) add(set[2], t, w.far, d)
    }
    show()
  }

  return {
    update,
    present,
    setLow(on: boolean) {
      low = on
    },
    /** While warming, every mesh draws, so that all are compiled and uploaded while loading. */
    set warm(on: boolean) {
      warming = on
      if (on) show()
    },
  }
}
