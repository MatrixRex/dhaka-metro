// Pure helpers for the satellite backdrop of the World Map editor: which tiles cover the view,
// at what zoom, and a small LRU. Fetching and drawing live in tools/studio/worldmap/tiles.ts.
import { perLon, toLatLon, tileXY } from './geo.ts'

export const MIN_ZOOM = 15
export const MAX_ZOOM = 19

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
  constructor(
    readonly capacity: number,
    private onEvict?: (value: V, key: K) => void,
  ) {}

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
