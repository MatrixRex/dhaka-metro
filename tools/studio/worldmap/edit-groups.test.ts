import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EDIT_GROUPS, asGroup, elsewhere, groupForTool, hasTool, hasType, inGroup, nextGroup, soloShows } from './edit-groups.ts'

test('all has everything, a group only its own', () => {
  assert.ok(inGroup('all', 'landmarks') && hasTool('all', 'anything'))
  assert.ok(inGroup('roads', 'roadNodes') && !inGroup('roads', 'buildings') && !inGroup('land', 'landmarks'))
  for (const g of EDIT_GROUPS) assert.ok(hasTool(g.id, 'select'))
})

test('no layer is in two groups', () => {
  const layers = EDIT_GROUPS.flatMap((g) => g.layers)
  assert.equal(new Set(layers).size, layers.length)
})

test('a tool stays in the group that has it, else goes to its own', () => {
  assert.equal(groupForTool('footbridge', 'roads'), 'structures')
  assert.equal(groupForTool('polygon', 'land'), 'land')
  assert.equal(groupForTool('line', 'roads'), 'buildings')
  assert.equal(groupForTool('point', 'buildings'), 'land')
  assert.equal(groupForTool('road', 'all'), 'all')
  assert.equal(groupForTool('corner', 'land'), 'roads')
  assert.equal(groupForTool('select', 'structures'), 'structures')
})

test('a group draws the types it has both the layer and the tool of', () => {
  assert.ok(hasType('buildings', { layer: 'walls', shape: 'line' }) && !hasType('buildings', { layer: 'trees', shape: 'line' }))
  assert.ok(hasType('land', { layer: 'trees', shape: 'line' }) && !hasType('land', { layer: 'buildings', shape: 'polygon' }))
  // Islands have a tool of their own.
  assert.ok(hasType('roads', { layer: 'roads', shape: 'road' }) && !hasType('roads', { layer: 'islands', shape: 'polygon' }))
})

test('round the groups and back', () => {
  let id = asGroup('no such group')
  assert.equal(id, 'all')
  for (const g of EDIT_GROUPS) {
    assert.equal(id, g.id)
    assert.equal(nextGroup(nextGroup(id), true), id)
    id = nextGroup(id)
  }
  assert.equal(id, 'all')
})

test('says where something else is edited', () => {
  assert.equal(elsewhere('roads', ['roads', 'islands']), '')
  assert.equal(elsewhere('all', ['buildings']), '')
  assert.match(elsewhere('roads', ['trees', 'areas', 'walls']), /under Buildings & walls and Land & trees:/)
})

test('solo draws only the group that is edited', () => {
  assert.ok(soloShows('metro', true, 'metroDeck') && !soloShows('metro', true, 'roadFill') && !soloShows('metro', true, 'track'))
  assert.ok(soloShows('metro', false, 'roadFill') && soloShows('all', true, 'roadFill'))
})
