import assert from 'node:assert/strict'
import test from 'node:test'
import { WALL_TYPES } from '../worldmap/types.ts'
import params from './params.json' with { type: 'json' }
import { PART, WALL_TYPE_DEFS } from './types.ts'

test('every wall type of the map data has a definition and params', () => {
  assert.deepEqual(Object.keys(WALL_TYPE_DEFS), [...WALL_TYPES])
  for (const id of WALL_TYPES) {
    assert.equal(WALL_TYPE_DEFS[id].id, id)
    assert.ok(id in params.types, id + ' has no params')
    assert.deepEqual(Object.keys(WALL_TYPE_DEFS[id].layers).sort(), Object.keys(PART).sort())
    // Solid walls never vanish; only see-through fences take the culled medium class.
    assert.equal(WALL_TYPE_DEFS[id].lodClass, WALL_TYPE_DEFS[id].construction === 'fence' ? 'medium' : 'large')
    const railing = WALL_TYPE_DEFS[id].railing
    if (railing) assert.ok(railing in params.railings, `${id}: no railing params ${railing}`)
  }
})
