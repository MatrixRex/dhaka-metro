// Rail check of the crossover module (run by crossovercheck.mjs). For every kind and every point
// setting it lays out the rails in plan and asserts:
//  - no two rail heads overlap anywhere (no interpenetrating rails, no coplanar head tops);
//  - every route the points allow has rail under both wheel treads all the way (no gap the tread
//    cannot bridge, at switches, crossings and the diamond);
//  - the flangeway beside the gauge face of both rails of that route is clear (an open blade,
//    a wing, a nose or a check rail never stands in the flange's way);
//  - the crossover is built as a whole line too, with finite geometry, over a road.
import * as T from 'three'
import { MAT_KEYS, type MatKey } from '../../src/stationgen/geom'
import { buildLine, crossoverPlan, routeRails, routeThrough, straightPath, TURNOUT, type CrossoverPlan, type PieceSpec } from '../../src/viaductgen/index'
import type { CrossoverKind, PointState, SwitchId } from '../../src/viaductgen/types'

const W = TURNOUT.head
const STEP = 0.01

interface Fail {
  case: string
  what: string
}

function overlaps(plan: CrossoverPlan, tag: string, fails: Fail[]) {
  let worst = 0
  for (let x = plan.x0 + STEP / 2; x < plan.x1; x += STEP) {
    const sp: [number, number, number][] = []
    plan.heads.forEach((h, i) => {
      const s = h.span(x)
      if (s) sp.push([s[0], s[1], i])
    })
    sp.sort((a, b) => a[0] - b[0])
    for (let i = 1; i < sp.length; i++) {
      const o = sp[i - 1][1] - sp[i][0]
      if (o > worst) worst = o
      if (o > 5e-4) {
        fails.push({ case: tag, what: `heads ${plan.heads[sp[i - 1][2]].kind} and ${plan.heads[sp[i][2]].kind} overlap ${(o * 1000).toFixed(1)} mm at x ${x.toFixed(2)}` })
        return worst
      }
    }
  }
  return worst
}

/** Tread support and flangeways along one route's two rails. */
function routeCheck(plan: CrossoverPlan, id: ReturnType<typeof routeThrough>['route']['id'], tag: string, fails: Fail[]) {
  const rails = routeRails(plan, id)
  let unsupported = 0,
    intrusion = 0
  rails.forEach((r, side) => {
    const g = side === 0 ? 1 : -1 // gauge side: the left rail's is +u
    let run = 0
    for (let x = plan.x0 + STEP / 2; x < plan.x1; x += STEP) {
      const u = r.at(x)
      // tread: from just inside the gauge face to 0.10 m on the field side
      const t0 = Math.min(u + g * 0.02, u - g * 0.1),
        t1 = Math.max(u + g * 0.02, u - g * 0.1)
      // flange: 2 mm to 38 mm beyond the gauge face
      const gf = u + (g * W) / 2
      const f0 = Math.min(gf + g * 0.002, gf + g * 0.038),
        f1 = Math.max(gf + g * 0.002, gf + g * 0.038)
      let tread = 0
      let worst = 0
      for (const h of plan.heads) {
        const s = h.span(x)
        if (!s) continue
        tread = Math.max(tread, Math.min(t1, s[1]) - Math.max(t0, s[0]))
        const inF = Math.min(f1, s[1]) - Math.max(f0, s[0])
        if (inF > worst) worst = inF
      }
      // a planed blade tip may stand a few mm proud of the gauge line over its first metre
      const nearToe = plan.switches.some((sw) => Math.abs(x - sw.toe) < 1.5)
      if (worst > (nearToe ? 0.007 : 5e-4)) {
        intrusion++
        if (intrusion < 4) fails.push({ case: tag, what: `route ${id} rail ${side ? 'R' : 'L'}: flangeway blocked ${(worst * 1000).toFixed(1)} mm at x ${x.toFixed(2)}` })
      }
      if (tread < 0.03) {
        run += STEP
        unsupported += STEP
      } else run = 0
      if (run > 0.02 && run < 0.02 + STEP) fails.push({ case: tag, what: `route ${id} rail ${side ? 'R' : 'L'}: no rail under the tread at x ${x.toFixed(2)}` })
    }
  })
  return { unsupported, intrusion }
}

export function run() {
  const fails: Fail[] = []
  const cases: Record<string, unknown>[] = []
  const KINDS: [CrossoverKind, SwitchId[]][] = [
    ['scissors', ['t0s', 't0e', 't1s', 't1e']],
    ['right', ['t0s', 't1e']],
    ['left', ['t1s', 't0e']],
  ]
  for (const [kind, ids] of KINDS)
    for (let m = 0; m < 1 << ids.length; m++) {
      const points: Partial<Record<SwitchId, PointState>> = {}
      ids.forEach((id, i) => (points[id] = m & (1 << i) ? 'diverging' : 'straight'))
      const tag = `${kind} ${ids.map((id) => `${id}=${points[id]![0]}`).join(' ')}`
      const plan = crossoverPlan({ type: 'crossover', kind, points }, 90)
      const worst = overlaps(plan, tag, fails)
      const routes: string[] = []
      let unsupported = 0
      for (const track of [0, 1] as const)
        for (const dir of [1, -1] as const) {
          const ch = routeThrough(plan, track, dir)
          if (ch.conflict) {
            routes.push(`t${track}${dir > 0 ? '+' : '-'}: blocked (${ch.conflict.split(':')[0]})`)
            continue
          }
          routes.push(`t${track}${dir > 0 ? '+' : '-'}: ${ch.route.id} → t${ch.exit}`)
          unsupported += routeCheck(plan, ch.route.id, `${tag} ${ch.route.id}`, fails).unsupported
        }
      cases.push({
        tag,
        crossings: plan.crossings.length,
        acute: plan.crossings.filter((c) => c.acute).length,
        checkRails: plan.segments.filter((s) => s.kind === 'check').length,
        skippedChecks: plan.skippedChecks,
        worstOverlapMm: +(worst * 1000).toFixed(2),
        unsupportedM: +unsupported.toFixed(2),
        routes,
      })
    }
  // the module in a line, over a road: geometry finite, warnings as expected
  const dummy = Object.fromEntries(MAT_KEYS.map((k) => [k, new T.MeshBasicMaterial()])) as unknown as Record<MatKey, T.Material>
  const lines: Record<string, unknown>[] = []
  for (const [label, specs] of [
    ['common + scissors + common', [{ type: 'common', spans: 1 }, { type: 'crossover' }, { type: 'common', spans: 1 }]],
    ['right, diverging', [{ type: 'crossover', kind: 'right', points: { t0s: 'diverging', t1e: 'diverging' } }]],
    ['too short (2 spans)', [{ type: 'crossover', spans: 2 }]],
  ] as [string, PieceSpec[]][]) {
    const line = buildLine(specs, straightPath(), dummy, { road: { width: 17, median: 6 } })
    let bad = 0
    line.group.traverse((o) => {
      const mesh = o as T.Mesh
      if (!mesh.isMesh) return
      const a = mesh.geometry.attributes.position.array as Float32Array
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) bad++
    })
    if (bad) fails.push({ case: label, what: `${bad} non-finite vertex values` })
    lines.push({ label, triangles: line.stats.triangles, perPiece: line.stats.perPiece.map((p) => `${p.label}: ${(p.triangles / 1000).toFixed(1)}k`), warnings: line.warnings })
    line.dispose()
  }
  return { cases: cases.length, failures: fails.length, firstFailures: fails.slice(0, 30), summary: cases, lines }
}
