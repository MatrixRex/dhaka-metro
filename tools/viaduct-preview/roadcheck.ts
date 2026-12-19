// Road-fit check of the viaduct kit (run by roadcheck.mjs): sweeps road widths, offsets and medians
// under every piece type and asserts that no pier, leg or stair stands in the carriageway, that
// every bearing sits on its support's top, and that portal frames stay well formed.
import * as T from 'three'
import { MAT_KEYS, type MatKey } from '../../src/stationgen/geom'
import { dimsFor } from '../../src/stationgen/types'
import { blockedGround, buildLine, isClear, layoutLine, planSupport, roadAt, ROAD_RULES, stationFit, straightPath, DIM, type PieceSpec, type RoadInput, type RoadSection } from '../../src/viaductgen/index'
import { supportTop } from '../../src/viaductgen/piers'

const LINE: PieceSpec[] = [
  { type: 'station', kind: 'side', length: dimsFor('side').length },
  { type: 'common', spans: 2, pier: 'street' },
  { type: 'common', spans: 2, pier: 'plain' },
  { type: 'transition', dir: 'deepen' },
  { type: 'bridge', spans: [80] },
  { type: 'transition', dir: 'shallow' },
  { type: 'split', dir: 'split' },
  { type: 'portal', spans: 1, legs: 2 },
  { type: 'portal', spans: 1, legs: 3 },
  { type: 'portal', spans: 2, legs: 3, stacked: true },
  { type: 'split', dir: 'merge' },
  { type: 'common', spans: 1, support: 'portal' },
  { type: 'common', spans: 1, support: 'pier' },
  { type: 'station', kind: 'island', length: dimsFor('island').length },
  { type: 'common', spans: 1 },
]

export interface Failure {
  road: RoadSection | string
  s: number
  what: string
}

const EPS = 1e-6

/** Checks every support of LINE over `road` (data only). */
function checkPlans(road: RoadInput | undefined, label: RoadSection | string, fails: Failure[], counts: Record<string, number>) {
  const pieces = layoutLine(LINE)
  for (const p of pieces)
    for (const sup of p.supports) {
      if (sup.kind === 'none' || !sup.bearings.length) continue
      const r = roadAt(road, sup.s)
      const ground = DIM.ground
      const top = supportTop(sup)
      const plan = planSupport(sup, r, ground, top, sup.choice)
      const blocked = blockedGround(r, ROAD_RULES.clearance - 1e-4)
      const key = plan.type === 'portal' ? `${plan.heavy ? 'heavy ' : ''}portal ${plan.legs.length}` : plan.type
      counts[key] = (counts[key] ?? 0) + 1
      const fail = (what: string) => fails.push({ road: label, s: sup.s, what: `${sup.kind}/${plan.type}: ${what}` })
      for (const [a, b] of plan.footprints) {
        if (!(b > a)) fail(`empty footprint ${a}..${b}`)
        if (!isClear(blocked, a, b)) fail(`footprint ${a.toFixed(2)}..${b.toFixed(2)} in the carriageway ${JSON.stringify(blocked)}`)
      }
      for (const bg of sup.bearings) if (bg.u - 0.4 < plan.top[0] - EPS || bg.u + 0.4 > plan.top[1] + EPS) fail(`bearing at u ${bg.u.toFixed(2)} off the top ${plan.top.map((x) => x.toFixed(2))}`)
      if (plan.type === 'portal') {
        const { legs, a, depth, haunch } = plan
        for (let i = 1; i < legs.length; i++) if (legs[i] - legs[i - 1] < 2 * a + 1.0 - EPS) fail(`legs ${legs[i - 1].toFixed(2)} and ${legs[i].toFixed(2)} too close`)
        if (!(depth >= 1.2)) fail(`crossbeam depth ${depth}`)
        if (top - depth - haunch < ground + 1.0) fail(`haunch reaches the ground`)
        for (const sp of plan.spans) if (haunch > sp / 2 + EPS) fail(`haunches of a ${sp.toFixed(2)} m bay overlap`)
        if (!plan.warnings.length && top - depth < ground + ROAD_RULES.headroom - EPS) fail('crossbeam under the headroom with no warning')
      }
      if (plan.type === 'pier' && Math.abs(plan.x - (plan.top[0] + plan.top[1]) / 2) > ROAD_RULES.reach + 3 + EPS) fail('shaft too far from its head')
      if (plan.type === 'pier' && (plan.head[0] > plan.x - plan.half + EPS || plan.head[1] < plan.x + plan.half - EPS)) fail('head narrower than the shaft')
      if (!r && plan.type !== 'pier' && sup.kind === 'common' && sup.choice !== 'portal') fail('no road, yet no single pier')
    }
  // stations: inner columns and street stairs clear of the carriageway
  for (const p of pieces) {
    if (p.spec.type !== 'station') continue
    const s = (p.s0 + p.s1) / 2
    const r = roadAt(road, s)
    const fit = stationFit(r, dimsFor(p.spec.kind).half, s)
    const blocked = blockedGround(r, ROAD_RULES.clearance - 1e-4)
    for (const x of fit.columns) if (!isClear(blocked, x - fit.columnHalf, x + fit.columnHalf)) fails.push({ road: label, s, what: `station column at ${x}` })
    for (const x of [-fit.entranceX.left, fit.entranceX.right]) if (!isClear(blocked, x - fit.stairHalf, x + fit.stairHalf)) fails.push({ road: label, s, what: `station stair at ${x}` })
    counts['station outer piers in road (warning)'] = (counts['station outer piers in road (warning)'] ?? 0) + (fit.warnings.length ? 1 : 0)
  }
}

const dummy = Object.fromEntries(MAT_KEYS.map((k) => [k, new T.MeshBasicMaterial()])) as unknown as Record<MatKey, T.Material>

/** Builds the geometry over a road and checks it is finite and that nothing is lost. */
function checkGeometry(road: RoadInput, label: RoadSection | string, fails: Failure[]) {
  const line = buildLine(LINE, straightPath(), dummy, { road })
  line.group.traverse((o) => {
    const m = o as T.Mesh
    if (!m.isMesh) return
    const a = m.geometry.attributes.position.array as Float32Array
    for (let i = 0; i < a.length; i++)
      if (!Number.isFinite(a[i])) {
        fails.push({ road: label, s: NaN, what: `non-finite vertex in ${m.name}` })
        break
      }
  })
  const n = line.supports.length
  line.dispose()
  const plans = line.supports.map((x) => (x.plan.type === 'portal' ? `${x.plan.heavy ? 'H' : ''}P${x.plan.legs.length}(${x.plan.depth.toFixed(1)})` : x.plan.type === 'pier' ? `pier@${x.plan.x.toFixed(1)}` : 'heavy')).join(' ')
  return { triangles: line.stats.triangles, supports: n, plans, warnings: line.warnings.length, sample: [...new Set(line.warnings.map((w) => w.replace(/s [\d.]+/, 's …')))].slice(0, 6) }
}

export function run() {
  const fails: Failure[] = []
  const counts: Record<string, number> = {}
  let roads = 0
  const widths = [0, 3, 5, 7, 9, 12, 14, 17, 20, 24, 30, 36, 42, 50, 60]
  const offsets = [-25, -15, -9, -5, -3, -1.5, 0, 1.5, 3, 5, 9, 15, 25]
  const medians = [0, 1, 2.5, 3.8, 5, 6, 8, 12]
  const mOff = [0, -3, 2]
  for (const width of widths)
    for (const offset of offsets)
      for (const median of medians)
        for (const medianOffset of mOff) {
          if (median >= width && median > 0) continue
          const road: RoadSection = { width, offset, median, medianOffset }
          checkPlans(road, road, fails, counts)
          roads++
        }
  // a road that changes along the line: width swinging 4..56 m, drifting off-centre, median opening
  const varying = (s: number): RoadSection => ({ width: 30 + 26 * Math.sin(s / 97), offset: 8 * Math.sin(s / 151), median: Math.max(0, 7 * Math.sin(s / 61)) })
  checkPlans(varying, 'varying', fails, counts)
  // geometry on a few
  const geo: Record<string, unknown>[] = []
  for (const road of [{ width: 0 }, { width: 7 }, { width: 14 }, { width: 17, median: 6 }, { width: 30 }, { width: 30, median: 5 }, { width: 50 }, { width: 50, median: 8 }, { width: 14, offset: 9 }, { width: 22, offset: -6, median: 4, medianOffset: 2 }] as RoadSection[]) {
    geo.push({ road, ...checkGeometry(road, road, fails) })
  }
  geo.push({ road: 'varying', ...checkGeometry(varying, 'varying', fails) })
  return { roads, supportsChecked: Object.values(counts).reduce((a, b) => a + b, 0), counts, geometry: geo, failures: fails.length, firstFailures: fails.slice(0, 25) }
}
