// The pictures and borders on grocery and hotel boards, brushed flat by a sign painter: goods with a cream edge and
// a dark line, a little shading down one side. Drawing units are centimetres of the board.
import type { Rng } from '../buildinggen/rng.ts'

type G = CanvasRenderingContext2D

const CREAM = '#fbf1d6'
const LINE = '#3b2418'

/** One painted shape: a cream edge that lifts it off any board, its colour, shade to the right, and the line. */
function shape(g: G, h: number, fill: string, path: () => void, edge = true) {
  g.lineJoin = 'round'
  g.beginPath()
  path()
  if (edge) {
    g.strokeStyle = CREAM
    g.lineWidth = h * 0.09
    g.stroke()
  }
  g.fillStyle = fill
  g.fill()
  g.save()
  g.clip()
  const m = g.getTransform()
  // shade across the shape itself, whatever its size
  const shade = g.createLinearGradient(-h * 0.35, 0, h * 0.35, 0)
  shade.addColorStop(0, 'rgba(255,255,255,0.22)')
  shade.addColorStop(0.5, 'rgba(0,0,0,0)')
  shade.addColorStop(1, 'rgba(60,20,0,0.34)')
  g.fillStyle = shade
  g.fill()
  g.setTransform(m)
  g.restore()
  g.strokeStyle = LINE
  g.lineWidth = h * 0.022
  g.stroke()
}

const oval = (g: G, x: number, y: number, rx: number, ry: number, turn = 0) => {
  g.moveTo(x + Math.cos(turn) * rx, y + Math.sin(turn) * rx)
  g.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2)
}

const dot = (g: G, x: number, y: number, r: number, colour: string) => {
  g.fillStyle = colour
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
}

const glint = (g: G, x: number, y: number, w: number, h: number) => {
  g.fillStyle = 'rgba(255,255,255,0.55)'
  g.beginPath()
  g.roundRect(x, y, w, h, w / 2)
  g.fill()
}

/** A thing drawn standing on (0, 0), `h` tall. */
type Painter = (g: G, rng: Rng, h: number) => void
interface Thing {
  /** width over height */
  wide: number
  paint: Painter
}

const sack: Thing = {
  wide: 0.82,
  paint(g, rng, h) {
    const grain = rng.pick([['#f7f2e2', '#cfc6a8'], ['#e27b2c', '#a84f12'], ['#e8c24a', '#a8821c'], ['#b9261a', '#6e100a']])
    shape(g, h, '#c79a58', () => {
      g.moveTo(-h * 0.3, -h * 0.72)
      g.bezierCurveTo(-h * 0.46, -h * 0.45, -h * 0.45, 0, -h * 0.3, 0)
      g.lineTo(h * 0.3, 0)
      g.bezierCurveTo(h * 0.45, 0, h * 0.46, -h * 0.45, h * 0.3, -h * 0.72)
      g.closePath()
    })
    // the heap standing out of its rolled mouth
    shape(g, h, grain[0], () => {
      g.moveTo(-h * 0.3, -h * 0.74)
      g.quadraticCurveTo(0, -h * 1.16, h * 0.3, -h * 0.74)
      g.closePath()
    })
    for (let i = 0; i < 16; i++) {
      const x = rng.jitter(h * 0.2)
      dot(g, x, -h * 0.76 - rng.range(0, h * 0.14) * (1 - Math.abs(x) / (h * 0.22)), h * 0.018, grain[1])
    }
    shape(g, h, '#dcb273', () => g.roundRect(-h * 0.34, -h * 0.78, h * 0.68, h * 0.1, h * 0.05), false)
    shape(g, h, rng.pick(['#b3261e', '#1f6b3a', '#1d4e8f']), () => g.roundRect(-h * 0.26, -h * 0.48, h * 0.52, h * 0.24, h * 0.03), false)
    dot(g, 0, -h * 0.36, h * 0.075, CREAM)
    dot(g, 0, -h * 0.36, h * 0.035, '#e8b522')
  },
}

const bottle = (liquid: string, label: string, cap: string): Thing => ({
  wide: 0.36,
  paint(g, _rng, h) {
    shape(g, h, liquid, () => {
      g.moveTo(-h * 0.17, -h * 0.03)
      g.lineTo(-h * 0.17, -h * 0.62)
      g.quadraticCurveTo(-h * 0.17, -h * 0.74, -h * 0.065, -h * 0.82)
      g.lineTo(-h * 0.065, -h * 0.93)
      g.lineTo(h * 0.065, -h * 0.93)
      g.lineTo(h * 0.065, -h * 0.82)
      g.quadraticCurveTo(h * 0.17, -h * 0.74, h * 0.17, -h * 0.62)
      g.lineTo(h * 0.17, -h * 0.03)
      g.quadraticCurveTo(0, h * 0.02, -h * 0.17, -h * 0.03)
    })
    shape(g, h, cap, () => g.roundRect(-h * 0.085, -h, h * 0.17, h * 0.08, h * 0.015), false)
    shape(g, h, label, () => g.rect(-h * 0.17, -h * 0.48, h * 0.34, h * 0.26), false)
    dot(g, 0, -h * 0.35, h * 0.075, CREAM)
    dot(g, 0, -h * 0.35, h * 0.042, cap)
    glint(g, -h * 0.13, -h * 0.66, h * 0.045, h * 0.56)
  },
})

const jar: Thing = {
  wide: 0.62,
  paint(g, rng, h) {
    const what = rng.pick([['#d9861f', '#f2b04a'], ['#8a4a1c', '#c98a40'], ['#c8321f', '#f0803a'], ['#7f9a2c', '#c5d060']])
    shape(g, h, '#dbe8e4', () => g.roundRect(-h * 0.3, -h * 0.84, h * 0.6, h * 0.84, h * 0.13))
    g.fillStyle = what[0]
    g.beginPath()
    g.roundRect(-h * 0.26, -h * 0.66, h * 0.52, h * 0.62, h * 0.1)
    g.fill()
    for (let i = 0; i < 34; i++) dot(g, rng.jitter(h * 0.21), -h * 0.08 - rng.range(0, h * 0.54), h * 0.035, what[1])
    shape(g, h, rng.pick(['#b3261e', '#1f6b3a', '#d8a018']), () => g.roundRect(-h * 0.24, -h, h * 0.48, h * 0.17, h * 0.04), false)
    glint(g, -h * 0.23, -h * 0.72, h * 0.06, h * 0.6)
  },
}

const packet: Thing = {
  wide: 0.66,
  paint(g, rng, h) {
    const [main, mark] = rng.pick([['#d0271e', '#ffd23a'], ['#f0ab12', '#b3201a'], ['#1d6fb4', '#ffe25a'], ['#238a45', '#ffd23a'], ['#e8641c', '#fff0c0']])
    g.save()
    g.rotate(rng.jitter(0.09))
    shape(g, h, main, () => {
      // crimped ends
      g.moveTo(-h * 0.3, -h * 0.94)
      for (let i = 1; i <= 8; i++) g.lineTo(-h * 0.3 + h * 0.075 * i, -h * (i % 2 ? 0.99 : 0.94))
      g.quadraticCurveTo(h * 0.36, -h * 0.5, h * 0.3, -h * 0.06)
      for (let i = 1; i <= 8; i++) g.lineTo(h * 0.3 - h * 0.075 * i, -h * (i % 2 ? 0.01 : 0.06))
      g.quadraticCurveTo(-h * 0.36, -h * 0.5, -h * 0.3, -h * 0.94)
    })
    g.fillStyle = mark
    g.beginPath()
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2
      const r = h * (i % 2 ? 0.17 : 0.23)
      g.lineTo(Math.cos(a) * r, -h * 0.6 + Math.sin(a) * r)
    }
    g.fill()
    dot(g, 0, -h * 0.6, h * 0.085, main)
    for (const [x, y] of [[-0.11, 0.24], [0.06, 0.18], [0.14, 0.3], [-0.01, 0.31]]) shape(g, h, '#f4c35a', () => oval(g, h * x, -h * y, h * 0.09, h * 0.055, x * 4), false)
    g.restore()
  },
}

const tin: Thing = {
  wide: 0.6,
  paint(g, rng, h) {
    const main = rng.pick(['#1f6b46', '#b3261e', '#2a5ea8', '#d89a14'])
    shape(g, h, main, () => {
      g.moveTo(-h * 0.29, -h * 0.82)
      g.lineTo(-h * 0.29, -h * 0.07)
      g.quadraticCurveTo(0, h * 0.04, h * 0.29, -h * 0.07)
      g.lineTo(h * 0.29, -h * 0.82)
      g.closePath()
    })
    shape(g, h, '#c9ccc9', () => oval(g, 0, -h * 0.82, h * 0.29, h * 0.08), false)
    shape(g, h, CREAM, () => oval(g, 0, -h * 0.42, h * 0.21, h * 0.22), false)
    shape(g, h, '#e8a814', () => oval(g, 0, -h * 0.42, h * 0.09, h * 0.14), false)
  },
}

const bananas: Thing = {
  wide: 1,
  paint(g, _rng, h) {
    for (let i = 3; i >= 0; i--) {
      const lift = i * h * 0.13
      shape(g, h, i % 2 ? '#eab81c' : '#f6cc2c', () => {
        g.moveTo(-h * 0.4, -h * 0.5 - lift)
        g.quadraticCurveTo(-h * 0.12, h * 0.04 - lift, h * 0.44, -h * 0.3 - lift)
        g.quadraticCurveTo(-h * 0.04, -h * 0.26 - lift, -h * 0.3, -h * 0.58 - lift)
        g.closePath()
      }, i === 3 || i === 0)
    }
    shape(g, h, '#6e7a24', () => g.roundRect(-h * 0.44, -h * 0.98, h * 0.14, h * 0.18, h * 0.03), false)
  },
}

const mangoes: Thing = {
  wide: 1.05,
  paint(g, _rng, h) {
    for (const [x, y, turn, colour] of [[-0.2, 0.34, -0.5, '#e89a1c'], [0.24, 0.32, 0.45, '#cbb023'], [0.02, 0.56, -0.15, '#f4ae20']] as const) {
      shape(g, h, colour, () => oval(g, h * x, -h * y, h * 0.3, h * 0.24, turn))
      dot(g, h * (x - 0.09), -h * (y + 0.07), h * 0.055, 'rgba(255,245,200,0.6)')
    }
    shape(g, h, '#2f7a2c', () => {
      g.moveTo(h * 0.04, -h * 0.78)
      g.quadraticCurveTo(h * 0.2, -h * 1.08, h * 0.44, -h * 0.92)
      g.quadraticCurveTo(h * 0.24, -h * 0.74, h * 0.04, -h * 0.78)
    }, false)
  },
}

const vegetables: Thing = {
  wide: 1,
  paint(g, rng, h) {
    for (const x of [-0.24, 0.22]) {
      shape(g, h, x < 0 ? '#b4466a' : '#c2607a', () => {
        g.moveTo(h * x, -h * 0.72)
        g.bezierCurveTo(h * (x + 0.08), -h * 0.55, h * (x + 0.29), -h * 0.45, h * (x + 0.22), -h * 0.18)
        g.bezierCurveTo(h * (x + 0.14), h * 0.02, h * (x - 0.14), h * 0.02, h * (x - 0.22), -h * 0.18)
        g.bezierCurveTo(h * (x - 0.29), -h * 0.45, h * (x - 0.08), -h * 0.55, h * x, -h * 0.72)
      })
      glint(g, h * (x - 0.13), -h * 0.42, h * 0.045, h * 0.22)
    }
    for (let i = 0; i < 4; i++) {
      const x = -h * 0.36 + i * h * 0.22 + rng.jitter(h * 0.04)
      shape(g, h, i % 2 ? '#2f8a2c' : '#c8261a', () => {
        g.moveTo(x, -h * 0.22)
        g.quadraticCurveTo(x + h * 0.3, -h * 0.16, x + h * 0.26, h * 0.01)
        g.quadraticCurveTo(x + h * 0.12, -h * 0.08, x, -h * 0.09)
        g.closePath()
      })
    }
  },
}

const BACK: Thing[] = [sack, bottle('#e7ad1c', '#c4261d', '#c4261d'), jar, packet, bottle('#4a1c10', '#c8202a', '#c8202a'), tin, bottle('#d98a14', '#1f7a35', '#1f7a35')]
const FRONT: Thing[] = [mangoes, bananas, vegetables, jar, tin]

function take(rng: Rng, list: Thing[], n: number): Thing[] {
  const left = [...list]
  return Array.from({ length: n }, () => left.splice(rng.int(0, left.length - 1), 1)[0])
}

function put(g: G, rng: Rng, thing: Thing, x: number, bottom: number, h: number) {
  g.save()
  g.translate(x, bottom)
  thing.paint(g, rng, h)
  g.restore()
}

/** A still life of goods, the tall things behind and the small in front, within `maxW` by `h` and centred on `x`. */
export function goods(g: G, rng: Rng, x: number, bottom: number, maxW: number, h: number) {
  const n = maxW > h * 1.7 ? 3 : maxW > h * 1.05 ? 2 : 1
  const back = take(rng, BACK, n)
  const total = back.reduce((s, t) => s + t.wide, 0) * 0.92 + 0.12
  const size = Math.min(h, maxW / total)
  let at = x - ((total - 0.12) * size) / 2
  const spots: number[] = []
  for (const t of back) {
    const w = t.wide * 0.92 * size
    put(g, rng, t, at + w / 2, bottom - size * 0.07, size * 0.93)
    at += w
    spots.push(at)
  }
  const front = take(rng, FRONT, n > 1 ? n - 1 : 1)
  front.forEach((t, i) => put(g, rng, t, n > 1 ? spots[i] : x + size * 0.14, bottom, size * 0.46))
}

/** Small goods standing in a line from `x0` to `x1`. */
export function frieze(g: G, rng: Rng, x0: number, x1: number, bottom: number, h: number) {
  const all = [...BACK, mangoes, bananas, vegetables]
  const n = Math.max(3, Math.round((x1 - x0) / (h * 0.88)))
  const pitch = (x1 - x0) / n
  let last = -1
  for (let i = 0; i < n; i++) {
    let k = rng.int(0, all.length - 1)
    if (k === last) k = (k + 1) % all.length
    last = k
    put(g, rng, all[k], x0 + pitch * (i + 0.5), bottom, Math.min(h, (pitch / all[k].wide) * 0.98))
  }
}

export type Border = 'scallop' | 'stripes' | 'checks' | 'zigzag' | 'dots'
export const BORDERS: Border[] = ['scallop', 'stripes', 'checks', 'zigzag', 'dots']

/** A painted band from `y` down `h`, across `x0` to `x1`. `down` turns scallops and teeth to hang or stand. */
export function border(g: G, kind: Border, x0: number, x1: number, y: number, h: number, one: string, two: string, down = true) {
  g.save()
  g.beginPath()
  g.rect(x0, y, x1 - x0, h)
  g.clip()
  const root = down ? y : y + h
  const dir = down ? 1 : -1
  if (kind === 'scallop') {
    const r = h * 0.62
    for (let i = 0, x = x0 + r; x < x1 + r; x += r * 2, i++) {
      g.fillStyle = i % 2 ? two : one
      g.fillRect(x - r, down ? y : y + h * 0.6, r * 2, h * 0.4)
      g.beginPath()
      g.arc(x, root + dir * h * 0.38, r, 0, Math.PI * 2)
      g.fill()
    }
  } else if (kind === 'stripes') {
    g.fillStyle = one
    g.fillRect(x0, y, x1 - x0, h)
    g.fillStyle = two
    for (let x = x0 - h; x < x1; x += h * 1.5) {
      g.beginPath()
      g.moveTo(x, y + h)
      g.lineTo(x + h, y)
      g.lineTo(x + h * 1.7, y)
      g.lineTo(x + h * 0.7, y + h)
      g.fill()
    }
  } else if (kind === 'checks') {
    const c = h / 2
    for (let row = 0; row < 2; row++)
      for (let i = 0, x = x0; x < x1; x += c, i++) {
        g.fillStyle = (i + row) % 2 ? one : two
        g.fillRect(x, y + row * c, c + 0.1, c + 0.1)
      }
  } else if (kind === 'zigzag') {
    g.fillStyle = one
    g.beginPath()
    g.moveTo(x0, root)
    for (let x = x0; x < x1 + h; x += h * 1.2) {
      g.lineTo(x + h * 0.6, root + dir * h)
      g.lineTo(x + h * 1.2, root + dir * h * 0.3)
    }
    g.lineTo(x1 + h, root)
    g.fill()
    for (let x = x0 + h * 0.6; x < x1; x += h * 1.2) dot(g, x, root + dir * h * 0.34, h * 0.14, two)
  } else {
    g.fillStyle = one
    g.fillRect(x0, y, x1 - x0, h)
    for (let i = 0, x = x0 + h * 0.6; x < x1; x += h * 0.9, i++) dot(g, x, y + h / 2, h * (i % 2 ? 0.15 : 0.28), two)
  }
  g.restore()
}

/** Painted rays fanning from (x, y), faint behind lettering. */
export function rays(g: G, x: number, y: number, reach: number, colour: string) {
  g.fillStyle = colour
  for (let i = 0; i < 28; i += 2) {
    const [a, c] = [(i / 28) * Math.PI * 2, ((i + 1) / 28) * Math.PI * 2]
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + Math.cos(a) * reach, y + Math.sin(a) * reach)
    g.lineTo(x + Math.cos(c) * reach, y + Math.sin(c) * reach)
    g.fill()
  }
}

const steam = (g: G, x: number, y: number, h: number, colour: string) => {
  g.strokeStyle = colour
  g.lineWidth = h * 0.035
  g.lineCap = 'round'
  for (const dx of [-0.13, 0.03, 0.19]) {
    g.beginPath()
    g.moveTo(x + h * dx, y)
    g.bezierCurveTo(x + h * (dx - 0.1), y - h * 0.09, x + h * (dx + 0.1), y - h * 0.15, x + h * dx, y - h * 0.25)
    g.stroke()
  }
}

/** A plate of rice with a fish in gravy and a green chilli. `h` is about its height. */
export function ricePlate(g: G, x: number, bottom: number, h: number) {
  g.save()
  g.translate(x, bottom)
  shape(g, h, '#e9e6de', () => oval(g, 0, -h * 0.26, h * 0.62, h * 0.25))
  shape(g, h, '#fbf8ee', () => {
    g.moveTo(-h * 0.45, -h * 0.26)
    g.bezierCurveTo(-h * 0.36, -h * 0.78, h * 0.02, -h * 0.72, h * 0.12, -h * 0.26)
    g.quadraticCurveTo(-h * 0.16, -h * 0.14, -h * 0.45, -h * 0.26)
  }, false)
  for (let i = 0; i < 22; i++) dot(g, -h * 0.34 + ((i * 0.618) % 1) * h * 0.38, -h * 0.28 - ((i * 0.377) % 1) * h * 0.26, h * 0.016, '#cfc7ae')
  shape(g, h, '#c8601a', () => {
    g.moveTo(-h * 0.02, -h * 0.26)
    g.quadraticCurveTo(h * 0.24, -h * 0.52, h * 0.44, -h * 0.3)
    g.lineTo(h * 0.56, -h * 0.42)
    g.lineTo(h * 0.54, -h * 0.16)
    g.lineTo(h * 0.44, -h * 0.26)
    g.quadraticCurveTo(h * 0.2, -h * 0.08, -h * 0.02, -h * 0.26)
  }, false)
  dot(g, h * 0.07, -h * 0.29, h * 0.022, LINE)
  shape(g, h, '#2f8a2c', () => oval(g, -h * 0.06, -h * 0.14, h * 0.15, h * 0.035, -0.3), false)
  steam(g, -h * 0.16, -h * 0.68, h, CREAM)
  g.restore()
}

/** A steaming glass of tea on its saucer. */
export function teaGlass(g: G, x: number, bottom: number, h: number) {
  g.save()
  g.translate(x, bottom)
  shape(g, h, '#e9e6de', () => oval(g, 0, -h * 0.09, h * 0.36, h * 0.1))
  shape(g, h, '#b4631c', () => {
    g.moveTo(-h * 0.21, -h * 0.66)
    g.lineTo(-h * 0.15, -h * 0.11)
    g.quadraticCurveTo(0, -h * 0.05, h * 0.15, -h * 0.11)
    g.lineTo(h * 0.21, -h * 0.66)
    g.closePath()
  })
  shape(g, h, '#e2b06a', () => oval(g, 0, -h * 0.66, h * 0.21, h * 0.055), false)
  glint(g, -h * 0.13, -h * 0.56, h * 0.045, h * 0.38)
  steam(g, -h * 0.02, -h * 0.75, h, CREAM)
  g.restore()
}

/** Two singaras and a whorl of jilapi on a plate. */
export function snackPlate(g: G, x: number, bottom: number, h: number) {
  g.save()
  g.translate(x, bottom)
  shape(g, h, '#e9e6de', () => oval(g, 0, -h * 0.2, h * 0.6, h * 0.2))
  for (const [dx, up, size] of [[-0.24, 0.22, 0.56], [0.03, 0.16, 0.46]]) {
    shape(g, h, '#d4922e', () => {
      g.moveTo(h * dx, -h * (up + size))
      g.quadraticCurveTo(h * (dx + 0.22), -h * (up + size * 0.4), h * (dx + 0.25), -h * up)
      g.quadraticCurveTo(h * dx, -h * (up - 0.1), h * (dx - 0.25), -h * up)
      g.quadraticCurveTo(h * (dx - 0.2), -h * (up + size * 0.4), h * dx, -h * (up + size))
    })
    for (const k of [-0.08, 0.06]) dot(g, h * (dx + k), -h * (up + 0.12), h * 0.02, '#8a5214')
  }
  g.lineCap = 'round'
  const whorl = () => {
    g.beginPath()
    for (let i = 0; i <= 60; i++) {
      const a = (i / 60) * Math.PI * 5.4
      const r = h * (0.02 + (i / 60) * 0.18)
      g.lineTo(h * 0.34 + Math.cos(a) * r, -h * 0.29 + Math.sin(a) * r * 0.78)
    }
    g.stroke()
  }
  g.strokeStyle = CREAM
  g.lineWidth = h * 0.11
  whorl()
  g.strokeStyle = '#e8731a'
  g.lineWidth = h * 0.06
  whorl()
  g.restore()
}

/** A great biryani pot wrapped in its red cloth, lid tipped, steam rising. */
export function dekchiPot(g: G, x: number, bottom: number, h: number) {
  g.save()
  g.translate(x, bottom)
  shape(g, h, '#c9ccca', () => oval(g, 0, -h * 0.6, h * 0.42, h * 0.1))
  shape(g, h, '#e8a52c', () => {
    g.moveTo(-h * 0.36, -h * 0.6)
    g.quadraticCurveTo(0, -h * 0.9, h * 0.36, -h * 0.6)
    g.closePath()
  }, false)
  shape(g, h, '#b5141a', () => {
    g.moveTo(-h * 0.42, -h * 0.6)
    g.quadraticCurveTo(0, -h * 0.45, h * 0.42, -h * 0.6)
    g.bezierCurveTo(h * 0.55, -h * 0.25, h * 0.42, 0, h * 0.26, 0)
    g.lineTo(-h * 0.26, 0)
    g.bezierCurveTo(-h * 0.42, 0, -h * 0.55, -h * 0.25, -h * 0.42, -h * 0.6)
  })
  g.strokeStyle = 'rgba(60,0,0,0.5)'
  g.lineWidth = h * 0.025
  for (const k of [-0.26, -0.09, 0.09, 0.26]) {
    g.beginPath()
    g.moveTo(h * k, -h * 0.5)
    g.quadraticCurveTo(h * k * 1.25, -h * 0.28, h * k * 0.85, -h * 0.05)
    g.stroke()
  }
  steam(g, -h * 0.02, -h * 0.8, h, CREAM)
  g.restore()
}
