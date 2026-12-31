// A station with its own model (Uttara North): its size, its data and the ports of its service lines.
//   node --experimental-strip-types --test src/metro/ports.test.ts
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { build } from 'esbuild'
import * as T from 'three'

type Bundle = typeof import('../stationsite.ts') &
  typeof import('../stationgen/types.ts') &
  typeof import('../stationmeshes.ts') &
  typeof import('../worldmap/format.ts') &
  typeof import('./ports.ts') &
  typeof import('./yard.ts') &
  typeof import('./yard-edit.ts') & {
    signRects: typeof import('../stationgen/signs.ts').signRects
    line6: typeof import('../route.ts').line6
  }
let m: Bundle
let dir = ''

before(async () => {
  dir = mkdtempSync(join(process.cwd(), 'node_modules', '.ports-'))
  const out = join(dir, 'ports.mjs')
  await build({
    stdin: {
      contents: `export * from './stationsite'
        export * from './stationgen/types'
        export * from './worldmap/format'
        export * from './metro/ports'
        export * from './metro/yard'
        export * from './metro/yard-edit'
        export { stationRecords } from './stationmeshes'
        export { signRects } from './stationgen/index'
        export { line6 } from './route'`,
      resolveDir: join(process.cwd(), 'src'),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['three', 'three/*'],
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.BASE_URL': '"/"', 'import.meta.hot': 'undefined' },
    loader: { '.glsl': 'text' },
    outfile: out,
    logLevel: 'silent',
  })
  m = await import(pathToFileURL(out).href)
})
after(() => rmSync(dir, { recursive: true, force: true }))

const near = (a: number, b: number, e = 0.05) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`)
const station = (x: number, z = 0) => ({ id: 'st1', x, z, length: 183, model: 'uttara' as const })

test('Uttara North is 35 m wide, on an even number of bays, with its own columns and headroom', () => {
  const dims = m.dimsFor('side', 183, 'uttara')
  assert.equal(dims.half, 17.5)
  assert.equal(Math.round(dims.length / dims.bay) % 2, 0)
  assert.equal(m.halfOf({ model: 'uttara' }), 17.5)
  assert.equal(m.halfOf({}), m.STATION_HALF)
  const st = { at: 0, length: 183, model: 'uttara' as const }
  const feet = m.stationFootprints(st)!
  const rows = Math.round(183 / dims.bay) + 1
  assert.equal(feet.filter((f) => Math.abs(f.u) === 16.2).length, 2 * rows)
  assert.equal(feet.filter((f) => f.u === 0).length, Math.ceil(rows / 2))
  assert.equal(m.stationFootprints({ at: 0, length: 183 }), null)
})

test('the bevel angles keep their bytes through the cutting and bending of a station', () => {
  const first = m.line6.stations[0]
  const was = first.model
  first.model = 'uttara'
  const materials = Object.fromEntries(['surface', 'surfaceBevel', 'glass', 'sign', 'glow', 'move'].map((k) => [k, new T.MeshBasicMaterial({ name: k })]))
  const work = m.stationRecords(0, new T.Vector3(), materials as never, { rect: m.signRects() } as never)
  let angles = 0
  const parts = new Set<string>()
  for (let n = work.next(); !n.done; n = work.next()) {
    const r = n.value
    if (!r) continue
    parts.add(r.part)
    for (const [name, array, size, normalized] of r.attributes)
      if (name === 'aBevelA') {
        angles++
        assert.equal(array.constructor, Int8Array)
        assert.ok(normalized)
        assert.equal(array.length, size * (r.attributes[0][1].length / r.attributes[0][2]))
      }
  }
  first.model = was
  assert.ok(angles > 0)
  assert.ok(parts.has('uttara_LOD1') && parts.has('uttara_LOD2'))
})

test('a station model and a port’s side are written and read back', () => {
  const stations = { layer: 'metro-stations', version: 1 as const, nextId: 2, features: [{ id: 'st1', en: 'A', bn: 'A', x: 0, z: 0, length: 183, kind: 'side', model: 'uttara', roof: 'vault', edge: 'red', entrances: [] }] }
  const tracks = { layer: 'metro-tracks', version: 1 as const, nextId: 2, features: [{ id: 'mt1', line: [0, 0, 10, 0], start: { to: 'st1', dir: 1, side: -1 } }] }
  for (const [name, file] of [['metroStations', stations], ['metroTracks', tracks]] as const) {
    const text = m.formatLayer(file)
    assert.equal(m.formatLayer({ ...file, features: m.parseLayer(text, name).features }), text)
    assert.match(text, name === 'metroStations' ? /"model": ?"uttara"/ : /"side": ?-1/)
  }
})

const xs = [0, 200, 400, 600]
const line = () => m.lineCurve(xs.map((x, i) => ({ id: 'p' + i, x, z: 0 })) as never, xs.slice(1).map((_, i) => ({ id: 's' + i, a: 'p' + i, b: 'p' + (i + 1) })) as never)!

test('four ports at the station’s ends, and a track leaves one tangent, level and with no turnout', () => {
  const ports = m.portsOf([station(200)], line())
  assert.equal(ports.length, 4)
  const port = ports.find((p) => p.dir === 1 && p.side === 1)!
  near(port.x, 200 + 183 / 2 + m.PORT_GAP)
  near(Math.abs(port.z), m.PORT_U)
  const track = { id: 'mt1', line: [port.x, port.z, port.x + 150, port.z + 40], start: { to: 'st1', dir: 1 as const, side: 1 as const } }
  const t = m.layYard([track], undefined, line(), false, [], ports).tracks.get('mt1')!
  assert.deepEqual(t.faults, [])
  assert.deepEqual(t.leads, [])
  assert.equal(t.ports?.length, 1)
  near(t.curve.xz[0], port.x)
  near((t.curve.xz[3] - t.curve.xz[1]) / t.curve.step, port.tz)
  near(t.curve.h![0], port.h)
  near(t.curve.h![t.curve.h!.length - 1], port.h)
  assert.match(m.layYard([track], undefined, line()).tracks.get('mt1')!.faults[0], /no station st1/)
})

test('a dropped end joins a port, and goes with it when the station moves', () => {
  const ports = m.portsOf([station(200)], line())
  const port = ports.find((p) => p.dir === 1 && p.side === -1)!
  const was = { id: 'mt1', line: [port.x + 50, port.z - 20, port.x + 150, port.z - 40] }
  const put = m.rejoin([was], [{ id: 'mt1', after: { ...was, line: [port.x + 0.4, port.z, port.x + 150, port.z - 40] } }], line(), 1.5, ports)[0].after!
  assert.deepEqual(put.start, { to: 'st1', dir: 1, side: -1 })
  near(put.line[0], port.x, 0.01)
  const after = m.portsOf([station(230)], line())
  const moved = m.followTracks([put], [], line(), line(), ports, after)[0].after!
  near(moved.line[0], port.x + 30, 0.02)
  near(moved.line[1], port.z, 0.02)
  assert.deepEqual(moved.start, put.start)
  const gone = m.followTracks([put], [], line(), line(), ports, [])[0].after!
  assert.equal(gone.start, undefined)
})
