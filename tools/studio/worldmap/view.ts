// North-up 2D map laid over the Studio viewport: pan, zoom, readouts and a stack of layers.
// Layers draw in world metres (x east, z south) and are told how big a pixel is; tools (later
// phases) receive the left button, which pans only with Space held.
import { toLatLon } from '../../../src/worldmap/geo.ts'
import { niceLength } from '../../../src/worldmap/outline.ts'
import { placeOf } from '../traffic-model'

export const MIN_SCALE = 0.02
export const MAX_SCALE = 20
export const ATTRIBUTION = 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community'

export type Point = { x: number; z: number }
export type Camera = { x: number; z: number; scale: number }

export type DrawContext = {
  ctx: CanvasRenderingContext2D
  cam: Readonly<Camera>
  width: number
  height: number
  /** Visible rectangle in metres. */
  lo: Point
  hi: Point
  /** Metres per screen pixel; divide line widths by `scale` or multiply by this. */
  px: number
  /** Text at a world point, drawn upright in screen space. */
  label(text: string, x: number, z: number, opts?: { dy?: number; fill?: string; size?: number; align?: CanvasTextAlign }): void
}

export interface MapLayer {
  id: string
  /** Map data: faded as one picture by the view's `dataOpacity`. */
  data?: boolean
  /** World space: the context is already scaled and translated. */
  draw(g: DrawContext): void
}

/** The left button when it is not panning. */
export interface MapTool {
  cursor?: string
  pointerDown?(at: Point, ev: PointerEvent): boolean | void
  pointerMove?(at: Point, ev: PointerEvent): void
  pointerUp?(at: Point, ev: PointerEvent): void
  dblClick?(at: Point, ev: MouseEvent): void
}

export function createWorldMapView(host: HTMLElement, initial: Camera) {
  const canvas = document.createElement('canvas')
  canvas.className = 'worldmap-canvas'
  host.appendChild(canvas)
  const ctx = canvas.getContext('2d')!

  const hud = document.createElement('div')
  hud.className = 'worldmap-hud'
  host.appendChild(hud)
  const credit = document.createElement('div')
  credit.className = 'worldmap-credit'
  host.appendChild(credit)

  const cam: Camera = { ...initial }
  const layers: MapLayer[] = []
  let tool: MapTool | null = null
  let width = 1
  let height = 1
  let dirty = true
  let ratio = 1
  let dataOpacity = 1
  /** Where the map data is drawn when it is faded, and where labels go meanwhile. */
  const sheet = document.createElement('canvas')
  let paint = ctx
  let cursor: Point | null = null
  let hudDirty = true
  let credits = ''

  const sx = (x: number) => (x - cam.x) * cam.scale + width / 2
  const sz = (z: number) => (z - cam.z) * cam.scale + height / 2
  const world = (px: number, py: number): Point => ({
    x: (px - width / 2) / cam.scale + cam.x,
    z: (py - height / 2) / cam.scale + cam.z,
  })

  function label(text: string, x: number, z: number, o: { dy?: number; fill?: string; size?: number; align?: CanvasTextAlign } = {}) {
    text2d(text, sx(x), sz(z) + (o.dy ?? 0), o)
  }

  /** The same at a place on the canvas, in pixels. */
  function text2d(text: string, px: number, py: number, o: { fill?: string; size?: number; align?: CanvasTextAlign } = {}) {
    paint.save()
    paint.setTransform(ratio, 0, 0, ratio, 0, 0)
    paint.font = `600 ${o.size ?? 11}px "Inter Variable", system-ui, sans-serif`
    paint.textAlign = o.align ?? 'center'
    paint.textBaseline = 'middle'
    paint.lineJoin = 'round'
    paint.lineWidth = 3
    paint.strokeStyle = 'rgba(10,12,15,0.85)'
    paint.strokeText(text, px, py)
    paint.fillStyle = o.fill ?? '#fff'
    paint.fillText(text, px, py)
    paint.restore()
  }

  function draw() {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.fillStyle = '#16181c'
    ctx.fillRect(0, 0, width, height)
    const lo = world(0, 0),
      hi = world(width, height)
    const g: DrawContext = { ctx, cam, width, height, lo, hi, px: 1 / cam.scale, label }
    // World space: line widths and radii are written in metres and divided by the scale.
    const toWorld = (c: CanvasRenderingContext2D) => {
      c.setTransform(ratio * cam.scale, 0, 0, ratio * cam.scale, ratio * (width / 2 - cam.x * cam.scale), ratio * (height / 2 - cam.z * cam.scale))
      c.lineJoin = c.lineCap = 'round'
    }
    toWorld(ctx)
    const run = (layer: MapLayer) => {
      paint.save()
      layer.draw({ ...g, ctx: paint })
      paint.restore()
    }
    /** Puts the sheet of map data drawn so far on the map. */
    const lay = () => {
      if (paint === ctx) return
      paint = ctx
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalAlpha = dataOpacity
      ctx.drawImage(sheet, 0, 0)
      ctx.restore()
    }
    for (const layer of layers) {
      if (!layer.data) lay()
      else if (dataOpacity <= 0) continue
      else if (dataOpacity < 1 && paint === ctx) {
        // One picture, so that what lies over each other does not add up again.
        if (sheet.width !== canvas.width || sheet.height !== canvas.height) [sheet.width, sheet.height] = [canvas.width, canvas.height]
        paint = sheet.getContext('2d')!
        paint.setTransform(1, 0, 0, 1, 0, 0)
        paint.clearRect(0, 0, sheet.width, sheet.height)
        toWorld(paint)
      }
      run(layer)
    }
    lay()

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const metres = niceLength(cam.scale, 90)
    const len = metres * cam.scale
    const x1 = width - 16,
      y = height - 44
    ctx.strokeStyle = 'rgba(10,12,15,0.85)'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(x1 - len, y - 5)
    ctx.lineTo(x1 - len, y)
    ctx.lineTo(x1, y)
    ctx.lineTo(x1, y - 5)
    ctx.stroke()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2
    ctx.stroke()
    text2d(metres >= 1000 ? `${metres / 1000} km` : `${metres} m`, x1 - len / 2, y - 14)
    text2d('N ↑', x1 - len - 24, y - 6, { size: 13 })
  }

  function drawHud() {
    hudDirty = false
    if (!cursor) {
      hud.textContent = ''
      return
    }
    const { lat, lon } = toLatLon(cursor.x, cursor.z)
    const at = placeOf(cursor.x, cursor.z)
    hud.innerHTML = `<span>E ${cursor.x.toFixed(1)}  S ${cursor.z.toFixed(1)} m</span><span>${lat.toFixed(6)}, ${lon.toFixed(6)}</span><span>${at.km} · ${at.station} (${at.away.toFixed(0)} m)</span><span>${cam.scale.toFixed(2)} px/m</span>`
  }

  function resize() {
    // Hidden (the 3D view alone): nothing to fit.
    if (!host.clientWidth) return
    ratio = Math.min(devicePixelRatio || 1, 2)
    width = host.clientWidth || 1
    height = host.clientHeight || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    dirty = true
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()

  // --- Input ---

  let pan: { id: number; x: number; y: number } | null = null
  let toolDown = false
  let space = false
  const local = (e: MouseEvent) => {
    const box = canvas.getBoundingClientRect()
    return world(e.clientX - box.left, e.clientY - box.top)
  }
  const setCursor = () => {
    canvas.style.cursor = pan ? 'grabbing' : space ? 'grab' : (tool?.cursor ?? 'crosshair')
  }
  const editable = (t: EventTarget | null) => {
    const el = t as HTMLElement | null
    return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  canvas.addEventListener('pointerdown', (e) => {
    const panning = e.button === 1 || e.button === 2 || (e.button === 0 && space)
    if (panning) {
      e.preventDefault()
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY }
    } else if (e.button === 0 && tool?.pointerDown) {
      toolDown = true
      tool.pointerDown(local(e), e)
    } else return
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic events have no active pointer.
    }
    setCursor()
  })
  canvas.addEventListener('pointermove', (e) => {
    cursor = local(e)
    hudDirty = true
    if (pan && pan.id === e.pointerId) {
      cam.x -= (e.clientX - pan.x) / cam.scale
      cam.z -= (e.clientY - pan.y) / cam.scale
      pan.x = e.clientX
      pan.y = e.clientY
      dirty = true
    } else if (tool?.pointerMove) tool.pointerMove(cursor, e)
  })
  const release = (e: PointerEvent) => {
    if (pan && pan.id === e.pointerId) pan = null
    else if (toolDown) {
      toolDown = false
      tool?.pointerUp?.(local(e), e)
    }
    setCursor()
  }
  canvas.addEventListener('dblclick', (e) => {
    if (e.button === 0 && !space) tool?.dblClick?.(local(e), e)
  })
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('pointerleave', () => {
    cursor = null
    hudDirty = true
  })
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const box = canvas.getBoundingClientRect()
      const px = e.clientX - box.left,
        py = e.clientY - box.top
      const before = world(px, py)
      cam.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cam.scale * Math.exp(-e.deltaY * 0.0015)))
      const after = world(px, py)
      cam.x += before.x - after.x
      cam.z += before.z - after.z
      dirty = hudDirty = true
    },
    { passive: false },
  )
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code !== 'Space' || editable(e.target)) return
    e.preventDefault()
    space = true
    setCursor()
  }
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code !== 'Space') return
    space = false
    setCursor()
  }
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  setCursor()

  return {
    canvas,
    cam,
    layers,
    host,
    world,
    /** The left button is down in a tool: a drag or a click is under way. */
    get dragging(): boolean {
      return toolDown
    },
    /** Where the pointer is over the map in metres, null when it is outside. */
    get cursor(): Point | null {
      return cursor
    },
    setTool(next: MapTool | null) {
      tool = next
      setCursor()
    },
    setCredit(text: string) {
      if (text !== credits) credit.textContent = credits = text
    },
    /** How solid the map data is over the picture, 0-1. */
    get dataOpacity() {
      return dataOpacity
    },
    set dataOpacity(v: number) {
      dataOpacity = Math.min(1, Math.max(0, v))
      dirty = true
    },
    redraw() {
      dirty = true
    },
    /** Call every animation frame. */
    frame() {
      if (hudDirty) drawHud()
      if (!dirty) return
      dirty = false
      draw()
    },
    centreOn(x: number, z: number, scale?: number) {
      cam.x = x
      cam.z = z
      if (scale) cam.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
      dirty = hudDirty = true
    },
    dispose() {
      observer.disconnect()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      canvas.remove()
      hud.remove()
      credit.remove()
    },
  }
}

export type WorldMapView = ReturnType<typeof createWorldMapView>
