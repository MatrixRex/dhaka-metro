import * as T from 'three'
import { createTrain } from '../src/train'
import { createCab } from '../src/cab'
import { createSaloon } from '../src/saloon'
import { Sim } from '../src/sim'
import { loadSurfaces } from '../src/materials'
import { interiorOffsets } from '../src/probes'

export async function bake() {
  const size = 192
  const atlas = document.createElement('canvas')
  atlas.width = size * 6
  atlas.height = size * interiorOffsets.length
  const ctx = atlas.getContext('2d')
  const renderer = new T.WebGLRenderer({ antialias: true })
  renderer.setSize(size * 2, size * 2)
  const scene = new T.Scene()
  scene.background = new T.Color(0x3a4851)
  const sun = new T.DirectionalLight(0xffe6c8, 2.48)
  sun.position.set(-46, 53, -50)
  const { steel } = await loadSurfaces()
  const glass = new T.MeshBasicMaterial({ visible: false })
  const train = createTrain(steel, glass, createSaloon())
  const cab = createCab()
  cab.update(new Sim())
  train.cars[0].add(cab.group)
  scene.add(train.group, sun, new T.HemisphereLight(0xe0efff, 0xb8b2a9, 1.95))

  // Canvas rows are top-down. Use the file cubemap convention (+X points
  // left in Three's world) so both backends can upload the faces unchanged.
  const cube = new T.CubeCamera(0.24, 18, new T.WebGLCubeRenderTarget(size))
  cube.coordinateSystem = T.WebGPUCoordinateSystem
  cube.updateCoordinateSystem()
  for (const [row, z] of interiorOffsets.entries()) {
    cube.position.set(0, 2.54, z)
    cube.updateMatrixWorld(true)
    for (const [side, camera] of cube.children.entries()) {
      renderer.render(scene, camera)
      ctx.drawImage(renderer.domElement, side * size, row * size, size, size)
    }
  }
  return atlas.toDataURL('image/webp', 0.94)
}
