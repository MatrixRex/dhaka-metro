// Pure helpers for the satellite backdrop of the World Map editor: which tiles cover the view,
// at what zoom, and a small LRU. Fetching and drawing live in tools/studio/worldmap/tiles.ts.
import { fromLatLon, perLon, tileRectENU, toLatLon, tileXY } from './geo.ts'

export const MIN_ZOOM = 15
export const MAX_ZOOM = 19

/** Imagery is served within this many metres of the track's bounding box. */
export const TILE_MARGIN = 600
/** Places off the line whose imagery is served too: the metro's depot and the way down into it. */
export const EXTRA_AREAS = [{ name: 'Diabari depot', south: 23.873, west: 90.352, north: 23.884, east: 90.371 }]

export type Box = { x0: number; z0: number; x1: number; z1: number }

/** Whether a tile may be asked for: near the track (its bounding box) or in one of the extra places. */
export function tileServed(z: number, x: number, y: number, track: Box): boolean {
  const t = tileRectENU(z, x, y)
  const touches = (b: Box) => t.x1 >= b.x0 && t.x0 <= b.x1 && t.z1 >= b.z0 && t.z0 <= b.z1
  if (touches({ x0: track.x0 - TILE_MARGIN, z0: track.z0 - TILE_MARGIN, x1: track.x1 + TILE_MARGIN, z1: track.z1 + TILE_MARGIN })) return true
  return EXTRA_AREAS.some((a) => {
    const nw = fromLatLon(a.north, a.west),
      se = fromLatLon(a.south, a.east)
    return touches({ x0: nw.x, z0: nw.z, x1: se.x, z1: se.z })
  })
}

/** The zoom whose tile pixels are closest to screen pixels, between MIN_ZOOM and maxZoom. */
export function zoomFor(scale: number, maxZoom = 18): number {
  // A tile at zoom z is 360 / 2^z degrees of longitude, 256 pixels wide.
  const z = Math.round(Math.log2((360 * perLon * scale) / 256))
  return Math.max(MIN_ZOOM, Math.min(Math.min(MAX_ZOOM, maxZoom), z))
}

export type TileRange = { z: number; x0: number; x1: number; y0: number; y1: number }

/** Every tile (inclusive indices) touching a rectangle of local metres. */
export function tileRange(z: number, x0: number, z0: number, x1: number, z1: number): TileRange {
  const nw = toLatLon(x0, z0)
  const se = toLatLon(x1, z1)
  const a = tileXY(nw.lat, nw.lon, z)
  const b = tileXY(se.lat, se.lon, z)
  const n = 2 ** z - 1
  return {
    z,
    x0: Math.max(0, Math.min(n, Math.floor(a.x))),
    x1: Math.max(0, Math.min(n, Math.floor(b.x))),
    y0: Math.max(0, Math.min(n, Math.floor(a.y))),
    y1: Math.max(0, Math.min(n, Math.floor(b.y))),
  }
}

/** Least-recently-used map; `onEvict` lets the owner release what a value holds. */
export class Lru<K, V> {
  private items = new Map<K, V>()
  readonly capacity: number
  private onEvict?: (value: V, key: K) => void

  constructor(capacity: number, onEvict?: (value: V, key: K) => void) {
    this.capacity = capacity
    this.onEvict = onEvict
  }

  get(key: K): V | undefined {
    const value = this.items.get(key)
    if (value === undefined) return undefined
    this.items.delete(key)
    this.items.set(key, value)
    return value
  }

  has(key: K) {
    return this.items.has(key)
  }

  set(key: K, value: V) {
    const old = this.items.get(key)
    if (old !== undefined && old !== value) this.onEvict?.(old, key)
    this.items.delete(key)
    this.items.set(key, value)
    while (this.items.size > this.capacity) {
      const [k, v] = this.items.entries().next().value as [K, V]
      this.items.delete(k)
      this.onEvict?.(v, k)
    }
  }

  delete(key: K) {
    const old = this.items.get(key)
    if (old === undefined) return
    this.items.delete(key)
    this.onEvict?.(old, key)
  }

  clear() {
    for (const [k, v] of this.items) this.onEvict?.(v, k)
    this.items.clear()
  }

  get size() {
    return this.items.size
  }
}
