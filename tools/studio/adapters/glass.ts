// Studio Workbench adapter for the architectural glass shader (src/glass/material.ts).
import * as T from 'three'
import { buildConfigFolder } from '../../../src/editor/panel'
import { createGlassMaterial } from '../../../src/glass/material'
import type { CameraPreset, StudioAdapter } from './types'

const PRESETS: CameraPreset[] = [
  { label: 'Hero', eye: [20, 12, 90], target: [0, 16, 0] },
  { label: 'Tower Close', eye: [-4, 16, 30], target: [-18, 18, 0] },
  { label: 'Drum & Pool', eye: [18, 10, 56], target: [-4, 8, 30] },
  { label: 'Overview', eye: [55, 42, 85], target: [0, 12, 6] },
]

function makeWhiteVertexColors(geo: T.BufferGeometry, tint = 0xffffff): T.BufferGeometry {
  const count = geo.attributes.position.count
  const colors = new Float32Array(count * 3)
  const c = new T.Color(tint)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new T.BufferAttribute(colors, 3))
  return geo
}

export const adapter: StudioAdapter = {
  id: 'glass',
  label: 'Glass',
  group: 'Shaders',
  summary: 'Architectural glass shader & landmarks tint',
  cameraMode: 'orbit',
  mount(stage, panel) {
    stage.setShadowRange(80)

    const stone = new T.MeshStandardMaterial({ color: 0xd8d0bf, roughness: 0.85, metalness: 0 })

    function addBlock(
      material: T.Material,
      w: number,
      h: number,
      d: number,
      x: number,
      z: number,
      yaw = 0,
      vertexTint?: number,
    ) {
      const geo = new T.BoxGeometry(w, h, d)
      if (vertexTint !== undefined) makeWhiteVertexColors(geo, vertexTint)
      const mesh = new T.Mesh(geo, material)
      mesh.position.set(x, h / 2, z)
      mesh.rotation.y = yaw
      mesh.castShadow = true
      mesh.receiveShadow = true
      stage.adapterRoot.add(mesh)

      const cap = new T.Mesh(new T.BoxGeometry(w + 0.6, 0.7, d + 0.6), stone)
      cap.position.set(x, h + 0.35, z)
      cap.rotation.y = yaw
      cap.castShadow = true
      cap.receiveShadow = true
      stage.adapterRoot.add(cap)
    }

    // 1. Hero office tower — pure params.json defaults so every slider drives it live.
    addBlock(createGlassMaterial({ interior: {} }), 24, 36, 18, -18, 0, 0.35)
    // 2. Mirror-coated tall tower — initial variety while still responding live to params.json.
    addBlock(
      createGlassMaterial({ color: 0x8a6f4c, reflectivity: 0.35, tint: 0.8, pane: [1.2, 3.6], dirt: 0.2 }),
      18,
      48,
      16,
      16,
      -10,
      -0.45,
    )
    // 3. Low wide block with deeper rooms and heavier weathering.
    addBlock(
      createGlassMaterial({ color: 0x2f576b, pane: [3, 4], dirt: 0.8, interior: { room: [6, 4], depth: 7 } }),
      26,
      14,
      12,
      14,
      18,
      -0.15,
    )
    // 4. Vertex-colored landmark slab demonstrating ratio-based landmark tinting.
    addBlock(createGlassMaterial({ vertexColors: true, interior: {} }), 14, 28, 10, -36, -18, 0.25, 0xc7dce3)

    // Cylindrical glass drum — pure params.json defaults.
    const drum = new T.Mesh(new T.CylinderGeometry(9, 9, 16, 36), createGlassMaterial({ interior: {} }))
    drum.position.set(-10, 8, 26)
    drum.castShadow = true
    drum.receiveShadow = true
    stage.adapterRoot.add(drum)

    // Shallow unbroken glass pool box.
    const pool = new T.Mesh(
      new T.BoxGeometry(12, 0.3, 7),
      createGlassMaterial({ color: 0x3d7f96, pane: null, waviness: 0.6 }),
    )
    pool.position.set(3, 0.15, 36)
    pool.receiveShadow = true
    stage.adapterRoot.add(pool)

    const configFolder = buildConfigFolder(panel, 'glass', { expanded: true })
    stage.applyPreset(PRESETS[0])

    return {
      presets: PRESETS,
      stats: () => '4 blocks · drum · pool',
      dispose() {
        configFolder.dispose()
      },
    }
  },
}
