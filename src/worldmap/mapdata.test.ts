import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { formatLayer, parseLayer } from './format.ts'
import { packCorridor } from './pack.ts'
import { LAYERS, LAYER_NAMES } from './types.ts'
import type { Layers } from './types.ts'
import { validateAll } from './validate.ts'

// The committed map data in mapdata/. Packing the roads takes about twenty seconds, so that check
// is left to `npm run map:check`; the corridor is quick and is held to the committed bin here.
const state = {} as Record<string, unknown>
const texts: Record<string, string> = {}
for (const name of LAYER_NAMES) {
  // Git on Windows may have given the file CRLF line ends.
  texts[name] = readFileSync(new URL('../../mapdata/' + LAYERS[name].file, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  state[name] = parseLayer(texts[name], name)
}
const layers = state as Layers

test('every committed layer is canonical text', () => {
  for (const name of LAYER_NAMES) assert.equal(formatLayer(layers[name]), texts[name], LAYERS[name].file + ' is not canonical')
})

test('the committed map data has no errors', () => {
  const errors = validateAll(layers).filter((i) => i.level === 'error')
  assert.deepEqual(errors.slice(0, 5), [])
})

test('packing mapdata gives the committed corridor.bin', () => {
  const { raw } = packCorridor(layers)
  const committed = gunzipSync(readFileSync(new URL('../../public/route/corridor.bin.gz', import.meta.url)))
  assert.equal(Buffer.compare(Buffer.from(raw), committed), 0, 'run npm run map:bake')
})
