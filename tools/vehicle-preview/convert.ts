// Offline only. Keep the Blender rig and repeated embedded PNGs out of the
// traffic renderer. Each wheel joint becomes a rigid joint ID for Fleet.
import { MeshStandardMaterial, SkinnedMesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { JOINT, PEDAL, REGION } from '../../src/vehiclegen/types.ts'

export interface ConvertOptions {
  /** Joint name in the GLB to its ID. */
  joints: Record<string, keyof typeof JOINT>
  units: number
  /** Expected size of the embedded atlas. */
  atlas: [number, number]
  /** Joints of a rider. His triangles must come last, and each level records where they start. */
  rider?: string[]
  /** Joints whose faces take a colour of the rider's. */
  regions?: Record<string, keyof typeof REGION>
  /** Which part each joint of the kind `pedal` is. */
  pedals?: Record<string, keyof typeof PEDAL>
}

function encode(data: Int16Array | Uint16Array) {
  return btoa(String.fromCharCode(...new Uint8Array(data.buffer)))
}

export async function convert(urls: string[], { joints, units, atlas, rider, regions = {}, pedals = {} }: ConvertOptions) {
  const loader = new GLTFLoader()
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = atlas
  const levels = []
  let steerX: number | undefined
  for (const url of urls) {
    const { scene } = await loader.loadAsync(url)
    const meshes: SkinnedMesh[] = []
    scene.traverse((o) => {
      if (o instanceof SkinnedMesh) meshes.push(o)
    })
    const [mesh] = meshes
    if (meshes.length !== 1 || !(mesh.material instanceof MeshStandardMaterial) || !mesh.material.map)
      throw new Error('Expected one skinned primitive with an atlas')
    const map = mesh.material.map
    const image = map.image as ImageBitmap | HTMLImageElement
    if (image.width !== atlas[0] || image.height !== atlas[1] || map.flipY)
      throw new Error('Unexpected atlas layout')
    if (!levels.length) canvas.getContext('2d')!.drawImage(image, 0, 0)
    const { position, normal, uv, skinIndex, skinWeight } = mesh.geometry.attributes
    const jointIds = mesh.skeleton.bones.map(({ name }) => {
      if (!(name in joints)) throw new Error('Unknown joint ' + name)
      return JOINT[joints[name]]
    })
    const regionIds = mesh.skeleton.bones.map(({ name }) =>
      name in regions ? REGION[regions[name]] : name in pedals ? PEDAL[pedals[name]] : 0,
    )
    const packed = new Int16Array(position.count * 9)
    for (let i = 0; i < position.count; i++) {
      if (skinWeight.getX(i) !== 1) throw new Error('Vertices must have rigid weights')
      for (let j = 0; j < 3; j++) {
        const p = Math.round(position.getComponent(i, j) * units)
        if (Math.abs(p) > 32767) throw new Error('Vertex out of Int16 range: lower `units`')
        packed[i * 9 + j] = p
        packed[i * 9 + 3 + j] = Math.round(normal.getComponent(i, j) * 32767)
      }
      packed[i * 9 + 6] = Math.round(uv.getX(i) * 32767)
      packed[i * 9 + 7] = Math.round(uv.getY(i) * 32767)
      packed[i * 9 + 8] = jointIds[skinIndex.getX(i)] + 8 * regionIds[skinIndex.getX(i)]
    }
    // Front wheels steer about their own joint.
    const left = mesh.skeleton.bones[jointIds.indexOf(JOINT.frontLeft)]
    if (left && !levels.length) steerX = Math.round(left.getWorldPosition(new Vector3()).x * 10000) / 10000
    const indices = mesh.geometry.index
    if (!indices || position.count > 65535) throw new Error('Unexpected index layout')
    let start: number | undefined
    if (rider) {
      const his = (k: number) => rider.includes(mesh.skeleton.bones[skinIndex.getX(indices.getX(k))].name)
      start = 0
      while (start < indices.count && !his(start)) start++
      for (let k = start; k < indices.count; k++) if (!his(k)) throw new Error('The rider must come last')
    }
    levels.push({
      vertices: encode(packed),
      indices: encode(new Uint16Array(indices.array)),
      ...(start === undefined ? {} : { rider: start }),
    })
  }
  return { mesh: { units, ...(steerX === undefined ? {} : { steerX }), levels }, atlas: canvas.toDataURL('image/webp', 0.95) }
}
