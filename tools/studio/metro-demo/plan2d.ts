// The demo's 2D layers over the World Map view, and its one Select tool.
import { frameAt } from '../../../src/metro/spline.ts'
import { stationSpec } from '../../../src/stationgen/layout.ts'
import { dimsFor } from '../../../src/stationgen/types.ts'
import { frameLines } from '../../../src/stationgen/structure.ts'
import { mastReach } from '../../../src/viaductgen/layout.ts'
import { PALETTE } from '../worldmap/palette'
import type { DrawContext, MapLayer, Point, WorldMapView } from '../worldmap/view'
import { at, derive, entrancePlace, halfOf, handles, handlesIn, isTrackHit, shiftOf, trackAt, type EditMode, type Hit, type Selection } from './edit.ts'
import { namesOf, type DemoModel } from './model.ts'
import { colourOf, labelOf, path, type Overlay } from './tool.ts'

export const LAYERS = {
  survey: 'Surveyed centre line',
  spans: 'Spans (pillar type)',
  pillars: 'Pillars',
  catenary: 'Catenary masts',
  track: 'Running lines and deck',
  extra: 'Extra tracks',
  stations: 'Station',
  entrances: 'Entrances',
  control: 'Control line and points',
} as const
export type LayerId = keyof typeof LAYERS

export type PlanEnv = {
  model(): DemoModel
  /** What all but the tracks show: while tracks alone are dragged, the model before the drag. */
  settled(): DemoModel
  /** The model before the drag under way, or null. */
  before(): DemoModel | null
  selection(): Selection
  /** The leg or L column being dragged, or null. */
  leg(): Extract<Hit, { kind: 'leg' | 'column' }> | null
  /** The extra track or crossover handle being dragged, or null. */
  track(): Hit | null
  show: Record<LayerId, boolean>
  survey: number[]
  edit(): EditMode
  /** The hover highlight and the placement tool's preview, over everything. */
  overlay(): Overlay
}

/** How solid each layer is while something else is being edited; left out: not drawn. */
const FADE: Record<EditMode, Partial<Record<LayerId, number>>> = {
  line: { survey: 1, spans: 1, pillars: 1, catenary: 1, track: 1, extra: 0.35, stations: 0.35, entrances: 0.35, control: 1 },
  station: { track: 0.35, extra: 0.25, stations: 1, entrances: 1 },
  tracks: { track: 1, extra: 1, stations: 0.35 },
}

/** A line along the curve from s0 to s1, u metres right of it. */
function trace(g: DrawContext, m: DemoModel, s0: number, s1: number, u = 0, start = true) {
  const c = derive(m).curve
  const n = Math.max(1, Math.ceil(Math.abs(s1 - s0) / 3))
  for (let i = 0; i <= n; i++) {
    const p = at(c, s0 + ((s1 - s0) * i) / n, u)
    if (i === 0 && start) g.ctx.moveTo(p.x, p.z)
    else g.ctx.lineTo(p.x, p.z)
  }
}

/** A line following `u(s)` across the curve, broken where it is null. */
function follow(g: DrawContext, m: DemoModel, u: (s: number) => number | null) {
  const c = derive(m).curve
  const n = Math.ceil(c.length / 3)
  let on = false
  g.ctx.beginPath()
  for (let i = 0; i <= n; i++) {
    const s = (c.length * i) / n,
      v = u(s)
    if (v !== null) {
      const p = at(c, s, v)
      if (on) g.ctx.lineTo(p.x, p.z)
      else g.ctx.moveTo(p.x, p.z)
    }
    on = v !== null
  }
}

/** The two running lines, and every girder's deck edges. */
function traceTracks(g: DrawContext, m: DemoModel, colour: string, width: number, dash: number[] = []) {
  for (const side of [-1, 1]) {
    follow(g, m, (s) => side * trackAt(m, s))
    stroke(g, colour, width, dash)
  }
  const d = derive(m)
  g.ctx.beginPath()
  for (const p of d.pieces)
    for (const run of p.girders) {
      const edge = (s: number, side: -1 | 1) => {
        const b = run.params(s)
        return b.c + side * b.e
      }
      const n = Math.max(1, Math.ceil((run.b - run.a) / 3))
      for (const side of [-1, 1] as const)
        for (let i = 0; i <= n; i++) {
          const s = run.a + ((run.b - run.a) * i) / n,
            q = at(d.curve, s, edge(s, side))
          if (i) g.ctx.lineTo(q.x, q.z)
          else g.ctx.moveTo(q.x, q.z)
        }
      for (const s of [run.a, run.b]) {
        const a = at(d.curve, s, edge(s, -1)),
          b = at(d.curve, s, edge(s, 1))
        g.ctx.moveTo(a.x, a.z)
        g.ctx.lineTo(b.x, b.z)
      }
    }
  // dark under light, so the edges read over any imagery
  stroke(g, 'rgba(8,10,14,0.85)', 4 * g.px, dash)
  stroke(g, '#ffe6a3', 1.8 * g.px, dash)
}

/** The deck as one faint shape: where tracks can stand. */
function fillDeck(g: DrawContext, m: DemoModel) {
  const d = derive(m)
  g.ctx.beginPath()
  for (const p of d.pieces)
    for (const run of p.girders) {
      const n = Math.max(1, Math.ceil((run.b - run.a) / 3))
      for (let i = 0; i <= 2 * n + 1; i++) {
        const back = i > n,
          s = run.a + ((run.b - run.a) * (back ? 2 * n + 1 - i : i)) / n,
          box = run.params(s),
          q = at(d.curve, s, box.c + (back ? 1 : -1) * box.e)
        if (i) g.ctx.lineTo(q.x, q.z)
        else g.ctx.moveTo(q.x, q.z)
      }
      g.ctx.closePath()
    }
  g.ctx.fillStyle = 'rgba(225,230,240,0.3)'
  g.ctx.fill()
}

/** Tracks mode: each track one line with its own colour and name. */
function traceNamed(g: DrawContext, m: DemoModel, sel: Selection) {
  const d = derive(m)
  const picked = (id: unknown) => (sel?.type === 'track' || sel?.type === 'link') && sel.id === id
  for (const t of d.layout.tracks) {
    g.ctx.beginPath()
    for (const q of path(m, t)) g.ctx.lineTo(q.x, q.z)
    if (picked(t.id)) stroke(g, PALETTE.selection.accent, Math.max(1.6, 9 * g.px))
    stroke(g, 'rgba(8,10,14,0.85)', Math.max(0.8, 5 * g.px))
    stroke(g, colourOf(m, t.id), Math.max(0.5, 2.6 * g.px))
    for (const [kind, s] of [
      [t.start, t.s0],
      [t.end, t.s1],
    ] as const) {
      if (kind !== 'buffer') continue
      patch(g, m, s - 0.6, s + 0.6, t.u(s) - 1.4, t.u(s) + 1.4)
      g.ctx.fillStyle = '#ff5c5c'
      g.ctx.fill()
    }
    // the name a third along, clear of the station's own label
    const half = m.station.length / 2
    let s = t.link ? (t.s0 + t.s1) / 2 : t.s0 + (t.s1 - t.s0) * (t.id === 1 ? 0.3 : 0.22)
    if (!t.link && Math.abs(s - d.centre) < half) s = d.centre + half + 25
    const p = at(d.curve, Math.min(t.s1, Math.max(t.s0, s)), t.u(Math.min(t.s1, Math.max(t.s0, s))))
    g.label(labelOf(m, t.id), p.x, p.z, { fill: colourOf(m, t.id), size: 15 })
  }
}

/** The extra tracks and crossovers, their toes and buffer stops. */
function traceExtra(g: DrawContext, m: DemoModel, sel: Selection) {
  const d = derive(m)
  for (const t of d.layout.tracks) {
    if (typeof t.id === 'number') continue
    g.ctx.beginPath()
    const n = Math.max(1, Math.ceil((t.s1 - t.s0) / 3))
    for (let i = 0; i <= n; i++) {
      const s = t.s0 + ((t.s1 - t.s0) * i) / n,
        q = at(d.curve, s, t.u(s))
      g.ctx.lineTo(q.x, q.z)
    }
    const picked = (sel?.type === 'track' || sel?.type === 'link') && sel.id === t.id
    stroke(g, 'rgba(8,10,14,0.8)', Math.max(0.5, 4 * g.px))
    stroke(g, picked ? PALETTE.selection.accent : '#ff9a2e', Math.max(0.35, 2 * g.px))
    for (const [kind, s] of [
      [t.start, t.s0],
      [t.end, t.s1],
    ] as const) {
      if (kind !== 'buffer') continue
      patch(g, m, s - 0.6, s + 0.6, t.u(s) - 1.4, t.u(s) + 1.4)
      g.ctx.fillStyle = '#ff5c5c'
      g.ctx.fill()
    }
  }
  if (!m.tracks.length && !m.links.length) return
  for (const sw of d.layout.switches) {
    // the toe: a wedge opening the way the branch leaves
    const main = d.layout.tracks.find((t) => t.id === sw.main)!
    const tip = at(d.curve, sw.toe, main.u(sw.toe)),
      a = at(d.curve, sw.toe + sw.dir * 7, main.u(sw.toe + sw.dir * 7) + sw.sigma * 1.3),
      b = at(d.curve, sw.toe + sw.dir * 7, main.u(sw.toe + sw.dir * 7))
    g.ctx.beginPath()
    g.ctx.moveTo(tip.x, tip.z)
    g.ctx.lineTo(a.x, a.z)
    g.ctx.lineTo(b.x, b.z)
    g.ctx.closePath()
    g.ctx.fillStyle = '#ff9a2e'
    g.ctx.fill()
  }
}

function stroke(g: DrawContext, colour: string, width: number, dash: number[] = []) {
  g.ctx.strokeStyle = colour
  g.ctx.lineWidth = width
  g.ctx.setLineDash(dash)
  g.ctx.stroke()
  g.ctx.setLineDash([])
}

/** A rectangle of the line's own space: s along, u across. */
function patch(g: DrawContext, m: DemoModel, s0: number, s1: number, u0: number, u1: number) {
  g.ctx.beginPath()
  trace(g, m, s0, s1, u0)
  trace(g, m, s1, s0, u1, false)
  g.ctx.closePath()
}

function dot(g: DrawContext, x: number, z: number, r: number, fill: string, line: string = PALETTE.handle.outline) {
  g.ctx.beginPath()
  g.ctx.arc(x, z, r * g.px, 0, Math.PI * 2)
  g.ctx.fillStyle = fill
  g.ctx.fill()
  stroke(g, line, 1.5 * g.px)
}

export function planLayers(env: PlanEnv): MapLayer[] {
  const layer = (id: LayerId, draw: (g: DrawContext, m: DemoModel) => void, model = env.settled): MapLayer => ({
    id,
    draw: (g) => {
      const solid = FADE[env.edit()][id]
      if (!env.show[id] || !solid) return
      g.ctx.globalAlpha = solid
      draw(g, model())
    },
  })

  return [
    layer('survey', (g) => {
      g.ctx.beginPath()
      for (let i = 0; i < env.survey.length; i += 2) g.ctx.lineTo(env.survey[i], env.survey[i + 1])
      stroke(g, '#b8bcc6', Math.max(0.3, 1.5 * g.px), [6 * g.px, 6 * g.px])
    }),
    layer('spans', (g, m) => {
      const d = derive(m),
        sel = env.selection()
      for (const r of d.spans) {
        const colours = PALETTE.section[r.span.pier === 'portal' ? 'portal' : r.span.pier === 'heavy' ? 'heavy' : 'pier']
        const picked = sel?.type === 'span' && sel.i === r.i
        g.ctx.beginPath()
        trace(g, m, r.s0, r.s1)
        g.ctx.lineCap = 'butt'
        stroke(g, picked ? 'rgba(0,229,255,0.55)' : colours.fill, 13)
        for (const s of [r.s0, r.s1]) {
          const a = at(d.curve, s, -10),
            b = at(d.curve, s, 10)
          g.ctx.beginPath()
          g.ctx.moveTo(a.x, a.z)
          g.ctx.lineTo(b.x, b.z)
          stroke(g, colours.stroke, 1.5 * g.px)
        }
        // the station says enough where it stands
        if (g.cam.scale > 0.8 && r.s1 - r.s0 > 25 && Math.abs((r.s0 + r.s1) / 2 - d.centre) > m.station.length / 2) {
          const p = at(d.curve, (r.s0 + r.s1) / 2, -16)
          g.label(`ms${r.i + 1}${r.span.pier === 'pier' ? '' : ' ' + r.span.pier}`, p.x, p.z, { fill: colours.stroke })
        }
      }
    }),
    layer('pillars', (g, m) => {
      const d = derive(m),
        sel = env.selection()
      for (const { i, k, s, plan } of d.pillars) {
        const colours = plan.type === 'portal' ? PALETTE.section.portal : plan.type === 'heavy' ? PALETTE.section.heavy : PALETTE.section.pier
        const picked = sel?.type === 'pillar' && sel.i === i && sel.k === k
        if (plan.type === 'portal' || (plan.type === 'pier' && plan.l)) {
          const [u0, u1] = plan.type === 'pier' ? plan.head : plan.type === 'portal' ? [plan.legs[0], plan.legs[plan.legs.length - 1]] : [0, 0]
          patch(g, m, s - 0.5, s + 0.5, u0, u1)
          g.ctx.fillStyle = picked ? PALETTE.selection.accent : colours.stroke
          g.ctx.fill()
        }
        for (const [u0, u1] of plan.footprints) {
          patch(g, m, s - 1.1, s + 1.1, u0, u1)
          g.ctx.fillStyle = picked ? PALETTE.selection.accent : plan.type === 'heavy' ? PALETTE.section.heavy.stroke : '#e8edf2'
          g.ctx.fill()
          stroke(g, '#20242c', 1.2 * g.px)
        }
        if (plan.warnings.length) {
          const p = at(d.curve, s, plan.footprints[0][0])
          g.label('!', p.x, p.z, { fill: '#ff5c5c', size: 13 })
        }
      }
    }),
    layer('catenary', (g, m) => {
      const d = derive(m)
      for (const { s, piece } of d.masts) {
        const arm = (u0: number, u1: number) => {
          const a = at(d.curve, s, u0),
            b = at(d.curve, s, u1)
          g.ctx.beginPath()
          g.ctx.moveTo(a.x, a.z)
          g.ctx.lineTo(b.x, b.z)
          stroke(g, '#ff8fd6', 1.6 * g.px)
          return [a, b]
        }
        if (piece.spec.type === 'split' || piece.spec.type === 'portal')
          for (const [u0, u1] of mastReach(piece, s).arms) {
            const [a] = arm(u0, u1)
            dot(g, a.x, a.z, 3, '#ff8fd6')
          }
        else if (piece.ohe === 'portal') for (const p of arm(-5.4, 5.4)) dot(g, p.x, p.z, 3, '#ff8fd6')
        else {
          const [a] = arm(piece.oheSide * 5.4, -piece.oheSide * 2.15)
          dot(g, a.x, a.z, 3, '#ff8fd6')
        }
      }
    }),
    layer('track', (g, m) => (env.edit() === 'tracks' ? fillDeck(g, m) : traceTracks(g, m, PALETTE.track, Math.max(0.35, 1.4 * g.px))), env.model),
    layer('extra', (g, m) => (env.edit() === 'tracks' ? traceNamed(g, m, env.selection()) : traceExtra(g, m, env.selection())), env.model),
    layer('stations', (g, m) => {
      const d = derive(m),
        half = m.station.length / 2,
        s0 = d.centre - half,
        s1 = d.centre + half,
        wide = halfOf(m)
      patch(g, m, s0, s1, -wide, wide)
      g.ctx.fillStyle = 'rgba(61,139,253,0.14)'
      g.ctx.fill()
      stroke(g, env.selection()?.type === 'station' ? PALETTE.selection.accent : PALETTE.station.stroke, 2 * g.px)
      const names = namesOf(m)
      const spec = stationSpec(m.station.kind, { ...names, north: names, south: names }, { ...dimsFor(m.station.kind), length: m.station.length, bay: m.station.length / 24 })
      for (const p of spec.platforms) {
        patch(g, m, s0 + 2, s1 - 2, p.x0 + 0.3, p.x1 - 0.3)
        g.ctx.fillStyle = 'rgba(158,197,255,0.22)'
        g.ctx.fill()
        stroke(g, 'rgba(158,197,255,0.6)', g.px)
      }
      if (env.edit() === 'tracks') return g.label('station', at(d.curve, d.centre, 0).x, at(d.curve, d.centre, 0).z, { fill: PALETTE.station.label, size: 12 })
      // the three rows of columns: both facades and the middle
      for (const z of frameLines(spec))
        for (const u of [-(wide - 0.2), 0, wide - 0.2]) {
          const s = d.centre - z
          patch(g, m, s - 0.65, s + 0.65, u - 0.62, u + 0.62)
          g.ctx.fillStyle = PALETTE.station.label
          g.ctx.fill()
        }
      // clear of the move handle beside the middle
      const f = frameAt(d.curve, d.centre - half / 4)
      g.label(`${names.en} · ${m.station.length} m`, f.x, f.z, { fill: PALETTE.station.label, size: 12 })
    }),
    layer('entrances', (g, m) => {
      const d = derive(m),
        sel = env.selection()
      for (const e of m.station.entrances) {
        const s = d.centre + e.along
        const from = at(d.curve, s, e.side * halfOf(m)),
          p = entrancePlace(d, e)
        const picked = sel?.type === 'entrance' && sel.id === e.id
        g.ctx.beginPath()
        g.ctx.moveTo(from.x, from.z)
        g.ctx.lineTo(p.x, p.z)
        stroke(g, PALETTE.footbridge.stroke, 3.2)
        // the flight runs towards the middle of the station for dir +1 (stairs), both ways for a double
        const runs = e.type === 'lift' ? [] : e.type === 'double-stair' ? [-1, 1] : [-e.dir]
        for (const r of runs) {
          const a = s + r * 1.8,
            b = s + r * 15
          patch(g, m, Math.min(a, b), Math.max(a, b), e.side * e.out - 1.6, e.side * e.out + 1.6)
          g.ctx.fillStyle = PALETTE.footbridge.fill
          g.ctx.fill()
          stroke(g, PALETTE.footbridge.stroke, 1.5 * g.px)
          // treads, or the arrows of an escalator
          for (let k = 3.5; k < 15; k += e.type === 'escalator' ? 4 : 1.6) {
            const q = s + r * k
            g.ctx.beginPath()
            if (e.type === 'escalator') {
              trace(g, m, q, q + r * 1.6, e.side * e.out - 1)
              trace(g, m, q + r * 1.6, q, e.side * e.out, false)
              trace(g, m, q, q, e.side * e.out + 1, false)
            } else {
              trace(g, m, q, q, e.side * e.out - 1.6)
              trace(g, m, q, q, e.side * e.out + 1.6, false)
            }
            stroke(g, PALETTE.footbridge.stroke, g.px)
          }
        }
        patch(g, m, s - 1.8, s + 1.8, e.side * e.out - 1.8, e.side * e.out + 1.8)
        g.ctx.fillStyle = picked ? PALETTE.selection.accent : PALETTE.footbridge.stroke
        g.ctx.fill()
        if (e.lifts) {
          const q = at(d.curve, s - (e.type === 'lift' ? 0 : -e.dir * 3.5), e.side * e.out)
          g.ctx.beginPath()
          g.ctx.arc(q.x, q.z, 1.7, 0, Math.PI * 2)
          g.ctx.fillStyle = '#7fd0ff'
          g.ctx.fill()
          stroke(g, '#08324a', g.px)
        }
        const l = at(d.curve, s, e.side * (e.out + 6))
        g.label(e.id, l.x, l.z, { fill: PALETTE.footbridge.stroke, size: 13 })
      }
    }),
    layer('control', (g, m) => {
      g.ctx.beginPath()
      for (const p of m.points) g.ctx.lineTo(p.x, p.z)
      stroke(g, '#4de3c4', 1.5 * g.px, [8 * g.px, 4 * g.px])
      g.ctx.beginPath()
      trace(g, m, 0, derive(m).curve.length)
      stroke(g, '#4de3c4', 2 * g.px)
    }),
    {
      id: 'ghost',
      draw: (g) => {
        const before = env.before()
        // a track drag shows its own tracks and deck, live
        if (!before || env.track()) return
        const m = env.model()
        g.ctx.beginPath()
        trace(g, before, 0, derive(before).curve.length)
        stroke(g, '#ffffff', 2 * g.px, [7 * g.px, 5 * g.px])
        // where the tracks will be
        if (m.station.kind === 'island') traceTracks(g, m, '#00e5ff', 2 * g.px)
        const shift = shiftOf(derive(before).curve, derive(m).curve)
        const sel = env.selection()
        const p = sel?.type === 'point' ? m.points.find((q) => q.id === sel.id) : m.station
        if (p && shift > 0.05) g.label(`shift ${shift.toFixed(1)} m`, p.x, p.z, { dy: -22, fill: '#ffd23f', size: 12 })
      },
    },
    {
      id: 'handles',
      draw: (g) => {
        const m = env.model(),
          sel = env.selection()
        for (const h of handlesIn(m, env.edit(), sel)) {
          const { hit } = h
          if (hit.kind === 'point') {
            if (env.show.control) dot(g, h.x, h.z, 5, sel?.type === 'point' && sel.id === hit.id ? PALETTE.selection.accent : PALETTE.handle.vertex)
          } else if (hit.kind === 'track-point' || hit.kind === 'track-end' || hit.kind === 'link') {
            const picked = (sel?.type === 'track' || sel?.type === 'link') && sel.id === hit.id
            if (env.show.extra) dot(g, h.x, h.z, hit.kind === 'track-point' ? 4.5 : 5, picked ? PALETTE.selection.accent : hit.kind === 'track-point' ? '#ff9a2e' : hit.kind === 'link' ? '#ff6bd0' : '#ffd23f')
          } else if (hit.kind === 'entrance') {
            if (env.show.entrances) dot(g, h.x, h.z, 4, PALETTE.handle.vertex)
          } else if (hit.kind === 'leg' || hit.kind === 'column' || hit.kind === 'pillar') {
            if (env.show.pillars) dot(g, h.x, h.z, 4, PALETTE.section.portal.stroke)
          } else if (env.show.stations) {
            dot(g, h.x, h.z, 6, hit.kind === 'move' ? PALETTE.selection.accent : hit.kind === 'approach' ? '#ffd23f' : '#9ec5ff')
            if (hit.kind === 'approach') g.label(`${hit.side} ${m.station[hit.side]!.length} m`, h.x, h.z, { dy: -13, size: 10 })
            if (hit.kind === 'move') g.label('move', h.x, h.z, { dy: -13, size: 10 })
          }
        }
        const t = env.track()
        if (t && env.before() && isTrackHit(t)) {
          const h = handles(m).find((q) => 'id' in q.hit && 'id' in t && q.hit.id === t.id && q.hit.kind === (t.kind === 'track' ? 'track-point' : t.kind) && (t.kind !== 'track-point' || (q.hit.kind === 'track-point' && q.hit.i === t.i)) && (t.kind !== 'track-end' || (q.hit.kind === 'track-end' && q.hit.which === t.which)))
          if (h && t.kind !== 'track') g.label(trackText(m, t), h.x, h.z, { dy: -16, fill: '#ffd23f', size: 12 })
        }
        const drag = env.leg()
        if (!drag) return
        const h = handles(m).find((q) => (q.hit.kind === 'leg' || q.hit.kind === 'column') && q.hit.kind === drag.kind && q.hit.i === drag.i && q.hit.k === drag.k && (q.hit.kind !== 'leg' || (drag.kind === 'leg' && q.hit.side === drag.side)))
        const text = dragText(m, drag)
        if (h) g.label(text, h.x, h.z, { dy: -16, fill: '#ffd23f', size: 12 })
      },
    },
    {
      id: 'overlay',
      draw: (g) => {
        const o = env.overlay()
        for (const l of o.lines) {
          g.ctx.beginPath()
          for (const q of l.pts) g.ctx.lineTo(q.x, q.z)
          const w = Math.max(l.width * 0.6, l.width * 3 * g.px)
          const dash = l.dashed ? [7 * g.px, 6 * g.px] : []
          stroke(g, 'rgba(8,10,14,0.7)', w + 2.5 * g.px, dash)
          stroke(g, l.colour, w, dash)
        }
        for (const l of o.labels) g.label(l.text, l.x, l.z, { dy: -20, fill: l.colour, size: 13 })
      },
    },
  ]
}

/** What a dragged track handle reads. */
export function trackText(m: DemoModel, hit: Hit) {
  if (hit.kind === 'track-point') {
    const p = m.tracks.find((t) => t.id === hit.id)!.points[hit.i]
    return `${p.at.toFixed(1)} m along, ${p.u.toFixed(1)} m across`
  }
  if (hit.kind === 'track-end') {
    const e = m.tracks.find((t) => t.id === hit.id)![hit.which]
    return 'at' in e ? `${e.kind} at ${e.at.toFixed(1)} m` : e.kind
  }
  return hit.kind === 'link' ? `toe at ${m.links.find((l) => l.id === hit.id)!.at.toFixed(1)} m` : ''
}

/** What a dragged leg or column reads. */
export function dragText(m: DemoModel, drag: Extract<Hit, { kind: 'leg' | 'column' }>) {
  const set = m.points[drag.i].span.pillars[drag.k] ?? {}
  if (drag.kind === 'column') return `column ${(set.side ?? 1) < 0 ? 'left' : 'right'} ${set.out?.toFixed(1)} m`
  return `${drag.side < 0 ? 'left' : 'right'} leg ${(drag.side < 0 ? set.legLeft : set.legRight)?.toFixed(1)} m`
}

/** The mode's round handle nearest the pointer, within `tol` metres; the first kind listed wins. */
export function handleAt(m: DemoModel, p: Point, tol: number, show: Record<LayerId, boolean>, mode: EditMode, sel: Selection): Hit | null {
  for (const group of ['entrance', 'station', 'track', 'point', 'leg'] as const) {
    let best = tol,
      hit: Hit | null = null
    for (const h of handlesIn(m, mode, sel)) {
      const k = h.hit.kind
      const is = k === 'entrance' || k === 'point' || k === 'leg' ? k : k === 'column' ? 'leg' : k === 'track-point' || k === 'track-end' || k === 'link' ? 'track' : 'station'
      if (is !== group || !show[is === 'entrance' ? 'entrances' : is === 'point' ? 'control' : is === 'leg' ? 'pillars' : is === 'track' ? 'extra' : 'stations']) continue
      const d = Math.hypot(h.x - p.x, h.z - p.z)
      if (d < best) {
        best = d
        hit = h.hit
      }
    }
    if (hit) return hit
  }
  return null
}

/** Pan and zoom that show the whole demo stretch. */
export function fitView(view: WorldMapView, m: DemoModel) {
  const xs = m.points.map((p) => p.x),
    zs = m.points.map((p) => p.z)
  const w = Math.max(...xs) - Math.min(...xs) + 90,
    h = Math.max(...zs) - Math.min(...zs) + 90
  view.centreOn((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...zs) + Math.min(...zs)) / 2, Math.min(view.host.clientWidth / w, view.host.clientHeight / h) || 1)
}
