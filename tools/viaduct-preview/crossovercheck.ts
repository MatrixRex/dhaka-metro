// Rail check of the crossover module (run by crossovercheck.mjs). For every kind and every point
// setting it lays out the rails in plan and asserts:
//  - no two rail heads overlap anywhere (no interpenetrating rails, no coplanar head tops);
//  - every route the points allow has rail under both wheel treads all the way (no gap the tread
//    cannot bridge, at switches, crossings and the diamond);
//  - the flangeway beside the gauge face of both rails of that route is clear (an open blade,
//    a wing, a nose or a check rail never stands in the flange's way);
//  - the crossover is built as a whole line too, with finite geometry, over a road;
//  - the same for every turnout zone of Agargaon's third track south of the station, straight and set for
//    each turnout in turn, and their lines are built at all three levels of detail;
//  - the same for a crossover and a scissors link between the running lines.
import * as T from 'three'
import { MAT_KEYS, type MatKey } from '../../src/stationgen/geom'
import { buildLine, crossoverPlan, routeRails, routeThrough, straightPath, trackPlans, TURNOUT, type CrossoverPlan, type Path, type PieceSpec } from '../../src/viaductgen/index'
import type { Spread } from '../../src/metro/spread'
import { branchLayout, girdersOf, type Branch, type TrackLayout, type TrackRef } from '../../src/metro/tracks'
import { linkLead } from '../../src/metro/turnout'
import type { CrossoverKind, PointState, SwitchId } from '../../src/viaductgen/types'

const W = TURNOUT.head
const STEP = 0.01

interface Fail {
  case: string
  what: string
}

type Checked = Pick<CrossoverPlan, 'x0' | 'x1' | 'heads'> & { switches: { toe: number }[] }

function overlaps(plan: Checked, tag: string, fails: Fail[]) {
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
function routeCheck(plan: Checked, rails: { at(x: number): number }[], id: string, tag: string, fails: Fail[], from = plan.x0, to = plan.x1) {
  let unsupported = 0,
    intrusion = 0
  rails.forEach((r, side) => {
    const g = side === 0 ? 1 : -1 // gauge side: the left rail's is +u
    let run = 0
    for (let x = from + STEP / 2; x < to; x += STEP) {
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

/** The turnout zones of a layout, and its whole line. */
function layoutCheck(id: string, { layout, specs, path }: { layout: TrackLayout; specs: PieceSpec[]; path: Path }, dummy: Record<MatKey, T.Material>, cases: Record<string, unknown>[], fails: Fail[]) {
  const track = (ref: TrackRef) => layout.tracks.find((t) => t.id === ref)!
  const linkOf = (i: number) => track(layout.switches[i].branch).link
  // every track run straight through, then every turnout set (a crossover's two together)
  const settings: number[][] = [[], ...layout.switches.flatMap((s, i) => (linkOf(i) && s.dir < 0 ? [] : [linkOf(i) ? [i, layout.switches.findIndex((o, j) => j !== i && o.branch === s.branch)] : [i]]))]
  for (const on of settings) {
    const plans = trackPlans(layout, (i) => (on.includes(i) ? 'diverging' : 'straight'))
    for (const w of plans.warnings) fails.push({ case: id, what: w })
    for (const { z0, z1, plan } of plans.zones) {
      const checked: Checked = { x0: plan.x0, x1: plan.x1, heads: plan.heads, switches: layout.switches }
      const tag = `${id} zone ${z0.toFixed(0)} ${on.length ? `turnout ${on.join('+')}` : 'straight'}`
      const worst = overlaps(checked, tag, fails)
      let unsupported = 0,
        routes = 0
      const run = (rails: { at(x: number): number }[], from: number, to: number, what: string) => {
        if (to - from < 1) return
        routes++
        unsupported += routeCheck(checked, rails, what, `${tag} ${what}`, fails, from, to).unsupported
      }
      if (!on.length)
        for (const t of layout.tracks) {
          if (t.link || layout.switches.some((s) => s.branch === t.id)) continue
          run(plans.rails.get(t.id)!, Math.max(z0, t.s0), Math.min(z1, t.s1), `track ${t.id}`)
        }
      else {
        const sw = layout.switches[on[0]]
        if (sw.toe < z0 || sw.toe > z1) continue
        const far = on.length > 1 ? layout.switches[on[1]] : null
        const branch = track(sw.branch)
        const rails = [0, 1].map((side) => {
          const rail = (ref: TrackRef) => plans.rails.get(ref)![side]
          if (sw.dir < 0) return { at: (x: number) => (x < sw.toe ? rail(sw.branch) : rail(sw.main)).at(x) }
          return { at: (x: number) => (x < sw.toe ? rail(sw.main) : far && x > far.toe ? rail(far.main) : rail(sw.branch)).at(x) }
        })
        const a = sw.dir > 0 ? Math.max(z0, track(sw.main).s0) : Math.max(z0, branch.s0)
        const b = far ? Math.min(z1, track(far.main).s1) : sw.dir > 0 ? Math.min(z1, branch.s1) : Math.min(z1, track(sw.main).s1)
        run(rails, a, b, `${sw.main} to ${sw.branch}`)
      }
      cases.push({ tag, crossings: plan.crossings.length, skippedChecks: plan.skippedChecks, worstOverlapMm: +(worst * 1000).toFixed(2), unsupportedM: +unsupported.toFixed(2), routes })
    }
  }
  const line = buildLine(specs, path, dummy, { road: { width: 24, median: 6 }, tracks: layout })
  let bad = 0
  line.group.traverse((o) => {
    const mesh = o as T.Mesh
    if (!mesh.isMesh) return
    const a = mesh.geometry.attributes.position.array as Float32Array
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) bad++
  })
  if (bad) fails.push({ case: id, what: `${bad} non-finite vertex values` })
  const out = { label: `${id} layout`, levels: line.stats.levels.map((l) => ({ triangles: l.triangles, meshes: l.meshes })), perGroup: line.stats.perGroup, warnings: line.warnings }
  line.dispose()
  return out
}

/** Agargaon south of its station, on straight track: a middle track out of the left line to a buffer,
 *  crossed from the right one (the map's mt1 and ml3). Arc lengths from the station's end. */
function agargaon() {
  const length = 390,
    half = 7.09
  const spreads: Spread[] = [{ a: -183, b: 0, north: { length: 90, apart: 60 }, south: { length: 160, apart: 350 } }]
  // two 190 m curves from the left track to the middle of the line
  const R = 190,
    mid = Math.sqrt(R * R - (R - half / 2) ** 2),
    toe = 8.5
  const u = (x: number) => (x < mid ? -half + R - Math.sqrt(R * R - x * x) : x < 2 * mid ? -(R - Math.sqrt(R * R - (2 * mid - x) ** 2)) : 0)
  const pts: [number, number][] = []
  for (let x = 0; x < 2 * mid; x += 2) pts.push([toe + x, u(x)])
  pts.push([toe + 2 * mid, 0], [343.5, 0])
  const branch: Branch = { id: 'mt1', main: 0, dir: 1, pts, end: 343.5, stop: 'buffer' }
  const layout = branchLayout([branch], length, [0.2, length - 0.2], [{ id: 'ml3', kind: 'crossover', from: 1, to: 'mt1', s0: 63.5, s1: 167.4 }], spreads)
  const specs: PieceSpec[] = Array.from({ length: length / 30 }, (_, i) => ({ type: 'deck', length: 30, girders: girdersOf(layout, i * 30, i * 30 + 30, spreads) }))
  return { layout, specs, path: straightPath() }
}

/** A standard link between the running lines of a straight stretch. */
function linked(kind: 'crossover' | 'scissors') {
  const length = 200,
    s0 = 70
  const [a, b] = branchLayout([], length).tracks
  const s1 = s0 + linkLead(b.u(s0) - a.u(s0)).length
  const layout = branchLayout([], length, [0, length], [{ id: 'ml1', kind, from: 0, to: 1, s0, s1 }])
  return { layout, specs: [{ type: 'common', spans: 8 }] as PieceSpec[], path: straightPath() }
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
          unsupported += routeCheck(plan, routeRails(plan, ch.route.id), ch.route.id, `${tag} ${ch.route.id}`, fails).unsupported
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
  lines.push(layoutCheck('agargaon', agargaon(), dummy, cases, fails))
  for (const kind of ['crossover', 'scissors'] as const) lines.push(layoutCheck(`${kind} link`, linked(kind), dummy, cases, fails))
  return { cases: cases.length, failures: fails.length, firstFailures: fails.slice(0, 30), summary: cases, lines }
}
