// What the bake will generate, drawn before it does: the lots of building zones (dashed outlines)
// and the trees scattered over areas that have trees per hectare (dots). Both are computed away from
// the pointer's work (after a short wait, or one area per timer tick), cached per feature object, and
// thrown away when the buildings or roads change. They never run while something is being dragged.
import { makeSite } from '../../../src/worldmap/site.ts'
import { scatterTrees } from '../../../src/worldmap/scatter.ts'
import { zoneLots } from '../../../src/worldmap/zones.ts'
import type { Lot } from '../../../src/worldmap/zones.ts'
import type { Area } from '../../../src/worldmap/types.ts'
import { key } from '../../../src/worldmap/spatial.ts'
import type { OutlineSettings } from './layers'
import { PALETTE } from './palette'
import type { MapStore } from './store'
import type { MapLayer, WorldMapView } from './view'

const WAIT = 200
/** Below this zoom (px/m) scattered trees are not drawn. */
const MIN_SCALE = 0.3
const CELL = 128

type ZoneEntry = { zone: object; lots: Lot[]; path: Path2D }
type TreeEntry = { area: object; rev: number; count: number; cells: Map<string, { x0: number; z0: number; path: Path2D }> }

export function createPreviews(view: WorldMapView, store: MapStore, settings: OutlineSettings) {
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const fn of listeners) fn()
  }

  // --- Zone lots ---

  let zones = new Map<string, ZoneEntry>()
  /** The zone objects the lots were computed from, in order, and the site revision. */
  let zoneSig: object[] = []
  let zoneRev = -1
  let zoneTimer = 0
  let zonesPending = true

  /** The lots of every zone, in order, each zone seeing the lots of those before it as buildings, as the bake does. */
  function lotsOf(): Map<string, ZoneEntry> {
    const out = new Map<string, ZoneEntry>()
    // Building the site takes ~0.1 s, so not without a zone that needs it.
    if (!store.state.zones.features.length) return out
    const site = makeSite(store.state)
    for (const zone of store.state.zones.features) {
      let lots: Lot[] = []
      try {
        lots = zoneLots(zone, site)
      } catch {
        // A broken zone has no preview; the checks report it.
      }
      const path = new Path2D()
      for (const lot of lots) {
        const r = lot.rings[0]
        for (let i = 0; i < r.length; i += 2) (i ? path.lineTo(r[i], r[i + 1]) : path.moveTo(r[i], r[i + 1]))
        path.closePath()
      }
      out.set(zone.id, { zone, lots, path })
    }
    return out
  }

  function zonesStale(): boolean {
    const list = store.state.zones.features
    return zoneRev !== store.siteRev || list.length !== zoneSig.length || list.some((z, i) => z !== zoneSig[i])
  }

  function computeZones() {
    zoneTimer = 0
    if (!zonesStale()) {
      zonesPending = false
      return
    }
    zones = lotsOf()
    zoneSig = [...store.state.zones.features]
    zoneRev = store.siteRev
    zonesPending = false
    view.redraw()
    notify()
  }

  function scheduleZones() {
    zonesPending = true
    window.clearTimeout(zoneTimer)
    zoneTimer = window.setTimeout(computeZones, WAIT)
  }

  // --- Scattered trees ---

  const trees = new Map<string, TreeEntry>()
  const queue: string[] = []
  let treeTimer = 0

  const hasTrees = (a: Area) => (a.trees ?? 0) > 0 && a.rings?.[0]?.length >= 6
  const valid = (e: TreeEntry | undefined, a: object) => !!e && e.area === a && e.rev === store.siteRev

  function request(id: string) {
    if (queue.includes(id)) return
    queue.push(id)
    if (!treeTimer) treeTimer = window.setTimeout(step, 0)
  }

  function step() {
    treeTimer = 0
    const id = queue.shift()
    if (id !== undefined) {
      const area = store.get('areas', id) as Area | undefined
      if (!area || !hasTrees(area)) trees.delete(id)
      else if (!valid(trees.get(id), area)) {
        let flat: number[] = []
        try {
          flat = scatterTrees(area, store.siteCache())
        } catch {
          // No preview for a broken area.
        }
        const cells = new Map<string, { x0: number; z0: number; path: Path2D }>()
        for (let i = 0; i < flat.length; i += 2) {
          const cx = Math.floor(flat[i] / CELL),
            cz = Math.floor(flat[i + 1] / CELL)
          const k = `${cx},${cz}`
          let cell = cells.get(k)
          if (!cell) cells.set(k, (cell = { x0: cx * CELL, z0: cz * CELL, path: new Path2D() }))
          cell.path.rect(flat[i] - 0.8, flat[i + 1] - 0.8, 1.6, 1.6)
        }
        trees.set(id, { area, rev: store.siteRev, count: flat.length / 2, cells })
        view.redraw()
        notify()
      }
    }
    if (queue.length) treeTimer = window.setTimeout(step, 0)
  }

  const unsubscribe = store.subscribe((change) => {
    if (change.reset || change.touched.some((t) => t.layer === 'zones') || zonesStale()) scheduleZones()
  })
  scheduleZones()

  const zoneLayer: MapLayer = {
    id: 'zoneLots',
    draw(g) {
      if (!settings.zoneLots) return
      const { ctx } = g
      ctx.strokeStyle = PALETTE.zoneLot.stroke
      ctx.fillStyle = PALETTE.zoneLot.fill
      ctx.lineWidth = g.px
      ctx.setLineDash([4 * g.px, 3 * g.px])
      for (const [id, e] of zones) {
        if (store.hidden.has(key('zones', id))) continue
        const box = store.boxFor('zones', e.zone)
        if (!box || box.x1 < g.lo.x || box.x0 > g.hi.x || box.z1 < g.lo.z || box.z0 > g.hi.z) continue
        ctx.fill(e.path)
        ctx.stroke(e.path)
      }
      ctx.setLineDash([])
    },
  }

  const treeLayer: MapLayer = {
    id: 'scatter',
    draw(g) {
      if (!settings.scatter || g.cam.scale < MIN_SCALE) return
      const { ctx } = g
      ctx.fillStyle = PALETTE.scatteredTree
      for (const a of store.state.areas.features) {
        if (!hasTrees(a) || store.hidden.has(key('areas', a.id))) continue
        const box = store.boxFor('areas', a)
        if (!box || box.x1 < g.lo.x || box.x0 > g.hi.x || box.z1 < g.lo.z || box.z0 > g.hi.z) continue
        const e = trees.get(a.id)
        if (!valid(e, a)) {
          request(a.id)
          continue
        }
        for (const cell of e!.cells.values()) if (cell.x0 + CELL >= g.lo.x && cell.x0 <= g.hi.x && cell.z0 + CELL >= g.lo.z && cell.z0 <= g.hi.z) ctx.fill(cell.path)
      }
    },
  }

  return {
    layers: [zoneLayer, treeLayer] as MapLayer[],
    onChange(fn: () => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /** The cached lots of a zone, or null while they are being worked out. */
    zoneLots(id: string): Lot[] | null {
      const e = zones.get(id)
      if (zonesPending || !e || e.zone !== store.get('zones', id)) return null
      return e.lots
    },
    /** The lots of every zone computed now (not from the cache), for converting one to buildings. */
    lotsNow(id: string): Lot[] {
      return lotsOf().get(id)?.lots ?? []
    },
    /** How many trees the area scatters, or null while that is being worked out. */
    treeCount(id: string): number | null {
      const a = store.get('areas', id) as Area | undefined
      if (!a || !hasTrees(a)) return 0
      const e = trees.get(id)
      if (valid(e, a)) return e!.count
      request(id)
      return null
    },
    dispose() {
      unsubscribe()
      window.clearTimeout(zoneTimer)
      window.clearTimeout(treeTimer)
      queue.length = 0
    },
  }
}

export type Previews = ReturnType<typeof createPreviews>
