// Boards of the later trades, one painter a layout: centimetres of the board, the ground already filled with `bg`.
// All are crowded printed boards: the name huge, pictures of the trade, small print, an address and number strip.
// `SignPlan.painted` brushes the same onto the wall: no ground (`bare`) or a washed patch with ragged edges.
import type { Rng } from '../buildinggen/rng.ts'
import type { SignPlan } from './layout.ts'

export type SignPainter = (g: CanvasRenderingContext2D, s: SignPlan, W: number, H: number, rng: Rng) => void

type G = CanvasRenderingContext2D
/** A picture centred on (x, y), `r` about half its height, `ink` its main colour. */
type Icon = (g: G, x: number, y: number, r: number, ink: string) => void

const BN = '"Noto Sans Bengali"'
const EN = '"Inter Variable", "Noto Sans Bengali", sans-serif'
const PHONE = 'মোবাইল: ০১০০০-০০০০০০, ০১০০০-১১১১১১'

function text(g: G, value: string, x: number, y: number, size: number, room: number, colour: string, weight = 700, family = BN, edge?: string) {
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `${weight} ${size}px ${family}`
  const w = g.measureText(value).width
  if (w > room) g.font = `${weight} ${(size * room) / w}px ${family}`
  if (edge) {
    g.strokeStyle = edge
    g.lineWidth = size * 0.14
    g.lineJoin = 'round'
    g.strokeText(value, x, y)
  }
  g.fillStyle = colour
  g.fillText(value, x, y)
}

function box(g: G, x: number, y: number, w: number, h: number, colour: string, round = 0) {
  g.fillStyle = colour
  g.beginPath()
  g.roundRect(x, y, w, h, round)
  g.fill()
}

function dot(g: G, x: number, y: number, r: number, colour: string) {
  g.fillStyle = colour
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
}

function line(g: G, colour: string, width: number, ...points: number[]) {
  g.strokeStyle = colour
  g.lineWidth = width
  g.lineCap = g.lineJoin = 'round'
  g.beginPath()
  for (let i = 0; i < points.length; i += 2) g.lineTo(points[i], points[i + 1])
  g.stroke()
}

function poly(g: G, colour: string, ...points: number[]) {
  g.fillStyle = colour
  g.beginPath()
  for (let i = 0; i < points.length; i += 2) g.lineTo(points[i], points[i + 1])
  g.fill()
}

function burst(g: G, x: number, y: number, r: number, colour: string, points = 14) {
  g.fillStyle = colour
  g.beginPath()
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2
    const k = i % 2 ? r * 0.78 : r
    g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k)
  }
  g.fill()
}

// ---- mobiles and electronics

const phone: Icon = (g, x, y, r, ink) => {
  box(g, x - r * 0.5, y - r, r, r * 2, '#17181c', r * 0.16)
  const sky = g.createLinearGradient(x, y - r, x, y + r)
  sky.addColorStop(0, ink)
  sky.addColorStop(1, '#3fd0e8')
  g.fillStyle = sky
  g.beginPath()
  g.roundRect(x - r * 0.42, y - r * 0.84, r * 0.84, r * 1.66, r * 0.08)
  g.fill()
  dot(g, x, y - r * 0.92, r * 0.035, '#8a8f96')
  for (let i = 0; i < 9; i++) box(g, x - r * 0.34 + (i % 3) * r * 0.25, y - r * 0.62 + Math.floor(i / 3) * r * 0.3, r * 0.18, r * 0.2, ['#ffd23a', '#ff6a5a', '#ffffff', '#7ce08a'][(i * 3) % 4], r * 0.04)
}

const headphones: Icon = (g, x, y, r, ink) => {
  g.strokeStyle = ink
  g.lineWidth = r * 0.18
  g.beginPath()
  g.arc(x, y, r * 0.72, Math.PI, Math.PI * 2)
  g.stroke()
  for (const s of [-1, 1]) {
    box(g, x + s * r * 0.72 - r * 0.22, y - r * 0.12, r * 0.44, r * 0.82, ink, r * 0.2)
    box(g, x + s * r * 0.55 - r * 0.07, y - r * 0.04, r * 0.14, r * 0.66, '#33353a', r * 0.07)
  }
}

const television: Icon = (g, x, y, r, ink) => {
  box(g, x - r * 1.15, y - r * 0.75, r * 2.3, r * 1.4, '#14151a', r * 0.08)
  const view = g.createLinearGradient(x - r, y, x + r, y)
  view.addColorStop(0, '#1f6fd0')
  view.addColorStop(1, ink)
  box(g, x - r * 1.06, y - r * 0.66, r * 2.12, r * 1.22, '#1f6fd0')
  g.fillStyle = view
  g.fillRect(x - r * 1.06, y - r * 0.66, r * 2.12, r * 1.22)
  poly(g, '#2f9a4a', x - r * 1.06, y + r * 0.56, x - r * 0.35, y - r * 0.18, x + r * 0.45, y + r * 0.56)
  dot(g, x + r * 0.5, y - r * 0.28, r * 0.2, '#ffd23a')
  box(g, x - r * 0.4, y + r * 0.75, r * 0.8, r * 0.12, '#14151a')
  box(g, x - r * 0.08, y + r * 0.63, r * 0.16, r * 0.14, '#14151a')
}

const fanIcon: Icon = (g, x, y, r, ink) => {
  g.strokeStyle = ink
  g.lineWidth = r * 0.09
  g.beginPath()
  g.arc(x, y - r * 0.28, r * 0.72, 0, Math.PI * 2)
  g.stroke()
  for (let i = 0; i < 3; i++) {
    g.save()
    g.translate(x, y - r * 0.28)
    g.rotate((i / 3) * Math.PI * 2 + 0.4)
    g.beginPath()
    g.ellipse(r * 0.3, 0, r * 0.34, r * 0.17, 0.4, 0, Math.PI * 2)
    g.fillStyle = ink
    g.fill()
    g.restore()
  }
  dot(g, x, y - r * 0.28, r * 0.15, '#c0261d')
  box(g, x - r * 0.07, y + r * 0.4, r * 0.14, r * 0.5, ink)
  box(g, x - r * 0.45, y + r * 0.86, r * 0.9, r * 0.14, ink, r * 0.05)
}

const charger: Icon = (g, x, y, r, ink) => {
  box(g, x - r * 0.45, y - r * 0.75, r * 0.9, r * 0.9, '#f4f4f0', r * 0.14)
  g.strokeStyle = ink
  g.lineWidth = r * 0.07
  g.strokeRect(x - r * 0.45, y - r * 0.75, r * 0.9, r * 0.9)
  for (const s of [-1, 1]) box(g, x + s * r * 0.18 - r * 0.05, y - r * 0.98, r * 0.1, r * 0.26, '#9a9ea4')
  g.beginPath()
  g.moveTo(x, y + r * 0.15)
  g.bezierCurveTo(x, y + r, x + r * 0.9, y + r * 0.1, x + r * 0.7, y + r * 0.9)
  g.strokeStyle = ink
  g.lineWidth = r * 0.11
  g.stroke()
}

// ---- hardware

const hammer: Icon = (g, x, y, r, ink) => {
  g.save()
  g.translate(x, y)
  g.rotate(-0.6)
  box(g, -r * 0.11, -r * 0.55, r * 0.22, r * 1.55, '#b5702c', r * 0.1)
  box(g, -r * 0.58, -r * 0.9, r * 1.0, r * 0.4, ink, r * 0.06)
  poly(g, ink, r * 0.4, -r * 0.9, r * 0.75, -r * 0.6, r * 0.62, -r * 0.55, r * 0.4, -r * 0.58)
  g.restore()
}

const spanner: Icon = (g, x, y, r, ink) => {
  g.save()
  g.translate(x, y)
  g.rotate(0.65)
  line(g, ink, r * 0.26, 0, -r * 0.6, 0, r * 0.6)
  for (const s of [-1, 1]) {
    g.strokeStyle = ink
    g.lineWidth = r * 0.2
    g.beginPath()
    g.arc(0, s * r * 0.72, r * 0.24, -s * Math.PI / 2 + 0.6, -s * Math.PI / 2 - 0.6 + Math.PI * 2)
    g.stroke()
  }
  g.restore()
}

const saw: Icon = (g, x, y, r, ink) => {
  g.save()
  g.translate(x, y)
  g.rotate(-0.35)
  const teeth = [-r * 0.5, -r * 0.2, r * 1.15, 0, r * 1.15, r * 0.14]
  for (let i = 0; i < 12; i++) teeth.push(r * (1.15 - i * 0.14), r * 0.16 + i * r * 0.016, r * (1.08 - i * 0.14), r * 0.32 + i * r * 0.016)
  poly(g, '#c9ced4', ...teeth, -r * 0.5, r * 0.36)
  box(g, -r * 1.1, -r * 0.3, r * 0.65, r * 0.75, ink, r * 0.22)
  box(g, -r * 0.95, -r * 0.12, r * 0.3, r * 0.36, '#2a1a10', r * 0.14)
  g.restore()
}

const bulb: Icon = (g, x, y, r, ink) => {
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (0.78 + i * 0.24)
    line(g, ink, r * 0.09, x + Math.cos(a) * r * 0.72, y - r * 0.25 + Math.sin(a) * r * 0.72, x + Math.cos(a) * r, y - r * 0.25 + Math.sin(a) * r)
  }
  dot(g, x, y - r * 0.25, r * 0.55, '#ffe23a')
  poly(g, '#ffe23a', x - r * 0.42, y, x + r * 0.42, y, x + r * 0.22, y + r * 0.45, x - r * 0.22, y + r * 0.45)
  line(g, '#c9761a', r * 0.06, x - r * 0.18, y + r * 0.05, x - r * 0.08, y - r * 0.28, x + r * 0.08, y - r * 0.12, x + r * 0.18, y - r * 0.32)
  for (let i = 0; i < 3; i++) box(g, x - r * 0.23, y + r * (0.47 + i * 0.15), r * 0.46, r * 0.11, '#8a8f96', r * 0.05)
}

const paintTin: Icon = (g, x, y, r, ink) => {
  g.strokeStyle = '#8a8f96'
  g.lineWidth = r * 0.08
  g.beginPath()
  g.arc(x, y - r * 0.5, r * 0.62, Math.PI, Math.PI * 2)
  g.stroke()
  box(g, x - r * 0.68, y - r * 0.55, r * 1.36, r * 1.45, '#c9ced4', r * 0.12)
  box(g, x - r * 0.68, y - r * 0.18, r * 1.36, r * 0.82, ink)
  dot(g, x, y + r * 0.22, r * 0.27, '#ffd23a')
  box(g, x - r * 0.76, y - r * 0.66, r * 1.52, r * 0.2, '#e4e8ec', r * 0.08)
  poly(g, ink, x - r * 0.5, y - r * 0.55, x + r * 0.3, y - r * 0.55, x + r * 0.2, y - r * 0.25, x + r * 0.06, y - r * 0.46, x - r * 0.1, y - r * 0.08, x - r * 0.26, y - r * 0.44)
}

const tap: Icon = (g, x, y, r, ink) => {
  line(g, ink, r * 0.34, x - r * 0.8, y - r * 0.15, x + r * 0.2, y - r * 0.15, x + r * 0.55, y + r * 0.05, x + r * 0.55, y + r * 0.32)
  box(g, x - r * 0.98, y - r * 0.48, r * 0.22, r * 0.66, ink, r * 0.05)
  box(g, x - r * 0.28, y - r * 0.72, r * 0.18, r * 0.45, ink)
  box(g, x - r * 0.6, y - r * 0.86, r * 0.82, r * 0.2, '#c0261d', r * 0.1)
  g.fillStyle = '#2f9ae0'
  g.beginPath()
  g.moveTo(x + r * 0.55, y + r * 0.5)
  g.bezierCurveTo(x + r * 0.85, y + r * 0.85, x + r * 0.72, y + r, x + r * 0.55, y + r)
  g.bezierCurveTo(x + r * 0.38, y + r, x + r * 0.25, y + r * 0.85, x + r * 0.55, y + r * 0.5)
  g.fill()
}

const pipeCoil: Icon = (g, x, y, r, ink) => {
  g.strokeStyle = ink
  g.lineWidth = r * 0.11
  for (let i = 0; i < 4; i++) {
    g.beginPath()
    g.ellipse(x + i * r * 0.05, y + i * r * 0.04, r * (0.92 - i * 0.14), r * (0.8 - i * 0.13), 0.2, 0, Math.PI * 2)
    g.stroke()
  }
  line(g, ink, r * 0.11, x + r * 0.7, y + r * 0.5, x + r * 1.05, y + r * 0.85)
}

// ---- clothes, tailors, opticians

const specs: Icon = (g, x, y, r, ink) => {
  for (const s of [-1, 1]) {
    g.beginPath()
    g.roundRect(x + s * r * 0.62 - r * 0.46, y - r * 0.3, r * 0.92, r * 0.66, r * 0.28)
    g.fillStyle = 'rgba(130,200,235,0.75)'
    g.fill()
    g.strokeStyle = ink
    g.lineWidth = r * 0.12
    g.stroke()
    line(g, '#ffffff', r * 0.07, x + s * r * 0.62 - r * 0.24, y + r * 0.02, x + s * r * 0.62 - r * 0.02, y - r * 0.16)
    line(g, ink, r * 0.11, x + s * r * 1.08, y - r * 0.14, x + s * r * 1.3, y - r * 0.44)
  }
  line(g, ink, r * 0.11, x - r * 0.17, y - r * 0.08, x, y - r * 0.22, x + r * 0.17, y - r * 0.08)
}

const eye: Icon = (g, x, y, r, ink) => {
  g.beginPath()
  g.moveTo(x - r, y)
  g.quadraticCurveTo(x, y - r * 0.85, x + r, y)
  g.quadraticCurveTo(x, y + r * 0.85, x - r, y)
  g.fillStyle = '#fffdf4'
  g.fill()
  g.strokeStyle = ink
  g.lineWidth = r * 0.11
  g.stroke()
  dot(g, x, y, r * 0.38, '#1f6fb0')
  dot(g, x, y, r * 0.18, '#141518')
  dot(g, x + r * 0.13, y - r * 0.13, r * 0.08, '#ffffff')
}

const scissors: Icon = (g, x, y, r, ink) => {
  for (const s of [-1, 1]) {
    g.save()
    g.translate(x, y)
    g.rotate(s * 0.42)
    poly(g, '#c9ced4', -r * 0.11, 0, r * 0.11, 0, 0, -r)
    line(g, ink, r * 0.13, 0, 0, s * r * 0.08, r * 0.45)
    g.strokeStyle = ink
    g.lineWidth = r * 0.14
    g.beginPath()
    g.ellipse(s * r * 0.14, r * 0.7, r * 0.2, r * 0.27, 0, 0, Math.PI * 2)
    g.stroke()
    g.restore()
  }
  dot(g, x, y, r * 0.09, '#2a2a2c')
}

const hanger: Icon = (g, x, y, r, ink) => {
  line(g, ink, r * 0.1, x, y - r * 0.3, x, y - r * 0.55, x + r * 0.18, y - r * 0.7, x, y - r * 0.85, x - r * 0.18, y - r * 0.72)
  line(g, ink, r * 0.13, x, y - r * 0.3, x + r, y + r * 0.35, x - r, y + r * 0.35, x, y - r * 0.3)
}

const kurta: Icon = (g, x, y, r, ink) => {
  poly(g, ink, x - r * 0.3, y - r, x + r * 0.3, y - r, x + r * 0.82, y - r * 0.6, x + r, y + r * 0.2, x + r * 0.68, y + r * 0.26, x + r * 0.45, y - r * 0.3, x + r * 0.55, y + r, x - r * 0.55, y + r, x - r * 0.45, y - r * 0.3, x - r * 0.68, y + r * 0.26, x - r, y + r * 0.2, x - r * 0.82, y - r * 0.6)
  line(g, '#ffd97a', r * 0.09, x - r * 0.24, y - r * 0.94, x, y - r * 0.68, x + r * 0.24, y - r * 0.94)
  line(g, '#ffd97a', r * 0.07, x, y - r * 0.68, x, y)
  for (let i = 0; i < 3; i++) dot(g, x, y - r * (0.52 - i * 0.2), r * 0.045, '#ffffff')
}

const dress: Icon = (g, x, y, r, ink) => {
  dot(g, x, y - r * 0.82, r * 0.17, '#c98a62')
  poly(g, ink, x - r * 0.22, y - r * 0.62, x + r * 0.22, y - r * 0.62, x + r * 0.2, y - r * 0.15, x + r * 0.68, y + r, x - r * 0.68, y + r, x - r * 0.2, y - r * 0.15)
  poly(g, '#ffd23a', x + r * 0.22, y - r * 0.62, x + r * 0.34, y - r * 0.5, x - r * 0.16, y + r, x - r * 0.42, y + r)
  line(g, '#ffd23a', r * 0.1, x - r * 0.66, y + r * 0.9, x + r * 0.66, y + r * 0.9)
}

const spool: Icon = (g, x, y, r, ink) => {
  box(g, x - r * 0.5, y - r * 0.62, r, r * 1.24, ink)
  for (let i = 0; i < 6; i++) line(g, 'rgba(255,255,255,0.45)', r * 0.04, x - r * 0.5, y - r * 0.5 + i * r * 0.2, x + r * 0.5, y - r * 0.44 + i * r * 0.2)
  for (const s of [-1, 1]) box(g, x - r * 0.68, y + s * r * 0.7 - r * 0.1, r * 1.36, r * 0.2, '#b5702c', r * 0.06)
  line(g, '#c9ced4', r * 0.09, x + r * 0.3, y + r, x + r, y - r * 0.7)
}

interface Trade {
  /** the big pictures at a board's ends */
  heroes: Icon[]
  small: Icon[]
  services: (s: SignPlan) => string[]
}

/** [ground, name, second colour, strip] */
type Look = [string, string, string, string]

/** A washed patch with ragged edges for a painter's brush, or the frame a board hides its edge under. */
function ground(g: G, s: SignPlan, W: number, H: number, rng: Rng) {
  if (s.painted) {
    g.clearRect(0, 0, W, H)
    if (s.painted === 'bare') return
    const [x0, x1, y0, y1] = [W * 0.012, W * 0.988, H * 0.03, H * 0.97]
    const step = H * 0.16
    g.beginPath()
    for (let x = x0; x < x1; x += step) g.lineTo(x, y0 + rng.jitter(H * 0.03))
    for (let y = y0; y < y1; y += step) g.lineTo(x1 + rng.jitter(H * 0.06), y)
    for (let x = x1; x > x0; x -= step) g.lineTo(x, y1 + rng.jitter(H * 0.03))
    for (let y = y1; y > y0; y -= step) g.lineTo(x0 + rng.jitter(H * 0.06), y)
    g.clip()
    return
  }
  box(g, 0, 0, W, H, '#2c2a28')
  g.translate(H * 0.04, H * 0.05)
  g.scale((W - H * 0.08) / W, 0.9)
}

const pale = (hex: string) => parseInt(hex.slice(1, 3), 16) * 0.3 + parseInt(hex.slice(3, 5), 16) * 0.6 + parseInt(hex.slice(5, 7), 16) * 0.1 > 150

/** Five crowded designs, shared by the three trades, each with its own pictures and words. */
function board(trade: Trade, looks: Look[]): SignPainter {
  return (g, s, W, H, rng) => {
    g.save()
    ground(g, s, W, H, rng)
    const bare = s.painted === 'bare'
    const [bg, ink, second, strip] = rng.pick(looks)
    const fill = (x: number, y: number, w: number, h: number, colour: string, round = 0) => {
      if (!bare) box(g, x, y, w, h, colour, round)
    }
    /** on bare plaster everything is brushed dark */
    const on = (colour: string, plain = '#1d1a18') => (bare ? plain : colour)
    /** an edge that sets the lettering off: dark round pale letters, pale round dark ones */
    const rim = (letters: string) => (bare || !pale(letters) ? '#f6f0dc' : '#24120c')
    const [first, rest = ''] = s.bn.split('|')
    const name = `${first} ${rest}`
    const address = s.lines[0] ?? ''
    const heroes = [...trade.heroes]
    const one = heroes.splice(rng.int(0, heroes.length - 1), 1)[0]
    const two = rng.pick(heroes)
    const items = trade.small
    const start = rng.int(0, items.length - 1)
    const small = (i: number) => items[(start + i) % items.length]
    const services = trade.services(s)
    const foot = (colour: string, letters: string, x0 = 0, x1 = W) => {
      fill(x0, H * 0.81, x1 - x0, H * 0.19, colour)
      text(g, `${address}  ।  ${PHONE}`, (x0 + x1) / 2, H * 0.91, H * 0.12, (x1 - x0) * 0.96, on(letters), 700)
    }
    const end = Math.min(H * 1.05, W * 0.2)
    const variant = rng.int(0, 4)
    if (variant === 0) {
      // a picture at each end, the name huge between
      fill(0, 0, W, H, bg)
      one(g, end * 0.52, H * 0.42, H * 0.29, on(second, ink))
      two(g, W - end * 0.52, H * 0.42, H * 0.29, on(second, ink))
      const room = W - end * 2
      text(g, name, W / 2, H * 0.3, H * 0.46, room, on(ink, '#8a1a14'), 900, BN, rim(ink))
      text(g, s.line, W / 2, H * 0.62, H * 0.14, room, on(second), 700)
      text(g, s.en, W / 2, H * 0.745, H * 0.1, room * 0.8, on(ink), 900, EN)
      foot(strip, '#ffffff')
    } else if (variant === 1) {
      // the name over a row of small pictures in white rounds
      fill(0, 0, W, H, bg)
      text(g, name, W / 2, H * 0.22, H * 0.4, W * 0.92, on(ink, '#14365a'), 900, BN, rim(ink))
      const n = Math.max(4, Math.floor(W / (H * 0.52)))
      for (let i = 0; i < n; i++) {
        const x = (W * (i + 0.5)) / n
        if (!bare) dot(g, x, H * 0.59, H * 0.19, '#fbf8ee')
        small(i)(g, x, H * 0.59, H * 0.13, '#1f3a70')
      }
      foot(strip, '#ffffff')
    } else if (variant === 2) {
      // a solid plate with one large picture, the services listed in pills
      fill(0, 0, W, H, '#f6f2e6')
      const plate = Math.min(W * 0.26, H * 1.3)
      fill(0, 0, plate, H, bg)
      one(g, plate / 2, H * 0.4, H * 0.3, on('#ffffff', ink))
      text(g, s.en, plate / 2, H * 0.86, H * 0.1, plate * 0.9, on('#ffffff'), 900, EN)
      const [cx, room] = [plate + (W - plate) / 2, W - plate - H * 0.16]
      text(g, first, cx, H * 0.26, H * 0.4, room, on(second, '#8a1a14'), 900)
      text(g, rest, cx, H * 0.54, H * 0.21, room * 0.86, on(strip, '#14365a'), 900)
      services.slice(0, 3).forEach((value, i) => {
        const [x, w] = [plate + H * 0.08 + (room / 3) * i, room / 3 - H * 0.05]
        fill(x, H * 0.66, w, H * 0.14, [bg, second, strip][i], H * 0.06)
        text(g, value, x + w / 2, H * 0.732, H * 0.1, w * 0.9, on('#ffffff'), 700)
      })
      foot('#22201e', '#ffffff', plate)
    } else if (variant === 3) {
      // slanted corner, a burst with an offer, pictures heaped at the other end
      fill(0, 0, W, H, bg)
      if (!bare) poly(g, strip, 0, 0, end * 1.5, 0, end * 0.8, H, 0, H)
      burst(g, end * 0.6, H * 0.38, H * 0.3, on('#ffe23a', '#e8a814'))
      text(g, rng.pick(['অফার!', 'নতুন!', 'ছাড়!']), end * 0.6, H * 0.38, H * 0.18, H * 0.44, '#c0161c', 900)
      for (let i = 0; i < 3; i++) small(i)(g, W - end * (0.28 + i * 0.36), H * (i % 2 ? 0.52 : 0.28), H * 0.17, on(i % 2 ? second : ink, ink))
      const [cx, room] = [W / 2 + end * 0.04, W - end * 2.45]
      text(g, first, cx, H * 0.27, H * 0.45, room, on(ink, '#8a1a14'), 900, BN, rim(ink))
      text(g, rest, cx, H * 0.57, H * 0.23, room, on(second, '#14365a'), 900, BN)
      text(g, s.line, W / 2, H * 0.745, H * 0.11, W * 0.9, on(ink), 700)
      foot('#f6f2e6', '#8a0e14')
    } else {
      // English across the top band, the Bangla large below, a picture each side
      fill(0, 0, W, H, bg)
      fill(0, 0, W, H * 0.27, strip)
      text(g, s.en, W / 2, H * 0.145, H * 0.2, W * 0.84, on('#ffffff', '#14365a'), 900, EN)
      for (const x of [H * 0.2, W - H * 0.2]) if (!bare) burst(g, x, H * 0.14, H * 0.11, '#ffe23a', 9)
      one(g, end * 0.5, H * 0.54, H * 0.23, on(ink, ink))
      two(g, W - end * 0.5, H * 0.54, H * 0.23, on(ink, ink))
      text(g, name, W / 2, H * 0.49, H * 0.35, W - end * 2.1, on(ink, '#8a1a14'), 900, BN, rim(ink))
      text(g, services.join('  ●  '), W / 2, H * 0.73, H * 0.11, W * 0.92, on(second), 700)
      foot('#22201e', '#ffffff')
    }
    g.restore()
  }
}

const electro = (s: SignPlan) => s.lines[1] === 'electro'

const mobileBoard = board(
  { heroes: [phone, headphones, phone], small: [phone, headphones, charger, phone, television], services: () => ['সিম ও রিচার্জ', 'সার্ভিসিং', 'এক্সেসরিজ'] },
  [['#f7f5ee', '#c4161c', '#1d3f86', '#1d3f86'], ['#1d4e9f', '#ffffff', '#ffd23a', '#c4161c'], ['#c81d25', '#ffffff', '#ffe27a', '#1d2a5a'], ['#f2b514', '#8a1408', '#14365a', '#14365a'], ['#141a2c', '#ffd23a', '#5fd8f0', '#b3261e']],
)
const electroBoard = board(
  { heroes: [television, fanIcon, television], small: [television, fanIcon, bulb, charger, headphones], services: () => ['সহজ কিস্তি', 'গ্যারান্টি', 'হোম ডেলিভারী'] },
  [['#f7f5ee', '#b3141c', '#14603a', '#b3141c'], ['#14603a', '#ffffff', '#ffd23a', '#b3261e'], ['#c81d25', '#ffffff', '#ffe27a', '#1d2a5a'], ['#1d4e9f', '#ffffff', '#ffe27a', '#c4161c'], ['#ee8410', '#ffffff', '#3a1606', '#14603a']],
)

export const TRADE_PAINTERS: Partial<Record<SignPlan['layout'], SignPainter>> = {
  mobile: (g, s, W, H, rng) => (electro(s) ? electroBoard : mobileBoard)(g, s, W, H, rng),
  hardware: board(
    { heroes: [hammer, paintTin, bulb, tap, saw, pipeCoil], small: [hammer, spanner, paintTin, tap, bulb, fanIcon, saw, pipeCoil], services: () => ['রং ও বার্ণিশ', 'পাইপ ফিটিংস', 'ইলেকট্রিক'] },
    [['#efe9da', '#1f3a70', '#a81f1f', '#a81f1f'], ['#1f3a70', '#ffffff', '#ffd23a', '#a81f1f'], ['#f2b514', '#1a1408', '#a81f1a', '#1f3a70'], ['#a81f1f', '#ffffff', '#ffe27a', '#1f3a70'], ['#14603a', '#fffbe8', '#ffd23a', '#7a2a10']],
  ),
  glassfront: (g, s, W, H, rng) => {
    const kind = s.lines[1]
    const trade: Trade =
      kind === 'optical' ? { heroes: [specs, eye], small: [specs, eye, specs], services: () => ['চক্ষু পরীক্ষা', 'পাওয়ার গ্লাস', 'সানগ্লাস'] }
      : kind === 'tailor' ? { heroes: [scissors, spool, kurta], small: [scissors, spool, hanger, kurta], services: () => ['স্যুট-কোট', 'শার্ট-প্যান্ট', 'সাফারী'] }
      : { heroes: [kurta, dress, hanger], small: [kurta, dress, hanger, dress], services: () => ['শাড়ী', 'পাঞ্জাবী', 'থ্রি-পিস'] }
    board(trade, [['#f4efe2', '#7a1f3a', '#1d3f56', '#7a1f3a'], ['#22252a', '#f4f1e8', '#d8b25a', '#7a1f2a'], ['#6a1f5a', '#ffffff', '#ffd97a', '#2a1440'], ['#f7f5ee', '#1d3f86', '#c4261d', '#1d3f86'], ['#0f5a5a', '#ffffff', '#ffe27a', '#8a1c24']])(g, s, W, H, rng)
  },
}
