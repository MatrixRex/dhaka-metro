// Esri satellite imagery as the bottom layer of the World Map. Tiles come from the Studio dev
// server (/__editor/tiles/esri/z/x/y), which caches them on disk.
import { Lru, tileRange, zoomFor } from '../../../src/worldmap/tiles.ts'
import { tileRectENU } from '../../../src/worldmap/geo.ts'
import { line6 } from '../../../src/route'
import { ATTRIBUTION, type DrawContext, type MapLayer, type WorldMapView } from './view'

const OFFSET_KEY = 'dhaka-studio.worldmap-offset.v1'
const MAX_PARALLEL = 8
const MAX_TILES_DRAWN = 400

/** The dev server only serves imagery within this many metres of the track's bounding box. */
const TILE_MARGIN = 600
let trackBox: { x0: number; z0: number; x1: number; z1: number } | null = null

/** Whether the tile lies outside what the server serves, worked out the same way as the server does. */
export function outsideLine(z: number, x: number, y: number): boolean {
  if (!trackBox) {
    const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
    for (let s = line6.start; s <= line6.length; s += 50) {
      const f = line6.frame(s)
      box.x0 = Math.min(box.x0, f.x)
      box.x1 = Math.max(box.x1, f.x)
      box.z0 = Math.min(box.z0, f.z)
      box.z1 = Math.max(box.z1, f.z)
    }
    trackBox = box
  }
  const t = tileRectENU(z, x, y)
  return t.x1 < trackBox.x0 - TILE_MARGIN || t.x0 > trackBox.x1 + TILE_MARGIN || t.z1 < trackBox.z0 - TILE_MARGIN || t.z0 > trackBox.z1 + TILE_MARGIN
}

export type ImagerySettings = { on: boolean; opacity: number; maxZoom: number }
export type ImageryOffset = { dx: number; dz: number }

type Entry = ImageBitmap | 'loading' | 'missing'

export function createImagery(view: WorldMapView, settings: ImagerySettings) {
  const offset: ImageryOffset = { dx: 0, dz: 0 }
  try {
    const saved = JSON.parse(localStorage.getItem(OFFSET_KEY) ?? 'null')
    if (saved && Number.isFinite(saved.dx) && Number.isFinite(saved.dz)) {
      offset.dx = saved.dx
      offset.dz = saved.dz
    }
  } catch {
    // Start with no offset.
  }

  const cache = new Lru<string, Entry>(400, (v) => {
    if (typeof v !== 'string') v.close()
  })
  const queue: { key: string; z: number; x: number; y: number; d: number }[] = []
  const retry = new Map<string, number>()
  let active = 0
  let disposed = false
  let stats = ''

  function pump() {
    while (active < MAX_PARALLEL && queue.length) {
      const job = queue.shift()!
      active++
      void fetch(`/__editor/tiles/esri/${job.z}/${job.x}/${job.y}`)
        .then(async (r) => {
          if (r.status === 403 || r.status === 404) return 'missing' as const
          if (!r.ok) throw new Error(String(r.status))
          return await createImageBitmap(await r.blob())
        })
        .then(
          (value) => {
            if (disposed) {
              if (typeof value !== 'string') value.close()
              return
            }
            cache.set(job.key, value)
          },
          () => {
            // A failed fetch is tried again a few seconds later.
            cache.delete(job.key)
            retry.set(job.key, performance.now() + 5000)
          },
        )
        .finally(() => {
          active--
          view.redraw()
          pump()
        })
    }
  }

  function want(z: number, x: number, y: number, d: number) {
    if (outsideLine(z, x, y)) return 'missing' as const
    const key = `${z}/${x}/${y}`
    const entry = cache.get(key)
    if (entry) return entry
    if ((retry.get(key) ?? 0) > performance.now()) return undefined
    cache.set(key, 'loading')
    queue.push({ key, z, x, y, d })
    return 'loading' as const
  }

  /** A loaded ancestor of the tile and the part of it that covers the tile. */
  function ancestor(z: number, x: number, y: number) {
    for (let up = 1; up <= 3 && z - up >= 15; up++) {
      const e = cache.get(`${z - up}/${x >> up}/${y >> up}`)
      if (e && typeof e !== 'string') {
        const n = 2 ** up
        const size = e.width / n
        return { bitmap: e, sx: (x % n) * size, sy: (y % n) * size, size }
      }
    }
    return null
  }

  const layer: MapLayer = {
    id: 'imagery',
    draw(g: DrawContext) {
      if (!settings.on) {
        view.setCredit('')
        return
      }
      view.setCredit(ATTRIBUTION)
      const z = zoomFor(g.cam.scale, settings.maxZoom)
      const r = tileRange(z, g.lo.x - offset.dx, g.lo.z - offset.dz, g.hi.x - offset.dx, g.hi.z - offset.dz)
      if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > MAX_TILES_DRAWN) return
      const { ctx } = g
      ctx.globalAlpha = settings.opacity
      ctx.imageSmoothingQuality = 'high'
      const pad = g.px * 0.5
      const cx = (r.x0 + r.x1) / 2,
        cy = (r.y0 + r.y1) / 2
      let pending = 0
      for (let y = r.y0; y <= r.y1; y++) {
        for (let x = r.x0; x <= r.x1; x++) {
          const e = want(z, x, y, Math.hypot(x - cx, y - cy))
          const t = tileRectENU(z, x, y)
          const dx = t.x0 + offset.dx - pad,
            dz = t.z0 + offset.dz - pad
          const w = t.x1 - t.x0 + pad * 2,
            h = t.z1 - t.z0 + pad * 2
          if (e && typeof e !== 'string') ctx.drawImage(e, dx, dz, w, h)
          else if (e === 'loading') {
            pending++
            const a = ancestor(z, x, y)
            if (a) ctx.drawImage(a.bitmap, a.sx, a.sy, a.size, a.size, dx, dz, w, h)
          }
        }
      }
      ctx.globalAlpha = 1
      queue.sort((a, b) => a.d - b.d)
      for (const dropped of queue.splice(64)) cache.delete(dropped.key)
      pump()
      stats = `z${z} · ${cache.size} tiles${pending ? ` · ${pending} loading` : ''}`
    },
  }

  function save() {
    try {
      localStorage.setItem(OFFSET_KEY, JSON.stringify(offset))
    } catch {
      // Not essential.
    }
  }

  const onKey = (e: KeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || !e.key.startsWith('Arrow')) return
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
    e.preventDefault()
    const step = e.shiftKey ? 5 : 0.5
    if (e.key === 'ArrowLeft') offset.dx -= step
    else if (e.key === 'ArrowRight') offset.dx += step
    else if (e.key === 'ArrowUp') offset.dz -= step
    else if (e.key === 'ArrowDown') offset.dz += step
    offset.dx = Math.round(offset.dx * 100) / 100
    offset.dz = Math.round(offset.dz * 100) / 100
    save()
    view.redraw()
    onOffset?.(offset)
  }
  window.addEventListener('keydown', onKey)
  let onOffset: ((o: ImageryOffset) => void) | null = null

  return {
    layer,
    offset,
    stats: () => stats,
    /** Called after a nudge, so the panel can show the new offset. */
    onOffset(fn: (o: ImageryOffset) => void) {
      onOffset = fn
    },
    resetOffset() {
      offset.dx = offset.dz = 0
      save()
      view.redraw()
    },
    dispose() {
      disposed = true
      window.removeEventListener('keydown', onKey)
      queue.length = 0
      cache.clear()
    },
  }
}
