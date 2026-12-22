// Offline only. Keep the Blender rig and repeated embedded PNGs out of the
// traffic renderer. Each wheel joint becomes a rigid axle ID for Fleet.
import { MeshStandardMaterial, SkinnedMesh } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

function encode(data: Int16Array | Uint16Array) {
  return btoa(String.fromCharCode(...new Uint8Array(data.buffer)))
}

export async function convert(urls: string[]) {
  const loader = new GLTFLoader()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const levels = []
  for (const url of urls) {
    const { scene } = await loader.loadAsync(url)
    const meshes: SkinnedMesh[] = []
    scene.traverse((o) => {
      if (o instanceof SkinnedMesh) meshes.push(o)
    })
    const [mesh] = meshes
    if (meshes.length !== 1 || !(mesh.material instanceof MeshStandardMaterial) || !mesh.material.map)
      throw new Error('Expected one skinned CNG primitive with an atlas')
    const map = mesh.material.map
    const image = map.image as ImageBitmap | HTMLImageElement
    if (image.width !== 1024 || image.height !== 1024 || map.flipY)
      throw new Error('Unexpected CNG atlas layout')
    if (!levels.length) canvas.getContext('2d')!.drawImage(image, 0, 0)
    const { position, normal, uv, skinIndex, skinWeight } = mesh.geometry.attributes
    const axleIds = mesh.skeleton.bones.map(({ name }) => {
      if (name === 'CNG') return 0
      if (name === 'Wheel_F') return 1
      if (name === 'Wheel_L' || name === 'Wheel_R') return 2
      throw new Error('Unknown CNG joint ' + name)
    })
    const packed = new Int16Array(position.count * 9)
    for (let i = 0; i < position.count; i++) {
      if (skinWeight.getX(i) !== 1) throw new Error('CNG vertices must have rigid weights')
      for (let j = 0; j < 3; j++) {
        packed[i * 9 + j] = Math.round(position.getComponent(i, j) * 10000)
        packed[i * 9 + 3 + j] = Math.round(normal.getComponent(i, j) * 32767)
      }
      packed[i * 9 + 6] = Math.round(uv.getX(i) * 32767)
      packed[i * 9 + 7] = Math.round(uv.getY(i) * 32767)
      packed[i * 9 + 8] = axleIds[skinIndex.getX(i)]
    }
    const indices = mesh.geometry.index
    if (!indices || position.count > 65535) throw new Error('Unexpected CNG index layout')
    levels.push({ vertices: encode(packed), indices: encode(new Uint16Array(indices.array)) })
  }
  return { levels, atlas: canvas.toDataURL('image/webp', .95) }
}
