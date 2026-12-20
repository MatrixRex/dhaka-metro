// Reusable instanced LOD pool for repeated props (trees, bollards, lamp posts, benches, etc.).
// Mirrors the proven pattern from src/trees.ts: shared dynamic matrices, per-instance dither fade,
// nearest-first sorting for shadow cascade culling, and quality density capping.
import * as T from 'three'
import { cullCasters } from '../casters.ts'

export interface InstancedLevelPart {
  geometry: T.BufferGeometry
  material: T.Material
  depth?: T.Material
  receiveShadow?: boolean
}

export interface InstancedLevelSlot {
  meshes: T.InstancedMesh[]
  fade: T.InstancedBufferAttribute
  cap: number
  count: number
  distances: number[]
}

/** Creates one instanced LOD slot sharing instance matrices and a per-instance aFade attribute. */
export function createInstancedLevel(
  parent: T.Object3D,
  cap: number,
  parts: InstancedLevelPart[],
  isWarming?: () => boolean,
): InstancedLevelSlot {
  const fade = new T.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(T.DynamicDrawUsage)
  let sharedMatrices: T.InstancedBufferAttribute | undefined
  const distances: number[] = []

  const meshes = parts.map(({ geometry, material, depth, receiveShadow }) => {
    geometry.setAttribute('aFade', fade)
    const mesh = new T.InstancedMesh(geometry, material, cap)
    if (sharedMatrices) mesh.instanceMatrix = sharedMatrices
    else sharedMatrices = mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.count = 0
    mesh.visible = false
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.castShadow = !!depth
    mesh.receiveShadow = !!receiveShadow
    if (depth) {
      mesh.customDepthMaterial = depth
      cullCasters(mesh, distances, isWarming ?? (() => false))
    }
    parent.add(mesh)
    return mesh
  })

  return { meshes, fade, cap, count: 0, distances }
}

export function resetInstancedLevel(slot: InstancedLevelSlot): void {
  slot.count = 0
  slot.distances.length = 0
}

export function pushInstancedItem(
  slot: InstancedLevelSlot,
  matrix: T.Matrix4,
  fadeValue: number,
  distance: number,
  maxAllowed = slot.cap,
): boolean {
  const limit = Math.min(slot.cap, maxAllowed)
  const i = slot.count
  if (i >= limit) return false
  slot.count++
  slot.distances[i] = distance
  slot.meshes[0].setMatrixAt(i, matrix)
  slot.fade.setX(i, fadeValue)
  return true
}

export function flushInstancedLevel(slot: InstancedLevelSlot, warming = false): void {
  const count = warming ? Math.max(1, slot.count) : slot.count
  for (const mesh of slot.meshes) {
    mesh.count = count
    mesh.visible = count > 0
  }
  if (!count) return
  for (const attr of [slot.meshes[0].instanceMatrix, slot.fade]) {
    attr.clearUpdateRanges()
    attr.addUpdateRange(0, count * attr.itemSize)
    attr.needsUpdate = true
  }
}
