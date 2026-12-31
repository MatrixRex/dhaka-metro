import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { BUILDING, TREE, loadCorridor } from './corridor.ts'
import { planBuilding, specBasics } from './buildingspec.ts'
import { DECK_HALF, inStation } from './placement.ts'
import { stationHalfAt } from './stationsite.ts'
import { line6 } from './route.ts'
import { MODELS, SPECIES, planTree, type TreeSize } from './treeplan.ts'
import { BUILDING_FAMILIES, TREE_SPECIES } from './worldmap/types.ts'

;(globalThis as { metroFiles?: Record<string, string> }).metroFiles = {
  './route/corridor.bin.gz':
    'data:application/octet-stream;base64,' +
    readFileSync(new URL('../public/route/corridor.bin.gz', import.meta.url)).toString('base64'),
}

/** Grows the game's trees. The generator's imports need a bundler. */
async function sizes(): Promise<TreeSize[]> {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.trees-'))
  const out = join(dir, 'trees.mjs')
  try {
    await build({
      stdin: {
        contents: `export { buildLod, makeSkeletonBundle } from './treegen/build'
          export { PRESETS } from './treegen/species'`,
        resolveDir: join(process.cwd(), 'src'),
        loader: 'ts',
      },
      bundle: true,
      format: 'esm',
      platform: 'node',
      external: ['three'],
      outfile: out,
    })
    const { buildLod, makeSkeletonBundle, PRESETS } = await import(pathToFileURL(out).href)
    const atlas = JSON.parse(readFileSync('public/trees/atlas.json', 'utf8'))
    return MODELS.map(({ species, seed }) => {
      const bundle = makeSkeletonBundle(species, seed)
      let radius = 0,
        top = 0
      for (const lod of ['near', 'mid']) {
        const built = buildLod(PRESETS[species], bundle, atlas, lod)
        for (const g of [built.foliage, built.bark]) {
          const p = g.attributes.position
          for (let i = 0; i < p.count; i++) {
            radius = Math.max(radius, Math.hypot(p.getX(i), p.getZ(i)))
            top = Math.max(top, p.getY(i))
          }
        }
      }
      return { radius, top }
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('no planted crown reaches into the viaduct or a station', async () => {
  const [corridor, size] = await Promise.all([loadCorridor(), sizes()])
  // The deck's centre every metre, in cells.
  const cells = new Map<string, { x: number; z: number; s: number }[]>()
  for (let s = line6.start; s <= line6.length; s++) {
    const f = line6.frame(s)
    const x = f.x - f.dirZ * 2.15,
      z = f.z + f.dirX * 2.15
    const key = Math.floor(x / 32) + ',' + Math.floor(z / 32)
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push({ x, z, s })
  }
  let mapped = 0,
    planted = 0
  for (let j = 0; j < corridor.count; j++)
    for (const { kind, param, rings } of corridor.features(j)) {
      if (kind !== TREE) continue
      for (const ring of rings)
        for (let i = 0; i < ring.length; i += 2) {
          mapped++
          const x = ring[i],
            z = ring[i + 1]
          const tree = planTree(x, z, param, corridor.middle(j), size)
          if (!tree) continue
          planted++
          const radius = size[tree.model].radius * tree.scale,
            top = size[tree.model].top * tree.scale
          for (let a = -1; a <= 1; a++)
            for (let b = -1; b <= 1; b++)
              for (const p of cells.get(Math.floor(x / 32) + a + ',' + (Math.floor(z / 32) + b)) ?? []) {
                const gap = Math.hypot(p.x - x, p.z - z) - radius
                assert.ok(gap > 1.5, 'crown in a pier at ' + p.s)
                if (top > 10.6) assert.ok(gap > 5.1, 'crown in the deck at ' + p.s)
                const station = line6.stations.some(({ at }) => p.s >= at - 130 && p.s <= at + 10)
                if (station && top > 4) assert.ok(gap > 10.6, 'crown in a station at ' + p.s)
              }
        }
    }
  console.log('planted', planted, 'of', mapped)
  assert.ok(planted > mapped * 0.8, planted + ' of ' + mapped)
})

/** The building generator, bundled: its imports need that too. */
async function generator() {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.buildings-'))
  const out = join(dir, 'buildings.mjs')
  try {
    await build({
      stdin: {
        contents: `export { buildLodGeometry } from './buildinggen/facade'
          export { FAMILY_IDS, rectFootprint } from './buildinggen/types'`,
        resolveDir: join(process.cwd(), 'src'),
        loader: 'ts',
      },
      bundle: true,
      format: 'esm',
      platform: 'node',
      external: ['three'],
      outfile: out,
    })
    return await import(pathToFileURL(out).href)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** How far anything may stand out from the walls, plain and compact. */
const PROJECTION = [1.35, 0.25]

test('buildings stay close to their footprints', async () => {
  const { buildLodGeometry, FAMILY_IDS, rectFootprint } = await generator()
  for (const type of FAMILY_IDS)
    for (let seed = 1; seed <= 12; seed++)
      for (const compact of [false, true]) {
        const spec = { type, seed, floors: 1 + (seed % 7), footprint: rectFootprint(14, 11), streetDir: { x: 0, z: 1 }, compact }
        const built = buildLodGeometry(spec, 'near')
        for (const g of [built.wall, built.cutout]) {
          if (!g) continue
          const p = g.attributes.position
          for (let i = 0; i < p.count; i++) {
            const out = Math.max(Math.abs(p.getX(i)) - 7, Math.abs(p.getZ(i)) - 5.5)
            assert.ok(out <= PROJECTION[+compact], `${type} ${seed} ${compact} stands out ${out.toFixed(2)} m`)
          }
        }
      }
})

test('no generated building reaches into the viaduct or a station', async () => {
  const corridor = await loadCorridor()
  let close = 0
  for (let j = 0; j < corridor.count; j++) {
    const [ox, oz] = corridor.origin(j)
    for (const f of corridor.features(j)) {
      if (f.kind !== BUILDING) continue
      const { spec, lateral, s } = planBuilding(f, ox, oz, corridor.middle(j), [])
      const reach = PROJECTION[+!!spec.compact]
      // Past the end of the line the sampled deck is only its extension.
      if (s > line6.length - 5) continue
      close += +!!spec.compact
      assert.ok(lateral - reach > DECK_HALF, `at ${s.toFixed(0)}: ${lateral.toFixed(2)} m from the deck`)
      // The mapped walls themselves come within a few centimetres of a station.
      if (inStation(s)) assert.ok(lateral - reach > stationHalfAt(s) - 0.1, `station at ${s.toFixed(0)}: ${lateral.toFixed(2)} m`)
    }
  }
  console.log('compact buildings', close)
})

test('a mapped species is kept, and skipped where it does not fit', () => {
  assert.deepEqual([...TREE_SPECIES], SPECIES)
  const small = MODELS.map(() => ({ radius: 0.1, top: 1 }))
  // A mango (species 0) too wide for the roadside; the debdaru (3) is narrow.
  const wide = small.map((m, i) => (i < 2 ? { radius: 6, top: 8 } : m))
  const s = 1000
  const f = line6.frame(s)
  const at = (lateral: number) => ({ x: f.x - f.dirZ * 2.15 - f.dirZ * lateral, z: f.z + f.dirX * 2.15 + f.dirX * lateral })
  const far = at(200)
  for (let k = 0; k < SPECIES.length; k++) {
    const tree = planTree(far.x, far.z, 0, s, small, k)
    assert.ok(tree && tree.model >> 1 === k, 'species ' + k)
  }
  const near = at(3)
  assert.equal(planTree(near.x, near.z, 0, s, wide, 0), null)
  const kept = planTree(near.x, near.z, 0, s, wide, 3)
  assert.ok(kept && kept.model >> 1 === 3)
  // Without a species the old choice stands, whatever the argument is left out or -1.
  for (const lateral of [3, 12, 200]) {
    const p = at(lateral)
    assert.deepEqual(planTree(p.x, p.z, 1, s, wide), planTree(p.x, p.z, 1, s, wide, -1))
  }
})

test('a mapped building family overrides the guess, old params are unchanged', async () => {
  assert.deepEqual([...BUILDING_FAMILIES], (await generator()).FAMILY_IDS)
  const rings = [new Float32Array([100, 200, 110, 200, 110, 210, 100, 210])]
  for (let style = 0; style <= 6; style++)
    for (const height of [3, 9, 20, 40]) {
      const old = specBasics({ param: style, height, rings })
      // The tint bits above the style change nothing.
      assert.deepEqual(specBasics({ param: style + 8 * 5, height, rings }), old)
    }
  BUILDING_FAMILIES.forEach((name, i) => {
    for (const style of [0, 4, 5]) {
      const spec = specBasics({ param: style + 8 * 3 + 128 * (i + 1), height: 12, rings })
      assert.equal(spec.type, name)
      assert.equal(spec.floors, specBasics({ param: style, height: 12, rings }).floors)
    }
  })
})
