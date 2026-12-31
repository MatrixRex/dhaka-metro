// Land cover, water and trees as the game has them: how the pack writes them, and the same kept up to
// date one feature at a time for the Studio's live 3D view. Pure and tested.
import { GREEN, TREE, WATER, type Feature } from '../corridor.ts'
import { packTree } from '../treeparam.ts'
import { CLIP, asPacked, chunkLayout, chunkOfArea, chunkOfTree } from './layout.ts'
import { scatterTrees } from './scatter.ts'
import type { Site } from './site.ts'
import { COVER, TREE_SPECIES } from './types.ts'
import type { Area, Ring, Tree } from './types.ts'

/** Sutherland-Hodgman against a square, so that coordinates stay within Int16 decimetres. */
export function clipBox(ring: Ring, cx: number, cz: number, half: number): Ring {
  let out = ring
  for (const [k, sign] of [
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
  ]) {
    const limit = (k ? cz : cx) * sign + half,
      next: number[] = []
    const n = out.length / 2
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const ax = out[2 * i],
        az = out[2 * i + 1],
        bx = out[2 * j],
        bz = out[2 * j + 1]
      const va = (k ? az : ax) * sign,
        vb = (k ? bz : bx) * sign
      if (va <= limit) next.push(ax, az)
      if (va <= limit !== vb <= limit) {
        const f = (limit - va) / (vb - va)
        next.push(ax + (bx - ax) * f, az + (bz - az) * f)
      }
    }
    out = next
  }
  return out
}

type Made = { kind: number; param: number; height: number; rings: Ring[] }

/** An area as it is packed, and the chunk it goes to; null when nothing of it is within reach. */
export function areaFeature(a: Area): { chunk: number; feature: Made } | null {
  const chunk = chunkOfArea(a.rings)
  const [ox, oz] = chunkLayout().origins[chunk]
  const rings = a.rings.map((r) => clipBox(r, ox, oz, CLIP)).filter((r) => r.length >= 6)
  if (!rings.length) return null
  return { chunk, feature: { kind: a.kind === 'water' ? WATER : GREEN, param: a.kind === 'water' ? 0 : COVER[a.kind], height: 0, rings } }
}
const speciesOf = (f: { species?: Tree['species'] }) => (f.species === undefined ? -1 : TREE_SPECIES.indexOf(f.species))
export const treeParam = (t: Tree) => packTree({ park: t.park, species: speciesOf(t), look: t.look ?? -1 })
/** For the trees scattered over an area. */
export const scatterParam = (a: Area) => packTree({ park: true, species: speciesOf(a), look: -1 })

/** The chunks whose land or trees are not what they were, and whether any water is. */
export type LandChange = { areas: Set<number>; trees: Set<number>; water: boolean }
export const noChange = (): LandChange => ({ areas: new Set(), trees: new Set(), water: false })

type Own = { areas: Map<string, Feature>; spread: Map<string, Feature>; trees: Map<string, { param: number; at: Float32Array }> }

/** The areas and trees of the map, by chunk, as `packCorridor` would have them. */
export function createLand() {
  const chunks: Own[] = Array.from({ length: chunkLayout().count }, () => ({ areas: new Map(), spread: new Map(), trees: new Map() }))
  const areas = new Map<string, { source: Area; chunk: number }>()
  const trees = new Map<string, { source: Tree; chunk: number }>()
  const known = new Map<number, Feature[]>()

  function takeSpread(id: string, a: Area | null, site: () => Site, change: LandChange) {
    const by = new Map<number, number[]>()
    if (a && (a.trees ?? 0) > 0) {
      const points = scatterTrees(a, site())
      for (let i = 0; i < points.length; i += 2) {
        const j = chunkOfTree(points[i], points[i + 1])
        const list = by.get(j)
        if (list) list.push(points[i], points[i + 1])
        else by.set(j, [points[i], points[i + 1]])
      }
    }
    chunks.forEach((c, j) => {
      const was = c.spread.get(id),
        now = by.get(j)
      if (!was && !now) return
      const next = now && { kind: TREE, param: scatterParam(a!), height: 0, rings: [asPacked(j, now)] }
      if (was && next && was.param === next.param && was.rings[0].join() === next.rings[0].join()) return
      if (next) c.spread.set(id, next)
      else c.spread.delete(id)
      known.delete(j)
      change.trees.add(j)
    })
  }

  return {
    /** Puts an area as it is now, or takes it away. `site` is only asked for when it has trees. */
    setArea(id: string, next: Area | null, site: () => Site, change: LandChange) {
      const was = areas.get(id)
      if (was?.source === next || (!was && !next)) return
      const old = was && chunks[was.chunk].areas.get(id)
      if (old) {
        chunks[was.chunk].areas.delete(id)
        known.delete(was.chunk)
        change.areas.add(was.chunk)
        change.water ||= old.kind === WATER
      }
      const made = next && next.rings?.[0]?.length >= 6 ? areaFeature(next) : null
      if (made) {
        const { kind, param, height, rings } = made.feature
        chunks[made.chunk].areas.set(id, { kind, param, height, rings: rings.map((r) => asPacked(made.chunk, r)) })
        known.delete(made.chunk)
        change.areas.add(made.chunk)
        change.water ||= kind === WATER
      }
      if (next) areas.set(id, { source: next, chunk: made?.chunk ?? was?.chunk ?? 0 })
      else areas.delete(id)
      if ((was?.source.trees ?? 0) > 0 || (next?.trees ?? 0) > 0) takeSpread(id, next, site, change)
    },
    setTree(id: string, next: Tree | null, change: LandChange) {
      const was = trees.get(id)
      if (was?.source === next || (!was && !next)) return
      if (was) {
        chunks[was.chunk].trees.delete(id)
        known.delete(was.chunk)
        change.trees.add(was.chunk)
        trees.delete(id)
      }
      if (!next) return
      const chunk = chunkOfTree(next.x, next.z)
      trees.set(id, { source: next, chunk })
      chunks[chunk].trees.set(id, { param: treeParam(next), at: asPacked(chunk, [next.x, next.z]) })
      known.delete(chunk)
      change.trees.add(chunk)
    },
    /** The buildings or roads have changed: the trees scattered over areas keep clear of them. */
    respread(site: () => Site, change: LandChange) {
      for (const [id, { source }] of areas) if ((source.trees ?? 0) > 0) takeSpread(id, source, site, change)
    },
    ids: () => ({ areas: [...areas.keys()], trees: [...trees.keys()] }),
    /** The areas and trees of a chunk; the same list until they change. */
    features(j: number): Feature[] {
      let list = known.get(j)
      if (list) return list
      const { areas, spread, trees } = chunks[j]
      const by = new Map<number, number[]>()
      for (const { param, at } of trees.values()) {
        const points = by.get(param)
        if (points) points.push(at[0], at[1])
        else by.set(param, [at[0], at[1]])
      }
      list = [...areas.values(), ...spread.values(), ...[...by].map(([param, points]) => ({ kind: TREE, param, height: 0, rings: [Float32Array.from(points)] }))]
      known.set(j, list)
      return list
    },
  }
}
export type Land = ReturnType<typeof createLand>
