// Painted headlamp beams and tail lamp glows on the road for the traffic; no real lights.
import * as T from 'three'
import { BEAM, TAIL, createPatches } from './groundlight'
import { night } from './nightlight'
import { SPECS } from './vehiclegen/specs.ts'
import type { FleetItem } from './vehiclegen/index.ts'
import { GROUND } from './placement.ts'

const WHITE = [0.12, 0.105, 0.078],
  RED = [0.13, 0.005, 0.0025],
  BRAKE_RED = [0.28, 0.012, 0.004]
/** Beyond this from the camera a patch is too small to matter. */
const FAR = 330

export function createBeams(parent: T.Object3D, capacity: number) {
  const level = { value: 0 }
  const beams = createPatches(BEAM, capacity, level),
    tails = createPatches(TAIL, capacity, level)
  const group = new T.Group()
  group.userData.ownShadows = group.userData.noSpot = true
  group.userData.layer = 'traffic'
  for (const { mesh, tint } of [beams, tails]) {
    mesh.frustumCulled = false
    mesh.count = 0
    tint.setUsage(T.DynamicDrawUsage)
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    group.add(mesh)
  }
  parent.add(group)

  function update(items: FleetItem[]) {
    level.value = T.MathUtils.smoothstep(night.uLamps.value, 0.15, 0.85)
    group.visible = level.value > 0
    if (!group.visible) return
    let n = 0
    for (const v of items) {
      // Pedal vehicles carry no lamps worth a beam.
      if (!v.lights || v.type.startsWith('cycle') || (v.distance ?? 0) > FAR) continue
      const { W, L } = SPECS[v.type].dims,
        bike = v.type === 'motorcycle'
      const fx = Math.sin(v.heading),
        fz = Math.cos(v.heading)
      const y = GROUND + 0.06
      beams.lay(
        n,
        v.x + fx * (L / 2 - 0.2),
        y,
        v.z + fz * (L / 2 - 0.2),
        v.heading,
        bike ? 2.2 : W * 2,
        bike ? 8 : 11.5,
      )
      const back = L / 2 + 1.7
      tails.lay(n, v.x - fx * back, y, v.z - fz * back, v.heading, bike ? 1.4 : W * 1.3, 2.4)
      beams.tint.array.set(WHITE, n * 3)
      tails.tint.array.set((v.braking ?? 0) > 0.5 ? BRAKE_RED : RED, n * 3)
      n++
    }
    for (const { mesh, tint } of [beams, tails]) {
      mesh.count = n
      for (const attribute of [mesh.instanceMatrix, tint]) {
        attribute.clearUpdateRanges()
        if (!n) continue
        attribute.addUpdateRange(0, n * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
  }

  return { update }
}
