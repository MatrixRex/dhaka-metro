// Wall generator: plastered boundary walls with posts, swept along a line, with posters and paint
// drawn by the wall shader. See plan.ts (layout), build.ts (geometry), overlays.ts (overlay layout),
// material.ts and overlay-atlas.ts (browser only).
import * as T from 'three'
import defaults from './params.json' with { type: 'json' }
import { buildWallDetailed, type BuiltWall } from './build.ts'
import type { WallSpec, WallgenParams } from './types.ts'

export * from './types.ts'
export { planWall, type WallPlan, type PostPlan, type PanelPlan, type SpanPlan, type PiecePlan } from './plan.ts'
export { layoutOverlays, OVERLAY_CELLS, KIND_CODE, ATLAS_W, ATLAS_H, type OverlayItem, type OverlayCell } from './overlays.ts'
export { buildWall, buildWallDetailed, type BuiltWall } from './build.ts'

export const WALLGEN_DEFAULTS = defaults as WallgenParams

export type WallGroupPiece = { levels: [T.Mesh, T.Mesh, T.Mesh]; bounds: T.Box3; tris: [number, number, number] }

/**
 * A wall as meshes: one group, each piece three meshes Wall_<id>_LOD0..2 placed at the piece's
 * origin (only LOD0 visible; a LodController switches them). baseY lifts the whole wall.
 */
export function makeWallGroup(
  spec: WallSpec,
  material: T.Material,
  p: WallgenParams = WALLGEN_DEFAULTS,
  opts: { baseY?: number; bury?: number } = {},
): { group: T.Group; pieces: WallGroupPiece[]; built: BuiltWall } {
  const baseY = opts.baseY ?? 0
  const built = buildWallDetailed(spec, p, { bury: opts.bury })
  const group = new T.Group()
  group.name = 'Wall_' + spec.id
  const pieces = built.pieces.map((piece, k) => {
    const levels = piece.lods.map((g, l) => {
      const mesh = new T.Mesh(g, material)
      mesh.name = `Wall_${spec.id}${built.pieces.length > 1 ? '_' + k : ''}_LOD${l}`
      mesh.position.set(piece.origin[0], baseY, piece.origin[1])
      mesh.castShadow = l < 2
      mesh.receiveShadow = true
      mesh.visible = l === 0
      group.add(mesh)
      return mesh
    }) as [T.Mesh, T.Mesh, T.Mesh]
    const bounds = piece.bounds.clone()
    bounds.min.y += baseY
    bounds.max.y += baseY
    return { levels, bounds, tris: piece.tris }
  })
  return { group, pieces, built }
}
