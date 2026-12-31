import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONFIG_SCHEMAS,
  deepClone,
  diffPaths,
  getAt,
  isEqual,
  setAt,
  validateConfig,
} from './schemas.ts'
import type { ConfigName, ConfigSchema } from './types.ts'

const ALL_CONFIGS: ConfigName[] = [
  'glass',
  'water',
  'terrain',
  'architecture',
  'bevel',
  'env',
  'reflections',
  'lodClasses',
  'lodQuality',
  'traffic',
  'microbus',
  'motorcycle',
  'vehicles',
  'sedan',
  'rickshaw',
  'wallgen',
  'horizon',
  'shopgen',
]

test('all config schemas exist and defaults validate cleanly within bounds', () => {
  for (const name of ALL_CONFIGS) {
    const schema = CONFIG_SCHEMAS[name]
    assert.equal(schema.name, name)
    assert.ok(schema.file.endsWith('.json'), `${name} file should be a json path`)
    assert.ok(schema.params.length > 0, `${name} should declare params`)

    for (const spec of schema.params) {
      const value = getAt(schema.defaults, spec.path)
      assert.notEqual(value, undefined, `${name}.${spec.path} missing from defaults`)
      if (spec.type === 'number') {
        assert.equal(typeof value, 'number', `${name}.${spec.path} should be number`)
        assert.ok(
          (value as number) >= spec.min && (value as number) <= spec.max,
          `${name}.${spec.path} default ${value} outside [${spec.min}, ${spec.max}]`,
        )
      } else if (spec.type === 'color') {
        assert.match(value as string, /^#[0-9a-f]{6}$/i, `${name}.${spec.path} should be #rrggbb`)
      }
    }

    const validated = validateConfig(schema as ConfigSchema<any>, schema.defaults)
    assert.ok(isEqual(validated, schema.defaults), `${name} defaults should round-trip validate`)
  }
})

test('lodQuality includes Auto note and lodClasses has expected folders', () => {
  assert.equal(
    CONFIG_SCHEMAS.lodQuality.note,
    'Auto mirrors Balanced for now (dynamic FPS step-down will be wired later).',
  )
  const folders = new Set(CONFIG_SCHEMAS.lodClasses.params.map((p) => p.folder))
  for (const name of ['Fade', 'Class: Large', 'Class: Medium', 'Class: Small', 'Class: Detail', 'Buildings', 'Roads', 'Viaduct', 'Vehicles', 'Stations', 'Trees: Mango']) {
    assert.ok(folders.has(name), `missing folder ${name}`)
  }
})

test('deepClone produces independent copies for nested objects and arrays', () => {
  const orig = { a: 1, nested: { arr: [1, { x: 2 }] } }
  const copy = deepClone(orig)
  assert.deepEqual(copy, orig)
  copy.nested.arr[0] = 99
  ;(copy.nested.arr[1] as { x: number }).x = 42
  assert.equal(orig.nested.arr[0], 1)
  assert.equal((orig.nested.arr[1] as { x: number }).x, 2)
})

test('getAt and setAt handle nested paths and array indices immutably', () => {
  const obj = { buildings: { far: [600, 1500, 200] }, mango: { near: 1100 } }
  assert.equal(getAt(obj, 'buildings.far.1'), 1500)
  assert.equal(getAt(obj, 'mango.near'), 1100)
  assert.equal(getAt(obj, 'buildings.far.9'), undefined)
  assert.equal(getAt(obj, 'missing.path'), undefined)
  assert.equal(getAt(null, 'a'), undefined)

  const updated = setAt(obj, 'buildings.far.0', 750)
  assert.equal(getAt(updated, 'buildings.far.0'), 750)
  assert.equal(getAt(obj, 'buildings.far.0'), 600, 'setAt must not mutate original object')
  assert.equal(getAt(updated, 'buildings.far.1'), 1500)

  const created = setAt({} as Record<string, any>, 'a.b.0', 12)
  assert.deepEqual(created, { a: { b: [12] } })
})

test('validateConfig clamps numbers, normalizes colors, and preserves defaults on invalid values', () => {
  const glass = validateConfig(CONFIG_SCHEMAS.glass, {
    color: '#AABBCC',
    reflectivity: 5,
    roughness: -2,
    paneW: Number.NaN,
    paneH: Number.POSITIVE_INFINITY,
    mullion: '0.1',
    mullionColor: '#fff',
    waviness: 0,
    extraUnknown: 123,
  })

  assert.equal(glass.color, '#aabbcc')
  assert.equal(glass.reflectivity, 1)
  assert.equal(glass.roughness, 0.02)
  assert.equal(glass.paneW, CONFIG_SCHEMAS.glass.defaults.paneW)
  assert.equal(glass.paneH, CONFIG_SCHEMAS.glass.defaults.paneH)
  assert.equal(glass.mullion, CONFIG_SCHEMAS.glass.defaults.mullion)
  assert.equal(glass.mullionColor, CONFIG_SCHEMAS.glass.defaults.mullionColor)
  assert.equal(Object.is(glass.waviness, 0), true)
  assert.equal('extraUnknown' in glass, false)

  const fromNull = validateConfig(CONFIG_SCHEMAS.water, null)
  assert.deepEqual(fromNull, CONFIG_SCHEMAS.water.defaults)
})

test('validateConfig handles boolean and select param types', () => {
  const schema: ConfigSchema<{ enabled: boolean; mode: 'a' | 'b' }> = {
    name: 'env',
    label: 'Custom',
    file: 'custom.json',
    defaults: { enabled: true, mode: 'a' },
    params: [
      { path: 'enabled', label: 'Enabled', type: 'boolean' },
      {
        path: 'mode',
        label: 'Mode',
        type: 'select',
        options: [
          { label: 'A', value: 'a' },
          { label: 'B', value: 'b' },
        ],
      },
    ],
  }
  assert.deepEqual(validateConfig(schema, { enabled: false, mode: 'b' }), {
    enabled: false,
    mode: 'b',
  })
  assert.deepEqual(validateConfig(schema, { enabled: 'yes', mode: 'invalid' }), {
    enabled: true,
    mode: 'a',
  })
})

test('isEqual and diffPaths compare deeply including arrays', () => {
  assert.equal(isEqual({ a: 1, b: [2, NaN] }, { a: 1, b: [2, NaN] }), true)
  assert.equal(isEqual({ a: 1 }, { a: 1, b: 2 }), false)
  assert.equal(isEqual([1, 2], [1, 2, 3]), false)

  const diffs = diffPaths(
    { a: 1, b: { c: 2, d: [10, 20, 30] } },
    { a: 1, b: { c: 9, d: [10, 25, 30] } },
  )
  assert.deepEqual(diffs, ['b.c', 'b.d.1'])
  assert.deepEqual(diffPaths({ x: 1 }, { x: 1 }), [])
})
