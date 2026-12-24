// Export the Studio Walls page's sample walls (default panel values) to a GLB for Blender:
// Walls_LOD0 at the origin and Walls_LOD1 the same set 80 m further along +z; the brick-with-railing
// variant as Brick_Walls_LOD0/LOD1, 110 m along +x, and the chain-link fence as Fence_Walls_LOD0/LOD1
// 220 m along +x (its mesh panels as <wall>_Mesh children, a plain see-through grey). Vertex colours and
// UVs in metres only; the wall shader's own attributes and the overlays are not in the file.
// Usage: node --experimental-strip-types Docs/Features/walls/export-samples.ts
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { buildWallDetailed } from '../../../src/wallgen/build.ts'
import params from '../../../src/wallgen/params.json' with { type: 'json' }
import { WALL_TYPE_DEFS, type WallSpec, type WallgenParams } from '../../../src/wallgen/types.ts'
import type { WallType } from '../../../src/worldmap/types.ts'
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
const state = { seed: 7, overlays: 0.55 }
/** The sample walls in one type, at the height and thickness the type comes with. */
function specsOf(type: WallType): WallSpec[] {
  const { h, t } = WALL_TYPE_DEFS[type].defaults ?? { h: 2.4, t: 0.25 }
  const lines = sampleLines(t)
  const joints = planJoints(lines.map((l) => ({ id: l.id, h: l.h ?? h, t, line: l.line })))
  return lines.map((l, i) => ({
    id: l.id,
    type,
    h: l.h ?? h,
    t,
    seed: state.seed * 31 + i,
    overlays: state.overlays,
    line: l.line,
    gates: l.gates ?? [],
    ends: joints.get(l.id)!,
  }))
}

const material = new T.MeshStandardMaterial({ name: 'wall_vertex_colour', vertexColors: true, roughness: 0.95, metalness: 0 })
// The fence mesh as a plain see-through grey (the wire itself is drawn by the game's shader).
const meshMaterial = new T.MeshStandardMaterial({ name: 'fence_mesh', color: 0xa2a6a7, roughness: 0.6, transparent: true, opacity: 0.35 })
// The railing's bars are a card drawn by the game's shader; here a see-through white stand-in.
const railMaterial = new T.MeshStandardMaterial({ name: 'railing_card', color: 0xe8e8e2, roughness: 0.6, transparent: true, opacity: 0.3 })
const scene = new T.Scene()
const tris = [0, 0]
const variants: [WallType, string, number][] = [
  ['plastered-concrete', '', 0],
  ['brick-railing', 'Brick_', 110],
  ['chainlink-fence', 'Fence_', 220],
]
const specs = specsOf('plastered-concrete')
for (const [type, prefix, x] of variants) {
  for (const lod of [0, 1] as const) {
    const group = new T.Group()
    group.name = `${prefix}Walls_LOD${lod}`
    group.position.set(x, 0, lod * 80)
    for (const spec of specsOf(type)) {
      const built = buildWallDetailed(spec, P)
      built.pieces.forEach((piece, k) => {
        const src = piece.lods[lod]
        const g = new T.BufferGeometry()
        for (const name of ['position', 'normal', 'uv', 'color']) g.setAttribute(name, src.getAttribute(name))
        if (src.index) g.setIndex(src.index)
        const mesh = new T.Mesh(g, material)
        mesh.name = `${prefix}Wall_${spec.id}${built.pieces.length > 1 ? '_' + k : ''}_LOD${lod}`
        mesh.position.set(piece.origin[0], 0, piece.origin[1])
        const panels = piece.mesh?.[lod]
        if (panels) {
          const child = new T.Mesh(panels, piece.meshStyle?.startsWith('railings.') ? railMaterial : meshMaterial)
          child.name = mesh.name + '_Mesh'
          mesh.add(child)
        }
        group.add(mesh)
        tris[lod] += piece.tris[lod]
      })
    }
    scene.add(group)
  }
}
scene.updateMatrixWorld(true)

const out = resolve('Docs/Features/walls/walls-samples.glb')
const glb = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer
writeFileSync(out, Buffer.from(glb))
console.log(`wrote ${out}: ${specs.length} walls x ${variants.length} types, LOD0 ${tris[0]} tris, LOD1 ${tris[1]} tris, ${(glb.byteLength / 1024).toFixed(0)} KB`)
