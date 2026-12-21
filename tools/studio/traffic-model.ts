import { line6 } from '../../src/route'
// Editing model of the Studio traffic map (src/traffic/map.json): marks, draft keeping and saving.
import { nearestJunction } from '../../src/traffic/graph.ts'
import type { Junction, JunctionMark, StandKind, TrafficMap } from '../../src/traffic/types.ts'

const DRAFT_KEY = 'dhaka-studio.traffic-draft.v1'
const URL_MAP = '/__editor/configs/trafficMap'
/** As route.ts: a marked bearing means the closest arm within this many degrees. */
const ARM_TOLERANCE = 40

export const emptyMap = (): TrafficMap => ({ version: 1, junctions: [], roadStops: [], routes: [] })

export const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
export const compass = (bearing: number) => POINTS[Math.round(bearing / 45) % 8]

export type ArmToggle = 'priority' | 'busStops' | StandKind

export function armAt(j: Junction, bearing: number) {
  let best = -1,
    near = ARM_TOLERANCE
  for (const arm of j.arms) {
    const d = angleDiff(arm.bearing, bearing)
    if (d <= near) {
      near = d
      best = arm.index
    }
  }
  return best
}

export async function createMapStore(onChange: () => void) {
  const response = await fetch(URL_MAP, { cache: 'no-store' })
  if (!response.ok) throw new Error(`Could not read src/traffic/map.json (${response.status})`)
  const disk = (await response.json()) as TrafficMap
  let saved = JSON.stringify(disk)
  let map: TrafficMap = JSON.parse(saved)
  let restored = ''
  let revision = 0
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as { base: string; map: TrafficMap } | null
    if (draft?.map?.version === 1 && JSON.stringify(draft.map) !== saved) {
      map = draft.map
      restored =
        draft.base === saved
          ? 'Unsaved changes from last time were restored.'
          : 'Unsaved changes were restored, but map.json has changed on disk since. Saving overwrites it.'
    }
  } catch {
    // A broken draft is ignored.
  }

  const dirty = () => JSON.stringify(map) !== saved

  function changed() {
    revision++
    try {
      if (dirty()) localStorage.setItem(DRAFT_KEY, JSON.stringify({ base: saved, map }))
      else localStorage.removeItem(DRAFT_KEY)
    } catch {
      // Storage full or blocked: the edits still live in memory.
    }
    onChange()
  }

  // Which mark belongs to which junction, by the same rule route.ts uses.
  let junctions: Junction[] = []
  let marks = new Map<number, JunctionMark>()
  let marksAt = -1
  function markOf(j: Junction): JunctionMark | undefined {
    if (marksAt !== revision) {
      marks = new Map()
      for (const m of map.junctions) {
        const hit = nearestJunction(junctions, m.x, m.z)
        if (hit) marks.set(hit.id, m)
      }
      marksAt = revision
    }
    return marks.get(j.id)
  }

  /** Changes a junction's mark, creating it, and drops it again when nothing is left in it. */
  function editMark(j: Junction, edit: (m: JunctionMark) => void) {
    let m = markOf(j)
    if (!m) {
      m = { x: +j.x.toFixed(2), z: +j.z.toFixed(2), priority: [], busStops: [], stands: null }
      map.junctions.push(m)
    }
    edit(m)
    if (!m.priority.length && !m.busStops.length && m.stands === null && m.roundabout === undefined && m.signal === undefined) {
      map.junctions.splice(map.junctions.indexOf(m), 1)
    }
    changed()
  }

  return {
    get map() {
      return map
    },
    get revision() {
      return revision
    },
    restored,
    dirty,
    changed,
    markOf,
    editMark,
    setJunctions(list: Junction[]) {
      junctions = list
      marksAt = -1
    },
    clearJunction(j: Junction) {
      const m = markOf(j)
      if (!m) return
      map.junctions.splice(map.junctions.indexOf(m), 1)
      changed()
    },
    async save() {
      const body = JSON.stringify(map)
      const res = await fetch(URL_MAP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      if (!res.ok) throw new Error(`Save failed (${res.status}): ${await res.text().catch(() => '')}`)
      saved = body
      changed()
    },
    revert() {
      map = JSON.parse(saved)
      changed()
    },
  }
}

export type MapStore = Awaited<ReturnType<typeof createMapStore>>

export const hasArm = (j: Junction, list: number[], arm: number) => list.some((b) => armAt(j, b) === arm)

export const toggleArm = (j: Junction, list: number[], arm: number) =>
  hasArm(j, list, arm) ? list.filter((b) => armAt(j, b) !== arm) : [...list, +j.arms[arm].bearing.toFixed(1)]

/** What the Studio calls a junction: its number, and the station or chainage it is near. */
export function junctionName(j: { id: number; x: number; z: number }) {
  const { km, station, away } = placeOf(j.x, j.z)
  return `J${j.id} · ${away < 250 ? station : km}`
}

/** Where a point is along the line: its chainage and the nearest station. */
export function placeOf(x: number, z: number) {
  let at = 0,
    best = Infinity
  for (let s = 0; s <= line6.length; s += 25) {
    const f = line6.frame(s)
    const d = (f.x - x) ** 2 + (f.z - z) ** 2
    if (d < best) {
      best = d
      at = s
    }
  }
  const near = line6.stations.reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a))
  const f = line6.frame(near.at)
  return { km: `${(at / 1000).toFixed(2)} km`, station: near.en, away: Math.hypot(f.x - x, f.z - z) }
}
