// The overlay atlas: posters, collages, slogans, murals, stains and stencilled ads, painted on a
// canvas from a seed (a placeholder until real art exists). Generic text only: no real parties,
// candidates, symbols, brands or phone numbers. Real art can replace it with the same cell table
// (OVERLAY_CELLS): getOverlayAtlas({ url: '/walls/overlays.webp' }). Browser only.
import '@fontsource/noto-sans-bengali/bengali-700.css'
import * as T from 'three'
import { ATLAS_H, ATLAS_W, OVERLAY_CELLS, mulberry, type OverlayCell } from './overlays'

type Ctx = CanvasRenderingContext2D
type Rnd = () => number

const BN = '"Noto Sans Bengali", "Nirmala UI", sans-serif'
const LATIN = '"Arial Black", "Impact", "Segoe UI", sans-serif'
let bengali = false

const pick = <V>(r: Rnd, list: readonly V[]): V => list[Math.floor(r() * list.length) % list.length]

// Generic words only (notice, meeting, coaching, house for rent, clean city ...).
const BN_HEAD = ['বিজ্ঞপ্তি', 'সভা', 'কোচিং', 'ভর্তি চলছে', 'শুভেচ্ছা', 'মেলা', 'সংগীত সন্ধ্যা', 'প্রদর্শনী']
const BN_LINE = ['সকলকে আমন্ত্রণ', 'স্থান: মাঠ প্রাঙ্গণ', 'সময়: বিকাল ৪টা', 'বিস্তারিত ভিতরে', 'যোগাযোগ করুন', 'সীমিত আসন', 'প্রবেশ ফ্রি', 'আজই আসুন']
const BN_SLOGAN = ['পরিষ্কার শহর', 'গাছ লাগান', 'নিরাপদ সড়ক চাই', 'শিক্ষাই আলো', 'পানি বাঁচান', 'এখানে ময়লা ফেলবেন না']
const BN_STENCIL = ['বাসা ভাড়া', 'টু-লেট', 'প্লাম্বার', 'কোচিং']
const LATIN_STENCIL = ['TO-LET', 'TO LET', 'COACHING', 'PLUMBER', 'WELDING', 'TUITION']
const PHONE = '01X-XXXX-XXXX'
const BN_PHONE = '০১X-XXXX-XXXX'

function font(size: number, bn: boolean, weight = 700) {
  return `${weight} ${Math.round(size)}px ${bn ? BN : LATIN}`
}

/** Text fitted to a width, or glyph-like strokes when the Bengali font did not load. */
function text(ctx: Ctx, s: string, x: number, y: number, size: number, maxW: number, color: string, bn = true, align: CanvasTextAlign = 'center') {
  if (bn && !bengali) {
    scribble(ctx, x, y, size, Math.min(maxW, s.length * size * 0.45), color, align)
    return
  }
  ctx.save()
  ctx.font = font(size, bn)
  const w = ctx.measureText(s).width
  const k = w > maxW ? maxW / w : 1
  ctx.translate(x, y)
  ctx.scale(k, 1)
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  ctx.fillText(s, 0, 0)
  ctx.restore()
}

/** Stand-in for Bengali script: a head line with hanging strokes. */
function scribble(ctx: Ctx, x: number, y: number, size: number, w: number, color: string, align: CanvasTextAlign) {
  const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1.5, size * 0.12)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x0, y - size * 0.3)
  ctx.lineTo(x0 + w, y - size * 0.3)
  let r = Math.floor(x * 13 + y * 7)
  for (let gx = x0 + size * 0.2; gx < x0 + w - size * 0.15; gx += size * 0.42) {
    r = (r * 1103515245 + 12345) & 0x7fffffff
    const k = (r % 100) / 100
    ctx.moveTo(gx, y - size * 0.3)
    ctx.quadraticCurveTo(gx + size * 0.25, y + size * (0.05 + 0.2 * k), gx + size * 0.05, y + size * 0.35)
  }
  ctx.stroke()
  ctx.restore()
}

function within(ctx: Ctx, c: OverlayCell, paint: (x: number, y: number, w: number, h: number) => void) {
  const [x, y, w, h] = c.px
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  paint(x, y, w, h)
  ctx.restore()
}

function grain(ctx: Ctx, r: Rnd, x: number, y: number, w: number, h: number, alpha: number) {
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  for (let i = 0; i < (w * h) / 60; i++) {
    ctx.fillStyle = r() < 0.5 ? `rgba(0,0,0,${alpha * r()})` : `rgba(255,255,255,${alpha * r()})`
    ctx.fillRect(x + r() * w, y + r() * h, 1 + r() * 2, 1 + r() * 2)
  }
  ctx.restore()
}

function silhouette(ctx: Ctx, cx: number, cy: number, s: number, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(cx, cy - s * 0.32, s * 0.2, s * 0.25, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(cx - s * 0.48, cy + s * 0.5)
  ctx.quadraticCurveTo(cx - s * 0.45, cy - s * 0.02, cx, cy - s * 0.04)
  ctx.quadraticCurveTo(cx + s * 0.45, cy - s * 0.02, cx + s * 0.48, cy + s * 0.5)
  ctx.closePath()
  ctx.fill()
}

const PAPER = ['#f3e04a', '#f6f1e3', '#f2a0b8', '#9fd8a6', '#f7b54a', '#a8d4f0', '#ffffff', '#e9e05c']
const INK = ['#c2161d', '#1d2a8a', '#0d6b2f', '#111111', '#7a1a8c', '#b8400e']

function poster(ctx: Ctx, c: OverlayCell, r: Rnd, style: number) {
  within(ctx, c, (x, y, w, h) => {
    const paper = PAPER[style % PAPER.length]
    const ink = pick(r, INK)
    const ink2 = pick(r, INK.filter((i) => i !== ink))
    ctx.fillStyle = paper
    ctx.fillRect(x, y, w, h)
    if (style % 4 === 0) {
      // Meeting / event notice with a portrait.
      ctx.fillStyle = ink
      ctx.fillRect(x, y, w, h * 0.2)
      text(ctx, pick(r, BN_HEAD), x + w / 2, y + h * 0.1, h * 0.11, w * 0.9, paper)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(x + w * 0.2, y + h * 0.25, w * 0.6, h * 0.36)
      ctx.strokeStyle = ink2
      ctx.lineWidth = 3
      ctx.strokeRect(x + w * 0.2, y + h * 0.25, w * 0.6, h * 0.36)
      silhouette(ctx, x + w / 2, y + h * 0.45, w * 0.5, '#3a3a40')
      text(ctx, pick(r, BN_LINE), x + w / 2, y + h * 0.7, h * 0.07, w * 0.85, ink)
      text(ctx, pick(r, BN_LINE), x + w / 2, y + h * 0.79, h * 0.06, w * 0.85, '#222')
      ctx.fillStyle = ink2
      ctx.fillRect(x, y + h * 0.88, w, h * 0.12)
      text(ctx, BN_PHONE, x + w / 2, y + h * 0.94, h * 0.055, w * 0.8, paper)
    } else if (style % 4 === 1) {
      // Coaching ad: big block words over stripes.
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = i % 2 ? ink : paper
        ctx.fillRect(x, y + (h * i) / 6, w, h / 6)
      }
      ctx.fillStyle = paper
      ctx.fillRect(x + w * 0.06, y + h * 0.18, w * 0.88, h * 0.64)
      text(ctx, pick(r, BN_HEAD), x + w / 2, y + h * 0.3, h * 0.12, w * 0.8, ink)
      text(ctx, 'A+', x + w / 2, y + h * 0.5, h * 0.18, w * 0.8, ink2, false)
      text(ctx, pick(r, BN_LINE), x + w / 2, y + h * 0.68, h * 0.06, w * 0.8, '#222')
    } else if (style % 4 === 2) {
      // Concert / fair: bright shapes and a title.
      const g = ctx.createLinearGradient(x, y, x, y + h)
      g.addColorStop(0, ink)
      g.addColorStop(1, ink2)
      ctx.fillStyle = g
      ctx.fillRect(x, y, w, h)
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = `rgba(255,255,255,${0.12 + 0.2 * r()})`
        ctx.beginPath()
        ctx.arc(x + r() * w, y + r() * h * 0.6, w * (0.08 + 0.2 * r()), 0, Math.PI * 2)
        ctx.fill()
      }
      silhouette(ctx, x + w * 0.5, y + h * 0.42, w * 0.7, 'rgba(10,10,20,0.8)')
      ctx.fillStyle = paper
      ctx.fillRect(x, y + h * 0.66, w, h * 0.34)
      text(ctx, pick(r, BN_HEAD), x + w / 2, y + h * 0.75, h * 0.1, w * 0.9, ink)
      text(ctx, pick(r, BN_LINE), x + w / 2, y + h * 0.87, h * 0.055, w * 0.85, '#222')
    } else {
      // Plain printed notice: head line and text lines.
      ctx.strokeStyle = ink
      ctx.lineWidth = 5
      ctx.strokeRect(x + 6, y + 6, w - 12, h - 12)
      text(ctx, pick(r, BN_HEAD), x + w / 2, y + h * 0.14, h * 0.1, w * 0.8, ink)
      for (let i = 0; i < 7; i++) text(ctx, pick(r, BN_LINE), x + w * 0.12, y + h * (0.3 + i * 0.085), h * 0.045, w * 0.76 * (0.6 + 0.4 * r()), '#333', true, 'left')
      ctx.fillStyle = ink2
      ctx.beginPath()
      ctx.arc(x + w * 0.78, y + h * 0.86, w * 0.09, 0, Math.PI * 2)
      ctx.fill()
    }
    grain(ctx, r, x, y, w, h, 0.18)
  })
}

/** Torn layered posters: older faded ones under newer ones, each a ragged quad. */
function collage(ctx: Ctx, c: OverlayCell, r: Rnd) {
  within(ctx, c, (x, y, w, h) => {
    const n = 7 + Math.floor(r() * 5)
    for (let i = 0; i < n; i++) {
      const old = i < n * 0.45
      const pw = w * (0.22 + 0.2 * r()),
        ph = h * (0.4 + 0.35 * r())
      const px = x + r() * (w - pw),
        py = y + r() * (h - ph)
      ctx.save()
      ctx.translate(px + pw / 2, py + ph / 2)
      ctx.rotate((r() - 0.5) * 0.12)
      ctx.beginPath()
      const steps = 14
      for (let k = 0; k <= steps; k++) {
        const t = k / steps
        ctx.lineTo(-pw / 2 + pw * t, -ph / 2 + (r() - 0.5) * 6)
      }
      for (let k = 0; k <= steps; k++) {
        const t = k / steps
        ctx.lineTo(pw / 2 + (r() - 0.5) * 6, -ph / 2 + ph * t * (old ? 0.7 + 0.3 * r() : 1))
      }
      for (let k = 0; k <= steps; k++) {
        const t = k / steps
        ctx.lineTo(pw / 2 - pw * t, ph / 2 - (old ? r() * ph * 0.35 : (r() - 0.5) * 6))
      }
      ctx.closePath()
      ctx.clip()
      const paper = pick(r, PAPER)
      ctx.fillStyle = paper
      ctx.fillRect(-pw / 2 - 8, -ph / 2 - 8, pw + 16, ph + 16)
      const ink = pick(r, INK)
      ctx.fillStyle = ink
      ctx.fillRect(-pw / 2 - 8, -ph / 2 - 8, pw + 16, ph * 0.22)
      text(ctx, pick(r, BN_HEAD), 0, -ph / 2 + ph * 0.1, ph * 0.12, pw * 0.85, paper)
      if (r() < 0.5) silhouette(ctx, 0, ph * 0.05, pw * 0.5, '#333')
      else for (let k = 0; k < 4; k++) text(ctx, pick(r, BN_LINE), 0, -ph * 0.05 + k * ph * 0.11, ph * 0.06, pw * 0.8, '#333')
      if (old) {
        ctx.fillStyle = 'rgba(235,228,205,0.55)'
        ctx.fillRect(-pw, -ph, pw * 2, ph * 2)
      }
      ctx.restore()
    }
    grain(ctx, r, x, y, w, h, 0.22)
  })
}

/** Brush lettering with drips. */
function slogan(ctx: Ctx, c: OverlayCell, r: Rnd, i: number) {
  within(ctx, c, (x, y, w, h) => {
    const ink = ['#b3121a', '#141414', '#1b3c9c', '#0e6a32'][i % 4]
    const s = BN_SLOGAN[i % BN_SLOGAN.length]
    ctx.save()
    ctx.translate(x + w / 2, y + h * 0.45)
    ctx.rotate((r() - 0.5) * 0.04)
    text(ctx, s, 0, 0, h * 0.62, w * 0.94, ink)
    ctx.restore()
    ctx.fillStyle = ink
    for (let k = 0; k < 14; k++) {
      const dx = x + w * (0.06 + 0.88 * r()),
        dy = y + h * (0.55 + 0.1 * r())
      const len = h * (0.08 + 0.35 * r())
      ctx.fillRect(dx, dy, 1.5 + r() * 2, len)
      ctx.beginPath()
      ctx.arc(dx + 1.2, dy + len, 2, 0, Math.PI * 2)
      ctx.fill()
    }
    if (i % 2) {
      ctx.fillRect(x + w * 0.08, y + h * 0.86, w * 0.84, 4)
    }
  })
}

/** Simple painted panels: river and boat, paddy and birds, flowers, alpana pattern. */
function mural(ctx: Ctx, c: OverlayCell, r: Rnd, i: number) {
  within(ctx, c, (x, y, w, h) => {
    ctx.fillStyle = '#efe6cf'
    ctx.fillRect(x, y, w, h)
    if (i === 0) {
      const g = ctx.createLinearGradient(x, y, x, y + h * 0.6)
      g.addColorStop(0, '#79b8e0')
      g.addColorStop(1, '#f4d79a')
      ctx.fillStyle = g
      ctx.fillRect(x, y, w, h * 0.6)
      ctx.fillStyle = '#f2a33a'
      ctx.beginPath()
      ctx.arc(x + w * 0.75, y + h * 0.32, h * 0.12, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#2f7fb0'
      ctx.fillRect(x, y + h * 0.6, w, h * 0.4)
      ctx.fillStyle = '#6a3b1f'
      ctx.beginPath()
      ctx.moveTo(x + w * 0.25, y + h * 0.68)
      ctx.quadraticCurveTo(x + w * 0.4, y + h * 0.8, x + w * 0.58, y + h * 0.68)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = '#f1efe6'
      ctx.beginPath()
      ctx.moveTo(x + w * 0.42, y + h * 0.66)
      ctx.lineTo(x + w * 0.42, y + h * 0.3)
      ctx.lineTo(x + w * 0.54, y + h * 0.62)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'
      ctx.lineWidth = 2
      for (let k = 0; k < 8; k++) {
        ctx.beginPath()
        const wy = y + h * (0.78 + 0.05 * (k % 4))
        ctx.moveTo(x + r() * w, wy)
        ctx.lineTo(x + r() * w, wy)
        ctx.stroke()
      }
    } else if (i === 1) {
      ctx.fillStyle = '#a9d7ef'
      ctx.fillRect(x, y, w, h * 0.55)
      ctx.fillStyle = '#4d9a3a'
      ctx.fillRect(x, y + h * 0.55, w, h * 0.45)
      ctx.strokeStyle = '#2f6e25'
      ctx.lineWidth = 2
      for (let k = 0; k < 60; k++) {
        const bx = x + r() * w,
          by = y + h * (0.6 + 0.38 * r())
        ctx.beginPath()
        ctx.moveTo(bx, by)
        ctx.lineTo(bx + (r() - 0.5) * 6, by - 10)
        ctx.stroke()
      }
      ctx.fillStyle = '#3a6b2c'
      ctx.beginPath()
      ctx.arc(x + w * 0.2, y + h * 0.4, h * 0.18, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#5b3a22'
      ctx.fillRect(x + w * 0.19, y + h * 0.45, w * 0.02, h * 0.15)
      ctx.strokeStyle = '#222'
      ctx.lineWidth = 2
      for (let k = 0; k < 5; k++) {
        const bx = x + w * (0.45 + 0.4 * r()),
          by = y + h * (0.15 + 0.25 * r())
        ctx.beginPath()
        ctx.moveTo(bx - 8, by)
        ctx.quadraticCurveTo(bx - 4, by - 5, bx, by)
        ctx.quadraticCurveTo(bx + 4, by - 5, bx + 8, by)
        ctx.stroke()
      }
    } else if (i === 2) {
      // Rickshaw-art flowers on a deep ground.
      ctx.fillStyle = '#1d2f6b'
      ctx.fillRect(x, y, w, h)
      const petals = ['#e8384f', '#f7c331', '#f28ab2', '#ffffff', '#45b5e6']
      for (let k = 0; k < 9; k++) {
        const fx = x + w * (0.08 + 0.84 * (k / 8)),
          fy = y + h * (0.35 + 0.3 * (k % 2))
        const pr = h * (0.1 + 0.05 * r())
        ctx.fillStyle = '#2f8a3e'
        ctx.beginPath()
        ctx.ellipse(fx + pr, fy + pr * 0.6, pr * 0.8, pr * 0.3, 0.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = pick(r, petals)
        for (let p = 0; p < 8; p++) {
          const a = (p / 8) * Math.PI * 2
          ctx.beginPath()
          ctx.ellipse(fx + Math.cos(a) * pr * 0.6, fy + Math.sin(a) * pr * 0.6, pr * 0.42, pr * 0.22, a, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.fillStyle = '#f7c331'
        ctx.beginPath()
        ctx.arc(fx, fy, pr * 0.28, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.strokeStyle = '#f7c331'
      ctx.lineWidth = 6
      ctx.strokeRect(x + 6, y + 6, w - 12, h - 12)
    } else {
      // Alpana pattern: white rings and petals on terracotta.
      ctx.fillStyle = '#a8462c'
      ctx.fillRect(x, y, w, h)
      ctx.strokeStyle = '#f6eedd'
      ctx.fillStyle = '#f6eedd'
      for (let k = 0; k < 3; k++) {
        const cx = x + w * (0.2 + 0.3 * k),
          cy = y + h / 2
        for (let ring = 1; ring <= 3; ring++) {
          ctx.lineWidth = 3
          ctx.beginPath()
          ctx.arc(cx, cy, h * 0.12 * ring, 0, Math.PI * 2)
          ctx.stroke()
        }
        for (let p = 0; p < 12; p++) {
          const a = (p / 12) * Math.PI * 2
          ctx.beginPath()
          ctx.ellipse(cx + Math.cos(a) * h * 0.3, cy + Math.sin(a) * h * 0.3, h * 0.06, h * 0.025, a, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }
    // Painted border and wear.
    ctx.strokeStyle = 'rgba(40,30,20,0.6)'
    ctx.lineWidth = 3
    ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3)
    grain(ctx, r, x, y, w, h, 0.25)
  })
}

/** Soft blotches: damp tide marks, soot, betel juice spatter, drips. Darkening colours with alpha. */
function stain(ctx: Ctx, c: OverlayCell, r: Rnd, i: number) {
  within(ctx, c, (x, y, w, h) => {
    const tones = [
      [70, 58, 40],
      [40, 40, 38],
      [110, 40, 28],
      [90, 80, 55],
      [55, 60, 45],
      [30, 28, 26],
    ]
    const [cr, cg, cb] = tones[i % tones.length]
    const blobs = i === 2 ? 26 : 6
    for (let k = 0; k < blobs; k++) {
      const bx = x + w * (0.15 + 0.7 * r()),
        by = y + h * (i === 2 ? 0.2 + 0.6 * r() : 0.35 + 0.5 * r())
      const br = (i === 2 ? 0.03 + 0.06 * r() : 0.18 + 0.25 * r()) * h
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, br)
      g.addColorStop(0, `rgba(${cr},${cg},${cb},${i === 2 ? 0.8 : 0.35})`)
      g.addColorStop(i === 0 ? 0.85 : 0.6, `rgba(${cr},${cg},${cb},${i === 2 ? 0.6 : 0.18})`)
      g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`)
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.ellipse(bx, by, br * (1 + r()), br, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    if (i === 4 || i === 5) {
      // Drips running down.
      for (let k = 0; k < 10; k++) {
        const dx = x + w * (0.1 + 0.8 * r())
        const g = ctx.createLinearGradient(dx, y, dx, y + h)
        g.addColorStop(0, `rgba(${cr},${cg},${cb},0.45)`)
        g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`)
        ctx.fillStyle = g
        ctx.fillRect(dx, y + h * 0.1 * r(), 2 + 4 * r(), h * (0.5 + 0.5 * r()))
      }
    }
    if (i === 0) {
      // Tide mark: a darker rim at the top of the damp.
      ctx.strokeStyle = `rgba(${cr},${cg},${cb},0.4)`
      ctx.lineWidth = 3
      ctx.beginPath()
      for (let k = 0; k <= 20; k++) ctx.lineTo(x + (w * k) / 20, y + h * (0.32 + 0.08 * Math.sin(k * 1.7) + 0.04 * r()))
      ctx.stroke()
    }
  })
}

/** Spray stencils: a word, a phone placeholder, sometimes an arrow. */
function stencil(ctx: Ctx, c: OverlayCell, r: Rnd, i: number) {
  within(ctx, c, (x, y, w, h) => {
    const ink = ['#111111', '#13348f', '#b0141c'][i % 3]
    const bn = i % 2 === 0
    if (bn) text(ctx, BN_STENCIL[(i / 2) % BN_STENCIL.length], x + w / 2, y + h * 0.36, h * 0.36, w * 0.9, ink)
    else text(ctx, LATIN_STENCIL[(i - 1) / 2 + (i > 3 ? 2 : 0)] ?? 'TO-LET', x + w / 2, y + h * 0.36, h * 0.32, w * 0.9, ink, false)
    text(ctx, bn ? BN_PHONE : PHONE, x + w / 2, y + h * 0.74, h * 0.2, w * 0.9, ink, bn)
    // Overspray.
    ctx.fillStyle = ink
    for (let k = 0; k < 120; k++) {
      ctx.globalAlpha = 0.25 * r()
      ctx.fillRect(x + r() * w, y + r() * h, 1.5, 1.5)
    }
    ctx.globalAlpha = 1
  })
}

let cached: Promise<{ texture: T.CanvasTexture }> | null = null

/** The overlay atlas, built once and shared. With url, real art is loaded instead (same cell table). */
export function getOverlayAtlas(opts: { url?: string } = {}): Promise<{ texture: T.CanvasTexture }> {
  if (cached) return cached
  cached = (async () => {
    const canvas = document.createElement('canvas')
    canvas.width = ATLAS_W
    canvas.height = ATLAS_H
    const ctx = canvas.getContext('2d')!
    let painted = false
    if (opts.url) {
      try {
        const img = await new T.ImageLoader().loadAsync(opts.url)
        ctx.drawImage(img, 0, 0, ATLAS_W, ATLAS_H)
        painted = true
      } catch {
        painted = false
      }
    }
    if (!painted) {
      try {
        await Promise.race([
          document.fonts.load('700 48px "Noto Sans Bengali"', 'বিজ্ঞপ্তি'),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ])
      } catch {
        // fall back to strokes
      }
      bengali = document.fonts.check('700 48px "Noto Sans Bengali"', 'বিজ্ঞপ্তি')
      const r = mulberry(20261223)
      let poster_ = 0,
        slogan_ = 0,
        mural_ = 0,
        stain_ = 0,
        stencil_ = 0
      for (const c of OVERLAY_CELLS) {
        if (c.kind === 'poster') poster(ctx, c, r, poster_++)
        else if (c.kind === 'collage') collage(ctx, c, r)
        else if (c.kind === 'slogan') slogan(ctx, c, r, slogan_++)
        else if (c.kind === 'mural') mural(ctx, c, r, mural_++)
        else if (c.kind === 'stain') stain(ctx, c, r, stain_++)
        else stencil(ctx, c, r, stencil_++)
      }
    }
    const texture = new T.CanvasTexture(canvas)
    texture.colorSpace = T.SRGBColorSpace
    texture.premultiplyAlpha = true
    texture.generateMipmaps = true
    texture.minFilter = T.LinearMipmapLinearFilter
    texture.magFilter = T.LinearFilter
    texture.anisotropy = 8
    texture.userData.shared = true
    texture.name = 'wall-overlays'
    texture.needsUpdate = true
    return { texture }
  })()
  return cached
}
