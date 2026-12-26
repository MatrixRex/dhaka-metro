// The metro line of the map data: its control line, the curve, the stations and the pillars. Built
// from the layers when first drawn, the pillars again when they are edited or dragged.
import { centreCurve, chainPoints } from '../../../src/metro/line.ts'
import { curveChange } from '../../../src/metro/line-edit.ts'
import { frameAt, nearest } from '../../../src/metro/spline.ts'
import { geometryOf, pillarParts, placeOf } from '../../../src/metro/edit.ts'
import { entranceRings, entranceSpot, metroData, shownStation, stationOutline } from './metro-edit'
import type { DrawContext, MapLayer } from './view'
import type { MapStore } from './store'
import { PALETTE } from './palette'

export type MetroId = 'metroCurve' | 'metroControl' | 'metroStations' | 'metroPillars' | 'metroEntrances'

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

export function createMetroLayers(store: MapStore, shown: (id: MetroId) => boolean) {
  function build() {
    const { metroPoints, metroSpans } = store.state
    const chain = chainPoints(metroPoints.features, metroSpans.features)
    const centre = centreCurve(chain)
    const curve = pathOf(centre.xz)
    const control = pathOf(chain.flatMap((p) => [p.x, p.z]))
    return { chain, centre, curve, control }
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
  let entrances: ReturnType<typeof buildEntrances> | undefined
  let entrancesRev = -1
  let stations: ReturnType<typeof buildStations> | undefined
  let stationsRev = -1
  let pillars: ReturnType<typeof buildPillars> | undefined
  let rev = -1
  store.subscribe(({ reset, touched }) => {
    if (reset || touched.some((t) => t.layer === 'metroPillars')) pillars = undefined
    if (reset || touched.some((t) => t.layer.startsWith('metro'))) stations = entrances = undefined
    // An edit of the line, not a drag of one of its points, which only previews it.
    if (!store.previewCount && touched.some((t) => t.layer === 'metroPoints' || t.layer === 'metroSpans' || t.layer === 'metroStations')) {
      built = undefined
      pillars = undefined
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
  const get = () => {
    if (built === undefined)
      try {
        built = build()
      } catch (e) {
        console.warn('The metro line cannot be drawn: ' + (e as Error).message)
        built = null
      }
    return built
  }
  const inView = (g: DrawContext, x: number, z: number, pad: number) => x >= g.lo.x - pad && x <= g.hi.x + pad && z >= g.lo.z - pad && z <= g.hi.z + pad
  const layer = (id: MetroId, draw: (g: DrawContext, b: NonNullable<ReturnType<typeof build>>) => void): MapLayer => ({
    id,
    draw(g) {
      const b = shown(id) && get()
      if (b) draw(g, b)
    },
  })
  const layers: MapLayer[] = [
    layer('metroStations', (g, b) => {
      const { ctx } = g
      ctx.lineWidth = 1.5 * g.px
      ctx.fillStyle = PALETTE.metro.station.fill
      ctx.strokeStyle = PALETTE.metro.station.stroke
      if (stationsRev !== store.previewRev) stations = undefined
      stationsRev = store.previewRev
      for (const { st, outline } of (stations ??= buildStations())) {
        if (!inView(g, st.x, st.z, 150)) continue
        ctx.fill(outline)
        ctx.stroke(outline)
        if (g.cam.scale >= 0.6) g.label(`${st.en} · ${st.length} m`, st.x, st.z, { fill: PALETTE.metro.station.stroke, size: 10, dy: 18 })
      }
    }),
    layer('metroEntrances', (g) => {
      if (g.cam.scale < 0.3) return
      const { ctx } = g
      if (entrancesRev !== store.previewRev) entrances = undefined
      entrancesRev = store.previewRev
      const colour = PALETTE.metro.entrance
      for (const { e, spot, bridge, way, marks } of (entrances ??= buildEntrances())) {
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
      if (rev !== store.previewRev) pillars = undefined
      rev = store.previewRev
      for (const { pillar, x, z, body, beam } of (pillars ??= buildPillars())) {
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
      if (g.cam.scale >= 1.5) for (const p of chain as typeof b.chain) if (inView(g, p.x, p.z, 0)) g.label(p.id, p.x, p.z, { dy: 12, fill: PALETTE.metro.control, size: 10 })
    }),
  ]
  return {
    layers,
    /** The data was replaced. */
    reset() {
      built = undefined
      stations = undefined
      entrances = undefined
      pillars = undefined
    },
  }
}
