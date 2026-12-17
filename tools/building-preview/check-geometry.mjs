// Run with node tools/building-preview/check-geometry.mjs. No browser or filesystem output.
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const bundle = await build({
  entryPoints: ['src/buildinggen/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
})
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const kit = new api.BuildingKit()
const batch = new api.BuildingBatch()
const plan = api.lFootprint(15, 13, 7, 5).map(p => ({ x: p.x + 86, z: p.z - 130 }))
plan.splice(1, 0, { x: plan[0].x + 0.2, z: plan[0].z + 0.08 })
const reversed = [...plan].reverse()
reversed.push(reversed[0])
let expected = 0
for (const [i, type] of api.FAMILY_IDS.entries()) {
  const spec = { footprint: plan, type, seed: 719, floors: api.FAMILIES[type].floors[1], streetDir: { x: 0, z: 1 } }
  const normal = kit.build(spec)
  const reverse = kit.build({ ...spec, footprint: reversed })
  assert.deepEqual(normal.stats, reverse.stats)
  assert.equal(normal.stats.far, 3 * plan.length - 2)
  for (const lod of ['near', 'mid', 'far']) {
    const out = normal.lods[lod]
    assert.deepEqual(out.wall.attributes.position.array, reverse.lods[lod].wall.attributes.position.array)
    for (const geo of [out.wall, out.cutout].filter(Boolean)) {
      for (const attribute of Object.values(geo.attributes)) assert(attribute.array.every(Number.isFinite))
      assert(geo.index.array.every(v => v < geo.attributes.position.count))
      assert(geo.attributes.aAO.array.every(a => a >= 0 && a <= 1))
      const box = geo.boundingBox
      assert(box.min.x > 76 && box.max.x < 96 && box.min.z > -139 && box.max.z < -121, type)
      assert(box.max.y < normal.height + 6, type)
    }
  }
  const lod = ['near', 'mid', 'far'][i % 3]
  batch.add(normal, lod)
  expected += normal.stats[lod]
  api.registerIconicBuilding('test', () => normal)
  assert.equal(kit.build({ ...spec, osmId: 'test' }), normal)
  api.unregisterIconicBuilding('test')
}
for (let pass = 0; pass < 2; pass++) {
  const group = batch.build(kit.materials)
  assert.equal(group.children.length, batch.stats.drawCalls)
  assert(group.children.length <= 5)
  assert.equal(group.children.reduce((n, mesh) => n + mesh.geometry.index.count / 3, 0), expected)
}
batch.dispose()
assert.equal(batch.stats.buildings, 0)
kit.dispose()
console.log('Six families, reversed closed concave footprints, short edges, bounds, indices, AO, registry and repeated batches passed.')
