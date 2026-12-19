// Studio Workbench adapter for the rivers, lakes, banks & sun glint water shader (src/water/material.ts).
import * as T from 'three'
import { buildConfigFolder } from '../../../src/editor/panel'
import { createWaterMaterial } from '../../../src/water/material'
import { buildShore } from '../../../src/water/shore'
import type { CameraPreset, StudioAdapter } from './types'

const PRESETS: CameraPreset[] = [
  { label: 'Hero Bank', eye: [0, 14, 280], target: [0, 0, 0] },
  { label: 'Under Viaduct', eye: [-25, 9, 80], target: [14, 6, 0] },
  { label: 'Aerial Lake', eye: [220, 180, 380], target: [0, 0, 0] },
  { label: 'Shoreline Close', eye: [95, 5, 195], target: [60, 0, 150] },
]

export const adapter: StudioAdapter = {
  id: 'water',
  label: 'Water',
  group: 'Shaders',
  summary: 'Rivers, lakes, banks & sun glint shader',
  cameraMode: 'orbit',
  hideGround: true,
  mount(stage, panel) {
    stage.setShadowRange(180)

    const sheet = (geometry: T.BufferGeometry, material: T.Material, order: number) => {
      const mesh = new T.Mesh(geometry, material)
      mesh.renderOrder = order
      mesh.receiveShadow = true
      stage.adapterRoot.add(mesh)
      return mesh
    }

    sheet(
      new T.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2),
      new T.MeshLambertMaterial({ color: 0x8a887a, depthWrite: false }),
      1,
    )

    // Uneven procedural lake, 500 x 700 m.
    const shore = new T.Shape()
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2
      const r = 1 + 0.12 * Math.sin(a * 5) + 0.07 * Math.sin(a * 11 + 1)
      if (i) shore.lineTo(Math.cos(a) * 250 * r, Math.sin(a) * 350 * r)
      else shore.moveTo(Math.cos(a) * 250 * r, Math.sin(a) * 350 * r)
    }
    const ring = new Float32Array(shore.getPoints().flatMap((p) => [p.x, -p.y]))
    const banks = buildShore([[ring]])!
    const water = createWaterMaterial({ shore: banks })

    sheet(
      banks.bank(7),
      new T.MeshLambertMaterial({
        vertexColors: true,
        depthWrite: false,
        blending: T.CustomBlending,
        blendSrc: T.SrcAlphaFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        blendSrcAlpha: T.ZeroFactor,
        blendDstAlpha: T.OneFactor,
      }),
      3.5,
    )
    sheet(new T.ShapeGeometry(shore).rotateX(-Math.PI / 2), water, 3)

    // 5 viaduct piers and deck spanning the water for scale and shadows.
    const concrete = new T.MeshLambertMaterial({ color: 0xaaa69c })
    const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, material: T.Material) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material)
      mesh.position.set(x, y, z)
      mesh.renderOrder = 4
      mesh.castShadow = true
      mesh.receiveShadow = true
      stage.adapterRoot.add(mesh)
    }
    for (let z = -60; z <= 60; z += 30) addBox(2, 12, 2, 14, 6, z, concrete)
    addBox(9, 1.5, 150, 14, 12.5, 0, concrete)

    // 300 seeded surrounding building blocks grouped into 5 instanced meshes.
    const paints = [0xb9a48c, 0x9c8f86, 0xc4bcae, 0xa56f55, 0x8d9aa0].map(
      (color) => new T.MeshLambertMaterial({ color }),
    )
    const buckets: { x: number; y: number; z: number; w: number; h: number; d: number }[][] = paints.map(() => [])
    let seed = 7
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let i = 0; i < 300; i++) {
      const a = random() * Math.PI * 2
      const r = 1.22 + random() * 0.6
      const h = 6 + random() ** 2 * 26
      buckets[i % 5].push({
        w: 10 + random() * 14,
        h,
        d: 10 + random() * 14,
        x: Math.cos(a) * 250 * r,
        y: h / 2,
        z: Math.sin(a) * 350 * r,
      })
    }
    const unitBox = new T.BoxGeometry(1, 1, 1)
    const mat4 = new T.Matrix4()
    buckets.forEach((items, i) => {
      const inst = new T.InstancedMesh(unitBox, paints[i], items.length)
      items.forEach((b, k) => {
        inst.setMatrixAt(k, mat4.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z))
      })
      inst.instanceMatrix.needsUpdate = true
      inst.renderOrder = 4
      inst.castShadow = true
      inst.receiveShadow = true
      stage.adapterRoot.add(inst)
    })

    const configFolder = buildConfigFolder(panel, 'water', { expanded: true })
    stage.applyPreset(PRESETS[0])

    return {
      presets: PRESETS,
      stats: () => '500×700 m lake · 5 piers · 300 blocks',
      dispose() {
        configFolder.dispose()
        banks.texture.dispose()
      },
    }
  },
}
