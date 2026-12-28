// Finding features under a point: a hash of bounding boxes in 64 m cells, and the picking rule of
// the World Map editor on top of it. Pure, so it is tested here.
import { netOf, roadPath, type BendNet } from './bend.ts'
import { cornerLine, roundRing } from './corner.ts'
import { reshaped } from './houses.ts'
import { area, inside } from './layout.ts'
import type { Layers, LayerName, Ring } from './types.ts'

export type Box = { x0: number; z0: number; x1: number; z1: number }
/** A feature of a layer. */
/** arm: a mouth point, the end of a road ("r12:a") at the crossing of the road node `id`. */
export type Target = { layer: LayerName; id: string; arm?: string }
/**
 * What a click found. handle is a vertex of the selected feature's ring, or with mid the middle of
 * the edge that starts at that vertex.
 */
export type Hit = Target & { handle?: { ring: number; vertex: number; mid?: boolean } }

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

/** The rings of a feature that has them: the rings of a building or area, the ring of a zone. */
export function ringsOf(layer: LayerName, f: any): Ring[] {
  if (layer === 'zones' || layer === 'islands') return f?.ring ? [f.ring] : []
  return layer === 'buildings' || layer === 'areas' ? (f?.rings ?? []) : []
}

/** The feature with these rings (a copy). A building keeps its look. */
export function withRings<T>(layer: LayerName, f: T, rings: Ring[]): T {
  if (layer === 'buildings') return reshaped(f as any, rings)
  return layer === 'zones' || layer === 'islands' ? { ...f, ring: rings[0] } : { ...f, rings }
}

/** Layers whose features are one open line. */
const isLine = (layer: LayerName) => layer === 'walls' || layer === 'metroTracks'

/** The editable point lists of a feature: its rings (closed), or the line of a wall (open). */
export function shapesOf(layer: LayerName, f: any): { rings: Ring[]; closed: boolean } {
  if (isLine(layer)) return { rings: f?.line ? [f.line] : [], closed: false }
  return { rings: ringsOf(layer, f), closed: true }
}

/** The feature with these point lists (a copy). */
export function withShapes<T>(layer: LayerName, f: T, rings: Ring[]): T {
  return isLine(layer) ? { ...f, line: rings[0] } : withRings(layer, f, rings)
}

/** Layers whose features are edited point by point. */
export const SHAPE_LAYERS: LayerName[] = ['buildings', 'areas', 'zones', 'islands', 'walls', 'metroTracks']

/** Layers that can be picked, drawn from the state. */
const PICKABLE: LayerName[] = ['buildings', 'areas', 'trees', 'roadNodes', 'roads', 'streets', 'zones', 'footbridges', 'corners', 'islands', 'walls', 'metroTracks', 'metroLinks']

/** The two ends of a footbridge's span: from the far side of its left footpath to the far side of its right. */
export function footbridgeSpan(f: { x: number; z: number; dir: number; left: number; right: number; median: number; footLeft: number; footRight: number }): [[number, number], [number, number]] {
  const dx = Math.cos(f.dir),
    dz = Math.sin(f.dir)
  const a = -(f.median / 2 + f.left + f.footLeft),
    b = f.median / 2 + f.right + f.footRight
  return [
    [f.x + dx * a, f.z + dz * a],
    [f.x + dx * b, f.z + dz * b],
  ]
}

/** The landing of each arm of a junction footbridge in the world: its middle, and the arm's angle in the world. */
export function junctionLandings(f: { x: number; z: number; dir: number; arms: { angle: number; length: number }[] }): { x: number; z: number; angle: number }[] {
  return (f.arms ?? []).map((a) => {
    const angle = a.angle + f.dir
    return { x: f.x + Math.cos(angle) * a.length, z: f.z + Math.sin(angle) * a.length, angle }
  })
}

/** Half the width of a corner landing of a junction footbridge, metres. */
export const LANDING_HALF = 2

/** The bounding box of a feature, or null when it has no position (a road whose node is missing). */
export function boxOf(layer: LayerName, f: any, nodes?: Map<string, { x: number; z: number }>, net?: BendNet): Box | null {
  switch (layer) {
    case 'buildings':
    case 'areas':
      return f.rings?.length ? ringBox(f.rings) : null
    case 'trees':
    case 'roadNodes':
    case 'landmarks':
      return { x0: f.x, z0: f.z, x1: f.x, z1: f.z }
    case 'zones':
    case 'islands':
      return f.ring?.length ? ringBox([f.ring]) : null
    case 'corners':
      return [f.ax, f.az, f.adir, f.bx, f.bz, f.bdir, f.r].every(Number.isFinite) ? ringBox([cornerLine(f)]) : null
    case 'footbridges': {
      if (f.kind === 'junction') {
        const pts = junctionLandings(f)
        const pad = LANDING_HALF + (f.width ?? 0) / 2
        let x0 = f.x,
          x1 = f.x,
          z0 = f.z,
          z1 = f.z
        for (const p of pts) {
          x0 = Math.min(x0, p.x)
          x1 = Math.max(x1, p.x)
          z0 = Math.min(z0, p.z)
          z1 = Math.max(z1, p.z)
        }
        return { x0: x0 - pad, z0: z0 - pad, x1: x1 + pad, z1: z1 + pad }
      }
      const [a, b] = footbridgeSpan(f)
      const w = (f.width ?? 0) / 2
      return { x0: Math.min(a[0], b[0]) - w, z0: Math.min(a[1], b[1]) - w, x1: Math.max(a[0], b[0]) + w, z1: Math.max(a[1], b[1]) + w }
    }
    case 'streets':
      return f.line?.length ? ringBox([f.line]) : null
    case 'walls': {
      if (!f.line?.length) return null
      const b = ringBox([f.line])
      const pad = (f.t ?? 0) / 2
      return { x0: b.x0 - pad, z0: b.z0 - pad, x1: b.x1 + pad, z1: b.z1 + pad }
    }
    case 'metroTracks': {
      // The curve stays within its control points; the bed is wider than the line.
      if (!f.line?.length) return null
      const b = ringBox([f.line])
      return { x0: b.x0 - 4, z0: b.z0 - 4, x1: b.x1 + 4, z1: b.z1 + 4 }
    }
    case 'metroLinks': {
      // A link has no line of its own: its toe, and as far either way as it runs and reaches across.
      const pad = (f.length ?? 60) + 40
      return { x0: f.x - pad, z0: f.z - pad, x1: f.x + pad, z1: f.z + pad }
    }
    case 'roads': {
      const a = nodes?.get(f.a),
        b = nodes?.get(f.b)
      if (!a || !b) return null
      return ringBox([(net && roadPath(net, f)) || [a.x, a.z, b.x, b.z]])
    }
    default:
      return null
  }
}

/** Adds everything pickable to the hash. */
export function fillHash(hash: SpatialHash, state: Layers): SpatialHash {
  const nodes = new Map(state.roadNodes.features.map((n) => [n.id, n]))
  const net = netOf(state.roadNodes.features, state.roads.features)
  for (const layer of PICKABLE)
    for (const f of state[layer].features as any[]) {
      const box = boxOf(layer, f, nodes, net)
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
  /** Looks a feature up; without it the layer is searched. */
  get?: (layer: LayerName, id: string) => any
  /** How the roads join, for their lines; without it it is read from the state. */
  net?: BendNet
  /** The laid curve of a metro track; without it its control line is picked. */
  trackLine?: (id: string) => ArrayLike<number> | null | undefined
  /** The laid routes of a link; without it it is picked at its toe. */
  linkLines?: (id: string) => ArrayLike<number>[] | null | undefined
}

/**
 * What a click at (x, z) means. In priority: a vertex handle, then an edge middle, of the selected feature; the
 * smallest building containing the point; a tree; a footbridge; a wall, unless a corner or road is nearer; a corner's line; a traffic island; the smallest area containing the point; a road
 * node; then roads and streets by their centre line. tol is in metres.
 */
export function pick(state: Layers, hash: SpatialHash, x: number, z: number, tol: number, opts: PickOptions = {}): Hit | null {
  const shown = (layer: LayerName) => !opts.visible || opts.visible(layer)
  const sel = opts.selected
  const feature = (layer: LayerName, id: string) => (opts.get ? opts.get(layer, id) : (state[layer].features as any[]).find((f) => f.id === id))
  if (sel && SHAPE_LAYERS.includes(sel.layer)) {
    const f = feature(sel.layer, sel.id)
    if (f) {
      const { rings, closed } = shapesOf(sel.layer, f)
      let best: Hit | null = null
      let bestD = tol
      rings.forEach((ring: Ring, r: number) => {
        for (let i = 0; i < ring.length; i += 2) {
          const d = Math.hypot(ring[i] - x, ring[i + 1] - z)
          if (d <= bestD) {
            bestD = d
            best = { layer: sel.layer, id: sel.id, handle: { ring: r, vertex: i / 2 } }
          }
        }
      })
      if (best) return best
      // Edge middles come after the vertices, so a corner always wins over the edge next to it.
      rings.forEach((ring: Ring, r: number) => {
        const n = ring.length / 2
        for (let i = 0; i < (closed ? n : n - 1); i++) {
          const j = (i + 1) % n
          const d = Math.hypot((ring[2 * i] + ring[2 * j]) / 2 - x, (ring[2 * i + 1] + ring[2 * j + 1]) / 2 - z)
          if (d <= bestD) {
            bestD = d
            best = { layer: sel.layer, id: sel.id, handle: { ring: r, vertex: i, mid: true } }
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
  const smallest = (layer: 'buildings' | 'areas' | 'zones' | 'islands'): Hit | null => {
    let best: Hit | null = null
    let bestArea = Infinity
    for (const id of byLayer.get(layer) ?? []) {
      const f = feature(layer, id)
      // An island is what is drawn: its ring with the points rounded.
      const rings = !f ? [] : layer === 'islands' ? [roundRing(f.ring, f.r)] : ringsOf(layer, f)
      if (!rings.length || !containing(rings, x, z, tol)) continue
      const a = Math.abs(area(rings[0]))
      if (a < bestArea) {
        bestArea = a
        best = { layer, id }
      }
    }
    return best
  }
  /** How far the lines and points that were found are, metres. */
  const away = new Map<Hit, number>()
  const found = (hit: Hit | null, d: number) => (hit && away.set(hit, d), hit)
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
    return found(best, bestD)
  }
  const nearestBridge = (): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get('footbridges') ?? []) {
      const f = feature('footbridges', id)
      if (!f) continue
      let d: number
      if (f.kind === 'junction') {
        d = Infinity
        for (const p of junctionLandings(f)) d = Math.min(d, lineDistance(x, z, [f.x, f.z, p.x, p.z], false) - f.width / 2)
      } else {
        const [a, b] = footbridgeSpan(f)
        d = lineDistance(x, z, [a[0], a[1], b[0], b[1]], false) - f.width / 2
      }
      if (d <= bestD) {
        bestD = d
        best = { layer: 'footbridges', id }
      }
    }
    return best
  }
  const nearestCorner = (): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get('corners') ?? []) {
      const f = feature('corners', id)
      const d = f ? lineDistance(x, z, cornerLine(f), false) : Infinity
      if (d <= bestD) {
        bestD = d
        best = { layer: 'corners', id }
      }
    }
    return found(best, bestD)
  }
  const nearestWall = (): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get('walls') ?? []) {
      const f = feature('walls', id)
      if (!f?.line || f.line.length < 4) continue
      const d = Math.max(0, lineDistance(x, z, f.line, false) - (f.t ?? 0) / 2)
      if (d <= bestD) {
        bestD = d
        best = { layer: 'walls', id }
      }
    }
    return found(best, bestD)
  }
  const nearestTrack = (): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get('metroTracks') ?? []) {
      const line = opts.trackLine?.(id) ?? feature('metroTracks', id)?.line
      if (!line || line.length < 4) continue
      // Half the gauge: a click on either rail is on the track.
      const d = Math.max(0, lineDistance(x, z, line, false) - 0.8)
      if (d <= bestD) {
        bestD = d
        best = { layer: 'metroTracks', id }
      }
    }
    return found(best, bestD)
  }
  const nearestLink = (): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get('metroLinks') ?? []) {
      const f = feature('metroLinks', id)
      if (!f) continue
      const lines = opts.linkLines?.(id)
      let d = lines?.length ? Infinity : Math.hypot(f.x - x, f.z - z)
      for (const line of lines ?? []) d = Math.min(d, Math.max(0, lineDistance(x, z, line, false) - 0.8))
      if (d <= bestD) {
        bestD = d
        best = { layer: 'metroLinks', id }
      }
    }
    return found(best, bestD)
  }
  let bends = opts.net
  const nearestLine = (layer: 'roads' | 'streets'): Hit | null => {
    let best: Hit | null = null
    let bestD = tol
    for (const id of byLayer.get(layer) ?? []) {
      const f = feature(layer, id)
      if (!f) continue
      const line = layer === 'streets' ? f.line : roadPath((bends ??= netOf(state.roadNodes.features, state.roads.features)), f)
      if (!line) continue
      const d = lineDistance(x, z, line, false)
      if (d <= bestD) {
        bestD = d
        best = { layer, id }
      }
    }
    return found(best, bestD)
  }
  const first = smallest('buildings') ?? nearestPoint('trees') ?? nearestBridge()
  if (first) return first
  const corner = nearestCorner(),
    node = nearestPoint('roadNodes'),
    road = nearestLine('roads')
  // Walls run along the roads, a few pixels off when the map is small: the nearer of the two is meant.
  const wall = nearestWall()
  if (wall && [corner, node, road].every((h) => !h || away.get(wall)! < away.get(h)!)) return wall
  // A link lies on two tracks: where it runs, it is meant rather than the track under it.
  const link = nearestLink()
  if (link && [corner, node, road, wall].every((h) => !h || away.get(link)! < away.get(h)!)) return link
  // A drawn track likewise.
  const track = nearestTrack()
  if (track && [corner, node, road, wall].every((h) => !h || away.get(track)! < away.get(h)!)) return track
  return corner ?? smallest('islands') ?? node ?? road ?? smallest('areas') ?? smallest('zones') ?? nearestLine('streets')
}
