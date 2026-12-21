// Finding features under a point: a hash of bounding boxes in 64 m cells, and the picking rule of
// the World Map editor on top of it. Pure, so it is tested here.
import { area, inside } from './layout.ts'
import type { Layers, LayerName, Ring } from './types.ts'

export type Box = { x0: number; z0: number; x1: number; z1: number }
/** A feature of a layer. */
export type Target = { layer: LayerName; id: string }
/** What a click found. handle is a vertex of the selected feature's ring. */
export type Hit = Target & { handle?: { ring: number; vertex: number } }

export const key = (layer: LayerName, id: string) => `${layer}:${id}`

export class SpatialHash {
  readonly cell: number
  private cells = new Map<number, Set<string>>()
  private boxes = new Map<string, Box>()

  constructor(cell = 64) {
    this.cell = cell
  }

  get size() {
    return this.boxes.size
  }

  private each(box: Box, fn: (k: number) => void) {
    const c = this.cell
    const x0 = Math.floor(box.x0 / c),
      x1 = Math.floor(box.x1 / c),
      z0 = Math.floor(box.z0 / c),
      z1 = Math.floor(box.z1 / c)
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) fn(i * 100003 + j)
  }

  /** Adds or moves the item. */
  insert(k: string, box: Box) {
    if (this.boxes.has(k)) this.remove(k)
    this.boxes.set(k, box)
    this.each(box, (cell) => {
      let set = this.cells.get(cell)
      if (!set) this.cells.set(cell, (set = new Set()))
      set.add(k)
    })
  }

  remove(k: string) {
    const box = this.boxes.get(k)
    if (!box) return
    this.boxes.delete(k)
    this.each(box, (cell) => {
      const set = this.cells.get(cell)
      if (set?.delete(k) && !set.size) this.cells.delete(cell)
    })
  }

  clear() {
    this.cells.clear()
    this.boxes.clear()
  }

  has(k: string) {
    return this.boxes.has(k)
  }

  /** Items whose box touches the rectangle. */
  query(x0: number, z0: number, x1 = x0, z1 = z0): string[] {
    const found = new Set<string>()
    this.each({ x0, z0, x1, z1 }, (cell) => {
      for (const k of this.cells.get(cell) ?? []) {
        const b = this.boxes.get(k)!
        if (b.x1 >= x0 && b.x0 <= x1 && b.z1 >= z0 && b.z0 <= z1) found.add(k)
      }
    })
    return [...found]
  }
}

const ringBox = (rings: Ring[]): Box => {
  const b = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  for (const ring of rings)
    for (let i = 0; i < ring.length; i += 2) {
      b.x0 = Math.min(b.x0, ring[i])
      b.x1 = Math.max(b.x1, ring[i])
      b.z0 = Math.min(b.z0, ring[i + 1])
      b.z1 = Math.max(b.z1, ring[i + 1])
    }
  return b
}

/** The points of a road from its first node to its last. */
export function roadLine(
  state: Layers,
  road: { a: string; b: string; pts: Ring },
  nodes?: Map<string, { x: number; z: number }>,
): Ring | null {
  const a = nodes ? nodes.get(road.a) : state.roadNodes.features.find((n) => n.id === road.a)
  const b = nodes ? nodes.get(road.b) : state.roadNodes.features.find((n) => n.id === road.b)
  return a && b ? [a.x, a.z, ...road.pts, b.x, b.z] : null
}

/** Layers that can be picked, drawn from the state. */
const PICKABLE: LayerName[] = ['buildings', 'areas', 'trees', 'roadNodes', 'roads', 'streets']

/** The bounding box of a feature, or null when it has no position (a road whose node is missing). */
export function boxOf(layer: LayerName, f: any, nodes?: Map<string, { x: number; z: number }>): Box | null {
  switch (layer) {
    case 'buildings':
    case 'areas':
      return f.rings?.length ? ringBox(f.rings) : null
    case 'trees':
    case 'roadNodes':
    case 'landmarks':
      return { x0: f.x, z0: f.z, x1: f.x, z1: f.z }
    case 'streets':
      return f.line?.length ? ringBox([f.line]) : null
    case 'roads': {
      const a = nodes?.get(f.a),
        b = nodes?.get(f.b)
      return a && b ? ringBox([[a.x, a.z, ...f.pts, b.x, b.z]]) : null
    }
    default:
      return null
  }
}

/** Adds everything pickable to the hash. */
export function fillHash(hash: SpatialHash, state: Layers): SpatialHash {
  const nodes = new Map(state.roadNodes.features.map((n) => [n.id, n]))
  for (const layer of PICKABLE)
    for (const f of state[layer].features as any[]) {
      const box = boxOf(layer, f, nodes)
      if (box) hash.insert(key(layer, f.id), box)
    }
  return hash
}

/** A hash of everything pickable. */
export function buildHash(state: Layers): SpatialHash {
  return fillHash(new SpatialHash(), state)
}

function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax,
    dz = bz - az
  const len2 = dx * dx + dz * dz
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

/** Distance from a point to a polyline (closed: also the last-to-first segment). */
export function lineDistance(x: number, z: number, line: ArrayLike<number>, closed: boolean): number {
  const n = line.length / 2
  let best = Infinity
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n
    best = Math.min(best, segmentDistance(x, z, line[2 * i], line[2 * i + 1], line[2 * j], line[2 * j + 1]))
  }
  return best
}

function containing(rings: Ring[], x: number, z: number, tol: number): boolean {
  if (!rings.length) return false
  const outer = rings[0]
  if (inside(x, z, outer)) return !rings.slice(1).some((hole) => inside(x, z, hole))
  return lineDistance(x, z, outer, true) <= tol
}

export type PickOptions = {
  /** The selected feature, whose vertex handles come first. */
  selected?: Target | null
  /** Layers that are shown; the others are not picked. All when left out. */
  visible?: (layer: LayerName) => boolean
}

/**
 * What a click at (x, z) means. In priority: a vertex handle of the selected feature; the
 * smallest building containing the point; a tree; the smallest area containing the point; a road
 * node; then roads and streets by their centre line. tol is in metres.
 */
export function pick(state: Layers, hash: SpatialHash, x: number, z: number, tol: number, opts: PickOptions = {}): Hit | null {
  const shown = (layer: LayerName) => !opts.visible || opts.visible(layer)
  const sel = opts.selected
  if (sel && (sel.layer === 'buildings' || sel.layer === 'areas')) {
    const f = (state[sel.layer].features as any[]).find((g) => g.id === sel.id)
    if (f) {
      let best: Hit | null = null
      let bestD = tol
      f.rings.forEach((ring: Ring, r: number) => {
        for (let i = 0; i < ring.length; i += 2) {
          const d = Math.hypot(ring[i] - x, ring[i + 1] - z)
          if (d <= bestD) {
            bestD = d
            best = { layer: sel.layer, id: sel.id, handle: { ring: r, vertex: i / 2 } }
          }
        }
      })
      if (best) return best
    }
  }

  const around = hash.query(x - tol, z - tol, x + tol, z + tol)
  const byLayer = new Map<LayerName, string[]>()
  for (const k of around) {
    const colon = k.indexOf(':')
    const layer = k.slice(0, colon) as LayerName
    if (!shown(layer)) continue
    let ids = byLayer.get(layer)
    if (!ids) byLayer.set(layer, (ids = []))
    ids.push(k.slice(colon + 1))
  }
  const feature = (layer: LayerName, id: string) => (state[layer].features as any[]).find((f) => f.id === id)
  const smallest = (layer: 'buildings' | 'areas'): Hit | null => {
    let best: Hit | null = null
    let bestArea = Infinity
    for (const id of byLayer.get(layer) ?? []) {
      const f = feature(layer, id)
      if (!f || !containing(f.rings, x, z, tol)) continue
      const a = Math.abs(area(f.rings[0]))
      if (a < bestArea) {
        bestArea = a
        best = { layer, id }
      }
    }
    return best
  }
  const nearestPoint = (layer: 'trees' | 'roadNodes'): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get(layer) ?? []) {
      const f = feature(layer, id)
      const d = f ? Math.hypot(f.x - x, f.z - z) : Infinity
      if (d <= bestD) {
        bestD = d
        best = { layer, id }
      }
    }
    return best
  }
  const nearestLine = (layer: 'roads' | 'streets'): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get(layer) ?? []) {
      const f = feature(layer, id)
      if (!f) continue
      const line = layer === 'streets' ? f.line : roadLine(state, f)
      if (!line) continue
      const d = lineDistance(x, z, line, false)
      if (d <= bestD) {
        bestD = d
        best = { layer, id }
      }
    }
    return best
  }
  return smallest('buildings') ?? nearestPoint('trees') ?? smallest('areas') ?? nearestPoint('roadNodes') ?? nearestLine('roads') ?? nearestLine('streets')
}
