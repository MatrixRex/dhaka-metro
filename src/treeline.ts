// The distant treeline in the game: cards baked from the trees, placed once for the whole line and
// drawn in stretches, so that only those near the train cost anything.
import * as T from 'three'
import type { Corridor } from './corridor'
import { GROUND } from './city'
import { line6 } from './route'
import type { TreeModels } from './kits'
import { planTreeline, type Clump } from './treelineplan.ts'
import { treelineMaterial, treelineMesh } from './treegen/treeline'

/** Chainage covered by one draw. */
const STRETCH = 500

export function createTreeline(scene: T.Object3D, corridor: Corridor, models: TreeModels) {
  const { atlas, uniforms } = models.treeline
  const group = new T.Group()
  group.name = 'Treeline'
  group.userData.ownShadows = true
  group.userData.noSpot = true
  // ?treeline=0 leaves it out, to compare.
  if (new URLSearchParams(location.search).get('treeline') !== '0') scene.add(group)

  const material = treelineMaterial(atlas, uniforms)
  const clumps = atlas.cells.flatMap((c, i) => (c.emergent ? [] : [i])),
    tall = atlas.cells.flatMap((c, i) => (c.emergent ? [i] : []))
  const stretches = new Map<number, Clump[]>()
  for (const c of planTreeline(corridor)) {
    const k = Math.floor(c.s / STRETCH)
    if (!stretches.has(k)) stretches.set(k, [])
    stretches.get(k)!.push(c)
  }
  const meshes = [...stretches].map(([k, list]) => {
    const mesh = treelineMesh(
      atlas,
      material,
      list.map((c) => {
        const pool = c.tall ? tall : clumps
        return { ...c, cell: pool[Math.floor(c.pick * pool.length)] }
      }),
    )
    mesh.position.y = GROUND
    group.add(mesh)
    return { mesh, at: (k + 0.5) * STRETCH }
  })

  return {
    update(p: number, view: number) {
      // Past either end of the line the outermost stretches stay.
      const at = Math.min(line6.length, Math.max(0, p))
      for (const s of meshes) s.mesh.visible = Math.abs(s.at - at) < view + STRETCH
    },
  }
}
