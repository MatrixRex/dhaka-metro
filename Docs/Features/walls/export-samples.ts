// Export the Studio Walls page's sample walls (default panel values) to a GLB for Blender:
// Walls_LOD0 at the origin and Walls_LOD1 the same set 80 m further along +z. Vertex colours and
// UVs in metres only; the wall shader's own attributes and the overlays are not in the file.
// Usage: node --experimental-strip-types Docs/Features/walls/export-samples.ts
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { buildWallDetailed } from '../../../src/wallgen/build.ts'
import params from '../../../src/wallgen/params.json' with { type: 'json' }
import type { WallSpec, WallgenParams } from '../../../src/wallgen/types.ts'
import { planJoints } from '../../../src/worldmap/walls.ts'
import { sampleLines } from '../../../tools/studio/adapters/wall-samples.ts'

// GLTFExporter turns its binary Blob into bytes with a FileReader, which Node lacks.
class NodeFileReader {
  result: ArrayBuffer | null = null
  onloadend: (() => void) | null = null
  readAsArrayBuffer(blob: Blob) {
    blob.arrayBuffer().then((b) => {
      this.result = b
      this.onloadend?.()
    })
  }
  readAsDataURL(blob: Blob) {
    blob.arrayBuffer().then((b) => {
      this.result = ('data:application/octet-stream;base64,' + Buffer.from(b).toString('base64')) as unknown as ArrayBuffer
      this.onloadend?.()
    })
  }
}
;(globalThis as Record<string, unknown>).FileReader ??= NodeFileReader

const P = params as unknown as WallgenParams
const state = { type: 'plastered-concrete' as const, h: 2.4, t: 0.25, seed: 7, overlays: 0.55 }
const lines = sampleLines(state.t)
const joints = planJoints(lines.map((l) => ({ id: l.id, h: l.h ?? state.h, t: state.t, line: l.line })))
const specs: WallSpec[] = lines.map((l, i) => ({
  id: l.id,
  type: state.type,
  h: l.h ?? state.h,
  t: state.t,
  seed: state.seed * 31 + i,
  overlays: state.overlays,
  line: l.line,
  gates: l.gates ?? [],
  ends: joints.get(l.id)!,
}))

const material = new T.MeshStandardMaterial({ name: 'wall_vertex_colour', vertexColors: true, roughness: 0.95, metalness: 0 })
const scene = new T.Scene()
const tris = [0, 0]
for (const lod of [0, 1] as const) {
  const group = new T.Group()
  group.name = `Walls_LOD${lod}`
  group.position.z = lod * 80
  for (const spec of specs) {
    const built = buildWallDetailed(spec, P)
    built.pieces.forEach((piece, k) => {
      const src = piece.lods[lod]
      const g = new T.BufferGeometry()
      for (const name of ['position', 'normal', 'uv', 'color']) g.setAttribute(name, src.getAttribute(name))
      if (src.index) g.setIndex(src.index)
      const mesh = new T.Mesh(g, material)
      mesh.name = `Wall_${spec.id}${built.pieces.length > 1 ? '_' + k : ''}_LOD${lod}`
      mesh.position.set(piece.origin[0], 0, piece.origin[1])
      group.add(mesh)
      tris[lod] += piece.tris[lod]
    })
  }
  scene.add(group)
}
scene.updateMatrixWorld(true)

const out = resolve('Docs/Features/walls/walls-samples.glb')
const glb = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer
writeFileSync(out, Buffer.from(glb))
console.log(`wrote ${out}: ${specs.length} walls, LOD0 ${tris[0]} tris, LOD1 ${tris[1]} tris, ${(glb.byteLength / 1024).toFixed(0)} KB`)
