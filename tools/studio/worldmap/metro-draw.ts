// The metro line of the map data: its control line, the curve, the stations and the pillars. Built
// from the layers when first drawn, the pillars again when they are edited or dragged.
import { centreCurve, chainPoints } from '../../../src/metro/line.ts'
import { frameAt, nearest } from '../../../src/metro/spline.ts'
import { geometryOf, pillarParts, placeOf } from '../../../src/metro/edit.ts'
import { metroData } from './metro-edit'
import { STATION_HALF } from '../../../src/stationsite.ts'
import type { DrawContext, MapLayer } from './view'
import type { MapStore } from './store'
import { PALETTE } from './palette'

export type MetroId = 'metroCurve' | 'metroControl' | 'metroStations' | 'metroPillars'

export function createMetroLayers(store: MapStore, shown: (id: MetroId) => boolean) {
  function build() {
    const { metroPoints, metroSpans, metroStations } = store.state
    const chain = chainPoints(metroPoints.features, metroSpans.features)
    const centre = centreCurve(chain)
    const curve = new Path2D()
    for (let i = 0; i < centre.xz.length; i += 2) i ? curve.lineTo(centre.xz[i], centre.xz[i + 1]) : curve.moveTo(centre.xz[i], centre.xz[i + 1])
    const control = new Path2D()
    chain.forEach((p, i) => (i ? control.lineTo(p.x, p.z) : control.moveTo(p.x, p.z)))
    const stations = metroStations.features.map((st) => {
      const mid = nearest(centre, st.x, st.z).s
      const n = Math.ceil(st.length / 5)
      const sides = [-STATION_HALF, STATION_HALF].map((u) =>
        Array.from({ length: n + 1 }, (_, i) => {
          const f = frameAt(centre, mid + st.length * (i / n - 0.5))
          return [f.x - f.dz * u, f.z + f.dx * u]
        }),
      )
      const outline = new Path2D()
      ;[...sides[0], ...sides[1].reverse()].forEach(([x, z], i) => (i ? outline.lineTo(x, z) : outline.moveTo(x, z)))
      outline.closePath()
      return { st, outline }
    })
    return { chain, curve, control, stations }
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
  let pillars: ReturnType<typeof buildPillars> | undefined
  let rev = -1
  store.subscribe(({ reset, touched }) => {
    if (reset || touched.some((t) => t.layer === 'metroPillars')) pillars = undefined
  })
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
      for (const { st, outline } of b.stations) {
        if (!inView(g, st.x, st.z, 150)) continue
        ctx.fill(outline)
        ctx.stroke(outline)
        if (g.cam.scale >= 0.6) g.label(`${st.id} ${st.kind} ${st.length} m`, st.x, st.z, { fill: PALETTE.metro.station.stroke, size: 10 })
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
      g.ctx.strokeStyle = PALETTE.metro.curve
      g.ctx.lineWidth = 1.5 * g.px
      g.ctx.stroke(b.curve)
    }),
    layer('metroControl', (g, b) => {
      const { ctx } = g
      ctx.strokeStyle = PALETTE.metro.control
      ctx.lineWidth = g.px
      ctx.setLineDash([6 * g.px, 4 * g.px])
      ctx.stroke(b.control)
      ctx.setLineDash([])
      if (g.cam.scale < 0.08) return
      ctx.fillStyle = PALETTE.metro.control
      const r = 3.5 * g.px
      ctx.beginPath()
      for (const p of b.chain) {
        if (!inView(g, p.x, p.z, r)) continue
        ctx.moveTo(p.x + r, p.z)
        ctx.arc(p.x, p.z, r, 0, Math.PI * 2)
      }
      ctx.fill()
      if (g.cam.scale >= 1.5) for (const p of b.chain) if (inView(g, p.x, p.z, 0)) g.label(p.id, p.x, p.z, { dy: 12, fill: PALETTE.metro.control, size: 10 })
    }),
  ]
  return {
    layers,
    /** The data was replaced. */
    reset() {
      built = undefined
      pillars = undefined
    },
  }
}
