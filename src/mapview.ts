// Map view: a compact always-on minimap and an explorable full-line map, drawn on 2D canvases.
// Both are north-up (x east to the right, z south downwards) and work from the baked route and
// OpenStreetMap corridor, with no tiles or network access.
import { GREEN, ROAD, WATER, type Corridor } from './corridor'
import type { RoadNetwork } from './roads/types'
import { line6 } from './route'

export type MapState = { position: number; from: number; to: number; next: number }

const stations = line6.stations
const FIRST = stations[0].at
const LAST = stations[stations.length - 1].at
const FONT = 'Inter, Arial, sans-serif'
const GREEN_CSS = '#55efb2'
const INK = '#08151e'

// ---------------------------------------------------------------------------------------------
// Shared route geometry, built once.

type TrackPoint = { x: number; z: number; s: number }
const SAMPLE = 16
const TRACK_START = Math.max(line6.start, FIRST - 160)
const TRACK_END = Math.min(line6.length, LAST + 260)
const track: TrackPoint[] = []
for (let s = TRACK_START; s < TRACK_END; s += SAMPLE) {
  const f = line6.frame(s)
  track.push({ x: f.x, z: f.z, s })
}
{
  const f = line6.frame(TRACK_END)
  track.push({ x: f.x, z: f.z, s: TRACK_END })
}

const stationAt = stations.map((st) => {
  const f = line6.frame(st.at)
  return { x: f.x, z: f.z }
})

// Track direction at each station, used to place labels on the outside of bends.
const stationDir = stations.map((st) => {
  const a = line6.frame(st.at - 60),
    b = line6.frame(st.at + 60)
  const dx = b.x - a.x,
    dz = b.z - a.z,
    d = Math.hypot(dx, dz) || 1
  return { x: dx / d, z: dz / d }
})

const bounds = (() => {
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  const add = (p: { x: number; z: number }) => {
    if (p.x < b.minX) b.minX = p.x
    if (p.x > b.maxX) b.maxX = p.x
    if (p.z < b.minZ) b.minZ = p.z
    if (p.z > b.maxZ) b.maxZ = p.z
  }
  track.forEach(add)
  stationAt.forEach(add)
  return b
})()

// ---------------------------------------------------------------------------------------------
// Small drawing helpers.

function fam(size: number, weight: number) {
  return `${weight} ${size}px ${FONT}`
}

/** Draws text with manual letter spacing; returns the advance width. */
function tracked(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number) {
  let cx = x
  for (const ch of text) {
    ctx.fillText(ch, cx, y)
    cx += ctx.measureText(ch).width + spacing
  }
  return cx - x - spacing
}

function trackedWidth(ctx: CanvasRenderingContext2D, text: string, spacing: number) {
  let w = 0
  for (const ch of text) w += ctx.measureText(ch).width + spacing
  return Math.max(0, w - spacing)
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const candidate = line ? line + ' ' + word : word
    if (line && ctx.measureText(candidate).width > maxW) {
      lines.push(line)
      line = word
    } else line = candidate
  }
  if (line) lines.push(line)
  return lines
}

function fmtDistance(metres: number) {
  if (metres >= 1000) return (metres / 1000).toFixed(metres >= 9995 ? 1 : 2) + ' km'
  return Math.max(10, Math.round(metres / 10) * 10) + ' m'
}

function card(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 16)
  ctx.fillStyle = 'rgba(8,21,30,.91)'
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(255,255,255,.13)'
  ctx.stroke()
}

function rule(ctx: CanvasRenderingContext2D, x0: number, x1: number, y: number) {
  ctx.beginPath()
  ctx.moveTo(x0, y + 0.5)
  ctx.lineTo(x1, y + 0.5)
  ctx.strokeStyle = 'rgba(255,255,255,.11)'
  ctx.lineWidth = 1
  ctx.stroke()
}

function haloText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
  halo = 'rgba(7,19,27,.88)',
) {
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3
  ctx.strokeStyle = halo
  ctx.strokeText(text, x, y)
  ctx.fillStyle = fill
  ctx.fillText(text, x, y)
}

function tagPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  cy: number,
  fg: string,
  bg: string,
  border?: string,
) {
  ctx.font = fam(8.5, 750)
  const w = ctx.measureText(text).width + 11
  ctx.beginPath()
  ctx.roundRect(x, cy - 7.5, w, 15, 4.5)
  ctx.fillStyle = bg
  ctx.fill()
  if (border) {
    ctx.lineWidth = 1
    ctx.strokeStyle = border
    ctx.stroke()
  }
  ctx.fillStyle = fg
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, x + 5.5, cy + 3)
  return w
}

function tagWidth(ctx: CanvasRenderingContext2D, text: string) {
  ctx.font = fam(8.5, 750)
  return ctx.measureText(text).width + 11
}

function arrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ux: number,
  uz: number,
  size: number,
  fill: string,
  stroke: string,
) {
  const lx = -uz,
    lz = ux
  const back = -size * 0.68,
    shoulder = size * 0.54
  ctx.beginPath()
  ctx.moveTo(x + ux * size, y + uz * size)
  ctx.lineTo(x + ux * back + lx * shoulder, y + uz * back + lz * shoulder)
  ctx.lineTo(x + ux * back * 0.68, y + uz * back * 0.68)
  ctx.lineTo(x + ux * back - lx * shoulder, y + uz * back - lz * shoulder)
  ctx.closePath()
  ctx.lineJoin = 'round'
  ctx.lineWidth = 2
  ctx.strokeStyle = stroke
  ctx.fillStyle = fill
  ctx.stroke()
  ctx.fill()
}

/** Status dot used by both the map and the stop list. */
function statusDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  status: 'idle' | 'passed' | 'upcoming' | 'next',
  k = 1,
) {
  if (status === 'next') {
    ctx.beginPath()
    ctx.arc(x, y, 12 * k, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(85,239,178,.16)'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(x, y, 6.2 * k, 0, Math.PI * 2)
    ctx.fillStyle = '#0b1a24'
    ctx.fill()
    ctx.lineWidth = 2.6 * k
    ctx.strokeStyle = GREEN_CSS
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, 2.3 * k, 0, Math.PI * 2)
    ctx.fillStyle = GREEN_CSS
    ctx.fill()
    return
  }
  ctx.beginPath()
  ctx.arc(x, y, (status === 'upcoming' ? 4.2 : 3.6) * k, 0, Math.PI * 2)
  if (status === 'upcoming') {
    ctx.fillStyle = '#f3fbff'
    ctx.fill()
    ctx.lineWidth = 2 * k
    ctx.strokeStyle = '#0a1922'
    ctx.stroke()
  } else if (status === 'passed') {
    ctx.fillStyle = '#0b1a24'
    ctx.fill()
    ctx.lineWidth = 2.2 * k
    ctx.strokeStyle = 'rgba(85,239,178,.72)'
    ctx.stroke()
  } else {
    ctx.fillStyle = '#0b1a24'
    ctx.fill()
    ctx.lineWidth = 2 * k
    ctx.strokeStyle = '#637985'
    ctx.stroke()
  }
}

function stationStatus(i: number, state: MapState): 'idle' | 'passed' | 'upcoming' | 'next' {
  if (i < state.from || i > state.to) return 'idle'
  if (i === state.next) return 'next'
  return i < state.next ? 'passed' : 'upcoming'
}

// ---------------------------------------------------------------------------------------------
// Minimap

type Rect = { x: number; y: number; w: number; h: number }

const MINI_RANGE = 1450 // metres from centre to canvas edge
type MiniRecord = { t: number; from: number; to: number; bw: number; bh: number }
const miniRecords = new WeakMap<HTMLCanvasElement, MiniRecord>()

function drawMini(canvas: HTMLCanvasElement, state: MapState) {
  const now = performance.now()
  const record = miniRecords.get(canvas)
  const rect = canvas.getBoundingClientRect()
  const w = Math.round(rect.width),
    h = Math.round(rect.height)
  if (w < 40 || h < 40) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const bw = Math.round(w * dpr),
    bh = Math.round(h * dpr)
  if (
    record &&
    record.bw === bw &&
    record.bh === bh &&
    record.from === state.from &&
    record.to === state.to &&
    now - record.t < 95
  )
    return
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw
    canvas.height = bh
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  miniRecords.set(canvas, { t: now, from: state.from, to: state.to, bw, bh })

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = 1
  ctx.clearRect(0, 0, w, h)

  // Backing plate with a soft top light.
  ctx.fillStyle = '#0b1a24'
  ctx.fillRect(0, 0, w, h)
  const glow = ctx.createRadialGradient(w * 0.3, h * 0.2, 0, w * 0.3, h * 0.2, w * 1.05)
  glow.addColorStop(0, 'rgba(48,92,110,.42)')
  glow.addColorStop(1, 'rgba(10,24,34,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, h)

  const f = line6.frame(state.position)
  const scale = w / (2 * MINI_RANGE)
  const cx = w / 2,
    cy = h / 2
  const X = (x: number) => (x - f.x) * scale + cx
  const Y = (z: number) => (z - f.z) * scale + cy

  // Faint 500 m reference grid.
  ctx.strokeStyle = 'rgba(255,255,255,.045)'
  ctx.lineWidth = 1
  ctx.beginPath()
  const step = 500 * scale
  const ox = ((-f.x * scale + cx) % step + step) % step
  const oy = ((-f.z * scale + cy) % step + step) % step
  for (let x = ox; x < w; x += step) {
    ctx.moveTo(Math.round(x) + 0.5, 0)
    ctx.lineTo(Math.round(x) + 0.5, h)
  }
  for (let y = oy; y < h; y += step) {
    ctx.moveTo(0, Math.round(y) + 0.5)
    ctx.lineTo(w, Math.round(y) + 0.5)
  }
  ctx.stroke()

  // Track around the train.
  const span = MINI_RANGE * 2.2
  let i0 = 0
  while (i0 < track.length && track[i0].s < state.position - span) i0++
  let i1 = i0
  while (i1 < track.length && track[i1].s <= state.position + span) i1++
  const start = Math.max(0, i0 - 1),
    end = Math.min(track.length - 1, i1)
  if (end > start) {
    const full = new Path2D()
    const fx = X(track[start].x),
      fy = Y(track[start].z)
    full.moveTo(fx, fy)
    for (let i = start + 1; i <= end; i++) full.lineTo(X(track[i].x), Y(track[i].z))

    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.strokeStyle = 'rgba(3,12,18,.85)'
    ctx.lineWidth = 8.5
    ctx.stroke(full)
    ctx.strokeStyle = 'rgba(52,122,102,.95)'
    ctx.lineWidth = 3.8
    ctx.stroke(full)

    // The stretch ahead of the train glows in line colour.
    const ahead = new Path2D()
    ahead.moveTo(cx, cy)
    for (let i = start; i <= end; i++) {
      if (track[i].s >= state.position) ahead.lineTo(X(track[i].x), Y(track[i].z))
    }
    ctx.strokeStyle = GREEN_CSS
    ctx.lineWidth = 4
    ctx.stroke(ahead)
  }

  // Stations in view.
  for (let i = 0; i < stations.length; i++) {
    const sx = X(stationAt[i].x),
      sy = Y(stationAt[i].z)
    if (sx < -12 || sx > w + 12 || sy < -12 || sy > h + 12) continue
    const status = stationStatus(i, state)
    ctx.textBaseline = 'alphabetic'
    if (status !== 'idle') {
      statusDot(ctx, sx, sy, status, status === 'next' ? 0.78 : 0.9)
    } else {
      statusDot(ctx, sx, sy, 'idle', 0.9)
    }
    // Label on alternating sides, flipped if it would leave the canvas.
    ctx.font = fam(status === 'next' ? 10 : 9.2, status === 'next' ? 700 : 620)
    const tw = ctx.measureText(stations[i].en).width
    let side = i % 2 === 0 ? 1 : -1
    if (side === 1 && sx + 9 + tw > w - 5) side = -1
    else if (side === -1 && sx - 9 - tw < 5) side = 1
    ctx.textAlign = side === 1 ? 'left' : 'right'
    const tx = sx + side * (status === 'next' ? 11 : 8.5)
    const colour =
      status === 'next' ? '#8dffd2' : status === 'idle' ? '#8498a4' : status === 'passed' ? '#a9bfca' : '#e9f3f8'
    haloText(ctx, stations[i].en, tx, sy + 3.2, colour)
  }

  // Train arrow.
  const ux = f.dirX,
    uz = f.dirZ
  ctx.beginPath()
  ctx.arc(cx, cy, 12, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(85,239,178,.2)'
  ctx.fill()
  arrow(ctx, cx, cy, ux, uz, 9.5, '#ffffff', INK)

  // North tick.
  ctx.textAlign = 'center'
  ctx.font = fam(8.5, 750)
  haloText(ctx, 'N', w - 13, 17, 'rgba(205,224,233,.8)')
  ctx.beginPath()
  ctx.moveTo(w - 13, 7)
  ctx.lineTo(w - 16.2, 11.5)
  ctx.lineTo(w - 9.8, 11.5)
  ctx.closePath()
  ctx.fillStyle = 'rgba(205,224,233,.8)'
  ctx.fill()
}

// ---------------------------------------------------------------------------------------------
// Full map: static base built once from the corridor.

type RoadBucket = { rank: number; width: number; path: Path2D }
type BaseMap = { water: Path2D; green: Path2D; covers: Path2D[]; roads: RoadBucket[]; junctions: Path2D; trackPath: Path2D }

let corridorSource: Corridor | null = null
let roadsSource: RoadNetwork | null = null
let baseCache: BaseMap | null = null

function getBase(): BaseMap {
  if (baseCache) return baseCache
  const water = new Path2D()
  const green = new Path2D()
  // Bare earth, scrub and paving, by the cover of a green area.
  const covers = [new Path2D(), new Path2D(), new Path2D()]
  const junctions = new Path2D()
  const trackPath = new Path2D()
  const buckets = new Map<string, RoadBucket>()

  const addPolygons = (path: Path2D, rings: Float32Array[]) => {
    for (const ring of rings) {
      if (ring.length < 6) continue
      path.moveTo(ring[0], ring[1])
      for (let k = 2; k < ring.length; k += 2) path.lineTo(ring[k], ring[k + 1])
      path.closePath()
    }
  }

  const corridor = corridorSource
  if (corridor) {
    for (let j = 0; j < corridor.count; j++) {
      for (const f of corridor.features(j)) {
        if (f.kind === WATER) addPolygons(water, f.rings)
        else if (f.kind === GREEN) addPolygons(f.param >= 1 && f.param <= 3 ? covers[f.param - 1] : green, f.rings)
        else if (!roadsSource && f.kind === ROAD && f.param <= 2) {
          const ring = f.rings[0]
          if (!ring || ring.length < 4) continue
          const width = Math.round(f.height) || 24
          const key = f.param + ':' + width
          let bucket = buckets.get(key)
          if (!bucket) {
            bucket = { rank: f.param, width, path: new Path2D() }
            buckets.set(key, bucket)
          }
          bucket.path.moveTo(ring[0], ring[1])
          for (let k = 2; k < ring.length; k += 2) bucket.path.lineTo(ring[k], ring[k + 1])
        }
      }
    }
  }

  if (roadsSource) {
    for (const edge of roadsSource.edges) {
      if (edge.rank > 2 || edge.points.length < 4) continue
      const raised = edge.profile.median > 0 && edge.profile.medianType !== 'none'
      const width = Math.round((raised ? edge.profile.median : 0) + edge.profile.left + edge.profile.right) || 8
      const key = edge.rank + ':' + width
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = { rank: edge.rank, width, path: new Path2D() }
        buckets.set(key, bucket)
      }
      const ring = edge.points
      bucket.path.moveTo(ring[0], ring[1])
      for (let k = 2; k < ring.length; k += 2) bucket.path.lineTo(ring[k], ring[k + 1])
    }
    for (const j of roadsSource.junctions) {
      if (j.rank <= 2) addPolygons(junctions, [j.outline])
    }
  }

  trackPath.moveTo(track[0].x, track[0].z)
  for (let i = 1; i < track.length; i++) trackPath.lineTo(track[i].x, track[i].z)

  // Minor roads first so arterials sit on top.
  const roads = [...buckets.values()].sort((a, b) => b.rank - a.rank)
  baseCache = { water, green, covers, roads, junctions, trackPath }
  return baseCache
}

// ---------------------------------------------------------------------------------------------
// Full map: interactive view state.

type Fit = { scale: number; cx: number; cz: number; W: number; H: number }
type View = {
  canvas: HTMLCanvasElement
  state: MapState
  scale: number
  cx: number
  cz: number
  fit: Fit
  timer: number | null
  last: number
  drag: { id: number; x: number; y: number } | null
  onResize: () => void
}
const views = new WeakMap<HTMLCanvasElement, View>()

function fitFor(W: number, H: number): Fit {
  const wide = W >= 860 && H >= 420
  const left = wide ? 306 : 74
  const right = wide ? W - 300 : W - 74
  const top = 38
  const bottom = H - 46
  const bw = bounds.maxX - bounds.minX
  const bh = bounds.maxZ - bounds.minZ
  const scale = Math.max(0.004, Math.min((right - left) / bw, (bottom - top) / bh))
  const rectMidX = (left + right) / 2,
    rectMidY = (top + bottom) / 2
  const cx = (bounds.minX + bounds.maxX) / 2 - (rectMidX - W / 2) / scale
  const cz = (bounds.minZ + bounds.maxZ) / 2 - (rectMidY - H / 2) / scale
  return { scale, cx, cz, W, H }
}

function clampView(v: View) {
  const mx = (bounds.maxX - bounds.minX) * 0.35 + 350
  const mz = (bounds.maxZ - bounds.minZ) * 0.2 + 350
  v.scale = Math.min(v.fit.scale * 20, Math.max(v.fit.scale * 0.85, v.scale))
  v.cx = Math.min(bounds.maxX + mx, Math.max(bounds.minX - mx, v.cx))
  v.cz = Math.min(bounds.maxZ + mz, Math.max(bounds.minZ - mz, v.cz))
}

function resetView(v: View) {
  v.scale = v.fit.scale
  v.cx = v.fit.cx
  v.cz = v.fit.cz
}

function schedule(v: View, immediate = false) {
  if (immediate) {
    if (v.timer != null) {
      clearTimeout(v.timer)
      v.timer = null
    }
    drawView(v)
    return
  }
  if (v.timer != null) return
  const wait = Math.max(0, 95 - (performance.now() - v.last))
  if (wait <= 0) drawView(v)
  else
    v.timer = window.setTimeout(() => {
      v.timer = null
      if (v.canvas.isConnected) drawView(v)
    }, wait)
}

function bindExplore(v: View) {
  const c = v.canvas
  c.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const rect = c.getBoundingClientRect()
      const mx = e.clientX - rect.left,
        my = e.clientY - rect.top
      const unit = e.deltaMode === 1 ? 16 : 1
      const next = Math.min(
        v.fit.scale * 20,
        Math.max(v.fit.scale * 0.85, v.scale * Math.exp(-e.deltaY * unit * 0.0016)),
      )
      const wx = v.cx + (mx - rect.width / 2) / v.scale
      const wz = v.cz + (my - rect.height / 2) / v.scale
      v.cx = wx - (mx - rect.width / 2) / next
      v.cz = wz - (my - rect.height / 2) / next
      v.scale = next
      clampView(v)
      schedule(v)
    },
    { passive: false },
  )
  c.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    v.drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
    try {
      c.setPointerCapture(e.pointerId)
    } catch {}
  })
  c.addEventListener('pointermove', (e) => {
    if (!v.drag || v.drag.id !== e.pointerId) return
    const dx = e.clientX - v.drag.x,
      dy = e.clientY - v.drag.y
    v.drag.x = e.clientX
    v.drag.y = e.clientY
    if (!dx && !dy) return
    v.cx -= dx / v.scale
    v.cz -= dy / v.scale
    clampView(v)
    schedule(v)
  })
  const release = (e: PointerEvent) => {
    if (v.drag && v.drag.id === e.pointerId) v.drag = null
  }
  c.addEventListener('pointerup', release)
  c.addEventListener('pointercancel', release)
  c.addEventListener('lostpointercapture', release)
  c.addEventListener('dblclick', () => {
    resetView(v)
    schedule(v, true)
  })
  v.onResize = () => {
    if (!c.isConnected) {
      removeEventListener('resize', v.onResize)
      return
    }
    const rect = c.getBoundingClientRect()
    const W = Math.round(rect.width),
      H = Math.round(rect.height)
    if (W < 40 || H < 40) return
    const atFit =
      Math.abs(v.scale - v.fit.scale) < v.fit.scale * 0.003 &&
      Math.abs(v.cx - v.fit.cx) < 3 &&
      Math.abs(v.cz - v.fit.cz) < 3
    const old = v.fit
    v.fit = fitFor(W, H)
    if (atFit || W !== old.W || H !== old.H) {
      if (atFit) resetView(v)
      else {
        // Keep the same world point near the middle of the canvas.
        v.cx -= (W - old.W) / 2 / v.scale
        v.cz -= (H - old.H) / 2 / v.scale
      }
    }
    clampView(v)
    schedule(v, true)
  }
  addEventListener('resize', v.onResize)
}

function explore(canvas: HTMLCanvasElement, state: MapState) {
  const existing = views.get(canvas)
  if (existing) {
    existing.state = state
    schedule(existing, true)
    return
  }
  const rect = canvas.getBoundingClientRect()
  const W = Math.max(1, Math.round(rect.width)),
    H = Math.max(1, Math.round(rect.height))
  const fit = fitFor(W, H)
  const v: View = {
    canvas,
    state,
    scale: fit.scale,
    cx: fit.cx,
    cz: fit.cz,
    fit,
    timer: null,
    last: 0,
    drag: null,
    onResize: () => {},
  }
  views.set(canvas, v)
  bindExplore(v)
  drawView(v)
}

// ---------------------------------------------------------------------------------------------
// Full map: panels and overlays.

function drawInfoPanel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, state: MapState) {
  const pad = 18
  const inner = w - pad * 2
  const nextStation = stations[Math.max(0, Math.min(stations.length - 1, state.next))]
  const fromStation = stations[Math.max(0, Math.min(stations.length - 1, state.from))]
  const toStation = stations[Math.max(0, Math.min(stations.length - 1, state.to))]
  const d = nextStation.at - state.position
  const away = Math.abs(d) <= 12 ? 'At the platform' : d > 0 ? fmtDistance(d) + ' ahead' : fmtDistance(-d) + ' past'

  ctx.font = fam(12.5, 620)
  const runLines = wrapText(ctx, `${fromStation.en}  →  ${toStation.en}`, inner)
  const row1 = 188 + (runLines.length - 1) * 17 + 17 + 22
  const row2 = row1 + 21
  const h = row2 + 13

  card(ctx, x, y, w, h)
  const tx = x + pad,
    right = x + w - pad
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'

  ctx.font = fam(9.5, 750)
  ctx.fillStyle = GREEN_CSS
  tracked(ctx, 'MRT LINE 6', tx, y + 27, 1.7)

  ctx.font = fam(21, 720)
  ctx.fillStyle = '#f4fbff'
  ctx.fillText('Dhaka Metro', tx, y + 55)

  rule(ctx, tx, right, y + 68)

  ctx.font = fam(9, 750)
  ctx.fillStyle = '#89a5b3'
  tracked(ctx, 'NEXT STOP', tx, y + 91, 1.5)
  ctx.font = fam(17, 680)
  ctx.fillStyle = '#f5fffc'
  ctx.fillText(nextStation.en, tx, y + 115)
  ctx.font = fam(11.5, 620)
  ctx.fillStyle = GREEN_CSS
  ctx.fillText(away, tx, y + 133)

  rule(ctx, tx, right, y + 148)

  ctx.font = fam(9, 750)
  ctx.fillStyle = '#89a5b3'
  tracked(ctx, 'RUN', tx, y + 170, 1.5)
  ctx.font = fam(12.5, 620)
  ctx.fillStyle = '#e3eff5'
  runLines.forEach((line, i) => ctx.fillText(line, tx, y + 190 + i * 17))

  // Legend: train arrow and next stop on one row, start and end tags below.
  ctx.font = fam(11, 600)
  const cy1 = y + row1,
    cy2 = y + row2
  ctx.beginPath()
  ctx.arc(tx + 8, cy1, 8, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(85,239,178,.16)'
  ctx.fill()
  arrow(ctx, tx + 8, cy1, 0.25, 1, 6.2, '#ffffff', INK)
  ctx.fillStyle = '#cbdbe3'
  ctx.textAlign = 'left'
  ctx.fillText('Train', tx + 21, cy1 + 4)

  const nx = tx + 92
  statusDot(ctx, nx + 6, cy1, 'next', 0.82)
  ctx.fillStyle = '#cbdbe3'
  ctx.fillText('Next stop', nx + 20, cy1 + 4)

  const tw = tagPill(ctx, 'START', tx, cy2, '#8dffd2', 'rgba(85,239,178,.16)', 'rgba(85,239,178,.38)')
  ctx.font = fam(11, 600)
  ctx.fillStyle = '#cbdbe3'
  ctx.textAlign = 'left'
  ctx.fillText('Run start', tx + tw + 6, cy2 + 4)
  const ex = tx + tw + 6 + ctx.measureText('Run start').width + 14
  tagPill(ctx, 'END', ex, cy2, '#ffd88f', 'rgba(255,210,122,.14)', 'rgba(255,210,122,.36)')
  ctx.font = fam(11, 600)
  ctx.fillStyle = '#cbdbe3'
  ctx.textAlign = 'left'
  ctx.fillText('Run end', ex + tagWidth(ctx, 'END') + 6, cy2 + 4)
}

function drawStopsPanel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, H: number, state: MapState) {
  const pad = 18
  const rowH = Math.min(27, (H - y - 46 - 44) / stations.length)
  if (rowH < 15) return
  const h = 46 + rowH * stations.length + 8
  card(ctx, x, y, w, h)
  const tx = x + pad,
    right = x + w - pad
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.font = fam(9, 750)
  ctx.fillStyle = GREEN_CSS
  tracked(ctx, 'STOPS', tx, y + 26, 1.6)
  ctx.font = fam(8.5, 650)
  ctx.fillStyle = '#89a5b3'
  ctx.textAlign = 'left'
  const head = `${stations.length} STATIONS · ${((LAST - FIRST) / 1000).toFixed(1)} KM`
  tracked(ctx, head, right - trackedWidth(ctx, head, 1.1), y + 26, 1.1)
  rule(ctx, tx, right, y + 38)

  const gx = x + pad + 7
  for (let i = 0; i < stations.length; i++) {
    const status = stationStatus(i, state)
    const cy = y + 46 + rowH * (i + 0.5)
    if (status === 'next') {
      ctx.beginPath()
      ctx.roundRect(x + 8, cy - rowH / 2 + 1.5, w - 16, rowH - 3, 8)
      ctx.fillStyle = 'rgba(85,239,178,.11)'
      ctx.fill()
      ctx.lineWidth = 1
      ctx.strokeStyle = 'rgba(85,239,178,.3)'
      ctx.stroke()
    }
    statusDot(ctx, gx, cy, status, status === 'next' ? 0.72 : 0.82)
    ctx.textAlign = 'left'
    ctx.font = fam(status === 'next' ? 12.5 : 12, status === 'next' ? 660 : 560)
    ctx.fillStyle =
      status === 'next' ? '#f5fffc' : status === 'idle' ? '#8195a1' : status === 'passed' ? '#b3c6d1' : '#e7f2f7'
    ctx.fillText(stations[i].en, gx + 15, cy + 4.2)
    ctx.textAlign = 'right'
    ctx.font = fam(10.5, 560)
    ctx.fillStyle = status === 'next' ? GREEN_CSS : '#7b919d'
    ctx.fillText((stations[i].at / 1000).toFixed(1), right, cy + 3.8)
  }
}

function drawCompass(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.beginPath()
  ctx.arc(x, y, 18, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(8,21,30,.86)'
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(255,255,255,.14)'
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x, y - 11)
  ctx.lineTo(x - 4.6, y - 1)
  ctx.lineTo(x - 1.2, y - 3)
  ctx.lineTo(x, y - 1.6)
  ctx.lineTo(x + 1.2, y - 3)
  ctx.lineTo(x + 4.6, y - 1)
  ctx.closePath()
  ctx.fillStyle = GREEN_CSS
  ctx.fill()
  ctx.font = fam(9, 750)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#dce9ef'
  ctx.fillText('N', x, y + 12)
}

function drawScaleBar(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  const steps = [50, 100, 200, 500, 1000, 2000, 5000]
  let metres = steps[steps.length - 1]
  for (const step of steps) {
    if (step * scale >= 52) {
      metres = step
      break
    }
  }
  const px = metres * scale
  ctx.lineCap = 'butt'
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + px, y)
  ctx.strokeStyle = 'rgba(7,19,27,.85)'
  ctx.lineWidth = 5
  ctx.stroke()
  ctx.strokeStyle = '#d5e4eb'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x, y - 4)
  ctx.lineTo(x, y + 4)
  ctx.moveTo(x + px, y - 4)
  ctx.lineTo(x + px, y + 4)
  ctx.stroke()
  ctx.font = fam(10, 620)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  haloText(ctx, metres >= 1000 ? metres / 1000 + ' km' : metres + ' m', x, y - 8, '#d5e4eb')
  ctx.lineCap = 'round'
}

// ---------------------------------------------------------------------------------------------
// Full map: drawing.

function drawView(v: View) {
  const canvas = v.canvas
  const rect = canvas.getBoundingClientRect()
  const W = Math.round(rect.width),
    H = Math.round(rect.height)
  if (W < 40 || H < 40) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const bw = Math.round(W * dpr),
    bh = Math.round(H * dpr)
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw
    canvas.height = bh
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  v.last = performance.now()

  const base = getBase()
  const { scale, cx, cz } = v
  const state = v.state
  const X = (x: number) => (x - cx) * scale + W / 2
  const Z = (z: number) => (z - cz) * scale + H / 2
  const wide = W >= 860 && H >= 420

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = '#0b1b25'
  ctx.fillRect(0, 0, W, H)

  // Soft light behind the corridor so the survey area feels like the focus of the sheet.
  const centre = ctx.createRadialGradient(W * 0.5, H * 0.48, 0, W * 0.5, H * 0.48, Math.max(W, H) * 0.62)
  centre.addColorStop(0, 'rgba(38,76,96,.28)')
  centre.addColorStop(1, 'rgba(11,27,37,0)')
  ctx.fillStyle = centre
  ctx.fillRect(0, 0, W, H)

  // ---- Surveyed geography, drawn in metres under a single transform.
  ctx.save()
  ctx.transform(scale, 0, 0, scale, W / 2 - cx * scale, H / 2 - cz * scale)
  ctx.fillStyle = '#1d4a63'
  ctx.fill(base.water, 'evenodd')
  ctx.fillStyle = '#1d4a3a'
  ctx.fill(base.green, 'evenodd')
  base.covers.forEach((path, i) => {
    ctx.fillStyle = ['#4a4a3c', '#2c4634', '#3b4a52'][i]
    ctx.fill(path, 'evenodd')
  })
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const road of base.roads) {
    if (road.rank === 2 && scale < v.fit.scale * 1.45) continue
    const minPx = road.rank === 0 ? 2.6 : road.rank === 1 ? 1.9 : 1.3
    const maxPx = road.rank === 0 ? 24 : road.rank === 1 ? 18 : 12
    ctx.lineWidth = Math.max(Math.min(road.width, maxPx / scale), minPx / scale)
    ctx.strokeStyle = road.rank === 0 ? '#5b7c8e' : road.rank === 1 ? '#456270' : '#344d5b'
    ctx.stroke(road.path)
  }
  if (roadsSource) {
    ctx.fillStyle = '#5b7c8e'
    ctx.fill(base.junctions)
  }
  // Track: soft outer glow, dark casing, then the line colour.
  ctx.strokeStyle = 'rgba(85,239,178,.15)'
  ctx.lineWidth = 16 / scale
  ctx.stroke(base.trackPath)
  ctx.strokeStyle = 'rgba(4,14,20,.92)'
  ctx.lineWidth = 9 / scale
  ctx.stroke(base.trackPath)
  ctx.strokeStyle = GREEN_CSS
  ctx.lineWidth = 4.6 / scale
  ctx.stroke(base.trackPath)
  ctx.restore()

  // ---- Station labels: pills sit outside the track, alternate sides and de-collide in 2D.
  const pts = stationAt.map((p) => ({ x: X(p.x), y: Z(p.z) }))
  const nextIdx = Math.max(0, Math.min(stations.length - 1, state.next))
  const labelH = 22,
    gap = 13,
    margin = 3
  const stopRowH = Math.min(27, (H - 76 - 46 - 44) / stations.length)
  // The cards make way for the map once the player zooms in.
  const panels = wide && scale < v.fit.scale * 1.4
    ? {
        left: { x: 22, y: 22, w: 264, h: 278 },
        right: { x: W - 288, y: 76, w: 266, h: stopRowH >= 15 ? 46 + stopRowH * stations.length + 8 : 0 },
      }
    : null
  // Screen overlays that a label should stay clear of.
  const blocked: Rect[] = [
    { x: W - 64, y: 28, w: 40, h: 40 }, // compass
    { x: 14, y: H - 48, w: 140, h: 42 }, // scale bar
  ]
  if (panels) {
    blocked.push(panels.left)
    if (panels.right.h > 0) blocked.push(panels.right)
  }
  const clearOf = (x: number, y: number, w: number) => {
    if (x < 8 || x + w > W - 8 || y < 8 || y + labelH > H - 8) return false
    return !blocked.some(
      (b) => x < b.x + b.w + margin && x + w + margin > b.x && y < b.y + b.h + margin && y + labelH + margin > b.y,
    )
  }

  type Label = Rect & {
    i: number
    text: string
    textW: number
    tag: string
    colour: string
    bg: string
    border: string
  }
  const labels: Label[] = []
  for (let i = 0; i < stations.length; i++) {
    const p = pts[i]
    if (p.x < -4 || p.x > W + 4 || p.y < -4 || p.y > H + 4) continue
    const status = stationStatus(i, state)
    const isNext = status === 'next'
    const text = stations[i].en
    ctx.font = fam(12, isNext ? 680 : 600)
    const textW = ctx.measureText(text).width
    const tag = i === state.from ? 'START' : i === state.to ? 'END' : ''
    const tw = tag ? tagWidth(ctx, tag) : 0
    const w = 9 + textW + (tag ? 6 + tw : 0) + 9

    // Outward normal of the track; alternate sides so neighbours stack on opposite sides.
    const nx = stationDir[i].z,
      ny = -stationDir[i].x
    const sign = i % 2 === 0 ? 1 : -1
    const place = (s: number) => {
      const dx = nx * s,
        dy = ny * s
      const ext = Math.abs(dx) * (w / 2) + Math.abs(dy) * (labelH / 2)
      return { x: p.x + dx * (gap + ext) - w / 2, y: p.y + dy * (gap + ext) - labelH / 2 }
    }
    // Candidate positions in order of preference. On nearly vertical track the normal is the
    // natural side; where the line runs sideways, plain left/right pills read better.
    const candidates: { x: number; y: number }[] = []
    const add = (x: number, y: number) => candidates.push({ x, y })
    const first = place(sign),
      second = place(-sign)
    const left = { x: p.x - gap - w, y: p.y - labelH / 2 },
      right = { x: p.x + gap, y: p.y - labelH / 2 }
    if (Math.abs(ny) > Math.abs(nx)) {
      candidates.push(left, right, first, second)
    } else {
      candidates.push(first, second, left, right)
    }
    add(p.x - w - 8, p.y + 9)
    add(p.x + 8, p.y + 9)
    add(p.x - w - 8, p.y - 9 - labelH)
    add(p.x + 8, p.y - 9 - labelH)
    add(p.x - w / 2, p.y - gap - labelH)
    add(p.x - w / 2, p.y + gap)
    for (const dy of [-24, 24, -48, 48, -72, 72]) {
      add(p.x - gap - w, p.y - labelH / 2 + dy)
      add(p.x + gap, p.y - labelH / 2 + dy)
    }

    // A candidate must sit on the canvas, clear of overlays, other pills and every station dot.
    const fits = (c: { x: number; y: number }) => {
      if (!clearOf(c.x, c.y, w)) return false
      for (const l of labels) {
        if (c.x < l.x + l.w + margin && c.x + w + margin > l.x && c.y < l.y + l.h + margin && c.y + labelH + margin > l.y)
          return false
      }
      for (let j = 0; j < stations.length; j++) {
        if (j === i) continue
        const q = pts[j]
        if (q.x > c.x - 7 && q.x < c.x + w + 7 && q.y > c.y - 7 && q.y < c.y + labelH + 7) return false
      }
      return true
    }
    const pos = candidates.find(fits) ?? candidates[0]
    labels.push({
      i,
      x: pos.x,
      y: pos.y,
      w,
      h: labelH,
      text,
      textW,
      tag,
      colour: isNext
        ? '#eafff7'
        : status === 'idle'
          ? '#8fa3ae'
          : status === 'passed'
            ? '#bacdd7'
            : '#f1f9fc',
      bg: isNext ? 'rgba(12,41,39,.94)' : 'rgba(8,21,30,.88)',
      border: isNext ? 'rgba(85,239,178,.72)' : 'rgba(255,255,255,.14)',
    })
  }

  // Relax pills that overlap each other or the overlays, then keep them on the canvas.
  const separateFrom = (l: Rect, b: Rect, m: number) => {
    const x0 = l.x - m,
      y0 = l.y - m,
      x1 = l.x + l.w + m,
      y1 = l.y + l.h + m
    const ox = Math.min(x1, b.x + b.w) - Math.max(x0, b.x)
    const oy = Math.min(y1, b.y + b.h) - Math.max(y0, b.y)
    if (ox <= 0 || oy <= 0) return false
    if (ox < oy) l.x += l.x + l.w / 2 < b.x + b.w / 2 ? -ox : ox
    else l.y += l.y + l.h / 2 < b.y + b.h / 2 ? -oy : oy
    return true
  }
  for (let iter = 0; iter < 30; iter++) {
    let moved = false
    for (let a = 0; a < labels.length; a++) {
      const A = labels[a]
      for (const b of blocked) if (separateFrom(A, b, margin)) moved = true
      if (A.x < 8) {
        A.x = 8
        moved = true
      }
      if (A.x + A.w > W - 8) {
        A.x = W - 8 - A.w
        moved = true
      }
      if (A.y < 8) {
        A.y = 8
        moved = true
      }
      if (A.y + A.h > H - 8) {
        A.y = H - 8 - A.h
        moved = true
      }
      for (let b = a + 1; b < labels.length; b++) {
        const B = labels[b]
        const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x) + margin
        const oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y) + margin
        if (ox <= 0 || oy <= 0) continue
        moved = true
        if (ox < oy) {
          const dir = A.x + A.w / 2 < B.x + B.w / 2 ? -1 : 1
          A.x += (dir * ox) / 2
          B.x -= (dir * ox) / 2
        } else {
          const dir = A.y + A.h / 2 < B.y + B.h / 2 ? -1 : 1
          A.y += (dir * oy) / 2
          B.y -= (dir * oy) / 2
        }
      }
    }
    if (!moved) break
  }
  for (const l of labels) {
    l.x = Math.min(W - 8 - l.w, Math.max(8, l.x))
    l.y = Math.min(H - 8 - l.h, Math.max(8, l.y))
  }

  // Leaders from dots to the edge of their pills.
  for (const l of labels) {
    const p = pts[l.i]
    const pcx = l.x + l.w / 2,
      pcy = l.y + l.h / 2
    const ddx = pcx - p.x,
      ddy = pcy - p.y
    const dist = Math.hypot(ddx, ddy)
    if (dist < 9) continue
    const tx = ddx !== 0 ? 1 - l.w / 2 / Math.abs(ddx) : -Infinity
    const ty = ddy !== 0 ? 1 - l.h / 2 / Math.abs(ddy) : -Infinity
    const t = Math.min(1, Math.max(tx, ty))
    ctx.beginPath()
    ctx.moveTo(p.x + (ddx / dist) * 6.5, p.y + (ddy / dist) * 6.5)
    ctx.lineTo(p.x + ddx * t, p.y + ddy * t)
    ctx.strokeStyle = 'rgba(176,203,215,.42)'
    ctx.lineWidth = 1
    ctx.stroke()
  }

  // Station dots.
  for (let i = 0; i < stations.length; i++) {
    statusDot(ctx, pts[i].x, pts[i].y, stationStatus(i, state), 1)
  }

  // Labels.
  for (const l of labels) {
    ctx.beginPath()
    ctx.roundRect(l.x, l.y, l.w, l.h, 7)
    ctx.fillStyle = l.bg
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = l.border
    ctx.stroke()
    ctx.font = fam(12, l.i === nextIdx ? 680 : 600)
    ctx.fillStyle = l.colour
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(l.text, l.x + 9, l.y + l.h / 2 + 0.8)
    if (l.tag) {
      const isStart = l.tag === 'START'
      tagPill(
        ctx,
        l.tag,
        l.x + 9 + l.textW + 6,
        l.y + l.h / 2 + 0.4,
        isStart ? '#8dffd2' : '#ffd88f',
        isStart ? 'rgba(85,239,178,.16)' : 'rgba(255,210,122,.14)',
        isStart ? 'rgba(85,239,178,.4)' : 'rgba(255,210,122,.36)',
      )
    }
  }

  // Train.
  const tf = line6.frame(state.position)
  const tx = X(tf.x),
    ty = Z(tf.z)
  ctx.beginPath()
  ctx.arc(tx, ty, 17, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(85,239,178,.2)'
  ctx.fill()
  arrow(ctx, tx, ty, tf.dirX, tf.dirZ, 11.5, '#ffffff', INK)

  // ---- Screen furniture.
  if (panels) {
    drawInfoPanel(ctx, panels.left.x, panels.left.y, panels.left.w, state)
    drawStopsPanel(ctx, panels.right.x, panels.right.y, panels.right.w, H, state)
  }
  drawCompass(ctx, W - 44, 48)
  drawScaleBar(ctx, 24, H - 22, scale)
}

// ---------------------------------------------------------------------------------------------
// Entry point.

export function createMapView(corridor: Corridor, roads?: RoadNetwork) {
  corridorSource = corridor
  roadsSource = roads ?? null
  baseCache = null
  return {
    mini(canvas: HTMLCanvasElement, state: MapState) {
      drawMini(canvas, state)
    },
    explore,
  }
}
