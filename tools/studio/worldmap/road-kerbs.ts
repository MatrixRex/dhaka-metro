// The kerbs of the selected road as something to take hold of, on the map and in the 3D view: where the
// handles are, what is under the pointer, and what a drag makes of it. The rules are in
// src/worldmap/kerbedit.ts; the select tool holds the drag (select-tool.ts).
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { addKerbPoint, kerbPoints, moveKerb, type Built, type KerbPoint } from '../../../src/worldmap/kerbedit.ts'
import { chain, lineOf, project } from '../../../src/worldmap/roadedit.ts'
import { sidesAt, type Sides } from '../../../src/worldmap/roadwidth.ts'
import type { Road } from '../../../src/worldmap/types.ts'
import type { RoadIndex } from './footbridge-geom'
import { beside, builtOf, wayAt, type Way } from './road-built'
import type { MapStore } from './store'
import type { Point } from './view'

export type Side = 'left' | 'right'
export const SIDES: readonly Side[] = ['left', 'right']
/** A handle: which width point, and the kerb of which side. */
export type KerbHandle = { index: number; side: Side }
/** The selected road with its width points and kerbs as shown. */
export type Kerbs = {
  road: Road
  line: number[]
  at: number[]
  built: Built
  points: KerbPoint[]
  /** Metres to the kerbs anywhere along it. */
  sides(s: number): Sides
  way(s: number): Way
  /** The kerbs as lines, x, z pairs, from crossing to crossing, and how far along the road each of their points is. */
  kerbs: Record<Side, number[]>
  along: number[]
}
/** A drag of a kerb: the road and its width points as they were. */
export type KerbHeld = {
  road: Road
  points: KerbPoint[]
  handle: KerbHandle
  /** From the pointer to the handle when it was taken hold of. */
  off: Point
  /** Pixels to a metre there. */
  scale: number
  /** What the drag has made so far. */
  now: { roads: Road[]; points: KerbPoint[] } | null
  /** Taken by its dot on the middle line: it only moves along the road. */
  slide?: boolean
}

/** Within this many pixels a kerb takes the distance of the one before or after it, or of the other side. */
const SNAP_PX = 6
/** A handle stays where it is along the road until it is pulled this far, pixels and metres. */
const STAY_PX = 10
const STAY = 2

/** Which way a side of the road lies, as a word. */
export function sideName(w: Way, side: Side): string {
  const p = beside(w, side, 1),
    dx = p.x - w.x,
    dz = p.z - w.z
  return Math.abs(dz) >= Math.abs(dx) ? (dz < 0 ? 'north' : 'south') : dx > 0 ? 'east' : 'west'
}

export function createRoadKerbs(env: { store: MapStore; roads: RoadIndex; network(): RoadNetwork }) {
  const { store } = env
  const measured = new Map<string, { road: Road; line: string; net: RoadNetwork; built: Built }>()
  const builtFor = (road: Road): Built => {
    const net = env.network(),
      line = String(lineOf(store.net, road)),
      known = measured.get(road.id)
    // Its width points on trial do not change how it was built.
    if (known && known.net === net && known.line === line && (known.road === road || store.trialRoads.size)) return known.built
    if (measured.size > 50) measured.clear()
    const built = builtOf(store.net, env.roads, road)
    measured.set(road.id, { road, line, net, built })
    return built
  }

  let last: { road: Road; points: KerbPoint[] | undefined; built: Built; line: string; kerbs: Kerbs } | null = null
  /** The kerbs of a road, with widths on trial if it has any; `held`: while one of them is dragged; `plain`: as the data has it. */
  function of(id: string, held?: KerbHeld, plain = false): Kerbs | null {
    const own = store.net.road(id)
    if (!own || own.spans.some((s) => s.type === 'footway')) return null
    const road = held?.now?.roads[0] ?? (plain ? undefined : store.trialRoads.get(id)) ?? own,
      line = lineOf(store.net, road)
    if (!line) return null
    const built = builtFor(own),
      points = held ? (held.now?.points ?? held.points) : undefined,
      text = String(line)
    if (last && last.road === road && last.points === points && last.built === built && last.line === text) return last.kerbs
    const at = chain(line)
    const shown = points ?? kerbPoints(store.net, road, built)
    const sides = (s: number) => sidesAt(road, at, s) ?? built.sides(s)
    const way = (s: number) => wayAt(line, at, s)
    const n = Math.max(1, Math.ceil((built.s1 - built.s0) / 3))
    const along = [...Array.from({ length: n + 1 }, (_, i) => built.s0 + ((built.s1 - built.s0) * i) / n), ...at.filter((s) => s > built.s0 && s < built.s1)].sort((a, b) => a - b)
    const trace = (side: Side) => along.flatMap((s) => Object.values(beside(way(s), side, sides(s)[side])))
    const kerbs: Kerbs = { road, line: Array.from(line), at, built, points: shown, sides, way, kerbs: { left: trace('left'), right: trace('right') }, along }
    last = { road, points, built, line: text, kerbs }
    return kerbs
  }

  return {
    of,
    builtFor,
    placeOf: (k: Kerbs, h: KerbHandle): Point => beside(k.way(k.points[h.index].s), h.side, k.points[h.index][h.side]),
    /** What is under the pointer on the map: a handle, else a place of a kerb. */
    under(k: Kerbs, p: Point, scale: number, handlePx: number, linePx: number): { handle: KerbHandle } | { s: number; side: Side } | null {
      let best = handlePx / scale,
        handle: KerbHandle | null = null
      k.points.forEach((_, index) => {
        for (const side of SIDES) {
          const h = this.placeOf(k, { index, side }),
            d = Math.hypot(h.x - p.x, h.z - p.z)
          if (d < best) [best, handle] = [d, { index, side }]
        }
      })
      if (handle) return { handle }
      const on = project(k.line, p.x, p.z)
      if (on.s < k.built.s0 || on.s > k.built.s1) return null
      const w = k.way(on.s),
        out = (p.x - on.x) * w.tz - (p.z - on.z) * w.tx,
        side: Side = out >= 0 ? 'left' : 'right',
        away = Math.abs(Math.abs(out) - k.sides(on.s)[side])
      // Nearer to the middle line it is that which is meant.
      return away <= linePx / scale && away < Math.abs(out) ? { s: on.s, side } : null
    },
    /** Takes hold of a handle. */
    hold(k: Kerbs, handle: KerbHandle, p: Point, scale: number): KerbHeld {
      const h = this.placeOf(k, handle)
      return { road: k.road, points: k.points, handle, off: { x: h.x - p.x, z: h.z - p.z }, scale, now: null }
    },
    /** Takes hold of a width point by its dot on the middle line. */
    holdDot(k: Kerbs, index: number, p: Point, scale: number): KerbHeld {
      const w = k.way(k.points[index].s)
      return { road: k.road, points: k.points, handle: { index, side: 'left' }, off: { x: w.x - p.x, z: w.z - p.z }, scale, now: null, slide: true }
    },
    /** Takes hold of a kerb anywhere: a new width point, or the handle close by. */
    holdLine(k: Kerbs, s: number, side: Side, p: Point, scale: number): { held: KerbHeld; added: boolean } {
      const made = addKerbPoint(k.points, s)
      if (made) return { held: { ...this.hold({ ...k, points: made.points }, { index: made.index, side }, p, scale) }, added: true }
      const index = k.points.reduce((a, q, i) => (Math.abs(q.s - s) < Math.abs(k.points[a].s - s) ? i : a), 0)
      return { held: this.hold(k, { index, side }, p, scale), added: false }
    },
    /** The kerb that is held is to be here. `both`: the other side as much. `free`: no snapping, and a road that goes on from there keeps its width. */
    move(held: KerbHeld, to: Point, how: { both: boolean; free: boolean; snap: boolean }): void {
      const road = held.road,
        line = lineOf(store.net, road)!,
        at = chain(line)
      const { index, side } = held.handle,
        old = held.points[index],
        p = { x: to.x + held.off.x, z: to.z + held.off.z }
      const on = project(line, p.x, p.z)
      if (held.slide) {
        held.now = moveKerb(store.net, road, held.points, index, { s: on.s, side, out: old[side], alone: how.free }, builtFor)
        return
      }
      const stays = Math.abs(on.s - old.s) < Math.max(STAY, STAY_PX / held.scale)
      const w = wayAt(line, at, stays ? old.s : on.s)
      const left = (p.x - w.x) * w.tz - (p.z - w.z) * w.tx
      let out = side === 'left' ? left : -left
      if (how.snap && !how.free) {
        const other = side === 'left' ? 'right' : 'left'
        const near = [old[side], ...(how.both ? [] : [old[other]]), ...[held.points[index - 1], held.points[index + 1]].flatMap((q) => (q ? [q[side]] : []))]
          .filter((v) => Math.abs(v - out) < SNAP_PX / held.scale)
          .sort((a, b) => Math.abs(a - out) - Math.abs(b - out))[0]
        out = near ?? out
      }
      held.now = moveKerb(store.net, road, held.points, index, { s: stays ? undefined : on.s, side, out, both: how.both, alone: how.free }, builtFor)
    },
    /** "24.5 m to the north kerb · 39.5 m wide" */
    text(k: Kerbs, h: KerbHandle): string {
      const p = k.points[h.index]
      return `${p[h.side].toFixed(1)} m to the ${sideName(k.way(p.s), h.side)} kerb · ${(p.left + p.right).toFixed(1)} m wide`
    },
  }
}
export type RoadKerbs = ReturnType<typeof createRoadKerbs>
