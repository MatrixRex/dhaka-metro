import assert from 'node:assert/strict'
import test from 'node:test'
import { line6 } from '../route.ts'
import { validateAll } from './validate.ts'
import type { Building, LayerFile, Layers, ViaductSection, Wall } from './types.ts'
import { runSpans, stationRanges } from './viaduct.ts'

const file = <T>(layer: string, features: T[]): LayerFile<T> => ({ layer, version: 1, nextId: 1000, features })
const empty = (): Layers => ({
  buildings: file('buildings', []),
  areas: file('areas', []),
  trees: file('trees', []),
  streets: file('streets', []),
  roadNodes: file('road-nodes', []),
  roads: file('roads', []),
  landmarks: file('landmarks', []),
  zones: file('zones', []),
  footbridges: file('footbridges', []),
  corners: file('corners', []),
  islands: file('islands', []),
  viaductSections: file('viaduct-sections', []),
  walls: file('walls', []),
})

/** A point this many metres right of the viaduct centre at chainage s. */
function beside(s: number, off: number): [number, number] {
  const f = line6.frame(s)
  const o = 2.15 + off
  return [Math.round((f.x - f.dirZ * o) * 10) / 10, Math.round((f.z + f.dirX * o) * 10) / 10]
}
/** A clockwise 10 m square. */
const square = (cx: number, cz: number): number[] => [cx - 5, cz - 5, cx - 5, cz + 5, cx + 5, cz + 5, cx + 5, cz - 5]
const building = (id: string, cx: number, cz: number, h = 10): Building => ({ id, h, style: 1, tint: 1, rings: [square(cx, cz)] })
const errors = (state: Layers) => validateAll(state).filter((i) => i.level === 'error')

test('a building well off the track is fine', () => {
  const state = empty()
  state.buildings.features.push(building('b1', ...beside(4000, 40)))
  assert.deepEqual(errors(state), [])
})

test('a building on the track is an error', () => {
  const state = empty()
  state.buildings.features.push(building('b1', ...beside(4000, 0)))
  const e = errors(state)
  assert.equal(e.length, 1, JSON.stringify(e))
  assert.match(e[0].msg, /line/)
  assert.equal(e[0].id, 'b1')
})

test('a building reversed is an error', () => {
  const state = empty()
  const b = building('b1', ...beside(4000, 40))
  const r = b.rings[0]
  const reversed: number[] = []
  for (let i = r.length - 2; i >= 0; i -= 2) reversed.push(r[i], r[i + 1])
  b.rings[0] = reversed
  state.buildings.features.push(b)
  const e = errors(state)
  assert.equal(e.length, 1, JSON.stringify(e))
  assert.match(e[0].msg, /clockwise/)
})

test('a road to a missing node is an error', () => {
  const state = empty()
  state.roadNodes.features.push({ id: 'n1', x: 0, z: 0 })
  state.roads.features.push({ id: 'r1', a: 'n1', b: 'n9', pts: [], spans: [{ from: 0, type: 'residential' }] })
  const e = errors(state)
  assert.equal(e.length, 1, JSON.stringify(e))
  assert.match(e[0].msg, /n9/)
})

test('bad ids, road types and spans are errors', () => {
  const state = empty()
  state.roadNodes.features.push({ id: 'n1', x: 0, z: 0 }, { id: 'n1', x: 5, z: 0 })
  state.roads.features.push({ id: 'r1', a: 'n1', b: 'n1', pts: [], spans: [{ from: 1, type: 'bridleway' }] })
  const text = errors(state).map((i) => i.msg).join('\n')
  assert.match(text, /duplicate id/)
  assert.match(text, /unknown road type/)
  assert.match(text, /first span|outside/)
})

const zoneOf = (over: Record<string, unknown> = {}) => {
  const [x, z] = beside(4000, 120)
  return { id: 'z1', kind: 'buildings', floors: [2, 5], density: 0.8, lot: [10, 12], gap: 2, styles: [1, 2], seed: 3, ring: [x - 40, z - 40, x - 40, z + 40, x + 40, z + 40, x + 40, z - 40], ...over } as any
}
const bridge = (over: Record<string, unknown> = {}) => {
  const [x, z] = beside(4000, 120)
  return { id: 'f1', x, z, dir: 0.5, left: 8, right: 8, median: 2, footLeft: 3, footRight: 3, width: 3, stairsLeft: 'both', stairsRight: 'back', roof: false, ...over } as any
}

test('a building family, area cover and tree fields are checked', () => {
  const state = empty()
  const [x, z] = beside(4000, 40)
  state.buildings.features.push({ ...building('b1', x, z), family: 'ribbed' }, { ...building('b2', x + 30, z), family: 'castle' as any })
  state.areas.features.push(
    { id: 'a1', kind: 'scrub', trees: 150, species: 'mango', seed: 7, rings: [square(x, z + 100)] },
    { id: 'a2', kind: 'water', trees: 10, rings: [square(x, z + 200)] },
    { id: 'a3', kind: 'moor' as any, rings: [square(x, z + 300)] },
    { id: 'a4', kind: 'green', trees: 700, species: 'oak' as any, seed: 1.5, rings: [square(x, z + 400)] },
    { id: 'a5', kind: 'green', trees: 400, rings: [square(x, z + 500)] },
  )
  state.trees.features.push({ id: 't1', x, z: z + 60, park: false, species: 'coconut' }, { id: 't2', x, z: z + 62, park: false, species: 'pine' as any })
  const e = errors(state)
  const by = (id: string) => e.filter((i) => i.id === id).map((i) => i.msg).join('|')
  assert.equal(by('b1'), '')
  assert.match(by('b2'), /family/)
  assert.equal(by('a1'), '')
  assert.match(by('a2'), /trees on water/)
  assert.match(by('a3'), /kind/)
  assert.match(by('a4'), /trees 700/)
  assert.match(by('a4'), /species/)
  assert.match(by('a4'), /seed/)
  assert.equal(by('a5'), '')
  assert.ok(validateAll(state).some((i) => i.level === 'warning' && i.id === 'a5' && /dense/.test(i.msg)))
  assert.equal(by('t1'), '')
  assert.match(by('t2'), /species/)
})

test('zones: a good one is fine, bad numbers are errors, an empty one is a warning', () => {
  const state = empty()
  state.zones.features.push(zoneOf())
  assert.deepEqual(errors(state), [])
  assert.ok(!validateAll(state).some((i) => i.layer === 'zones'), 'it has lots')
  for (const [over, re] of [
    [{ floors: [0, 3] }, /floors/],
    [{ floors: [5, 2] }, /floors/],
    [{ floors: [2, 30] }, /floors/],
    [{ density: 1.5 }, /density/],
    [{ lot: [2, 12] }, /lot/],
    [{ lot: [10, 80] }, /lot/],
    [{ gap: 6 }, /gap/],
    [{ styles: [9] }, /styles/],
    [{ styles: [] }, /styles/],
    [{ seed: 1.5 }, /seed/],
    [{ ring: [0, 0, 10, 10, 0, 10, 10, 0] }, /crosses/],
  ] as [Record<string, unknown>, RegExp][]) {
    const bad = empty()
    bad.zones.features.push(zoneOf(over))
    assert.match(errors(bad).map((i) => i.msg).join('|'), re, JSON.stringify(over))
  }
  const none = empty()
  none.zones.features.push(zoneOf({ density: 0 }))
  assert.ok(validateAll(none).some((i) => i.level === 'warning' && i.layer === 'zones' && /no lot/.test(i.msg)))
})

test('footbridges: ranges, stairs and the viaduct', () => {
  const state = empty()
  state.footbridges.features.push(bridge())
  assert.deepEqual(errors(state), [])
  for (const [over, re] of [
    [{ left: 1 }, /left/],
    [{ right: 25 }, /right/],
    [{ median: 11 }, /median/],
    [{ footLeft: 0.2 }, /footLeft/],
    [{ footRight: 9 }, /footRight/],
    [{ width: 2 }, /width/],
    [{ width: 4 }, /width/],
    [{ stairsLeft: 'up' }, /stairsLeft/],
    [{ x: NaN }, /x is not/],
    [{ roof: 'yes' }, /roof/],
  ] as [Record<string, unknown>, RegExp][]) {
    const bad = empty()
    bad.footbridges.features.push(bridge(over))
    assert.match(errors(bad).map((i) => i.msg).join('|'), re, JSON.stringify(over))
  }
  const on = empty()
  const [x, z] = beside(4000, 0)
  on.footbridges.features.push(bridge({ x, z }))
  assert.equal(errors(on).length, 0)
  assert.ok(validateAll(on).some((i) => i.level === 'warning' && /under the viaduct/.test(i.msg)))
})

test('junction footbridges: ranges, arms and the viaduct', () => {
  const arm = (angle: number, length = 18, stairs: number[] = [0]) => ({ angle, length, stairs })
  const junction = (over: Record<string, unknown> = {}, x = 500, z = 500): any => ({
    id: 'f9',
    kind: 'junction',
    x,
    z,
    dir: 0,
    width: 2.8,
    roof: true,
    footpath: 4,
    island: 3,
    seed: 9,
    arms: [arm(0.785), arm(2.356), arm(3.927), arm(5.498)],
    ...over,
  })
  const ok = empty()
  ok.footbridges.features.push(junction())
  assert.deepEqual(validateAll(ok).filter((i) => i.layer === 'footbridges'), [])
  for (const [over, re] of [
    [{ arms: [arm(0)] }, /needs 2-8 arms/],
    [{ arms: Array.from({ length: 9 }, (_, k) => arm(k)) }, /needs 2-8 arms/],
    [{ arms: [arm(0, 5), arm(2)] }, /length 5 is outside 8-80/],
    [{ arms: [arm(0, 90), arm(2)] }, /length 90/],
    [{ arms: [arm(NaN), arm(2)] }, /angle is not/],
    [{ arms: [arm(0, 18, [NaN]), arm(2)] }, /stairs/],
    [{ footpath: 0.5 }, /footpath/],
    [{ footpath: 9 }, /footpath/],
    [{ island: -1 }, /island/],
    [{ island: 21 }, /island/],
    [{ width: 2 }, /width/],
    [{ roof: 1 }, /roof/],
    [{ x: NaN }, /x is not/],
    [{ seed: 1.5 }, /seed/],
  ] as [Record<string, unknown>, RegExp][]) {
    const bad = empty()
    bad.footbridges.features.push(junction(over))
    assert.match(errors(bad).map((i) => i.msg).join('|'), re, JSON.stringify(over))
  }
  const close = empty()
  close.footbridges.features.push(junction({ arms: [arm(0), arm(0.1), arm(3)] }))
  assert.ok(validateAll(close).some((i) => i.level === 'warning' && i.layer === 'footbridges' && /15 degrees/.test(i.msg)))
  const [x, z] = beside(4000, 0)
  const on = empty()
  on.footbridges.features.push(junction({}, x, z))
  assert.equal(errors(on).length, 0)
  assert.ok(validateAll(on).some((i) => i.level === 'warning' && /arm \d passes under the viaduct/.test(i.msg)))
})

const section = (id: string, type: string, start: number, end: number) => ({ id, type, start, end }) as ViaductSection
const sectionIssues = (list: ViaductSection[], changed?: Set<string>) => {
  const state = empty()
  state.viaductSections.features.push(...list)
  state.viaductSections.nextId = 1000
  return validateAll(state, changed).filter((i) => i.layer === 'viaductSections')
}

test('viaduct sections: an empty layer is silent and a whole run is clean', () => {
  assert.deepEqual(sectionIssues([]), [])
  const [a, b] = runSpans()[1]
  const mid = Math.round(((a + b) / 2) * 10) / 10
  const ok = sectionIssues([section('v1', 'pier', Math.round(a * 10) / 10, mid), section('v2', 'portal', mid, Math.round(b * 10) / 10)])
  assert.deepEqual(ok.filter((i) => i.level === 'error'), [])
  // the other 16 runs have no section: automatic supports
  assert.equal(ok.filter((i) => i.level === 'warning').length, 16)
  assert.ok(ok.every((i) => i.id === '-' && /automatic supports/.test(i.msg)))
})

test('viaduct sections: the gaps are given after an edit of anything else too', () => {
  const [a] = runSpans()[1]
  const s = Math.round(a * 10) / 10
  const list = [section('v1', 'pier', s, s + 40)]
  const gaps = (changed?: Set<string>) => sectionIssues(list, changed).filter((i) => /automatic supports/.test(i.msg))
  assert.ok(gaps().length > 0)
  assert.deepEqual(gaps(new Set(['b1'])), gaps())
})

test('viaduct sections: type, numbers, order, line, stations, length and bridge size', () => {
  const [a] = runSpans()[3]
  const s = Math.ceil(a) + 5
  const e = (list: ViaductSection[]) => sectionIssues(list).filter((i) => i.level === 'error')
  assert.match(e([section('v1', 'arch', s, s + 30)])[0].msg, /type/)
  assert.match(e([section('v1', 'pier', NaN, s + 30)])[0].msg, /finite/)
  assert.match(e([section('v1', 'pier', s + 30, s)])[0].msg, /before end/)
  assert.match(e([section('v1', 'pier', -600, -430)])[0].msg, /outside the line/)
  const [st0, st1] = stationRanges()[2]
  assert.match(e([section('v1', 'pier', st0 - 20, st0 + 5)])[0].msg, /station/)
  assert.match(e([section('v1', 'pier', st0 + 2, st1 - 2)])[0].msg, /station/)
  assert.match(e([section('v1', 'pier', s, s + 9)])[0].msg, /under 10 m/)
  assert.deepEqual(e([section('v1', 'pier', s, s + 10)]), [])
  assert.match(e([section('v1', 'bridge', s, s + 30)])[0].msg, /bridge is 30\.0 m/)
  assert.match(e([section('v1', 'bridge', s, s + 130)])[0].msg, /bridge is 130\.0 m/)
  assert.deepEqual(e([section('v1', 'bridge', s, s + 40)]), [])
  assert.deepEqual(e([section('v1', 'bridge', s, s + 120)]), [])
})

test('viaduct sections: overlap is an error unless neither feature changed; touching is fine', () => {
  const [a] = runSpans()[3]
  const s = Math.ceil(a) + 5
  const two = [section('v1', 'pier', s, s + 40), section('v2', 'portal', s + 30, s + 70)]
  const e = sectionIssues(two).filter((i) => i.level === 'error')
  assert.equal(e.length, 1)
  assert.match(e[0].msg, /overlaps/)
  assert.equal(sectionIssues(two, new Set(['v2'])).filter((i) => i.level === 'error').length, 1)
  assert.equal(sectionIssues(two, new Set(['v9'])).filter((i) => i.level === 'error').length, 0)
  assert.deepEqual(sectionIssues([section('v1', 'pier', s, s + 40), section('v2', 'portal', s + 40, s + 70)]).filter((i) => i.level === 'error'), [])
})

const wall = (over: Partial<Wall> = {}): Wall => {
  const [x, z] = beside(4000, 60)
  return { id: 'w1', type: 'plastered-concrete', h: 2.4, t: 0.25, seed: 1, overlays: 0.4, line: [x, z, x + 20, z], ...over }
}
const wallErrors = (w: Wall) => {
  const state = empty()
  state.walls.features.push(w)
  return validateAll(state).filter((i) => i.level === 'error' && i.layer === 'walls').map((i) => i.msg)
}

test('a plain wall beside the track is fine', () => {
  assert.deepEqual(wallErrors(wall()), [])
  assert.deepEqual(wallErrors(wall({ gates: [{ at: 10, width: 3.5, kind: 'opening' }] })), [])
})

test('wall numbers outside their limits are errors', () => {
  assert.ok(wallErrors(wall({ h: 6 })).some((m) => m.startsWith('h 6')))
  assert.ok(wallErrors(wall({ t: 0.05 })).some((m) => m.startsWith('t 0.05')))
  assert.ok(wallErrors(wall({ seed: 1.5 })).some((m) => m.startsWith('seed')))
  assert.ok(wallErrors(wall({ overlays: 1.2 })).some((m) => m.startsWith('overlays')))
  assert.ok(wallErrors(wall({ type: 'brick' as any })).some((m) => m.startsWith('type')))
})

test('wall lines: too short, too few points, points too close, sharp turns', () => {
  const [x, z] = wall().line
  assert.ok(wallErrors(wall({ line: [x, z] })).some((m) => m.includes('fewer than 2')))
  assert.ok(wallErrors(wall({ line: [x, z, x + 0.5, z] })).some((m) => m.includes('under 1 m')))
  assert.ok(wallErrors(wall({ line: [x, z, x + 0.01, z, x + 5, z] })).some((m) => m.includes('apart')))
  assert.ok(wallErrors(wall({ line: [x, z, x + 10, z, x + 1, z + 1] })).some((m) => m.includes('degrees')))
  assert.deepEqual(wallErrors(wall({ line: [x, z, x + 10, z, x + 1, z + 10] })), [], 'a 132 degree turn is allowed')
})

test('wall gates: width, place, overlap and corners', () => {
  const [x, z] = wall().line
  assert.ok(wallErrors(wall({ gates: [{ at: 10, width: 9, kind: 'opening' }] })).some((m) => m.includes('width 9')))
  assert.ok(wallErrors(wall({ gates: [{ at: 1, width: 2, kind: 'opening' }] })).some((m) => m.includes('not within')))
  assert.ok(wallErrors(wall({ gates: [{ at: 8, width: 2, kind: 'opening' }, { at: 10, width: 2, kind: 'opening' }] })).some((m) => m.includes('overlap')))
  assert.ok(wallErrors(wall({ gates: [{ at: 10, width: 2, kind: 'door' as any }] })).some((m) => m.includes('kind')))
  assert.ok(wallErrors(wall({ line: [x, z, x + 10, z, x + 10, z + 10], gates: [{ at: 10, width: 2, kind: 'opening' }] })).some((m) => m.includes('corner')))
})

test('a wall crossing itself or far off the track is a warning', () => {
  const [x, z] = wall().line
  const state = empty()
  state.walls.features.push(wall({ line: [x, z, x + 10, z, x + 10, z + 5, x + 5, z - 5] }))
  const far = beside(4000, 900)
  state.walls.features.push(wall({ id: 'w2', line: [far[0], far[1], far[0] + 10, far[1]] }))
  const warnings = validateAll(state).filter((i) => i.layer === 'walls' && i.level === 'warning')
  assert.ok(warnings.some((w) => w.id === 'w1' && w.msg.includes('crosses itself')))
  assert.ok(warnings.some((w) => w.id === 'w2' && w.msg.includes('300 m')))
})

test('median breaks are whole numbers within the road, in order', () => {
  const found = (breaks: unknown) => {
    const state = empty()
    state.roadNodes.features.push({ id: 'n1', x: 0, z: 0 }, { id: 'n2', x: 60, z: 0 })
    state.roads.features.push({ id: 'r1', a: 'n1', b: 'n2', pts: [20, 0, 40, 0], spans: [{ from: 0, type: 'residential' }], breaks: breaks as never })
    return errors(state).filter((i) => /break/.test(i.msg)).length
  }
  assert.equal(found(undefined), 0)
  assert.equal(found([{ from: 0, to: 1 }, { from: 2, to: 3 }]), 0)
  for (const bad of [[], [{ from: 1, to: 1 }], [{ from: 2, to: 4 }], [{ from: -1, to: 1 }], [{ from: 0.5, to: 2 }], [{ from: 2, to: 3 }, { from: 0, to: 1 }]]) assert.equal(found(bad), 1, JSON.stringify(bad))
})
