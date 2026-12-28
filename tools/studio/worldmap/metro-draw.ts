// The metro line of the map data: its control line, the curve, the stations and the pillars. Built
// from the layers when first drawn, the pillars again when they are edited or dragged.
import { PILLAR_FROM } from '../../../src/metro/height.ts'
import { centreCurve, chainPoints } from '../../../src/metro/line.ts'
import { curveChange } from '../../../src/metro/line-edit.ts'
import { frameAt, nearest } from '../../../src/metro/spline.ts'
import type { YardTrack } from '../../../src/metro/yard.ts'
import { geometryOf, pillarParts, placeOf } from '../../../src/metro/edit.ts'
import { stationArc } from '../../../src/metro/station-edit.ts'
import { stationSpec } from '../../../src/stationgen/layout.ts'
import { UTTARA, uttaraSpec } from '../../../src/stationgen/uttara.ts'
import { dimsFor } from '../../../src/stationgen/types.ts'
import { DIM } from '../../../src/viaductgen/kit.ts'
import { lineMasts } from '../../../src/viaductgen/plan.ts'
import type { MetroGeometry } from '../../../src/metro/plan-input.ts'
import { beside, entranceRings, entranceSpot, metroData, planInput, shownStation, stationOutline, widerAt, yardOf } from './metro-edit'
import type { DrawContext, MapLayer } from './view'
import type { MapStore } from './store'
import { PALETTE } from './palette'

/** A drawn track: its bed and its two rails, or one line from far off. */
const trackPaths = new WeakMap<YardTrack, { centre: Path2D; rails: Path2D }>()
function trackPath(t: YardTrack) {
  let made = trackPaths.get(t)
  if (made) return made
  const c = t.curve
  const n = c.xz.length / 2
  const rails = new Path2D()
  for (const side of [-0.75, 0.75]) {
    for (let i = 0; i < n; i++) {
      const f = frameAt(c, i * c.step)
      if (i) rails.lineTo(f.x - f.dz * side, f.z + f.dx * side)
      else rails.moveTo(f.x - f.dz * side, f.z + f.dx * side)
    }
  }
  trackPaths.set(t, (made = { centre: pathOf(c.xz), rails }))
  return made
}

export type MetroId = 'metroTracks' | 'metroDeck' | 'metroMasts' | 'metroCurve' | 'metroControl' | 'metroStations' | 'metroPillars' | 'metroEntrances'

/** A line through x, z pairs, without those from `skip[0]` to `skip[1]`. */
function pathOf(xz: readonly number[], skip?: [number, number]) {
  const path = new Path2D()
  let pen = false
  for (let i = 0; i < xz.length; i += 2) {
    if (skip && i >= skip[0] && i < skip[1]) pen = false
    else {
      if (pen) path.lineTo(xz[i], xz[i + 1])
      else path.moveTo(xz[i], xz[i + 1])
      pen = true
    }
  }
  return path
}

/** Under this the track is drawn as lying on the ground. */
const GROUND_UNDER = 1.5

/** The deck is drawn and culled in pieces of about this length. */
const DECK_PIECE = 200

/** Arc of the centre line beside a surveyed chainage: chainage(arc) turned round, from samples of it. */
const arcTables = new WeakMap<MetroGeometry, (s: number) => number>()
function arcAt(g: MetroGeometry) {
  let made = arcTables.get(g)
  if (made) return made
  const n = Math.ceil(g.centre.length / 50)
  const arcs = Array.from({ length: n + 1 }, (_, i) => (g.centre.length * i) / n)
  const at = arcs.map((a) => g.chainage(a))
  made = (s) => {
    let lo = 0,
      hi = n
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (at[m] <= s) lo = m
      else hi = m
    }
    return arcs[lo] + ((arcs[hi] - arcs[lo]) * (s - at[lo])) / (at[hi] - at[lo] || 1)
  }
  arcTables.set(g, made)
  return made
}

export function createMetroLayers(store: MapStore, shown: (id: MetroId) => boolean, redraw: () => void) {
  /** The deck from sample `a` on, `per` of them: stroked at its usual width, or where the tracks stand
   *  apart its own outline and edges. */
  function deckPiece(centre: ReturnType<typeof centreCurve>, a: number, per: number, wider: (arc: number) => number) {
    const xz = centre.xz.slice(2 * a, 2 * Math.min(centre.xz.length / 2, a + per + 1))
    const out: number[] = []
    for (let i = 0; i < xz.length; i += 2) out.push(wider((a + i / 2) * centre.step))
    const tracks = new Path2D()
    const beside = (i: number, u: number) => {
      const j = Math.max(0, i - 2),
        k = Math.min(xz.length - 2, i + 2)
      const dx = xz[k] - xz[j],
        dz = xz[k + 1] - xz[j + 1],
        len = Math.hypot(dx, dz) || 1
      return [xz[i] - (dz / len) * u, xz[i + 1] + (dx / len) * u] as const
    }
    for (const side of [-1, 1]) for (let i = 0; i < xz.length; i += 2) tracks[i ? 'lineTo' : 'moveTo'](...beside(i, side * (DIM.track + out[i / 2])))
    let wide: { fill: Path2D; edges: Path2D } | undefined
    if (out.some((v) => v > 0.01)) {
      const fill = new Path2D(),
        edges = new Path2D()
      const sides = [-1, 1].map((side) => Array.from({ length: xz.length / 2 }, (_, i) => beside(2 * i, side * (DIM.parapetOuter + out[i]))))
      for (const side of sides) side.forEach((p, i) => edges[i ? 'lineTo' : 'moveTo'](...p))
      ;[...sides[0], ...sides[1].reverse()].forEach((p, i) => fill[i ? 'lineTo' : 'moveTo'](...p))
      fill.closePath()
      wide = { fill, edges }
    }
    const reach = Math.max(...out)
    const xs = xz.filter((_, i) => i % 2 === 0),
      zs = xz.filter((_, i) => i % 2 === 1)
    const box: [number, number, number, number] = [Math.min(...xs) - reach, Math.min(...zs) - reach, Math.max(...xs) + reach, Math.max(...zs) + reach]
    return { box, from: a, deck: pathOf(xz), wide, tracks }
  }
  /** While an island station is dragged: the pieces its spread reaches or reached, made as shown. */
  let remade: { rev: number; pieces: Map<number, ReturnType<typeof deckPiece>> } | undefined
  function stationDrag(b: NonNullable<ReturnType<typeof build>>) {
    if (remade?.rev === store.previewRev) return remade.pieces
    const pieces = new Map<number, ReturnType<typeof deckPiece>>()
    const held = [...store.previews.values()].filter((p) => p.target.layer === 'metroStations')
    if (held.length) {
      const d = metroData(store)
      const now = { ...d, stations: d.stations.map((st) => shownStation(store, st.id)!) }
      const was = widerAt(d),
        is = widerAt(now)
      for (const p of b.pieces) {
        const at = Array.from({ length: 9 }, (_, i) => (p.from + (b.per * i) / 8) * b.centre.step)
        if (at.some((s) => Math.abs(was(s) - is(s)) > 0.01)) pieces.set(p.from, deckPiece(b.centre, p.from, b.per, is))
      }
    }
    remade = { rev: store.previewRev, pieces }
    return pieces
  }
  function build() {
    const { metroPoints, metroSpans } = store.state
    const chain = chainPoints(metroPoints.features, metroSpans.features)
    const centre = centreCurve(chain)
    const curve = pathOf(centre.xz)
    const control = pathOf(chain.flatMap((p) => [p.x, p.z]))
    // The deck and its two tracks, in pieces with their boxes so that only those in view are drawn.
    const count = centre.xz.length / 2
    const per = Math.max(2, Math.round(DECK_PIECE / centre.step))
    const wider = widerAt(metroData(store))
    const pieces = Array.from({ length: Math.ceil((count - 1) / per) }, (_, i) => deckPiece(centre, i * per, per, wider))
    // Where each span starts and ends, across the deck.
    const ticks = centre.sAt.map((s) => {
      const f = frameAt(centre, s)
      return [beside(f, -DIM.parapetOuter - 3), beside(f, DIM.parapetOuter + 3)] as const
    })
    // Where the line is low: on a ramp, and on the ground.
    const low = (from: number, to: number) => {
      const path = new Path2D()
      let pen = false
      centre.h?.forEach((h, i) => {
        if (h < from || h >= to) pen = false
        else {
          path[pen ? 'lineTo' : 'moveTo'](centre.xz[2 * i], centre.xz[2 * i + 1])
          pen = true
        }
      })
      return path
    }
    return { chain, centre, curve, control, pieces, per, ticks, ramp: low(GROUND_UNDER, PILLAR_FROM), ground: low(0, GROUND_UNDER) }
  }
  /** The platforms of the stations as shown, as the station kit lays them out. */
  function buildPlatforms() {
    const g = geometryOf(metroData(store))
    return store.state.metroStations.features.map((f) => {
      const st = shownStation(store, f.id)!
      const names = { en: st.en, bn: st.bn }
      const signs = { ...names, north: names, south: names }
      const spec = st.model ? uttaraSpec(signs, UTTARA, st.length) : stationSpec(st.kind, signs, dimsFor(st.kind, st.length))
      const dims = spec.dims
      const mid = stationArc(g, st)
      /** The part of the platforms `half` metres either side of the middle. */
      const slabs = (half: number) => {
        const path = new Path2D()
        const n = Math.ceil(half / 4)
        for (const p of spec.platforms) {
          const side = (u: number) => Array.from({ length: n + 1 }, (_, i) => beside(frameAt(g.centre, mid + half * ((2 * i) / n - 1)), u))
          ;[...side(p.x0), ...side(p.x1).reverse()].forEach((q, i) => path[i ? 'lineTo' : 'moveTo'](q.x, q.z))
          path.closePath()
        }
        return path
      }
      // The lines behind the platform walls of a station with its own model.
      let service: Path2D | undefined
      if (st.model) {
        service = new Path2D()
        const n = Math.ceil(st.length / 4)
        for (const u of [-UTTARA.outer, UTTARA.outer])
          for (let i = 0; i <= n; i++) {
            const q = beside(frameAt(g.centre, mid + st.length * (i / n - 0.5)), u)
            service[i ? 'lineTo' : 'moveTo'](q.x, q.z)
          }
      }
      // The floor runs the length of the box; the public part is where the doors are.
      return { st, floor: slabs(st.length / 2 - 0.3), platform: slabs(dims.platformHalf), service, length: 2 * dims.platformHalf }
    })
  }
  /** Every catenary mast as shown: its place, its booms and its poles. */
  function buildMasts() {
    const g = geometryOf(metroData(store))
    const arc = arcAt(g)
    return lineMasts(planInput(store, true)).map(({ s, poles, arms }) => {
      const f = frameAt(g.centre, arc(s))
      return { x: f.x, z: f.z, arms: arms.map(([a, b]) => [beside(f, a), beside(f, b)] as const), poles: poles.map((u) => beside(f, u)) }
    })
  }
  function buildPillars() {
    const d = metroData(store, true)
    const g = geometryOf(d)
    return d.pillars.flatMap((pillar) => {
      const f = placeOf(g, pillar)
      if (!f) return []
      const { x, z, dx, dz } = f
      /** The place u metres right of the centre line, `along` metres ahead. */
      const at = (u: number, along = 0) => [x - dz * u + dx * along, z + dx * u + dz * along] as const
      const body = new Path2D(),
        beam = new Path2D()
      const parts = pillarParts(pillar)
      for (const { u, width, length } of parts) {
        ;[at(u - width / 2, -length / 2), at(u + width / 2, -length / 2), at(u + width / 2, length / 2), at(u - width / 2, length / 2)].forEach((p, i) => (i ? body.lineTo(...p) : body.moveTo(...p)))
        body.closePath()
      }
      const bar = (a: number, b: number) => {
        beam.moveTo(...at(a))
        beam.lineTo(...at(b))
      }
      if (pillar.left !== undefined && pillar.right !== undefined) bar(-pillar.left, pillar.right)
      else if (pillar.type === 'L') bar(parts[0].u, 0)
      return [{ pillar, x, z, body, beam }]
    })
  }
  /** The station boxes as shown, a dragged one where it is now. */
  function buildStations() {
    const g = geometryOf(metroData(store))
    return store.state.metroStations.features.map((f) => {
      const st = shownStation(store, f.id)!
      const line = stationOutline(g, st)
      const outline = pathOf(line)
      outline.closePath()
      return { st, outline }
    })
  }
  /** Every entrance of the stations as shown: its ground, its treads and its letter. */
  function buildEntrances() {
    const g = geometryOf(metroData(store))
    return store.state.metroStations.features.flatMap((f) => {
      const st = shownStation(store, f.id)!
      return st.entrances.map((e) => {
        const bridge = new Path2D(),
          way = new Path2D(),
          marks = new Path2D()
        for (const { ring, part } of entranceRings(g, st, e)) {
          const path = part === 'bridge' ? bridge : way
          for (let i = 0; i < ring.length; i += 2) path[i ? 'lineTo' : 'moveTo'](ring[i], ring[i + 1])
          path.closePath()
          if (part === 'bridge') continue
          // treads across a stair, chevrons up an escalator, a cross in a lift
          const half = ring.length / 4
          const at = (side: 0 | 1, k: number) => {
            const i = side ? 2 * half - 1 - k : k
            return [ring[2 * i], ring[2 * i + 1]] as const
          }
          if (e.type === 'lift') {
            marks.moveTo(...at(0, 0))
            marks.lineTo(...at(1, half - 1))
            marks.moveTo(...at(0, half - 1))
            marks.lineTo(...at(1, 0))
            continue
          }
          for (let k = 0; k + 1 < half; k++)
            for (let j = 0; j < (e.type === 'escalator' ? 1 : 3); j++) {
              const mix = (side: 0 | 1, t: number) => {
                const a = at(side, k),
                  b = at(side, k + 1)
                return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as const
              }
              const t = j / 3
              marks.moveTo(...mix(0, t))
              if (e.type === 'escalator') {
                const l = mix(0, 0.6),
                  r = mix(1, 0.6)
                marks.lineTo((l[0] + r[0]) / 2, (l[1] + r[1]) / 2)
              }
              marks.lineTo(...mix(1, t))
            }
        }
        return { e, spot: entranceSpot(g, st, e), bridge, way, marks }
      })
    })
  }
  let platforms: ReturnType<typeof buildPlatforms> | undefined
  let platformsRev = -1
  let masts: ReturnType<typeof buildMasts> | undefined
  let mastsRev = -1
  let entrances: ReturnType<typeof buildEntrances> | undefined
  let entrancesRev = -1
  let stations: ReturnType<typeof buildStations> | undefined
  let stationsRev = -1
  let pillars: ReturnType<typeof buildPillars> | undefined
  let rev = -1
  type Derived = 'built' | 'pillars' | 'stations' | 'entrances' | 'platforms' | 'masts'
  /** What no longer fits the data. */
  const due = new Set<Derived>()
  let spent = false
  /**
   * The derived thing to draw: worked out again when it is due, but only one of them in a draw, so
   * that no frame does them all. The old one, or nothing, is drawn until then.
   */
  function fresh<V>(name: Derived, held: V | undefined, make: () => V): V | undefined {
    if (held !== undefined && (!due.has(name) || store.previewCount)) return held
    if (spent) {
      requestAnimationFrame(redraw)
      return held
    }
    spent = true
    queueMicrotask(() => (spent = false))
    due.delete(name)
    return make()
  }
  store.subscribe(({ reset, touched }) => {
    // A drag that begins says what it touches too: nothing is worked out again for that.
    if (!reset && store.previewCount) return
    if (reset || touched.some((t) => t.layer === 'metroPillars')) due.add('pillars')
    if (reset || touched.some((t) => t.layer.startsWith('metro'))) for (const name of ['stations', 'entrances', 'platforms', 'masts'] as const) due.add(name)
    // An edit of the line, not a drag of one of its points, which only previews it.
    if (touched.some((t) => t.layer === 'metroPoints' || t.layer === 'metroSpans' || t.layer === 'metroStations')) {
      for (const name of ['built', 'pillars', 'masts'] as const) due.add(name)
    }
  })
  /** While points are dragged or the line is cut: the new chain, and the stretch of the curve that changes. */
  let dragging: { rev: number; chain: { x: number; z: number }[]; control: Path2D; rest: Path2D; was: Path2D; now: Path2D; shift: number; at: { x: number; z: number } } | null = null
  function lineDrag(b: NonNullable<ReturnType<typeof build>>) {
    if (dragging?.rev === store.previewRev) return dragging
    const previews = [...store.previews.values()]
    if (!previews.some((p) => p.target.layer === 'metroPoints')) return (dragging = null)
    const { metroPoints, metroSpans } = store.state
    const shownOf = <T extends { id: string }>(layer: 'metroPoints' | 'metroSpans', list: readonly T[]) => [
      ...list.map((f) => (store.previewOf(layer, f.id) as T | undefined) ?? f),
      ...previews.filter((p) => p.target.layer === layer && !store.get(layer, p.target.id)).map((p) => p.feature as unknown as T),
    ]
    const chain = chainPoints(shownOf('metroPoints', metroPoints.features), shownOf('metroSpans', metroSpans.features))
    const change = curveChange(b.chain, chain)
    const n = change.was.length
    // The stretch of the old curve that is drawn dashed instead.
    const index = (x: number, z: number) => 2 * Math.round(nearest(b.centre, x, z).s / b.centre.step)
    const skip: [number, number] | undefined = n ? [index(change.was[0], change.was[1]), index(change.was[n - 2], change.was[n - 1])] : undefined
    const moved = previews.find((p) => p.target.layer === 'metroPoints')!.feature as unknown as { x: number; z: number }
    return (dragging = { rev: store.previewRev, chain, control: pathOf(chain.flatMap((p) => [p.x, p.z])), rest: pathOf(b.centre.xz, skip), was: pathOf(change.was), now: pathOf(change.now), shift: change.shift, at: moved })
  }
  let built: ReturnType<typeof build> | null | undefined
  const get = () =>
    (built = fresh('built', built, () => {
      try {
        return build()
      } catch (e) {
        console.warn('The metro line cannot be drawn: ' + (e as Error).message)
        return null
      }
    }))
  const inView = (g: DrawContext, x: number, z: number, pad: number) => x >= g.lo.x - pad && x <= g.hi.x + pad && z >= g.lo.z - pad && z <= g.hi.z + pad
  const layer = (id: MetroId, draw: (g: DrawContext, b: NonNullable<ReturnType<typeof build>>) => void): MapLayer => ({
    id,
    draw(g) {
      const b = shown(id) && get()
      if (b) draw(g, b)
    },
  })
  /**
   * Whether a derived layer is to be worked out again. Never in the middle of a drag: only the line
   * and the outline of what is dragged (the selection) follow the pointer, the rest on letting go.
   */
  const stale = (at: number) => !store.previewCount && at !== store.previewRev
  const layers: MapLayer[] = [
    {
      id: 'metroTracks',
      draw(g) {
        if (!shown('metroTracks')) return
        const { ctx } = g
        // The tracks follow a drag as it goes: only the one held is laid again.
        const yard = yardOf(store, true)
        const near = g.cam.scale >= 1
        ctx.lineCap = 'butt'
        ctx.lineJoin = 'round'
        for (const t of yard.tracks.values()) {
          const box = store.boxFor('metroTracks', (store.previewOf('metroTracks', t.id) ?? store.get('metroTracks', t.id)) as never)
          if (box && (box.x1 < g.lo.x || box.x0 > g.hi.x || box.z1 < g.lo.z || box.z0 > g.hi.z)) continue
          const path = trackPath(t)
          ctx.strokeStyle = PALETTE.metro.ground
          ctx.lineWidth = Math.max(3.2, 2.5 * g.px)
          ctx.stroke(path.centre)
          ctx.strokeStyle = PALETTE.metro.track
          ctx.lineWidth = near ? Math.max(0.18, 1.1 * g.px) : 1.2 * g.px
          ctx.stroke(near ? path.rails : path.centre)
        }
        if (g.cam.scale >= 1)
          for (const w of yard.warnings) {
            if (!inView(g, w.x, w.z, 10)) continue
            ctx.beginPath()
            ctx.arc(w.x, w.z, 3.5 * g.px, 0, Math.PI * 2)
            ctx.fillStyle = '#ffb020'
            ctx.fill()
            if (g.cam.scale >= 2) g.label(w.text, w.x, w.z, { fill: '#ffd27a', size: 10, dy: -10 })
          }
      },
    },
    layer('metroDeck', (g, b) => {
      if (g.cam.scale < 0.1) return
      const { ctx } = g
      const colour = PALETTE.metro.deck
      const pad = DIM.parapetOuter
      const own = stationDrag(b)
      const seen = b.pieces.map((p) => own.get(p.from) ?? p).filter(({ box }) => box[2] + pad >= g.lo.x && box[0] - pad <= g.hi.x && box[3] + pad >= g.lo.z && box[1] - pad <= g.hi.z)
      // While the line is dragged the deck goes with the curve; its tracks and ticks return on letting go.
      const d = lineDrag(b)
      const decks = d ? [d.rest, d.now] : seen.flatMap((p) => (p.wide ? [] : [p.deck]))
      ctx.lineCap = 'butt'
      // The edges first and the deck over their middle, so that they stay lines.
      ctx.strokeStyle = colour.edge
      ctx.lineWidth = 2 * DIM.parapetOuter
      for (const p of decks) ctx.stroke(p)
      ctx.strokeStyle = colour.fill
      ctx.lineWidth = 2 * DIM.parapetOuter - 2 * Math.min(DIM.parapetOuter - DIM.parapetInner, 1.5 * g.px)
      for (const p of decks) ctx.stroke(p)
      if (!d)
        for (const { wide } of seen) {
          if (!wide) continue
          ctx.fillStyle = colour.fill
          ctx.fill(wide.fill)
          ctx.strokeStyle = colour.edge
          ctx.lineWidth = Math.min(DIM.parapetOuter - DIM.parapetInner, 1.5 * g.px)
          ctx.stroke(wide.edges)
        }
      ctx.lineWidth = 2 * DIM.parapetOuter - 2 * Math.min(DIM.parapetOuter - DIM.parapetInner, 1.5 * g.px)
      if (!d) {
        ctx.strokeStyle = PALETTE.metro.ramp
        ctx.stroke(b.ramp)
        ctx.strokeStyle = PALETTE.metro.ground
        ctx.stroke(b.ground)
      }
      if (stale(platformsRev)) due.add('platforms')
      if (!store.previewCount) platformsRev = store.previewRev
      if (g.cam.scale >= 0.15)
        for (const { st, floor, platform, service, length } of (platforms = fresh('platforms', platforms, buildPlatforms)) ?? []) {
          if (!inView(g, st.x, st.z, st.length / 2 + 10)) continue
          ctx.fillStyle = PALETTE.metro.platform.floor
          ctx.fill(floor)
          ctx.fillStyle = PALETTE.metro.platform.fill
          ctx.fill(platform)
          ctx.strokeStyle = PALETTE.metro.platform.stroke
          ctx.lineWidth = g.px
          ctx.stroke(platform)
          if (service) {
            ctx.strokeStyle = PALETTE.metro.track
            ctx.lineWidth = 2 * g.px
            ctx.stroke(service)
          }
          if (g.cam.scale >= 1.5) g.label(`platforms ${length} m`, st.x, st.z, { fill: PALETTE.metro.platform.stroke, size: 10, dy: 32 })
        }
      if (d) return
      if (g.cam.scale >= 0.5) {
        ctx.strokeStyle = PALETTE.metro.track
        ctx.lineWidth = Math.max(0.35, 1.2 * g.px)
        for (const p of seen) ctx.stroke(p.tracks)
      }
      if (g.cam.scale >= 0.3) {
        ctx.beginPath()
        for (const [a, c] of b.ticks) {
          if (!inView(g, a.x, a.z, 20)) continue
          ctx.moveTo(a.x, a.z)
          ctx.lineTo(c.x, c.z)
        }
        ctx.strokeStyle = PALETTE.metro.tick
        ctx.lineWidth = 1.5 * g.px
        ctx.stroke()
      }
    }),
    // Crossovers and scissors, over the deck and its tracks.
    {
      id: 'metroTracks',
      draw(g) {
        if (!shown('metroTracks') || g.cam.scale < 0.15) return
        const { ctx } = g
        ctx.lineCap = 'butt'
        ctx.lineJoin = 'round'
        for (const link of yardOf(store, true).links.values()) {
          const curve = link.routes[0]?.curve
          if (!curve) continue
          const mid = (curve.xz.length / 4) | 0
          if (!inView(g, curve.xz[2 * mid], curve.xz[2 * mid + 1], 180)) continue
          ctx.beginPath()
          for (const { curve: c } of link.routes) for (let i = 0; i < c.xz.length; i += 2) (i ? ctx.lineTo(c.xz[i], c.xz[i + 1]) : ctx.moveTo(c.xz[i], c.xz[i + 1]))
          ctx.strokeStyle = PALETTE.metro.link
          ctx.lineWidth = Math.max(0.35, 1.6 * g.px)
          ctx.stroke()
          if (g.cam.scale >= 0.8) g.label(`${link.kind} ${link.id}`, curve.xz[2 * mid], curve.xz[2 * mid + 1], { fill: PALETTE.metro.link, size: 10, dy: -10 })
        }
      },
    },
    layer('metroStations', (g, b) => {
      const { ctx } = g
      ctx.lineWidth = 1.5 * g.px
      ctx.fillStyle = PALETTE.metro.station.fill
      ctx.strokeStyle = PALETTE.metro.station.stroke
      if (stale(stationsRev)) due.add('stations')
      if (!store.previewCount) stationsRev = store.previewRev
      for (const { st, outline } of (stations = fresh('stations', stations, buildStations)) ?? []) {
        if (!inView(g, st.x, st.z, 150)) continue
        ctx.fill(outline)
        ctx.stroke(outline)
        if (g.cam.scale >= 0.6) g.label(`${st.en} · ${st.length} m`, st.x, st.z, { fill: PALETTE.metro.station.stroke, size: 10, dy: 18 })
      }
    }),
    layer('metroEntrances', (g) => {
      if (g.cam.scale < 0.3) return
      const { ctx } = g
      if (stale(entrancesRev)) due.add('entrances')
      if (!store.previewCount) entrancesRev = store.previewRev
      const colour = PALETTE.metro.entrance
      for (const { e, spot, bridge, way, marks } of (entrances = fresh('entrances', entrances, buildEntrances)) ?? []) {
        if (!inView(g, spot.x, spot.z, 60)) continue
        ctx.lineWidth = 1.5 * g.px
        ctx.strokeStyle = colour.stroke
        ctx.fillStyle = colour.bridge
        ctx.fill(bridge)
        ctx.stroke(bridge)
        ctx.fillStyle = e.type === 'lift' ? colour.lift : colour.fill
        ctx.fill(way)
        ctx.stroke(way)
        ctx.lineWidth = g.px
        if (g.cam.scale >= 1) ctx.stroke(marks)
        if (e.lifts && e.type !== 'lift') {
          ctx.beginPath()
          ctx.arc(spot.x, spot.z, 1.3, 0, Math.PI * 2)
          ctx.fillStyle = colour.lift
          ctx.fill()
          ctx.stroke()
        }
        if (g.cam.scale >= 0.8) g.label(e.id, spot.x, spot.z, { fill: '#ffffff', size: 12 })
      }
    }),
    layer('metroPillars', (g, b) => {
      if (g.cam.scale < 0.15) return
      const { ctx } = g
      if (stale(rev)) due.add('pillars')
      if (!store.previewCount) rev = store.previewRev
      for (const { pillar, x, z, body, beam } of (pillars = fresh('pillars', pillars, buildPillars)) ?? []) {
        if (!inView(g, x, z, 80)) continue
        const colour = PALETTE.metro.pillar[pillar.type]
        ctx.strokeStyle = colour
        ctx.fillStyle = colour
        ctx.lineWidth = 1.5 * g.px
        ctx.stroke(beam)
        ctx.fill(body)
        ctx.stroke(body)
        if (g.cam.scale >= 3) g.label(`${pillar.id} ${pillar.type}`, x, z, { fill: '#ffffff', size: 10, dy: -10 })
      }
    }),
    layer('metroMasts', (g) => {
      if (g.cam.scale < 0.6) return
      const { ctx } = g
      if (stale(mastsRev)) due.add('masts')
      if (!store.previewCount) mastsRev = store.previewRev
      const booms = new Path2D(),
        poles = new Path2D()
      const r = 3 * g.px
      for (const m of (masts = fresh('masts', masts, buildMasts)) ?? []) {
        if (!inView(g, m.x, m.z, 12)) continue
        for (const [a, c] of m.arms) {
          booms.moveTo(a.x, a.z)
          booms.lineTo(c.x, c.z)
        }
        for (const p of m.poles) {
          poles.moveTo(p.x + r, p.z)
          poles.arc(p.x, p.z, r, 0, Math.PI * 2)
        }
      }
      ctx.strokeStyle = PALETTE.metro.mast
      ctx.lineWidth = 1.6 * g.px
      ctx.stroke(booms)
      ctx.fillStyle = PALETTE.metro.mast
      ctx.fill(poles)
      ctx.strokeStyle = PALETTE.handle.outline
      ctx.lineWidth = g.px
      ctx.stroke(poles)
    }),
    layer('metroCurve', (g, b) => {
      const d = lineDrag(b)
      g.ctx.strokeStyle = PALETTE.metro.curve
      g.ctx.lineWidth = 1.5 * g.px
      g.ctx.stroke(d ? d.rest : b.curve)
      if (!d) return
      g.ctx.lineWidth = 2.5 * g.px
      g.ctx.stroke(d.now)
      g.ctx.strokeStyle = '#ffffff'
      g.ctx.lineWidth = 1.5 * g.px
      g.ctx.setLineDash([6 * g.px, 5 * g.px])
      g.ctx.stroke(d.was)
      g.ctx.setLineDash([])
      g.label(`line moves ${d.shift.toFixed(1)} m`, d.at.x, d.at.z, { dy: -20, size: 12, fill: '#ffe08a' })
    }),
    layer('metroControl', (g, b) => {
      const { ctx } = g
      const d = lineDrag(b)
      const chain = d?.chain ?? b.chain
      ctx.strokeStyle = PALETTE.metro.control
      ctx.lineWidth = g.px
      ctx.setLineDash([6 * g.px, 4 * g.px])
      ctx.stroke(d?.control ?? b.control)
      ctx.setLineDash([])
      if (g.cam.scale < 0.08) return
      ctx.fillStyle = PALETTE.metro.control
      const r = 3.5 * g.px
      ctx.beginPath()
      for (const p of chain as typeof b.chain) {
        if (!inView(g, p.x, p.z, r)) continue
        ctx.moveTo(p.x + r, p.z)
        ctx.arc(p.x, p.z, r, 0, Math.PI * 2)
      }
      ctx.fill()
      if (g.cam.scale >= 0.3)
        for (const p of chain as typeof b.chain)
          if (p.h !== undefined && inView(g, p.x, p.z, 0)) g.label(`${p.h} m high`, p.x, p.z, { dy: -12, fill: '#ffb340', size: 11 })
      if (g.cam.scale >= 1.5) for (const p of chain as typeof b.chain) if (inView(g, p.x, p.z, 0)) g.label(p.id, p.x, p.z, { dy: 12, fill: PALETTE.metro.control, size: 10 })
    }),
  ]
  return {
    layers,
    /** The data was replaced. */
    reset() {
      for (const name of ['built', 'stations', 'entrances', 'pillars', 'platforms', 'masts'] as const) due.add(name)
    },
  }
}
