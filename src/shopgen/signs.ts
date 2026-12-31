// Painted signboards, drawn on one canvas so Bangla is shaped by the browser. The shader adds fading, dirt, rust
// and the lightbox tubes on top. Drawing units are centimetres of the board.
import * as T from 'three'
import type { Rect, ShopMeta } from './assets'
import type { SignPlan } from './layout.ts'
import { Rng } from '../buildinggen/rng.ts'
import { BRANDS, type Brand } from './names.ts'
import { TRADE_PAINTERS } from './signs-trades.ts'
import { border, BORDERS, dekchiPot, frieze, goods, rays, ricePlate, snackPlate, teaGlass } from './signs-goods.ts'

const SIZE = 2048
const BN = '"Noto Sans Bengali"'
const EN = '"Inter Variable", "Noto Sans Bengali", sans-serif'

export async function loadSignFonts() {
  const text = 'মুদি দোকান STORE 01'
  await Promise.all([`400 40px ${BN}`, `700 100px ${BN}`, `900 100px ${BN}`, `900 100px ${EN}`, `600 40px ${EN}`].map((f) => document.fonts.load(f, text)))
}

export interface SignAtlas {
  texture: T.CanvasTexture
  /** per sign: [u0, v0 (top), u1, v1 (bottom)] */
  rects: [number, number, number, number][]
}

type G = CanvasRenderingContext2D
interface Art {
  image: CanvasImageSource | null
  meta: ShopMeta
  /** six invented brands' goods, three by two */
  brands?: CanvasImageSource | null
  dishes?: Dishes | null
}

/** The food atlas, for the dishes pictured on food shops' boards. */
export interface Dishes {
  image: CanvasImageSource
  items: Record<string, Rect>
}

function text(g: G, value: string, x: number, y: number, size: number, maxW: number, colour: string, weight = 700, family = BN, align: CanvasTextAlign = 'center') {
  g.textAlign = align
  g.textBaseline = 'middle'
  g.fillStyle = colour
  g.font = `${weight} ${size}px ${family}`
  const w = g.measureText(value).width
  if (w > maxW) g.font = `${weight} ${(size * maxW) / w}px ${family}`
  g.fillText(value, x, y)
}

function box(g: G, x: number, y: number, w: number, h: number, colour: string) {
  g.fillStyle = colour
  g.fillRect(x, y, w, h)
}

function product(g: G, art: Art, key: string, x: number, bottom: number, maxW: number, maxH: number) {
  const item: Rect | undefined = art.meta.items.find((i) => i.key === key)
  if (!item || !art.image) return
  const k = Math.min(maxW / item.w, maxH / item.h)
  g.drawImage(art.image, item.x, item.y, item.w, item.h, x - (item.w * k) / 2, bottom - item.h * k, item.w * k, item.h * k)
}

function emblem(g: G, rng: Rng, x: number, y: number, r: number, colour: string, ink: string, letter: string) {
  g.fillStyle = colour
  g.beginPath()
  const points = rng.pick([0, 0, 6, 16])
  if (!points) g.arc(x, y, r, 0, Math.PI * 2)
  else
    for (let i = 0; i < points * 2; i++) {
      const a = (i / (points * 2)) * Math.PI * 2
      const k = points > 8 && i % 2 ? 0.82 : 1
      g.lineTo(x + Math.cos(a) * r * k, y + Math.sin(a) * r * k)
    }
  g.fill()
  g.strokeStyle = ink
  g.lineWidth = r * 0.08
  g.beginPath()
  g.arc(x, y, r * 0.72, 0, Math.PI * 2)
  g.stroke()
  text(g, letter, x, y, r, r * 1.2, ink, 900)
}

/** A brand's mark: its two names on its own shape, the same on every board it pays for. */
function logo(g: G, brand: Brand, x: number, y: number, w: number, h: number) {
  g.fillStyle = brand.plate
  g.beginPath()
  if (brand.shape === 'oval') g.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2)
  else if (brand.shape === 'burst')
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2
      const r = i % 2 ? 0.93 : 1.06
      g.lineTo(x + (Math.cos(a) * r * w) / 2, y + (Math.sin(a) * r * h) / 2)
    }
  else if (brand.shape === 'slab') {
    const lean = h * 0.22
    g.moveTo(x - w / 2 + lean, y - h / 2)
    g.lineTo(x + w / 2 + lean, y - h / 2)
    g.lineTo(x + w / 2 - lean, y + h / 2)
    g.lineTo(x - w / 2 - lean, y + h / 2)
  } else {
    g.moveTo(x - w / 2, y - h * 0.42)
    g.bezierCurveTo(x - w * 0.15, y - h * 0.62, x + w * 0.15, y - h * 0.3, x + w / 2, y - h * 0.48)
    g.lineTo(x + w / 2, y + h * 0.36)
    g.bezierCurveTo(x + w * 0.15, y + h * 0.62, x - w * 0.15, y + h * 0.3, x - w / 2, y + h * 0.52)
  }
  g.fill()
  text(g, brand.en, x, y - h * 0.12, h * 0.42, w * 0.78, brand.ink, 900, EN)
  text(g, brand.bn, x, y + h * 0.24, h * 0.22, w * 0.7, brand.ink, 700)
}

function sponsorGoods(g: G, art: Art, index: number, x: number, bottom: number, size: number) {
  if (!art.brands) return
  g.drawImage(art.brands, (index % 3) * 200, Math.floor(index / 3) * 200, 200, 200, x - size / 2, bottom - size, size, size)
}

/** A board a brand paid for: its colour, mark and goods, and the shop's name in what room is left. */
function brandBoard(g: G, s: SignPlan, W: number, H: number, art: Art, rng: Rng) {
  const index = s.brands ? rng.pick(s.brands) : rng.int(0, BRANDS.length - 1)
  const brand = BRANDS[index]
  const variant = rng.int(0, 2)
  const flip = rng.chance(0.5)
  /** a span given from the brand's end of the board */
  const at = (x: number, w = 0) => (flip ? W - x - w : x)
  const end = Math.min(W * 0.2, H * 1.7)
  if (variant === 0) {
    // the brand's block at one end, the shop's own name on a pale board
    const block = Math.min(W * 0.4, H * 2.9)
    box(g, at(0, block), 0, block, H, brand.bg)
    box(g, at(block, H * 0.07), 0, H * 0.07, H, brand.stripe)
    logo(g, brand, at(block * 0.34), H * 0.5, block * 0.6, H * 0.76)
    sponsorGoods(g, art, index, at(block * 0.82), H * 0.98, Math.min(H * 0.92, block * 0.36))
    const x = at(block + (W - block) / 2 + H * 0.04)
    text(g, s.bn, x, H * 0.43, H * 0.46, (W - block) * 0.9, s.fg, 900)
    text(g, s.line, x, H * 0.8, H * 0.18, (W - block) * 0.86, s.accent, 700)
    return
  }
  box(g, 0, 0, W, H, brand.bg)
  if (variant === 1) {
    // mark at one end, goods at the other, the name between
    logo(g, brand, at(end / 2 + H * 0.08), H * 0.5, end * 0.92, H * 0.74)
    sponsorGoods(g, art, index, at(W - end / 2), H * 0.98, Math.min(H * 0.94, end))
    const room = W - end * 2 - H * 0.3
    text(g, s.bn, W / 2, H * 0.4, H * 0.48, room, '#ffffff', 900)
    box(g, W / 2 - room / 2, H * 0.67, room, H * 0.26, '#ffffff')
    text(g, s.line, W / 2, H * 0.805, H * 0.17, room * 0.92, brand.ink === '#ffffff' ? '#5a1a10' : brand.ink, 700)
    return
  }
  // goods and mark together, the shop's name on a white plate beside them
  sponsorGoods(g, art, index, at(end * 0.5 + H * 0.05), H * 0.98, Math.min(H * 0.94, end))
  logo(g, brand, at(end * 1.55), H * 0.5, end * 0.9, H * 0.72)
  const from = end * 2.1
  box(g, at(from, W - from - H * 0.1), H * 0.1, W - from - H * 0.1, H * 0.8, '#fbf8ee')
  const x = at(from + (W - from - H * 0.1) / 2)
  text(g, s.bn, x, H * 0.41, H * 0.43, (W - from) * 0.86, brand.ink === '#ffffff' ? '#b3261e' : brand.ink, 900)
  text(g, brand.slogan, x, H * 0.74, H * 0.18, (W - from) * 0.8, '#33302c', 700)
}

/** A dish in a ringed round: a plate off the menu poster, a grilled bird, or a few snacks heaped. */
function medallion(g: G, art: Art, dish: number, x: number, y: number, r: number, ring: string) {
  const d = art.dishes
  if (!d) return
  g.save()
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fillStyle = '#f6efdd'
  g.fill()
  g.clip()
  const put = (key: string, cx: number, cy: number, w: number) => {
    const rect = d.items[key]
    if (rect) g.drawImage(d.image, rect.x, rect.y, rect.w, rect.h, cx - w / 2, cy - (w * rect.h) / rect.w / 2, w, (w * rect.h) / rect.w)
  }
  const menu = d.items.wall_menu
  if (dish < 6 && menu) {
    // inside the photo's own red border
    const [cw, ch] = [menu.w / 3, menu.h / 2]
    g.drawImage(d.image, menu.x + ((dish % 3) + 0.14) * cw, menu.y + (Math.floor(dish / 3) + 0.12) * ch, cw * 0.72, ch * 0.76, x - r, y - r, r * 2, r * 2)
  } else if (dish === 6) put('chicken1', x, y, r * 1.85)
  else {
    put('bit-porota0', x, y + r * 0.2, r * 2)
    put('bit-singara0', x - r * 0.45, y + r * 0.05, r)
    put('bit-samosa1', x + r * 0.42, y, r * 1.05)
    put('bit-jilapi0', x, y + r * 0.45, r)
    put('bit-piyaju0', x + r * 0.05, y - r * 0.3, r * 0.75)
  }
  g.restore()
  for (const [k, colour, wide] of [[1, '#fffaf0', 0.1], [1.11, ring, 0.09]] as const) {
    g.beginPath()
    g.arc(x, y, r * k, 0, Math.PI * 2)
    g.strokeStyle = colour
    g.lineWidth = r * wide
    g.stroke()
  }
}

/** The name, its second part after a '|' in the second colour, edged so it stands off any board. */
function foodName(g: G, s: SignPlan, x: number, y: number, size: number, room: number, second: string, edge: string) {
  const [first, last = ''] = s.bn.split('|')
  g.font = `900 ${size}px ${BN}`
  const gap = last ? size * 0.26 : 0
  const a = g.measureText(first).width
  const c = g.measureText(last).width
  const k = Math.min(1, (room - gap) / (a + c))
  let at = x - ((a + c) * k + gap) / 2
  g.lineJoin = 'round'
  for (const [value, wide, colour] of [[first, a * k, s.fg], [last, c * k, second]] as const) {
    if (!value) continue
    g.font = `900 ${size * k}px ${BN}`
    g.textAlign = 'left'
    g.textBaseline = 'middle'
    g.strokeStyle = edge
    g.lineWidth = size * k * 0.14
    g.strokeText(value, at, y)
    g.fillStyle = colour
    g.fillText(value, at, y)
    at += wide + gap
  }
}

/** Light or dark, to set lettering's edge against it. */
const pale = (hex: string) => parseInt(hex.slice(1, 3), 16) * 0.3 + parseInt(hex.slice(3, 5), 16) * 0.6 + parseInt(hex.slice(5, 7), 16) * 0.1 > 140

/** A food shop's printed board: never words alone, always a pattern, and most often the dishes. */
function foodBoard(g: G, s: SignPlan, W: number, H: number, art: Art, rng: Rng) {
  const { bg, fg, accent } = s
  const variant = rng.int(0, 3)
  const dishes = s.dishes ?? [0, 1, 2]
  const one = rng.pick(dishes)
  const other = dishes.length > 1 ? rng.pick(dishes.filter((d) => d !== one)) : one
  const edge = pale(fg) ? '#3a1410' : '#fff8e6'
  const second = pale(bg) === pale(accent) ? fg : accent
  const r = H * 0.33
  /** the line of fare along the foot, on its own band */
  const band = (y: number, h: number, fill: string, x0 = 0, x1 = W) => {
    box(g, x0, y, x1 - x0, h, fill)
    text(g, s.line, (x0 + x1) / 2, y + h * 0.55, h * 0.68, (x1 - x0) * 0.94, pale(fill) ? '#2a1a10' : '#fffaf0', 700)
  }
  if (variant === 0) {
    // scalloped edges top and foot, a plate at each end
    g.fillStyle = accent
    for (const [y, dir] of [[0, 1], [H, -1]] as const) {
      const step = H * 0.13
      box(g, 0, y - (dir < 0 ? H * 0.04 : 0), W, H * 0.04, accent)
      for (let x = step / 2; x < W; x += step) {
        g.beginPath()
        g.arc(x, y + dir * H * 0.04, step / 2, 0, Math.PI * 2)
        g.fill()
      }
    }
    medallion(g, art, one, r * 1.5, H / 2, r, accent)
    medallion(g, art, other, W - r * 1.5, H / 2, r, accent)
    const room = W - r * 6.2
    foodName(g, s, W / 2, H * 0.42, H * 0.46, room, second, edge)
    g.beginPath()
    g.roundRect(W / 2 - room / 2, H * 0.66, room, H * 0.2, H * 0.1)
    g.fillStyle = fg
    g.fill()
    text(g, s.line, W / 2, H * 0.765, H * 0.135, room * 0.9, bg, 700)
  } else if (variant === 1) {
    // a slanted striped block at one end with a big plate on it
    const flip = rng.chance(0.5)
    const block = H * 1.45
    const X = (x: number) => (flip ? W - x : x)
    g.save()
    g.beginPath()
    g.moveTo(X(0), 0)
    g.lineTo(X(block), 0)
    g.lineTo(X(block - H * 0.35), H)
    g.lineTo(X(0), H)
    g.clip()
    box(g, 0, 0, W, H, accent)
    g.strokeStyle = 'rgba(255,255,255,0.28)'
    g.lineWidth = H * 0.07
    for (let x = -H; x < W + H; x += H * 0.2) {
      g.beginPath()
      g.moveTo(x, H)
      g.lineTo(x + H, 0)
      g.stroke()
    }
    g.restore()
    medallion(g, art, one, X(block * 0.45), H / 2, H * 0.37, pale(accent) ? fg : '#ffd23a')
    const x = flip ? (W - block) / 2 : block + (W - block) / 2
    foodName(g, s, x, H * 0.38, H * 0.48, (W - block) * 0.9, second, edge)
    band(H * 0.72, H * 0.2, fg, flip ? H * 0.12 : block, flip ? W - block : W - H * 0.12)
    g.strokeStyle = fg
    g.lineWidth = H * 0.025
    g.strokeRect(H * 0.05, H * 0.05, W - H * 0.1, H * 0.9)
  } else if (variant === 2) {
    // rays behind the name and a wave along the foot
    g.fillStyle = pale(bg) ? 'rgba(200,120,20,0.16)' : 'rgba(255,255,255,0.11)'
    for (let i = 0; i < 28; i += 2) {
      const [a, c] = [(i / 28) * Math.PI * 2, ((i + 1) / 28) * Math.PI * 2]
      g.beginPath()
      g.moveTo(W / 2, H * 0.45)
      g.lineTo(W / 2 + Math.cos(a) * W, H * 0.45 + Math.sin(a) * W)
      g.lineTo(W / 2 + Math.cos(c) * W, H * 0.45 + Math.sin(c) * W)
      g.fill()
    }
    g.fillStyle = accent
    g.beginPath()
    g.moveTo(0, H)
    for (let x = 0; x <= W; x += H * 0.08) g.lineTo(x, H * 0.72 + Math.sin((x / H) * 5) * H * 0.04)
    g.lineTo(W, H)
    g.fill()
    medallion(g, art, one, r * 1.35, H * 0.45, r, fg)
    medallion(g, art, other, W - r * 1.35, H * 0.45, r, fg)
    foodName(g, s, W / 2, H * 0.4, H * 0.5, W - r * 5.6, second, edge)
    text(g, s.line, W / 2, H * 0.87, H * 0.15, W * 0.62, pale(accent) ? '#2a1a10' : '#fffaf0', 700)
  } else {
    // checked strips top and foot, stars between, a plate at one end
    const cell = H * 0.075
    for (const y of [0, H - cell * 2])
      for (let row = 0; row < 2; row++)
        for (let i = 0; i * cell < W; i++) box(g, i * cell, y + row * cell, cell, cell, (i + row) % 2 ? accent : '#fffaf0')
    const left = rng.chance(0.5)
    medallion(g, art, one, left ? r * 1.4 : W - r * 1.4, H / 2, r, accent)
    const room = W - r * 3.2
    const x = left ? r * 2.8 + (room - r * 0.2) / 2 : (room - r * 0.2) / 2 + r * 0.2
    foodName(g, s, x, H * 0.44, H * 0.45, room * 0.86, second, edge)
    text(g, `★  ${s.line}  ★`, x, H * 0.72, H * 0.13, room * 0.86, pale(bg) ? '#2a1a10' : '#fffaf0', 700)
  }
}

// Pharmacy pictures, painted flat. Each is centred on (x, y) and `r` is about half its height.

/** A capsule or pill shape: two colours meeting across its middle. */
function capsule(g: G, x: number, y: number, r: number, turn: number, one: string, two: string) {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  for (const [from, colour] of [[-1, one], [0, two]] as const) {
    g.save()
    g.beginPath()
    g.rect(from * r, -r, r, r * 2)
    g.clip()
    g.beginPath()
    g.roundRect(-r, -r * 0.42, r * 2, r * 0.84, r * 0.42)
    g.fillStyle = colour
    g.fill()
    g.restore()
  }
  g.beginPath()
  g.roundRect(-r, -r * 0.42, r * 2, r * 0.84, r * 0.42)
  g.strokeStyle = '#3a241c'
  g.lineWidth = r * 0.09
  g.stroke()
  box(g, -r * 0.7, -r * 0.25, r * 1.4, r * 0.11, 'rgba(255,255,255,0.55)')
  g.restore()
}

/** The green or red cross in its white round. */
function crossMark(g: G, x: number, y: number, r: number, colour: string) {
  for (const [k, fill] of [[1, colour], [0.86, '#fffdf4']] as const) {
    g.beginPath()
    g.arc(x, y, r * k, 0, Math.PI * 2)
    g.fillStyle = fill
    g.fill()
  }
  box(g, x - r * 0.2, y - r * 0.6, r * 0.4, r * 1.2, colour)
  box(g, x - r * 0.6, y - r * 0.2, r * 1.2, r * 0.4, colour)
}

/** A heap of capsules and tablets, as photographed for the end of a printed board. */
function heap(g: G, rng: Rng, x: number, y: number, w: number, h: number) {
  g.save()
  g.beginPath()
  g.rect(x, y, w, h)
  g.clip()
  const back = g.createLinearGradient(x, y, x + w, y + h)
  back.addColorStop(0, '#1d3b46')
  back.addColorStop(1, '#0f1c24')
  g.fillStyle = back
  g.fillRect(x, y, w, h)
  const pairs = [['#d5362a', '#f6efe0'], ['#e8a814', '#c8262a'], ['#1f8a55', '#f2f2ea'], ['#f4f0e4', '#f4f0e4'], ['#2a64b0', '#f6efe0']]
  const n = Math.round((w / h) * 14)
  for (let i = 0; i < n; i++) {
    const [one, two] = rng.pick(pairs)
    capsule(g, x + rng.range(0, w), y + rng.range(0, h), h * rng.range(0.14, 0.22), rng.jitter(1.6), one, two)
  }
  g.restore()
}

/** The "model medicine shop" plate: its own mark, not any authority's seal. */
function badge(g: G, x: number, y: number, w: number, h: number) {
  g.beginPath()
  g.roundRect(x - w / 2, y - h / 2, w, h, h * 0.2)
  g.fillStyle = '#fbfaf2'
  g.fill()
  g.strokeStyle = '#17784a'
  g.lineWidth = h * 0.07
  g.stroke()
  capsule(g, x - w / 2 + h * 0.52, y, h * 0.36, -0.75, '#17784a', '#e8a814')
  const [cx, room] = [x + h * 0.42, w - h * 1.15]
  text(g, 'MODEL', cx, y - h * 0.26, h * 0.24, room, '#c0261d', 900, EN)
  text(g, 'MEDICINE SHOP', cx, y + h * 0.03, h * 0.28, room, '#17784a', 900, EN)
  text(g, 'মডেল মেডিসিন শপ', cx, y + h * 0.31, h * 0.22, room, '#1a1a1a', 700)
}

const ADDRESSES = [
  'দোকান নং ৩, স্টেশন রোড, উত্তর পাড়া, ঢাকা',
  'বাড়ি # ১২/এ, রোড # ৪, ব্লক # সি, মিরপুর, ঢাকা',
  '২৭, মাজার রোড, পশ্চিম বাজার, ঢাকা-১২০০',
  'হোল্ডিং নং ৫৮, কলেজ গেইট, নতুন বাজার, ঢাকা',
]
const PHONE = 'মোবাইল: ০১০০০-০০০০০০, ০১০০০-১১১১১১'
const SERVICES = 'ঔষধ  ●  সার্জিক্যাল পণ্য  ●  শিশু খাদ্য  ●  প্রসাধনী'

/**
 * A pharmacy's sign, on a board or brushed onto the wall, after the crowded printed boards of Dhaka's druggists: the
 * name as large as it will go, an address strip, small print, and always a cross, a badge or pictures of capsules.
 * Painted `bare`, nothing fills the ground; painted `panel`, it is a washed patch with ragged edges.
 */
function pharmacyBoard(g: G, s: SignPlan, W: number, H: number, rng: Rng) {
  const bare = s.painted === 'bare'
  if (s.painted === 'panel') {
    // the brush never ran a true line: clip everything that follows to its patch
    const [x0, x1, y0, y1] = [W * 0.012, W * 0.988, H * 0.03, H * 0.97]
    const step = H * 0.16
    g.beginPath()
    for (let x = x0; x < x1; x += step) g.lineTo(x, y0 + rng.jitter(H * 0.03))
    for (let y = y0; y < y1; y += step) g.lineTo(x1 + rng.jitter(H * 0.06), y)
    for (let x = x1; x > x0; x -= step) g.lineTo(x, y1 + rng.jitter(H * 0.03))
    for (let y = y1; y > y0; y -= step) g.lineTo(x0 + rng.jitter(H * 0.06), y)
    g.clip()
  }
  if (!s.painted) {
    // a board's angle-iron frame hides its outer few centimetres: keep the print inside it
    box(g, 0, 0, W, H, '#2c2a28')
    g.translate(H * 0.045, H * 0.055)
    g.scale((W - H * 0.09) / W, 0.89)
  }
  const fill = (x: number, y: number, w: number, h: number, colour: string) => {
    if (!bare) box(g, x, y, w, h, colour)
  }
  /** lettering's colour: its own on a painted ground, a dark one on bare plaster */
  const on = (colour: string, plain: string) => (bare ? plain : colour)
  const phone = () => PHONE
  const address = rng.pick(ADDRESSES)
  const licence = `ড্রাগ লাইসেন্স নং- ডিসি-${rng.pick(['২৪৮৩', '১৭০৫', '৩৯২১', '০৮৪৬'])}`
  const name = { ...s, bn: s.bn.replace('|', ' ') }
  const variant = rng.int(0, 5)
  const end = Math.min(H * 0.95, W * 0.17)
  /** the address and mobile strip along the foot */
  const foot = (ground: string, ink: string, x0 = 0, x1 = W) => {
    fill(x0, H * 0.8, x1 - x0, H * 0.2, ground)
    text(g, `${address}  ।  ${phone()}`, (x0 + x1) / 2, H * 0.905, H * 0.13, (x1 - x0) * 0.96, on(ink, '#1d1a18'), 700)
  }
  if (variant === 0) {
    // white board, the name huge in red, a red strip below
    fill(0, 0, W, H, '#f6f4ee')
    const x = H * 0.2
    box(g, x - H * 0.04, H * 0.1, H * 0.08, H * 0.26, '#c8202a')
    box(g, x - H * 0.13, H * 0.19, H * 0.26, H * 0.08, '#c8202a')
    foodName(g, { ...name, fg: '#c8202a' }, W / 2, H * 0.37, H * 0.51, W * 0.86, '#c8202a', '#fffaf0')
    text(g, licence, W * 0.42, H * 0.71, H * 0.12, W * 0.34, '#24201c', 700)
    badge(g, W * 0.72, H * 0.7, H * 1.2, H * 0.18)
    foot('#c8202a', '#ffffff')
  } else if (variant === 1) {
    // yellow corner shop: red name edged white, capsules heaped at both ends
    const sun = g.createLinearGradient(0, 0, 0, H)
    sun.addColorStop(0, '#f7b81c')
    sun.addColorStop(1, '#f9e03a')
    if (!bare) {
      g.fillStyle = sun
      g.fillRect(0, 0, W, H)
    }
    heap(g, rng, 0, 0, end * 0.8, H * 0.8)
    heap(g, rng, W - end * 0.8, 0, end * 0.8, H * 0.8)
    foodName(g, { ...name, fg: '#c4161c' }, W / 2, H * 0.34, H * 0.47, W - end * 2, '#c4161c', '#ffffff')
    text(g, s.line, W / 2, H * 0.68, H * 0.14, W - end * 2, on('#3a1a0a', '#1d1a18'), 700)
    foot('#22265a', '#ffffff')
  } else if (variant === 2) {
    // English in red over the Bangla in green, a cross each side of it
    fill(0, 0, W, H, '#f8f6ee')
    text(g, s.en, W / 2, H * 0.21, H * 0.34, W * 0.9, '#c8202a', 900, EN)
    foodName(g, { ...name, fg: '#1f7a35' }, W / 2, H * 0.57, H * 0.4, W - H * 1.6, '#1f7a35', '#f4e04a')
    crossMark(g, H * 0.42, H * 0.56, H * 0.21, '#1f7a35')
    crossMark(g, W - H * 0.42, H * 0.56, H * 0.21, '#1f7a35')
    foot('#2b2470', '#ffffff')
  } else if (variant === 3) {
    // green board, the badge in its corner, the name in white
    fill(0, 0, W, H, '#14824a')
    const plate = Math.min(W * 0.32, H * 2.3)
    badge(g, plate / 2 + H * 0.14, H * 0.3, plate, H * 0.4)
    crossMark(g, plate * 0.28 + H * 0.14, H * 0.72, H * 0.18, '#c0261d')
    heap(g, rng, plate * 0.5 + H * 0.1, H * 0.56, plate * 0.5, H * 0.34)
    const [cx, room] = [plate + (W - plate) / 2 + H * 0.06, W - plate - H * 0.3]
    foodName(g, { ...name, fg: on('#ffffff', '#14603a') }, cx, H * 0.34, H * 0.49, room, on('#ffffff', '#14603a'), on('#0b4a2a', '#fffaf0'))
    text(g, s.line, cx, H * 0.68, H * 0.14, room, on('#fff3a8', '#1d1a18'), 700)
    text(g, `${address}  ।  ${phone()}`, cx, H * 0.89, H * 0.12, room, on('#ffffff', '#1d1a18'), 700)
  } else if (variant === 4) {
    // orange and crowded: a heading, the name edged yellow, the things sold, the strip
    fill(0, 0, W, H, '#ee7a33')
    text(g, 'বিসমিল্লাহির রাহমানির রাহিম', W * 0.42, H * 0.085, H * 0.095, W * 0.32, on('#ffffff', '#1d1a18'), 700)
    badge(g, W - H * 0.62, H * 0.1, H * 1.1, H * 0.16)
    foodName(g, { ...name, fg: '#b3141c' }, W / 2, H * 0.36, H * 0.36, W * 0.8, '#b3141c', '#ffe23a')
    fill(W * 0.08, H * 0.54, W * 0.84, H * 0.2, '#1d7a46')
    text(g, SERVICES, W / 2, H * 0.645, H * 0.13, W * 0.8, on('#ffffff', '#14603a'), 700)
    crossMark(g, H * 0.26, H * 0.13, H * 0.1, '#1d7a46')
    foot('#8a1f66', '#ffffff')
  } else {
    // red, the badge on top, the name white and huge between two heaps
    fill(0, 0, W, H, '#c81d25')
    heap(g, rng, 0, 0, end * 0.85, H * 0.74)
    heap(g, rng, W - end * 0.85, 0, end * 0.85, H * 0.74)
    badge(g, W / 2, H * 0.1, H * 1.1, H * 0.17)
    foodName(g, { ...name, fg: on('#ffffff', '#b3141c') }, W / 2, H * 0.47, H * 0.42, W - end * 2, on('#ffffff', '#b3141c'), on('#4a0a0e', '#fffaf0'))
    fill(0, H * 0.74, W, H * 0.13, '#f6f2e6')
    text(g, s.line, W / 2, H * 0.81, H * 0.12, W * 0.94, '#8a0e14', 700)
    text(g, `${address}  ।  ${phone()}`, W / 2, H * 0.94, H * 0.11, W * 0.96, on('#ffffff', '#1d1a18'), 700)
  }
}

function draw(g: G, s: SignPlan, W: number, H: number, art: Art) {
  const rng = new Rng(s.seed)
  const { bg, fg, accent } = s
  // clips to a painted patch, so it keeps its state to itself
  if (s.layout === 'pharmacy') return pharmacyBoard(g, s, W, H, rng)
  const clusters = art.meta.items.filter((i) => i.sheet === 'rows' && i.h > i.w * 0.45)
  const hero = () => (clusters.length ? rng.pick(clusters).key : '')
  // the first letter of the Bangla name with its vowel sign
  const letter = [...new Intl.Segmenter('bn').segment(s.bn)][0].segment
  box(g, 0, 0, W, H, bg)
  const painter = TRADE_PAINTERS[s.layout]
  if (painter) return painter(g, s, W, H, rng)

  switch (s.layout) {
    case 'brand':
      brandBoard(g, s, W, H, art, rng)
      break
    case 'food':
      foodBoard(g, s, W, H, art, rng)
      break
    case 'plain': {
      const under = rng.chance(0.6)
      const [kind, foot] = [rng.pick(BORDERS), rng.pick(BORDERS)]
      const e = Math.min(W * 0.23, H * 1.5)
      // goods at both ends of a long board, at one end of a short one
      const both = W > H * 4.6 || rng.chance(0.35)
      const left = rng.chance(0.5)
      border(g, kind, 0, W, 0, H * 0.13, accent, fg)
      border(g, foot, 0, W, H * 0.91, H * 0.09, accent, fg, false)
      const l = both || left ? e : H * 0.12
      const r = both || !left ? e : H * 0.12
      if (both || left) goods(g, rng, e / 2 + H * 0.04, H * 0.9, e * 0.96, H * 0.72)
      if (both || !left) goods(g, rng, W - e / 2 - H * 0.04, H * 0.9, e * 0.96, H * 0.72)
      const x = l + (W - l - r) / 2
      text(g, s.bn, x, H * (under ? 0.45 : 0.53), H * rng.range(0.4, 0.5), (W - l - r) * 0.93, fg, rng.pick([700, 900]))
      if (under) text(g, s.line, x, H * 0.77, H * 0.17, (W - l - r) * 0.88, rng.chance(0.5) ? accent : fg, 700)
      break
    }
    case 'twotone': {
      // hand-painted: the name in one colour, its last word in another, both edged in yellow, a dish at each end
      // a '|' in the name says where the second colour starts; without one it is the last word
      let [first, last = ''] = s.bn.split('|')
      if (!s.bn.includes('|')) {
        const words = s.bn.split(' ')
        last = words.length > 1 ? words.pop()! : ''
        first = words.join(' ')
      }
      const snacks = s.dishes?.includes(7) ?? !s.line
      const e = Math.min(W * 0.14, H * 1.35)
      const dish = Math.min(H * 0.64, e * 0.78)
      border(g, snacks ? 'scallop' : 'zigzag', 0, W, 0, H * 0.1, accent, fg)
      border(g, 'dots', 0, W, H * 0.93, H * 0.07, fg, '#e8b522')
      if (snacks) {
        teaGlass(g, e * 0.5 + H * 0.04, H * 0.86, dish)
        snackPlate(g, W - e * 0.5 - H * 0.04, H * 0.86, dish)
      } else {
        ricePlate(g, e * 0.5 + H * 0.04, H * 0.88, dish)
        ricePlate(g, W - e * 0.5 - H * 0.04, H * 0.88, dish)
      }
      const room = W - e * 2 - H * 0.16
      const y = H * (s.line ? 0.49 : 0.56)
      g.font = `900 ${H * 0.52}px ${BN}`
      const gap = last ? H * 0.16 : 0
      const a = g.measureText(first).width
      const c = g.measureText(last).width
      const k = Math.min(1, (room - gap) / (a + c))
      const size = H * 0.52 * k
      const from = (W - (a + c) * k - gap) / 2
      for (const [value, x, wide, colour] of [[first, from, a * k, fg], [last, from + a * k + gap, c * k, accent]] as const) {
        if (!value) continue
        text(g, value, x + H * 0.016, y + H * 0.02, size, wide, '#e8b522', 900, BN, 'left')
        text(g, value, x, y, size, wide, colour, 900, BN, 'left')
      }
      if (s.line) text(g, s.line, W / 2, H * 0.84, H * 0.14, room, '#2a241c', 700)
      break
    }
    case 'banner': {
      // the name huge and pale, edged dark, between two great pots, over a band carrying the address
      const e = Math.min(W * 0.16, H * 1.1)
      rays(g, W / 2, H * 0.45, W, 'rgba(255,220,120,0.13)')
      border(g, 'scallop', 0, W, 0, H * 0.11, '#e8b522', accent)
      box(g, 0, H * 0.82, W, H * 0.18, accent)
      border(g, 'dots', 0, W, H * 0.78, H * 0.055, '#e8b522', accent)
      for (const x of [e * 0.52 + H * 0.04, W - e * 0.52 - H * 0.04]) dekchiPot(g, x, H * 0.76, Math.min(H * 0.6, e * 0.88))
      text(g, '\u0628\u0650\u0633\u0652\u0645\u0650 \u0671\u0644\u0644\u0651\u064e\u0647\u0650', W / 2, H * 0.16, H * 0.09, W * 0.3, fg, 400)
      text(g, s.bn, W / 2 + H * 0.014, H * 0.49 + H * 0.02, H * 0.52, W - e * 2 - H * 0.24, '#3a1512', 900)
      text(g, s.bn, W / 2, H * 0.49, H * 0.52, W - e * 2 - H * 0.24, fg, 900)
      text(g, s.line, W / 2, H * 0.915, H * 0.105, W * 0.94, '#ffffff', 700)
      break
    }
    case 'huge': {
      // the name as large as it will go over a row of everything the shop sells
      rays(g, W / 2, H * 0.62, W, pale(bg) ? 'rgba(190,120,20,0.15)' : 'rgba(255,255,255,0.1)')
      box(g, 0, H * 0.9, W, H * 0.1, accent)
      border(g, 'dots', 0, W, H * 0.915, H * 0.07, accent, pale(accent) ? '#5a1a10' : '#fffaf0')
      frieze(g, rng, H * 0.1, W - H * 0.1, H * 0.93, H * 0.34)
      text(g, s.bn, W / 2, H * 0.34, H * 0.5, W * 0.93, fg, 900)
      if (rng.chance(0.5)) {
        g.strokeStyle = accent
        g.lineWidth = H * 0.01
        g.strokeText(s.bn, W / 2, H * 0.34)
      }
      break
    }
    case 'english': {
      const left = rng.chance(0.5)
      const e = Math.min(W * 0.23, H * 1.5)
      // a shop's own awning painted along the top
      border(g, 'scallop', 0, W, 0, H * 0.17, accent, pale(bg) ? fg : '#fbf1d6')
      goods(g, rng, W - e / 2 - H * 0.04, H * 0.95, e * 0.96, H * 0.74)
      if (!left) goods(g, rng, e / 2 + H * 0.04, H * 0.95, e * 0.96, H * 0.74)
      const room = left ? W - e - H * 0.3 : W - e * 2 - H * 0.2
      const x = left ? H * 0.16 : W / 2
      const align = left ? 'left' : 'center'
      text(g, s.en, x, H * 0.48, H * 0.52, room, fg, 900, EN, align)
      text(g, rng.pick(['SUPER STORE', 'GENERAL STORE', 'DAILY MART', 'DEPARTMENTAL']), x, H * 0.83, H * 0.16, room * 0.8, accent, 600, EN, align)
      box(g, left ? H * 0.16 : W / 2 - room * 0.3, H * 0.7, room * 0.6, H * 0.03, accent)
      break
    }
    case 'emblem': {
      const side = rng.chance(0.65) ? 0 : 1
      const bw = Math.min(W * 0.24, H * 1.05)
      const e = Math.min(W * 0.23, H * 1.45)
      const ex = side ? W - bw / 2 : bw / 2
      if (rng.chance(0.5)) box(g, ex - bw / 2, 0, bw, H, fg)
      const kind = rng.pick(BORDERS)
      border(g, kind, side ? 0 : bw, side ? W - bw : W, H * 0.88, H * 0.12, accent, fg, false)
      emblem(g, rng, ex, H / 2, Math.min(bw, H) * 0.38, accent, bg, letter)
      goods(g, rng, side ? e / 2 + H * 0.04 : W - e / 2 - H * 0.04, H * 0.9, e * 0.96, H * 0.76)
      const room = W - bw - e - H * 0.16
      const x = (side ? e : bw) + H * 0.08 + room / 2
      text(g, s.bn, x, H * 0.35, H * 0.4, room * 0.96, fg, 900)
      text(g, s.line, x, H * 0.69, H * 0.18, room * 0.94, fg, 700)
      break
    }
    case 'split': {
      const at = W * rng.range(0.3, 0.38)
      const lean = rng.chance(0.5) ? H * rng.range(0.2, 0.5) : 0
      const e = Math.min(W * 0.2, H * 1.3)
      g.save()
      g.beginPath()
      g.moveTo(0, 0)
      g.lineTo(at + lean / 2, 0)
      g.lineTo(at - lean / 2, H)
      g.lineTo(0, H)
      g.fillStyle = accent
      g.fill()
      g.clip()
      rays(g, at * 0.46, H * 0.5, W, 'rgba(255,255,255,0.13)')
      border(g, 'checks', 0, at + lean, H * 0.86, H * 0.14, '#fbf1d6', accent)
      g.restore()
      text(g, s.en, at * 0.47, H * 0.34, H * 0.3, at * 0.78, '#ffffff', 900, EN)
      text(g, rng.pick(['স্টোর', 'ট্রেডার্স', 'ভাণ্ডার', 'এন্টারপ্রাইজ']), at * 0.45, H * 0.64, H * 0.23, at * 0.74, '#ffffff', 700)
      goods(g, rng, W - e / 2 - H * 0.04, H * 0.95, e * 0.96, H * 0.82)
      const room = W - at - e - H * 0.3
      const x = at + H * 0.12 + lean / 4 + room / 2
      text(g, s.bn, x, H * 0.4, H * 0.38, room * 0.95, fg, 900)
      border(g, 'dots', x - room * 0.45, x + room * 0.45, H * 0.6, H * 0.06, accent, bg)
      text(g, s.line, x, H * 0.8, H * 0.16, room * 0.95, fg, 700)
      break
    }
    case 'product': {
      // a sponsor's board: goods take most of it, the shop's name a smaller part
      const flip = rng.chance(0.5)
      const wide = W * rng.range(0.48, 0.6)
      const gx = flip ? W - wide : 0
      const grad = g.createLinearGradient(gx, 0, gx + wide, H)
      grad.addColorStop(0, accent)
      grad.addColorStop(1, bg)
      g.fillStyle = grad
      g.fillRect(gx, 0, wide, H)
      g.fillStyle = 'rgba(255,255,255,0.28)'
      g.beginPath()
      g.arc(gx + wide * 0.5, H * 0.62, H * 0.5, 0, Math.PI * 2)
      g.fill()
      if (art.image) {
        product(g, art, hero(), gx + wide * 0.34, H * 0.95, wide * 0.6, H * 0.74)
        product(g, art, hero(), gx + wide * 0.73, H * 0.97, wide * 0.5, H * 0.6)
      } else goods(g, rng, gx + wide / 2, H * 0.96, wide * 0.9, H * 0.68)
      text(g, rng.pick(['তাজা স্বাদ!', 'খাঁটি ও মজাদার', 'নতুন! নতুন!']), gx + wide / 2, H * 0.18, H * 0.17, wide * 0.9, '#ffffff', 900)
      const x = flip ? (W - wide) / 2 : wide + (W - wide) / 2
      text(g, s.bn, x, H * 0.45, H * 0.26, (W - wide) * 0.9, fg, 900)
      box(g, x - (W - wide) * 0.42, H * 0.64, (W - wide) * 0.84, H * 0.2, fg)
      text(g, s.line, x, H * 0.74, H * 0.12, (W - wide) * 0.78, bg, 700)
      break
    }
    case 'address': {
      const left = rng.chance(0.4)
      const e = Math.min(W * 0.22, H * 1.4)
      border(g, rng.pick(BORDERS), 0, W, 0, H * 0.075, accent, fg)
      box(g, 0, H * 0.71, W, H * 0.29, accent)
      goods(g, rng, W - e / 2 - H * 0.04, H * 0.7, e * 0.96, H * 0.6)
      if (!left) goods(g, rng, e / 2 + H * 0.04, H * 0.7, e * 0.96, H * 0.6)
      const room = left ? W - e - H * 0.3 : W - e * 2 - H * 0.2
      const x = left ? H * 0.14 : W / 2
      const align = left ? 'left' : 'center'
      const ink = pale(accent) ? '#2a1a10' : '#fffaf0'
      text(g, rng.pick(['মেসার্স', 'বিসমিল্লাহ', '']), x, H * 0.17, H * 0.11, room * 0.7, accent, 700, BN, align)
      text(g, s.bn, x, H * 0.36, H * 0.3, room, fg, 900, BN, align)
      text(g, s.lines.find((l) => !l.startsWith('দোকান নং')) ?? '', x, H * 0.6, H * 0.13, room, accent, 700, BN, align)
      text(g, 'দোকান নং ১২, মাঝের গলি, উত্তর পাড়া, ঢাকা', W / 2, H * 0.79, H * 0.1, W * 0.94, ink, 700)
      text(g, 'মোবাইল: ০১০০০-০০০০০০, ০১০০০-১১১১১১', W / 2, H * 0.91, H * 0.1, W * 0.94, ink, 700)
      break
    }
    case 'cutout': {
      // letters standing off a dark board: shadow below, lit edge above; goods at both ends inside a gilt line
      const english = rng.chance(0.35)
      const value = english ? s.en : s.bn
      const family = english ? EN : BN
      const e = Math.min(W * 0.2, H * 1.3)
      const size = H * 0.55
      const room = W - e * 2 - H * 0.3
      g.strokeStyle = accent === bg ? fg : '#d9a93a'
      g.lineWidth = H * 0.03
      g.strokeRect(H * 0.07, H * 0.07, W - H * 0.14, H * 0.86)
      for (const x of [H * 0.07, W / 2, W - H * 0.07])
        for (const y of [H * 0.07, H * 0.93]) {
          g.fillStyle = '#e8bc48'
          g.beginPath()
          g.moveTo(x - H * 0.075, y)
          g.lineTo(x, y - H * 0.06)
          g.lineTo(x + H * 0.075, y)
          g.lineTo(x, y + H * 0.06)
          g.fill()
        }
      goods(g, rng, e / 2 + H * 0.12, H * 0.88, e * 0.92, H * 0.72)
      goods(g, rng, W - e / 2 - H * 0.12, H * 0.88, e * 0.92, H * 0.72)
      text(g, value, W / 2 + H * 0.045, H * 0.52 + H * 0.06, size, room, 'rgba(0,0,0,0.75)', 900, family)
      text(g, value, W / 2 + H * 0.02, H * 0.52 + H * 0.028, size, room, accent, 900, family)
      text(g, value, W / 2 - H * 0.008, H * 0.52 - H * 0.01, size, room, '#fffdf0', 900, family)
      text(g, value, W / 2, H * 0.52, size, room, fg, 900, family)
      break
    }
    case 'sponsor': {
      const end = Math.min(W * 0.2, H * 0.9)
      const pattern = rng.int(0, 1)
      for (const [x, colour] of [[0, accent], [W - end, rng.chance(0.5) ? accent : fg]] as const) {
        box(g, x, 0, end, H, colour)
        if (pattern) for (let i = 0; i < 3; i++) box(g, x + end * 0.1, H * (0.07 + i * 0.05), end * 0.8, H * 0.022, '#ffffff')
        if (art.image) product(g, art, hero(), x + end / 2, H * 0.78, end * 0.92, H * 0.55)
        else goods(g, rng, x + end / 2, H * 0.78, end * 0.9, H * 0.6)
        text(g, rng.pick(['ঝটপট', 'মচমচে', 'সুরভী', 'রোদেলা']), x + end / 2, H * 0.875, H * 0.14, end * 0.88, '#ffffff', 900)
      }
      text(g, s.bn, W / 2, H * 0.42, H * 0.36, W - end * 2 - H * 0.2, fg, 900)
      text(g, s.line, W / 2, H * 0.74, H * 0.16, W - end * 2 - H * 0.2, fg, 400)
      break
    }
    case 'list': {
      box(g, 0, 0, W, H * 0.24, accent)
      text(g, s.bn, W / 2, H * 0.135, H * 0.15, W * 0.92, '#ffffff', 900)
      const two = rng.chance(0.6)
      const rows = 5
      // the goods take the last part of the board
      const e = Math.min(W * 0.26, H * 0.9)
      const w = W - e
      goods(g, rng, W - e / 2, H * 0.88, e * 0.92, H * 0.58)
      for (let i = 0; i < rows * (two ? 2 : 1); i++) {
        const col = two ? (i >= rows ? 1 : 0) : 0
        const x = two ? w * (0.04 + col * 0.5) : w * 0.08
        const y = H * (0.33 + (i % rows) * 0.115)
        g.fillStyle = accent
        g.beginPath()
        g.arc(x, y, H * 0.018, 0, Math.PI * 2)
        g.fill()
        text(g, col ? s.lines[(i + 2) % 5] : s.lines[i % 5], x + H * 0.05, y, H * 0.082, (two ? w * 0.43 : w * 0.86), fg, i % 3 ? 400 : 700, BN, 'left')
      }
      box(g, 0, H * 0.9, W, H * 0.1, fg)
      text(g, 'মোবাইল: ০১০০০-০০০০০০', W / 2, H * 0.952, H * 0.07, W * 0.9, bg, 700)
      break
    }
    case 'vertical': {
      const words = s.bn.split(' ')
      box(g, 0, 0, W, H * 0.1, accent)
      box(g, 0, H * 0.9, W, H * 0.1, accent)
      words.forEach((word, i) => text(g, word, W / 2, H * (0.4 + (i - (words.length - 1) / 2) * 0.17), H * 0.15, W * 0.86, fg, 900))
      goods(g, rng, W / 2, H * 0.88, W * 0.92, H * 0.24)
      break
    }
  }

  const frame = rng.pick(['none', 'thin', 'double', 'none'])
  // a painted board with small print along its foot has no frame to run through it
  if (frame !== 'none' && ['sponsor', 'list', 'vertical', 'product'].includes(s.layout)) {
    g.strokeStyle = rng.chance(0.5) ? fg : accent
    g.lineWidth = 2
    g.strokeRect(2.5, 2.5, W - 5, H - 5)
    if (frame === 'double') g.strokeRect(6.5, 6.5, W - 13, H - 13)
  }
}

export function drawSigns(signs: SignPlan[], meta: ShopMeta, image: CanvasImageSource | null, brands: CanvasImageSource | null = null, dishes: Dishes | null = null, maxPpm = 240): SignAtlas {
  // the largest pixel density at which every board fits, shelf by shelf
  const sorted = signs.map((s, i) => ({ s, i })).sort((a, b) => b.s.h - a.s.h)
  const pack = (ppm: number) => {
    const at: [number, number, number, number][] = []
    let x = 0
    let y = 0
    let shelf = 0
    for (const { s, i } of sorted) {
      const w = Math.ceil(s.w * ppm)
      const h = Math.ceil(s.h * ppm)
      if (x + w > SIZE) {
        x = 0
        y += shelf + 4
        shelf = 0
      }
      if (y + h > SIZE || w > SIZE) return null
      at[i] = [x, y, w, h]
      x += w + 4
      shelf = Math.max(shelf, h)
    }
    return { at, height: y + shelf }
  }
  // no sharper than the goods around it: a painted board never reads as print
  let ppm = maxPpm
  let packed
  while (!(packed = pack(ppm))) ppm *= 0.92

  const canvas = document.createElement('canvas')
  canvas.width = SIZE
  canvas.height = Math.max(4, Math.ceil(packed.height / 4) * 4)
  const g = canvas.getContext('2d')!
  const rects = signs.map((s, i): [number, number, number, number] => {
    const [x, y, w, h] = packed!.at[i]
    g.save()
    g.beginPath()
    g.rect(x, y, w, h)
    g.clip()
    g.translate(x, y)
    g.scale(w / (s.w * 100), h / (s.h * 100))
    draw(g, s, s.w * 100, s.h * 100, { image, meta, brands, dishes })
    g.restore()
    return [(x + 1) / SIZE, (y + 1) / canvas.height, (x + w - 1) / SIZE, (y + h - 1) / canvas.height]
  })
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 8
  return { texture, rects }
}
