// Boundary walls as the game has them (src/walls.data.ts), kept up to date one at a time for the Studio's live
// 3D view. How the ends of walls join depends on the walls they meet, so a change asks planJoints again for the
// walls around it only. Pure and tested.
import type { WallSite } from '../walls.data.ts'
import { wallRange, wallSite } from './pack.ts'
import type { Wall } from './types.ts'
import { SHARED_END, boxCells, joinReach, lineCells, planJoints } from './walls.ts'

/** A wall that stands in the corridor. */
type Entry = {
  wall: Wall
  range: [number, number]
  /** Its place among walls of the same range: planJoints gives the first of equals the post. */
  order: number
  /** As it is among all walls, and as it was last when some were left out: what is built of both is kept. */
  site?: WallSite
  other?: WallSite
}

const sameGates = (a: Wall['gates'] = [], b: Wall['gates'] = []) => a.length === b.length && a.every((g, i) => g.at === b[i].at && g.width === b[i].width && g.kind === b[i].kind)
/** Whether two walls come out as the same site. */
const sameWall = (a: Wall, b: Wall) =>
  a === b ||
  (a.type === b.type &&
    a.h === b.h &&
    a.t === b.t &&
    a.seed === b.seed &&
    a.overlays === b.overlays &&
    a.line.length === b.line.length &&
    a.line.every((v, i) => v === b.line[i]) &&
    sameGates(a.gates, b.gates))

const sameEnds = (a: WallSite, b: WallSite) => a.ends.every((e, i) => e.post === b.ends[i].post && e.ext === b.ends[i].ext && e.t === b.ends[i].t && e.h === b.ends[i].h)

const tipsOf = ({ wall: { line } }: Entry): [number, number][] => [
  [line[0], line[1]],
  [line[line.length - 2], line[line.length - 1]],
]

/** Whether a point is within `reach` of a line. */
function onLine(line: readonly number[], x: number, z: number, reach: number) {
  for (let i = 0; i + 3 < line.length; i += 2) {
    const sx = line[i + 2] - line[i],
      sz = line[i + 3] - line[i + 1]
    const f = Math.max(0, Math.min(1, ((x - line[i]) * sx + (z - line[i + 1]) * sz) / (sx * sx + sz * sz || 1)))
    if (Math.hypot(line[i] + sx * f - x, line[i + 1] + sz * f - z) <= reach) return true
  }
  return false
}

const inOrder = (a: Entry, b: Entry) => a.range[0] - b.range[0] || a.range[1] - b.range[1] || a.order - b.order

/** The walls of the map as the bake would write them (wallsModule), of which any can be changed, dragged or left out. */
export function createWallSites() {
  /** Every wall that was set, with null for one that cannot be built: beyond the corridor's reach, or without a line. */
  const entries = new Map<string, Entry | null>()
  /** The walls with an end in a cell, and those that pass through it. */
  const tips = new Map<number, Set<Entry>>(),
    bodies = new Map<number, Set<Entry>>()
  /** Walls whose joints are to be worked out again. */
  const due = new Set<Entry>()
  let sorted: Entry[] | null = null,
    made = 0

  const put = (grid: Map<number, Set<Entry>>, e: Entry) => (cell: number) => {
    const list = grid.get(cell)
    if (list) list.add(e)
    else grid.set(cell, new Set([e]))
  }
  const take = (grid: Map<number, Set<Entry>>, e: Entry) => (cell: number) => void grid.get(cell)?.delete(e)
  function index(e: Entry, how: typeof put | typeof take) {
    for (const [x, z] of tipsOf(e)) boxCells(x, z, x, z, how(tips, e))
    lineCells(e.wall.line, joinReach(e.wall.t), how(bodies, e))
  }

  /** The walls that share a post with the ends of one, itself included: ends near each other, and those near these. */
  function company(e: Entry, into: Set<Entry>) {
    into.add(e)
    const ends = tipsOf(e)
    const seen = new Set(ends.map(([x, z]) => x + ',' + z))
    for (const [x, z] of ends)
      boxCells(x - SHARED_END, z - SHARED_END, x + SHARED_END, z + SHARED_END, (cell) => {
        for (const o of tips.get(cell) ?? [])
          for (const tip of tipsOf(o)) {
            if (Math.hypot(tip[0] - x, tip[1] - z) > SHARED_END) continue
            into.add(o)
            const key = tip[0] + ',' + tip[1]
            if (seen.has(key)) continue
            seen.add(key)
            ends.push(tip)
          }
      })
  }
  /** The walls whose joints a wall has a say in: those that share its posts, and those that end on it. */
  function around(e: Entry, into: Set<Entry>) {
    company(e, into)
    const reach = joinReach(e.wall.t)
    lineCells(e.wall.line, reach, (cell) => {
      for (const o of tips.get(cell) ?? []) if (!into.has(o) && tipsOf(o).some(([x, z]) => onLine(e.wall.line, x, z, reach))) into.add(o)
    })
  }

  /** The sites of some walls among those that are indexed now. */
  function plan(some: ReadonlySet<Entry>): Map<Entry, WallSite> {
    const near = new Set<Entry>()
    for (const e of some) {
      company(e, near)
      for (const [x, z] of tipsOf(e)) boxCells(x, z, x, z, (cell) => bodies.get(cell)?.forEach((o) => near.add(o)))
    }
    const joints = planJoints([...near].sort(inOrder).map((e) => e.wall))
    return new Map([...some].map((e) => [e, wallSite(e.wall, joints.get(e.wall.id)!, e.range)!]))
  }
  /** The site there already is for a wall with these joints, or the new one. */
  const known = (e: Entry, site: WallSite) => [e.site, e.other].find((s) => s && sameEnds(s, site)) ?? site

  function settle(): Entry[] {
    if (due.size) for (const [e, site] of plan(due)) e.site = known(e, site)
    due.clear()
    return (sorted ??= [...entries.values()].filter((e) => e !== null).sort(inOrder))
  }

  const entryOf = (wall: Wall, order: number): Entry | null => {
    const range = wall.line?.length >= 4 ? wallRange(wall.line) : null
    return range && { wall, range, order }
  }

  return {
    /** Puts a wall as it is now, or takes it away. */
    set(id: string, wall: Wall | null) {
      const was = entries.get(id)
      if (was && wall && sameWall(was.wall, wall)) return
      if (was) {
        around(was, due)
        index(was, take)
        due.delete(was)
      }
      sorted = null
      if (!wall) return void entries.delete(id)
      const now = entryOf(wall, was?.order ?? made++)
      entries.set(id, now)
      if (!now) return
      index(now, put)
      around(now, due)
    },
    ids: () => [...entries.keys()],
    /** All of them, joined. A wall that is as it was, with the same joints, is the same object as last time. */
    sites: (): WallSite[] => settle().map((e) => e.site!),
    /** Walls as a drag has them now, joined to those that stand near them, their own old selves left out. */
    held(walls: readonly Wall[]): WallSite[] {
      const old = walls.map((w) => entries.get(w.id)).filter((e) => !!e)
      const now = walls.map((w, i) => entryOf(w, entries.get(w.id)?.order ?? made + i)).filter((e) => e !== null)
      for (const e of old) index(e, take)
      for (const e of now) index(e, put)
      const sites = plan(new Set(now))
      for (const e of now) index(e, take)
      for (const e of old) index(e, put)
      return [...sites.values()]
    },
    /** All but some, joined as if those were not there. What stays the same is the same object as in `sites`, or as last time. */
    without(ids: ReadonlySet<string>): WallSite[] {
      const all = settle()
      const out = [...ids].map((id) => entries.get(id)).filter((e) => !!e)
      const near = new Set<Entry>()
      for (const e of out) around(e, near)
      for (const e of out) {
        near.delete(e)
        index(e, take)
      }
      const changed = plan(near)
      for (const e of out) index(e, put)
      for (const [e, site] of changed) changed.set(e, (e.other = known(e, site)))
      return all.filter((e) => !ids.has(e.wall.id)).map((e) => changed.get(e) ?? e.site!)
    },
  }
}
export type WallSites = ReturnType<typeof createWallSites>
