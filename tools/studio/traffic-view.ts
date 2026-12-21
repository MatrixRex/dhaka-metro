// Top-down map of the whole road network on a 2D canvas, laid over the Studio viewport.
import { line6 } from '../../src/route'
import type { RoadEdge, RoadNetwork } from '../../src/roads/types'
import type { Junction, StandKind } from '../../src/traffic/types.ts'

export type Point = { x: number; z: number }
export type Marker = {
  /** Point on the road centreline. */
  x: number
  z: number
  /** Direction of travel served; the marker sits on its left. */
  bearing: number
  /** Metres from the centreline to the kerb. */
  offset: number
  label: 'BUS' | 'R' | 'C'
  auto?: boolean
}
export type MapScene = {
  junctions: { junction: Junction; marked: boolean; roundabout: boolean; signal: boolean; hidden: boolean }[]
  selected: Junction | null
  /** Roads without traffic: closed by hand, or never seen from the train. */
  off: Map<RoadEdge, 'closed' | 'unseen'>
  /** Arms of the selected junction. */
  arms: { x: number; z: number; bearing: number; name: string; priority: boolean; hot: boolean }[]
  markers: Marker[]
  paths: { lines: Float32Array[]; points: [number, number][]; active: boolean; gaps: [Point, Point][] }[]
}

const RANK_STYLE = ['#d7d9de', '#b4b8c0', '#8b909a', '#6b707a', '#4d525b']
const MARKER_STYLE: Record<Marker['label'], string> = { BUS: '#e5483d', R: '#2fb386', C: '#3f8f4f' }
export const STAND_LABEL: Record<StandKind, Marker['label']> = { rickshaw: 'R', cng: 'C' }

export function createMapView(
  host: HTMLElement,
  network: RoadNetwork,
  scene: () => MapScene,
  onClick: (at: Point, pixelMetres: number) => void,
) {
  const canvas = document.createElement('canvas')
  canvas.className = 'traffic-map'
  host.appendChild(canvas)
  const ctx = canvas.getContext('2d')!

  const edges = network.edges.map((e) => {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < e.points.length; i += 2) {
      x0 = Math.min(x0, e.points[i])
      x1 = Math.max(x1, e.points[i])
      z0 = Math.min(z0, e.points[i + 1])
      z1 = Math.max(z1, e.points[i + 1])
    }
    return { e, x0, z0, x1, z1, width: e.profile.median + e.profile.left + e.profile.right }
  })
  edges.sort((a, b) => b.e.rank - a.e.rank)

  const track: number[] = []
  for (let s = line6.start; s <= line6.length; s += 20) {
    const f = line6.frame(s)
    track.push(f.x, f.z)
  }

  const view = { x: 0, z: 0, scale: 0.6 }
  let width = 1
  let height = 1
  let dirty = true

  const sx = (x: number) => (x - view.x) * view.scale + width / 2
  const sz = (z: number) => (z - view.z) * view.scale + height / 2
  const world = (px: number, py: number): Point => ({
    x: (px - width / 2) / view.scale + view.x,
    z: (py - height / 2) / view.scale + view.z,
  })

  function polyline(p: ArrayLike<number>) {
    ctx.beginPath()
    for (let i = 0; i < p.length; i += 2) {
      if (i) ctx.lineTo(sx(p[i]), sz(p[i + 1]))
      else ctx.moveTo(sx(p[i]), sz(p[i + 1]))
    }
    ctx.stroke()
  }

  function disc(x: number, y: number, r: number, fill: string, stroke = '#0d0f12', line = 1.5) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = line
    ctx.strokeStyle = stroke
    ctx.stroke()
  }

  function text(label: string, x: number, y: number, fill = '#fff', size = 11) {
    ctx.font = `600 ${size}px "Inter Variable", system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(10,12,15,0.85)'
    ctx.strokeText(label, x, y)
    ctx.fillStyle = fill
    ctx.fillText(label, x, y)
  }

  /** A small triangle pointing along the bearing. */
  function arrow(x: number, y: number, bearing: number, size: number, fill: string) {
    const b = (bearing * Math.PI) / 180
    const dx = Math.sin(b),
      dy = -Math.cos(b)
    ctx.beginPath()
    ctx.moveTo(x + dx * size, y + dy * size)
    ctx.lineTo(x - dx * size * 0.6 - dy * size * 0.7, y - dy * size * 0.6 + dx * size * 0.7)
    ctx.lineTo(x - dx * size * 0.6 + dy * size * 0.7, y - dy * size * 0.6 - dx * size * 0.7)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = '#0d0f12'
    ctx.stroke()
  }

  function draw() {
    const ratio = Math.min(devicePixelRatio || 1, 2)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.fillStyle = '#1c1f24'
    ctx.fillRect(0, 0, width, height)
    ctx.lineJoin = ctx.lineCap = 'round'

    const lo = world(-20, -20),
      hi = world(width + 20, height + 20)
    const s = scene()
    for (const r of edges) {
      if (r.x1 < lo.x || r.x0 > hi.x || r.z1 < lo.z || r.z0 > hi.z) continue
      ctx.strokeStyle = RANK_STYLE[r.e.rank] ?? RANK_STYLE[4]
      ctx.lineWidth = r.e.rank > 3 ? 1 : Math.max(r.e.rank < 2 ? 2 : 0.8, r.width * view.scale)
      const off = s.off.get(r.e)
      if (off) ctx.strokeStyle = off === 'closed' ? '#8c3a36' : '#31353d'
      polyline(r.e.points)
    }

    ctx.strokeStyle = '#3d8bfd'
    ctx.lineWidth = 3
    ctx.setLineDash([10, 6])
    polyline(track)
    ctx.setLineDash([])

    for (const path of s.paths) {
      ctx.strokeStyle = path.active ? 'rgba(255,170,40,0.95)' : 'rgba(255,170,40,0.4)'
      ctx.lineWidth = path.active ? 6 : 4
      for (const line of path.lines) polyline(line)
      ctx.strokeStyle = '#ff5a4f'
      ctx.setLineDash([6, 6])
      for (const [a, b] of path.gaps) polyline([a.x, a.z, b.x, b.z])
      ctx.setLineDash([])
      if (path.active) {
        path.points.forEach(([x, z], i) => {
          disc(sx(x), sz(z), 8, '#ffaa28')
          text(String(i + 1), sx(x), sz(z), '#fff', 10)
        })
      }
    }

    for (const station of line6.stations) {
      const f = line6.frame(station.at)
      disc(sx(f.x), sz(f.z), 4, '#3d8bfd')
      if (view.scale > 0.04) text(station.en, sx(f.x), sz(f.z) - 14, '#9ec5ff', 12)
    }

    if (view.scale > 0.15) {
      for (const { junction: j, marked, roundabout, signal, hidden } of s.junctions) {
        if (j.x < lo.x || j.x > hi.x || j.z < lo.z || j.z > hi.z) continue
        const r = Math.min(roundabout ? 16 : 9, Math.max(roundabout ? 6 : 3.5, j.radius * view.scale * 0.5))
        const fill = marked ? '#ffd23f' : hidden ? '#40444c' : signal ? '#e8eaee' : '#7b818c'
        disc(sx(j.x), sz(j.z), r, fill, j === s.selected ? '#ff3df2' : '#0d0f12', j === s.selected ? 3.5 : 1.5)
        if (roundabout) disc(sx(j.x), sz(j.z), r * 0.45, '#1c1f24')
        else if (signal && r >= 4.5) disc(sx(j.x), sz(j.z), Math.max(2, r * 0.35), '#22c55e', '#0d0f12', 0.8)
        if (view.scale > 0.5 ? j.arms.length >= 3 : j === s.selected) text(`J${j.id}`, sx(j.x), sz(j.z) + r + 9, '#fff', 11)
      }
    }

    for (const arm of s.arms) {
      const b = (arm.bearing * Math.PI) / 180
      const j = s.selected!
      const reach = Math.max(70, (j.radius + 25) * view.scale)
      const ex = sx(j.x) + Math.sin(b) * reach,
        ey = sz(j.z) - Math.cos(b) * reach
      ctx.strokeStyle = arm.hot ? '#ff3df2' : arm.priority ? '#ffd23f' : 'rgba(255,61,242,0.55)'
      ctx.lineWidth = arm.hot ? 7 : arm.priority ? 5 : 3
      ctx.beginPath()
      ctx.moveTo(sx(arm.x), sz(arm.z))
      ctx.lineTo(ex, ey)
      ctx.stroke()
      text(arm.name, ex + Math.sin(b) * 14, ey - Math.cos(b) * 14, '#fff', 13)
    }

    if (view.scale > 0.15) {
      for (const m of s.markers) {
        if (m.x < lo.x || m.x > hi.x || m.z < lo.z || m.z > hi.z) continue
        const b = (m.bearing * Math.PI) / 180
        // Left of travel: the side traffic keeps to.
        const out = m.offset * view.scale + 11
        const x = sx(m.x) - Math.cos(b) * out,
          y = sz(m.z) - Math.sin(b) * out
        ctx.globalAlpha = m.auto ? 0.5 : 1
        disc(x, y, m.label === 'BUS' ? 11 : 8, MARKER_STYLE[m.label], '#fff')
        text(m.label, x, y, '#fff', m.label === 'BUS' ? 8 : 10)
        arrow(x + Math.sin(b) * 17, y - Math.cos(b) * 17, m.bearing, 6, '#fff')
        ctx.globalAlpha = 1
      }
    }

    // Scale bar and north.
    const metres = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((n) => n * view.scale > 70) ?? 5000
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(width - 20 - metres * view.scale, height - 24)
    ctx.lineTo(width - 20, height - 24)
    ctx.stroke()
    text(`${metres} m`, width - 20 - (metres * view.scale) / 2, height - 36)
    text('N ↑', width - 30, 80, '#fff', 13)
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2)
    width = host.clientWidth || 1
    height = host.clientHeight || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    dirty = true
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()

  let drag: { id: number; x: number; y: number; moved: boolean } | null = null
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  canvas.addEventListener('pointerdown', (e) => {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic events have no active pointer.
    }
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 5) return
    drag.moved = true
    view.x -= dx / view.scale
    view.z -= dy / view.scale
    drag.x = e.clientX
    drag.y = e.clientY
    dirty = true
  })
  canvas.addEventListener('pointerup', (e) => {
    const was = drag
    drag = null
    if (!was || was.moved || e.button !== 0) return
    const box = canvas.getBoundingClientRect()
    onClick(world(e.clientX - box.left, e.clientY - box.top), 1 / view.scale)
  })
  canvas.addEventListener('pointercancel', () => (drag = null))
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const box = canvas.getBoundingClientRect()
      const px = e.clientX - box.left,
        py = e.clientY - box.top
      const before = world(px, py)
      view.scale = Math.min(8, Math.max(0.02, view.scale * Math.exp(-e.deltaY * 0.0015)))
      const after = world(px, py)
      view.x += before.x - after.x
      view.z += before.z - after.z
      dirty = true
    },
    { passive: false },
  )

  return {
    canvas,
    view,
    redraw() {
      dirty = true
    },
    frame() {
      if (!dirty || canvas.hidden) return
      dirty = false
      draw()
    },
    centreOn(x: number, z: number, scale?: number) {
      view.x = x
      view.z = z
      if (scale) view.scale = scale
      dirty = true
    },
    dispose() {
      observer.disconnect()
      canvas.remove()
    },
  }
}
