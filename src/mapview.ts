// North-up map of the line, drawn from the route and corridor data on a 2D canvas.
import { GREEN, ROAD, WATER, type Corridor } from './corridor'
import { line6 } from './route'

export type MapState = { position: number; from: number; to: number; next: number }
type View = { x: number; z: number; scale: number }

export function createMapView(corridor: Corridor) {
  const water = new Path2D(),
    green = new Path2D(),
    major = new Path2D(),
    minor = new Path2D(),
    track = new Path2D()
  const trace = (path: Path2D, ring: Float32Array, closed: boolean) => {
    path.moveTo(ring[0], ring[1])
    for (let i = 2; i < ring.length; i += 2) path.lineTo(ring[i], ring[i + 1])
    if (closed) path.closePath()
  }
  for (let j = 0; j < corridor.count; j++)
    for (const f of corridor.features(j))
      if (f.kind === WATER || f.kind === GREEN)
        for (const ring of f.rings) trace(f.kind === WATER ? water : green, ring, true)
      else if (f.kind === ROAD && f.param <= 1) trace(f.param ? minor : major, f.rings[0], false)
  const end = line6.stations.at(-1)!.at
  let west = Infinity,
    east = -Infinity,
    north = Infinity,
    south = -Infinity
  for (let s = 0; s <= end; s += 20) {
    const { x, z } = line6.frame(s)
    if (s) track.lineTo(x, z)
    else track.moveTo(x, z)
    west = Math.min(west, x)
    east = Math.max(east, x)
    north = Math.min(north, z)
    south = Math.max(south, z)
  }

  /** The view that fits the whole line. */
  const fit = (width: number, height: number): View => ({
    x: (west + east) / 2,
    z: (north + south) / 2,
    scale: Math.min((width - 60) / (east - west + 1500), (height - 60) / (south - north)),
  })

  function draw(canvas: HTMLCanvasElement, view: View, state: MapState, full: boolean) {
    const width = canvas.clientWidth,
      height = canvas.clientHeight,
      ratio = Math.min(2, devicePixelRatio)
    if (!width) return
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
    }
    const c = canvas.getContext('2d')!,
      { scale } = view
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    c.fillStyle = '#17252e'
    c.fillRect(0, 0, width, height)
    const screen = (x: number, z: number) => [width / 2 + (x - view.x) * scale, height / 2 + (z - view.z) * scale]
    c.save()
    c.translate(width / 2, height / 2)
    c.scale(scale, scale)
    c.translate(-view.x, -view.z)
    c.lineCap = c.lineJoin = 'round'
    c.fillStyle = '#2c4a37'
    c.fill(green, 'evenodd')
    c.fillStyle = '#2b5872'
    c.fill(water, 'evenodd')
    c.strokeStyle = '#4b5b66'
    c.lineWidth = Math.max(8, 1 / scale)
    c.stroke(minor)
    c.strokeStyle = '#71818b'
    c.lineWidth = Math.max(14, 1.6 / scale)
    c.stroke(major)
    c.strokeStyle = '#0d9d6c'
    c.lineWidth = (full ? 4 : 3.5) / scale
    c.stroke(track)
    c.restore()

    // Markers and names already placed, so that crowded names move aside.
    const taken = line6.stations.map((s) => {
      const f = line6.frame(s.at),
        [x, y] = screen(f.x, f.z)
      return [x - 6, y, 12]
    })
    line6.stations.forEach((station, i) => {
      const f = line6.frame(station.at),
        [x, y] = screen(f.x, f.z)
      if (x < -80 || y < -20 || x > width + 80 || y > height + 20) return
      const terminal = i === state.from || i === state.to
      c.beginPath()
      c.arc(x, y, terminal || i === state.next ? 5 : 3.5, 0, Math.PI * 2)
      c.fillStyle = i === state.next ? '#ffc53d' : terminal ? '#55efb2' : '#ffffff'
      c.fill()
      c.lineWidth = 1.5
      c.strokeStyle = '#0c1a23'
      c.stroke()
      if (!full) return
      const tag = i === state.from ? ' · Start' : i === state.to ? ' · End' : i === state.next ? ' · Next' : ''
      c.font = (tag ? '700 ' : '500 ') + '12px Inter, Arial, sans-serif'
      c.textAlign = 'left'
      c.textBaseline = 'middle'
      const text = station.en + tag,
        w = c.measureText(text).width
      const free = ([left, top]: number[]) =>
        !taken.some(([l, t, width]) => left < l + width && left + w > l && Math.abs(top - t) < 13)
      const places = [
        [x + 10, y],
        [x - 10 - w, y],
        [x + 10, y - 15],
        [x - 10 - w, y - 15],
        [x + 10, y + 15],
        [x - 10 - w, y + 15],
      ]
      const [left, top] = places.find(free) ?? places[0]
      taken.push([left, top, w])
      c.lineWidth = 3
      c.strokeText(text, left, top)
      c.fillStyle = i === state.next ? '#ffd978' : '#f2f8fb'
      c.fillText(text, left, top)
    })

    const f = line6.frame(state.position),
      [x, y] = screen(f.x, f.z)
    c.save()
    c.translate(x, y)
    c.rotate(Math.atan2(f.dirX, -f.dirZ))
    c.beginPath()
    c.moveTo(0, -10)
    c.lineTo(7, 8)
    c.lineTo(0, 4)
    c.lineTo(-7, 8)
    c.closePath()
    c.fillStyle = '#ff6b57'
    c.strokeStyle = '#ffffff'
    c.lineWidth = 1.5
    c.fill()
    c.stroke()
    c.restore()

    c.font = '500 ' + (full ? 11 : 9) + 'px Inter, Arial, sans-serif'
    c.textAlign = 'right'
    c.textBaseline = 'bottom'
    const credit = full ? 'Map data © OpenStreetMap contributors' : '© OpenStreetMap contributors'
    c.fillStyle = '#0c1a23b0'
    c.fillRect(width - c.measureText(credit).width - 10, height - (full ? 19 : 15), width, 20)
    c.fillStyle = '#d5e2e8'
    c.fillText(credit, width - 5, height - 3)
  }

  /** Wheel to zoom about the pointer, drag to pan. */
  function explore(canvas: HTMLCanvasElement, state: MapState) {
    const view = fit(canvas.clientWidth, canvas.clientHeight)
    const widest = view.scale * 0.8
    const paint = () => draw(canvas, view, state, true)
    canvas.onwheel = (e) => {
      e.preventDefault()
      const box = canvas.getBoundingClientRect(),
        dx = e.clientX - box.left - box.width / 2,
        dz = e.clientY - box.top - box.height / 2
      const scale = Math.max(widest, Math.min(1.5, view.scale * Math.exp(-e.deltaY * 0.0015)))
      view.x += dx / view.scale - dx / scale
      view.z += dz / view.scale - dz / scale
      view.scale = scale
      paint()
    }
    canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId)
    canvas.onpointermove = (e) => {
      if (!canvas.hasPointerCapture(e.pointerId)) return
      view.x -= e.movementX / view.scale
      view.z -= e.movementY / view.scale
      paint()
    }
    paint()
  }

  let drawn = '',
    at = 0
  /** The small map around the train, redrawn at most ten times a second. */
  function mini(canvas: HTMLCanvasElement, state: MapState) {
    const now = performance.now()
    const key = [Math.round(state.position), state.next, state.from, state.to, canvas.clientWidth].join()
    if (now - at < 100 || key === drawn) return
    at = now
    drawn = key
    const f = line6.frame(state.position)
    draw(canvas, { x: f.x, z: f.z, scale: canvas.clientWidth / 1100 }, state, false)
  }

  return { mini, explore }
}
