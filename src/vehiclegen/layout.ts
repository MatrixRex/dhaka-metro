// Atlas layout: one 1024x1024 sheet per vehicle preset. Every cell has a physical domain
// (metres) and a pixel rect; geometry UV projection and the atlas painter both use the
// same CellMap, so paint and mesh can never drift apart.
import type { VehicleSpec } from './types.ts'

export const ATLAS_SIZE = 1024
export const PAD = 3

export type CellKind = 'sideL' | 'sideR' | 'top' | 'front' | 'rear' | 'disc' | 'flat'

export interface Cell {
  name: string
  x: number
  y: number
  w: number
  h: number
  kind: CellKind
  /** physical u domain (z for side/top, x for front/rear) */
  u0: number
  u1: number
  /** physical v domain (y for side/front/rear, z for top) */
  v0: number
  v1: number
  flipU: boolean
  flipV: boolean
}

export interface AtlasLayout {
  size: number
  cells: Record<string, Cell>
  order: string[]
  spec: VehicleSpec
}

export const FLAT_CELLS = [
  'flatBody',
  'flatStripe',
  'flatTrim',
  'flatDark',
  'flatLight',
  'flatWhite',
  'flatChrome',
  'flatFabric',
] as const
export type FlatName = (typeof FLAT_CELLS)[number]

export function buildLayout(spec: VehicleSpec): AtlasLayout {
  const cells: Record<string, Cell> = {}
  function cell(name: string, x: number, y: number, w: number, h: number, kind: CellKind = 'flat', u = 1, v = 1) {
    cells[name] = {
      name,
      x,
      y,
      w,
      h,
      kind,
      u0: kind === 'flat' || kind === 'disc' ? 0 : -u,
      u1: u,
      v0: 0,
      v1: v,
      flipU: false,
      flipV: kind !== 'flat' && kind !== 'disc',
    }
  }
  const { L, W, H } = spec.dims
  for (const side of ['sideL', 'sideR'] as const) cell(side, 8, 8, 1008, 312, side, L / 2, H)
  cell('front', 8, 328, 280, 264, 'front', W / 2, H)
  cell('rear', 296, 328, 280, 264, 'rear', W / 2, H)
  cell('top', 584, 328, 72, 264, 'top', W / 2, L)
  cells.top.v0 = -L / 2
  cells.top.v1 = L / 2
  cell('wheel', 664, 328, 352, 352, 'disc')
  cell('wood', 8, 600, 316, 188)
  cell('art', 332, 600, 316, 188)
  cell('fabric', 8, 796, 316, 216)
  cell('head', 332, 796, 208, 96)
  cell('tail', 332, 900, 208, 112)
  cell('grille', 548, 796, 464, 96)
  cell('pair', 548, 900, 208, 112)
  cell('round', 764, 900, 112, 112)
  FLAT_CELLS.forEach((name, i) => cell(name, 664 + (i % 4) * 86, 688 + Math.floor(i / 4) * 50, 80, 44))
  return { size: ATLAS_SIZE, cells, order: Object.keys(cells), spec }
}

/** physical (u,v) -> pixel coordinates inside the atlas (canvas space) */
export function cellPx(c: Cell, u: number, v: number): [number, number] {
  let fu = (u - c.u0) / (c.u1 - c.u0)
  let fv = (v - c.v0) / (c.v1 - c.v0)
  if (c.flipU) fu = 1 - fu
  if (c.flipV) fv = 1 - fv
  return [c.x + fu * c.w, c.y + fv * c.h]
}

/** physical (u,v) -> atlas texture uv (v grows downward with canvas; textures uploaded flipY=false) */
export function cellUV(layout: AtlasLayout, name: string, u: number, v: number): [number, number] {
  const c = layout.cells[name]
  const [px, py] = cellPx(c, u, v)
  // clamp into the cell interior so bilinear filtering never bleeds neighbours
  const cx = Math.min(c.x + c.w - 0.75, Math.max(c.x + 0.75, px))
  const cy = Math.min(c.y + c.h - 0.75, Math.max(c.y + 0.75, py))
  return [cx / layout.size, cy / layout.size]
}

/** uv rect of a cell (u0,v0,u1,v1) in atlas uv space */
export function cellRectUV(layout: AtlasLayout, name: string): [number, number, number, number] {
  const c = layout.cells[name]
  const s = layout.size
  return [c.x / s, c.y / s, (c.x + c.w) / s, (c.y + c.h) / s]
}
