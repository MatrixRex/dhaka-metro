import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { buildWallDetailed } from './build.ts'
import { WALL_CHUNK, chunkWalls, mergeWallChunk, siteCentre, type ChunkPart } from './chunks.ts'
import params from './params.json' with { type: 'json' }
import { WALL_TYPE_DEFS, type WallSpec, type WallgenParams } from './types.ts'

const P = params as unknown as WallgenParams
type Site = WallSpec & { s0: number; s1: number }
const TYPES = ['plastered-concrete', 'brick-railing', 'chainlink-fence'] as const

function site(i: number, line: number[], type: (typeof TYPES)[number] = TYPES[i % 3]): Site {
  const h = type === 'chainlink-fence' ? 1.4 : 2.4,
    t = type === 'chainlink-fence' ? 0.22 : 0.25
  const end = { post: true, ext: 0, t, h }
  return { id: 'w' + i, type, h, t, seed: i * 7 + 1, overlays: 0.5, line, gates: [], ends: [end, end], s0: i * 10, s1: i * 10 + 40 }
}

/** Walls scattered over a few cells, some straddling cell borders, all three types. */
function sample(): Site[] {
  const out: Site[] = []
  let k = 0
  for (let gx = -2; gx < 3; gx++)
    for (let gz = -1; gz < 2; gz++) {
      const x = gx * 97.3 + 11,
        z = gz * 83.1 - 7
      out.push(site(k++, [x, z, x + 25, z + 3, x + 40, z + 18]))
    }
  return out
}

test('every wall lands in exactly one chunk, the cell of its centre', () => {
  const sites = sample()
  const chunks = chunkWalls(sites)
  const seen = new Map<string, number>()
  for (const c of chunks)
    for (const s of c.sites) {
      seen.set(s.id, (seen.get(s.id) ?? 0) + 1)
      const [cx, cz] = siteCentre(s.line)
      assert.ok(Math.abs(cx - c.origin[0]) <= WALL_CHUNK / 2 + 1e-9 && Math.abs(cz - c.origin[1]) <= WALL_CHUNK / 2 + 1e-9, 'centre inside the cell')
      assert.ok(c.s0 <= s.s0 && s.s1 <= c.s1, 'chainage range covers the wall')
    }
  assert.equal(seen.size, sites.length)
  for (const n of seen.values()) assert.equal(n, 1)
  assert.ok(chunks.length > 1 && chunks.length < sites.length, 'several walls share chunks')
})

function partsOf(sites: Site[]): ChunkPart[] {
  const parts: ChunkPart[] = []
  let panelBase = 0
  for (const s of sites) {
    const built = buildWallDetailed(s, P)
    for (const piece of built.pieces) parts.push({ piece, lodClass: WALL_TYPE_DEFS[s.type].lodClass, baseY: 0.2, panelBase })
    panelBase += built.plan.panels.length * 2
  }
  return parts
}

test('a merged chunk: matching attributes, one geometry per class, material and level, triangles kept', () => {
  const sites = TYPES.flatMap((type, j) => [site(j * 2, [j * 30, 0, j * 30 + 20, 4], type), site(j * 2 + 1, [j * 30, 10, j * 30 + 12, 25, j * 30 + 24, 25], type)])
  const parts = partsOf(sites)
  const expect = { large: [0, 0, 0], medium: [0, 0, 0] }
  for (const p of parts) for (let l = 0; l < 3; l++) expect[p.lodClass as 'large' | 'medium'][l] += p.piece.tris[l]
  const merged = mergeWallChunk(parts, [20, 10])
  assert.deepEqual([...merged.keys()].sort(), ['large', 'medium'])
  for (const [cls, m] of merged) {
    assert.deepEqual(m.tris, expect[cls as 'large' | 'medium'], `${cls} triangles kept`)
    for (const [l, level] of m.levels.entries()) {
      assert.ok(level.wall, `${cls} LOD${l} has a wall geometry`)
      const names = Object.keys(level.wall!.attributes)
      assert.ok(names.length <= 16, 'within 16 attributes')
      assert.ok(names.includes('aPanel'), 'aPanel kept')
      if (l === 0) assert.ok(names.includes('aBevelD') && names.includes('aBevelA'), 'LOD0 keeps the bevel')
      const n = level.wall!.getAttribute('position').count
      for (const name of names) assert.equal(level.wall!.getAttribute(name).count, n, `${name} in step`)
      const styles = [...level.cards.keys()].sort()
      assert.deepEqual(styles, cls === 'large' ? ['railings.iron-loop'] : ['fences.chainlink'])
    }
  }
})

test('every wall level in a chunk has the same attribute set across the three types', () => {
  for (let l = 0; l < 3; l++) {
    const sets = TYPES.map((type, j) => {
      const g = buildWallDetailed(site(j, [0, 0, 20, 0, 30, 8], type), P).pieces[0].lods[l]
      return Object.entries(g.attributes)
        .map(([name, a]) => `${name}:${a.itemSize}:${(a as T.BufferAttribute).array.constructor.name}:${a.normalized}`)
        .sort()
        .join(',')
    })
    assert.equal(sets[1], sets[0], `LOD${l} brick matches plastered`)
    assert.equal(sets[2], sets[0], `LOD${l} fence matches plastered`)
  }
})

test('chunk bounds contain their walls; geometry sits inside them in world space', () => {
  const sites = sample().slice(0, 6)
  const origin: [number, number] = [-100, 0]
  const parts = partsOf(sites)
  const merged = mergeWallChunk(parts, origin)
  const v = new T.Vector3()
  for (const m of merged.values()) {
    const box = m.box.clone().expandByScalar(1e-3)
    for (const b of m.bounds) assert.ok(box.containsBox(b))
    for (const level of m.levels)
      for (const g of [level.wall, ...level.cards.values()]) {
        if (!g) continue
        const pos = g.getAttribute('position')
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i)
          v.x += origin[0]
          v.z += origin[1]
          assert.ok(box.containsPoint(v), 'vertex inside the chunk bounds')
        }
      }
  }
  // Every wall's line is inside its class's box.
  for (const s of sites) {
    const m = merged.get(WALL_TYPE_DEFS[s.type].lodClass)!
    for (let i = 0; i < s.line.length; i += 2) assert.ok(m.box.containsPoint(v.set(s.line[i], 1, s.line[i + 1])) || m.box.distanceToPoint(v) < 0.01)
  }
})

test('aPanel names one panel face of one wall across the chunk', () => {
  const sites = [site(0, [0, 0, 30, 0]), site(3, [0, 5, 20, 5])].map((s) => ({ ...s, type: 'plastered-concrete' as const }))
  const parts = partsOf(sites)
  const faces = sites.map((s) => buildWallDetailed(s, P).plan.panels.length * 2)
  const g = mergeWallChunk(parts, [0, 0]).get('large')!.levels[1].wall!
  const a = g.getAttribute('aPanel')
  const seen = new Set<number>()
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i)
    assert.ok(x === -1 || (Number.isInteger(x) && x >= 0 && x < faces[0] + faces[1]), 'face id in range')
    if (x >= 0) seen.add(x)
  }
  assert.ok([...seen].some((x) => x < faces[0]) && [...seen].some((x) => x >= faces[0]), 'both walls have their own ids')
})
