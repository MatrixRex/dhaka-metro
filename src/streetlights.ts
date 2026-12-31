// Street lamps beside the mapped roads: instanced posts and glowing lenses, and a painted pool
// of light on the ground under each. Warm white on trunk and primary roads, orange sodium on
// secondary ones. Placement is in placement.ts.
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { castByDetail } from './casters.ts'
import { BUILDING, type Corridor } from './corridor'
import { POOL, createPatches } from './groundlight'
import { night } from './nightlight'
import { GROUND, streetLamps, type Lamp, type LampRoad } from './placement.ts'
import type { Glare, Post, PostView } from './post'
import { KERB as FOOTPATH_H } from './roads/mesh'
import type { Ground } from './roads/section'
import type { RoadNetwork } from './roads/types'

/** Converts the baked road network into lamp placement lines (ranks 0 and 1). */
export function lampRoadsFromNetwork(network: RoadNetwork): LampRoad[] {
  const out: LampRoad[] = []
  for (const edge of network.edges) {
    if (edge.rank > 1 || edge.points.length < 4) continue
    const p = edge.points,
      n = p.length / 2
    const raised = edge.profile.median > 0 && edge.profile.medianType !== 'none'
    const median = raised ? edge.profile.median : 0
    out.push({
      x: Float32Array.from({ length: n }, (_, i) => p[i * 2]),
      z: Float32Array.from({ length: n }, (_, i) => p[i * 2 + 1]),
      width: median + edge.profile.left + edge.profile.right,
      param: edge.rank,
      median,
      left: edge.profile.left,
      right: edge.profile.right,
      footLeft: edge.footLeft,
      footRight: edge.footRight,
      // Stand behind the 0.5 m two-step kerb blocks, cleanly on the footpath pavers.
      kerbOffset: 0.85,
    })
  }
  return out
}

/** The outlines of the mapped buildings, which lamps keep off. */
export function housesOf(corridor: Corridor) {
  const houses: Float32Array[] = []
  for (let j = 0; j < corridor.count; j++)
    for (const f of corridor.features(j)) if (f.kind === BUILDING) houses.push(f.rings[0])
  return houses
}

/** Where the lamps stand. */
export function placeLamps(roads: LampRoad[], houses: Float32Array[], groundAt?: (x: number, z: number) => Ground): Lamp[] {
  const blocked = groundAt
    ? (x: number, z: number) => {
        const g = groundAt(x, z)
        return g === 'carriageway' || g === 'median'
      }
    : undefined
  return streetLamps(roads, houses, blocked)
}

/** Metres of chainage drawn and switched together. */
const CHUNK = 250
/** Mounting heights and how far the arm reaches over the road: main, secondary. */
const HEIGHT = [9, 7.5]
const REACH = [2, 1.5]
const WARM = new T.Color().setRGB(1, 0.8, 0.55),
  SODIUM = new T.Color().setRGB(1, 0.46, 0.09)
const POOL_WARM = [0.36, 0.26, 0.15],
  POOL_SODIUM = [0.4, 0.16, 0.025]

/** A tapered pole with a bent arm along +X and the lamp's housing at its end. */
function post(height: number, reach: number) {
  const up = new T.Vector3(0, 1, 0)
  function tube(a: [number, number], b: [number, number], from: number, to: number, sides = 6) {
    const start = new T.Vector3(a[0], a[1], 0),
      along = new T.Vector3(b[0], b[1], 0).sub(start)
    const g = new T.CylinderGeometry(to, from, along.length(), sides, 1, true)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up, along.clone().normalize()))
    return g.translate(start.x + along.x / 2, start.y + along.y / 2, 0)
  }
  const bend = height - 0.7
  const parts: T.BufferGeometry[] = [
    tube([0, 0], [0, 0.7], 0.19, 0.15, 8),
    tube([0, 0.7], [0, bend], 0.12, 0.075, 8),
    tube([0, bend], [0.2, bend + 0.42], 0.072, 0.064),
    tube([0.2, bend + 0.42], [0.62, bend + 0.64], 0.064, 0.056),
    tube([0.62, bend + 0.64], [reach - 0.3, height], 0.056, 0.048),
    new T.BoxGeometry(0.72, 0.15, 0.34).translate(reach, height, 0),
  ]
  return mergeGeometries(parts)
}

export function createStreetLights(
  parent: T.Object3D,
  corridor: Corridor,
  roads: LampRoad[],
  lampFor: Post['lamp'],
  groundAt?: (x: number, z: number) => Ground,
  lamps = placeLamps(roads, housesOf(corridor), groundAt),
  /** They stand on the new roads' footpaths. */
  raised = !!groundAt,
) {
  const lift = raised ? FOOTPATH_H : 0

  const steel = new T.MeshLambertMaterial({ color: 0x646c70 })
  // The lens: dim by day, far past white at night so that it blooms.
  const glass = new T.MeshBasicMaterial()
  lampFor(glass, 0.3, 9)
  const posts = [0, 1].map((k) => post(HEIGHT[k], REACH[k]))
  // A bowl below the housing, which shows from the deck as well as from the street.
  const lens = new T.SphereGeometry(0.23, 10, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
    .scale(1.25, 0.8, 0.8)
    .translate(0, -0.07, 0)
  const level = { value: 0 }

  const root = new T.Group()
  root.name = 'Street lamps'
  root.userData.ownShadows = root.userData.noSpot = true
  parent.add(root)

  const chunks = new Map<number, Lamp[]>()
  for (const lamp of lamps) {
    const key = Math.floor(lamp.s / CHUNK)
    if (!chunks.has(key)) chunks.set(key, [])
    chunks.get(key)!.push(lamp)
  }
  const matrix = new T.Matrix4(),
    place = new T.Vector3(),
    turn = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0),
    one = new T.Vector3(1, 1, 1)
  const built = [...chunks].map(([key, list]) => {
    const group = new T.Group()
    const ox = list[0].x,
      oz = list[0].z
    group.position.set(ox, GROUND + lift, oz)
    group.matrixAutoUpdate = false
    group.updateMatrix()
    const kinds = [list.filter((l) => l.main), list.filter((l) => !l.main)]
    const pools = createPatches(POOL, list.length, level)
    let n = 0
    kinds.forEach((kind, k) => {
      if (!kind.length) return
      const poles = new T.InstancedMesh(posts[k], steel, kind.length)
      const heads = new T.InstancedMesh(lens, glass, kind.length)
      kind.forEach((lamp, i) => {
        // The arm points along +X, turned to reach over the road.
        turn.setFromAxisAngle(up, Math.atan2(-lamp.dz, lamp.dx))
        poles.setMatrixAt(i, matrix.compose(place.set(lamp.x - ox, 0, lamp.z - oz), turn, one))
        place.x += lamp.dx * REACH[k]
        place.z += lamp.dz * REACH[k]
        place.y = HEIGHT[k]
        heads.setMatrixAt(i, matrix.compose(place, turn, one))
        heads.setColorAt(i, lamp.main ? WARM : SODIUM)
        // Longer along the road than across it, reaching from the kerb to past the middle.
        const along = Math.atan2(-lamp.dz, lamp.dx)
        const wide = k ? 15 : 19,
          long = k ? 20 : 24
        pools.lay(
          n,
          lamp.x - ox + lamp.dx * 3.4 + lamp.dz * (long / 2),
          0.07 - lift,
          lamp.z - oz + lamp.dz * 3.4 - lamp.dx * (long / 2),
          along,
          wide,
          long,
        )
        pools.tint.array.set(lamp.main ? POOL_WARM : POOL_SODIUM, n * 3)
        n++
      })
      poles.castShadow = poles.receiveShadow = true
      castByDetail(poles, 'fine')
      group.add(poles, heads)
    })
    pools.mesh.count = n
    group.add(pools.mesh)
    root.add(group)
    group.updateMatrixWorld(true)
    return { s: (key + 0.5) * CHUNK, group, pools: pools.mesh, list }
  })

  /** Shows the lamps around the train at chainage `at`. */
  function update(at: number) {
    // The lamps come on through dusk.
    level.value = T.MathUtils.smoothstep(night.uLamps.value, 0.15, 0.75)
    for (const chunk of built) {
      chunk.group.visible = chunk.s > at - 600 && chunk.s < at + 1100
      chunk.pools.visible = level.value > 0
    }
  }

  const at = new T.Vector3(),
    forward = new T.Vector3(),
    to = new T.Vector3(),
    colour = new T.Color()
  /** Hands the glare pass the lenses near the camera. */
  function glare(add: (g: Glare) => void, view: PostView, camera: T.Camera) {
    const on = night.uLamps.value
    if (on < 0.1) return
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    for (const { group, list } of built) {
      if (!group.visible) continue
      for (const lamp of list) {
        const k = lamp.main ? 0 : 1
        at.set(
          lamp.x + lamp.dx * REACH[k] - view.origin.x,
          GROUND + lift + HEIGHT[k] - 0.2,
          lamp.z + lamp.dz * REACH[k] - view.origin.z,
        )
        const distance = to.subVectors(at, camera.position).length()
        if (distance > 240 || to.dot(forward) < 0) continue
        const through = Math.exp(-((view.fogDensity * distance) ** 2) * 0.6)
        add({
          at,
          colour: colour.copy(lamp.main ? WARM : SODIUM),
          power: on * 0.5 * through * (1 - T.MathUtils.smoothstep(distance, 160, 240)),
          size: T.MathUtils.clamp(1.1 / distance, 0.012, 0.055),
          streak: 0.08,
          star: 0.18,
        })
      }
    }
  }

  function dispose() {
    root.removeFromParent()
    root.traverse((o) => {
      if (!(o as T.Mesh).isMesh) return
      ;(o as T.InstancedMesh).dispose?.()
      ;(o as T.Mesh).geometry.dispose()
      ;((o as T.Mesh).material as T.Material).dispose()
    })
  }

  return { update, glare, lamps, dispose }
}
