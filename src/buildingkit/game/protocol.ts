import type { Mapped } from '../../buildingspec.ts'
import type { ShopMeta } from '../../shopgen/assets'
import type { SignRect } from '../../shopgen/kit/assemble'
import type { TargetMeta } from '../../shopgen/kit/ctx'
import type { ShopSurfaces } from '../../shopgen/shared'
import type { Packed } from '../../modelpack.ts'
import type { Trade } from '../types'
import type { PackedKit } from './pack'

/** What the worker needs to know of one atlas. */
export interface AtlasInfo {
  atlas: string
  trade: Trade
  art: ShopMeta
  meta: TargetMeta
  /** where the pool's boards are in this atlas's sign picture */
  rects: SignRect[]
}

type Chunk = { features: Mapped[]; ox: number; oz: number; hint: number; roads: Float32Array[] }
export type KitRequest =
  | { kind: 'init'; atlases: AtlasInfo[]; surfaces: ShopSurfaces['layers'] }
  | (Chunk & ({ kind: 'far' } | { kind: 'mid' } | { kind: 'close'; cell: number } | { kind: 'near'; cell: number }))

/** Start and end in an index buffer. */
export type Span = [number, number]
export interface KitReply {
  inner?: Packed | null
  outer?: Packed | null
  /** by atlas */
  layers?: Record<string, PackedKit>
  /** of the middle level: each cell's stretch of each atlas's index */
  cells?: Record<number, Record<string, Span>>
  /** of a close cell: how far into each atlas's index the buildings beside the line run; near to, LOD0 replaces them */
  split?: Record<string, number>
  /** the cells with buildings close to the line */
  front?: number[]
  ms: number
}
