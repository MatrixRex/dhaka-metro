// One canvas atlas for every printed or lit face in a station: the name band, platform
// roundels, wayfinding boards, LED departure boards, clock faces, notices and posters.
// Text is drawn in code; Bangla needs "Noto Sans Bengali" loaded before createSignAtlas runs.
import * as T from 'three'
import type { Rect } from './geom'
import { LED_BLACK, ledGrid, ledInk } from '../ledtext'

export interface SignNames {
  en: string
  bn: string
  /** the two termini, for the departure boards */
  north: { en: string; bn: string }
  south: { en: string; bn: string }
}

export interface SignAtlas {
  texture: T.CanvasTexture
  rect: Record<SignKey, Rect>
  canvas: HTMLCanvasElement
}

export type SignKey =
  | 'nameBand'
  | 'roundel'
  | 'exit'
  | 'lift'
  | 'toilet'
  | 'ledNorth'
  | 'ledSouth'
  | 'clock'
  | 'ad0'
  | 'ad1'
  | 'ad2'
  | 'ad3'
  | 'women'
  | 'noEntry'
  | 'noParking'
  | 'dropOff'
  | 'white'
  | 'black'
  | 'lamp'
  | 'green'
  | 'red'
  | 'emergency'
  | 'logo'
  | 'liftDoor'
  | 'entryA'
  | 'entryB'
  | 'entryC'
  | 'entryD'
  | 'entryE'
  | 'entryF'
  | 'entryG'
  | 'entryH'

const SIZE = 2048
const GREEN = '#0b6b57',
  DARK_GREEN = '#0a5243',
  RED = '#d7282f'

/** Pixel layout: [x, y, w, h] on the 2048² canvas (y down). */
const LAYOUT: Record<SignKey, [number, number, number, number]> = {
  nameBand: [0, 0, 2048, 256],
  roundel: [0, 256, 768, 288],
  exit: [768, 256, 640, 128],
  lift: [1408, 256, 640, 128],
  toilet: [1280, 544, 384, 160],
  logo: [1664, 544, 192, 160],
  ledNorth: [0, 704, 1024, 160],
  ledSouth: [1024, 704, 1024, 160],
  clock: [0, 864, 320, 320],
  ad0: [320, 864, 432, 320],
  ad1: [752, 864, 432, 320],
  ad2: [1184, 864, 432, 320],
  ad3: [1616, 864, 432, 320],
  women: [896, 1184, 256, 256],
  noEntry: [1152, 1184, 256, 256],
  noParking: [1408, 1184, 256, 256],
  dropOff: [1664, 1184, 256, 256],
  emergency: [1536, 1440, 512, 128],
  white: [256, 1568, 64, 64],
  black: [320, 1568, 64, 64],
  lamp: [384, 1568, 64, 64],
  green: [448, 1568, 64, 64],
  red: [512, 1568, 64, 64],
  liftDoor: [576, 1568, 256, 256],
  // street entrance signs, one per exit letter (agargaon-streetview-entrance.png)
  entryA: [768, 384, 512, 128],
  entryB: [1280, 384, 512, 128],
  entryC: [0, 544, 512, 128],
  entryD: [512, 544, 512, 128],
  entryE: [0, 1440, 512, 128],
  entryF: [512, 1440, 512, 128],
  entryG: [1024, 1440, 512, 128],
  entryH: [896, 1568, 512, 128],
}

function logo(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  // The MRT emblem as drawn in code: a red arch over a green train nose (cf. src/train.ts).
  c.save()
  c.translate(x, y)
  c.lineCap = 'round'
  c.strokeStyle = RED
  c.lineWidth = r * 0.2
  c.beginPath()
  c.arc(0, r * 0.15, r * 0.8, Math.PI * 1.02, Math.PI * 1.98)
  c.stroke()
  c.fillStyle = '#0d8a5f'
  c.beginPath()
  c.moveTo(-r * 0.8, r * 0.35)
  c.quadraticCurveTo(-r * 0.6, -r * 0.35, r * 0.25, -r * 0.3)
  c.quadraticCurveTo(r * 0.8, -r * 0.28, r * 0.85, r * 0.35)
  c.closePath()
  c.fill()
  c.fillStyle = '#fff'
  c.fillRect(-r * 0.3, -r * 0.12, r * 0.75, r * 0.16)
  c.fillStyle = RED
  c.fillRect(-r * 0.8, r * 0.36, r * 1.65, r * 0.12)
  c.restore()
}

function arrow(c: CanvasRenderingContext2D, x: number, y: number, s: number, dir: 'left' | 'right' | 'up') {
  c.save()
  c.translate(x, y)
  c.rotate(dir === 'left' ? Math.PI : dir === 'up' ? -Math.PI / 2 : 0)
  c.beginPath()
  c.moveTo(-s * 0.45, -s * 0.1)
  c.lineTo(s * 0.05, -s * 0.1)
  c.lineTo(s * 0.05, -s * 0.35)
  c.lineTo(s * 0.5, 0)
  c.lineTo(s * 0.05, s * 0.35)
  c.lineTo(s * 0.05, s * 0.1)
  c.lineTo(-s * 0.45, s * 0.1)
  c.closePath()
  c.fill()
  c.restore()
}

function fitText(c: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number) {
  c.fillText(text, x, y, maxW)
}

/** Wayfinding board: green pictogram square, Bangla over English, arrow. */
function board(c: CanvasRenderingContext2D, w: number, h: number, bn: string, en: string, pict: (c: CanvasRenderingContext2D, s: number) => void, dir: 'left' | 'right' | 'up', bn_font: string) {
  c.fillStyle = '#f6f7f2'
  c.fillRect(0, 0, w, h)
  c.fillStyle = GREEN
  c.fillRect(0, h - 10, w, 10)
  c.fillStyle = '#1b2a2a'
  arrow(c, h * 0.5, h * 0.45, h * 0.62, dir)
  c.fillStyle = GREEN
  c.fillRect(h * 0.95, h * 0.12, h * 0.68, h * 0.68)
  c.save()
  c.translate(h * 0.95 + h * 0.34, h * 0.46)
  c.fillStyle = '#fff'
  c.strokeStyle = '#fff'
  pict(c, h * 0.5)
  c.restore()
  c.fillStyle = '#1b2a2a'
  c.textAlign = 'left'
  c.font = `bold ${Math.round(h * 0.36)}px ${bn_font}`
  fitText(c, bn, h * 1.8, h * 0.46, w - h * 2)
  c.font = `${Math.round(h * 0.22)}px Arial`
  fitText(c, en, h * 1.8, h * 0.78, w - h * 2)
}

const pictExit = (c: CanvasRenderingContext2D, s: number) => {
  c.fillRect(-s * 0.5, -s * 0.5, s * 0.3, s)
  c.beginPath()
  c.arc(s * 0.15, -s * 0.32, s * 0.12, 0, Math.PI * 2)
  c.fill()
  c.lineWidth = s * 0.12
  c.beginPath()
  c.moveTo(s * 0.12, -s * 0.15)
  c.lineTo(0, s * 0.15)
  c.lineTo(s * 0.25, s * 0.48)
  c.moveTo(0, s * 0.15)
  c.lineTo(-s * 0.15, s * 0.48)
  c.moveTo(-s * 0.1, -s * 0.05)
  c.lineTo(s * 0.35, s * 0.02)
  c.stroke()
}
const pictLift = (c: CanvasRenderingContext2D, s: number) => {
  c.lineWidth = s * 0.07
  c.strokeRect(-s * 0.45, -s * 0.5, s * 0.9, s)
  c.beginPath()
  c.arc(-s * 0.15, -s * 0.22, s * 0.09, 0, Math.PI * 2)
  c.arc(s * 0.15, -s * 0.22, s * 0.09, 0, Math.PI * 2)
  c.fill()
  c.fillRect(-s * 0.25, -s * 0.08, s * 0.2, s * 0.5)
  c.fillRect(s * 0.05, -s * 0.08, s * 0.2, s * 0.5)
}

export function createSignAtlas(names: SignNames, bnFont = '"Noto Sans Bengali", "Nirmala UI", sans-serif'): SignAtlas {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const c = canvas.getContext('2d')!
  c.fillStyle = '#808080'
  c.fillRect(0, 0, SIZE, SIZE)
  const draw = (key: SignKey, f: (c: CanvasRenderingContext2D, w: number, h: number) => void) => {
    const [x, y, w, h] = LAYOUT[key]
    c.save()
    c.beginPath()
    c.rect(x, y, w, h)
    c.clip()
    c.translate(x, y)
    f(c, w, h)
    c.restore()
  }

  // Station name band over the road (ext028): white, Bangla left, emblem, English right.
  draw('nameBand', (c, w, h) => {
    c.fillStyle = '#f4f5f2'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#d9dcd8'
    c.fillRect(0, h - 12, w, 12)
    logo(c, w / 2, h * 0.52, h * 0.42)
    c.fillStyle = '#2b3236'
    c.textBaseline = 'middle'
    c.textAlign = 'right'
    c.font = `bold ${Math.round(h * 0.42)}px ${bnFont}`
    fitText(c, names.bn, w / 2 - h * 0.6, h * 0.52, w / 2 - h * 0.8)
    c.textAlign = 'left'
    c.font = `bold ${Math.round(h * 0.36)}px Arial`
    fitText(c, names.en, w / 2 + h * 0.6, h * 0.52, w / 2 - h * 0.8)
  })

  // Platform roundel (platform-10): white pill on a green ring.
  draw('roundel', (c, w, h) => {
    c.clearRect(0, 0, w, h)
    c.fillStyle = 'rgba(0,0,0,0)'
    c.fillRect(0, 0, w, h)
    const r = h / 2 - 6
    c.fillStyle = '#f7f8f5'
    c.beginPath()
    c.moveTo(r + 6, 6)
    c.lineTo(w - r - 6, 6)
    c.arc(w - r - 6, h / 2, r, -Math.PI / 2, Math.PI / 2)
    c.lineTo(r + 6, h - 6)
    c.arc(r + 6, h / 2, r, Math.PI / 2, Math.PI * 1.5)
    c.fill()
    c.strokeStyle = '#c9cec9'
    c.lineWidth = 6
    c.stroke()
    c.fillStyle = '#20302c'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = `bold ${Math.round(h * 0.3)}px ${bnFont}`
    fitText(c, names.bn, w / 2, h * 0.36, w - 2 * r)
    c.fillStyle = DARK_GREEN
    c.fillRect(w * 0.24, h * 0.56, w * 0.52, h * 0.05)
    c.fillStyle = '#20302c'
    c.font = `${Math.round(h * 0.15)}px Arial`
    fitText(c, names.en, w / 2, h * 0.76, w - 2 * r)
  })

  draw('exit', (c, w, h) => board(c, w, h, 'বাহির', 'Exit', pictExit, 'left', bnFont))
  draw('lift', (c, w, h) => board(c, w, h, 'লিফট', 'Lift', pictLift, 'up', bnFont))

  // Street entrance sign: green, the emblem on a white disc, Bangla over English, exit letter.
  for (const L of 'ABCDEFGH')
    draw(('entry' + L) as SignKey, (c, w, h) => {
      c.fillStyle = GREEN
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#fff'
      c.fillRect(0, 0, w, 5)
      c.fillRect(0, h - 5, w, 5)
      c.beginPath()
      c.arc(h * 0.52, h / 2, h * 0.36, 0, Math.PI * 2)
      c.fill()
      logo(c, h * 0.52, h * 0.55, h * 0.27)
      c.fillStyle = '#fff'
      c.textAlign = 'left'
      c.textBaseline = 'middle'
      c.font = `bold ${Math.round(h * 0.34)}px ${bnFont}`
      fitText(c, names.bn, h * 1.0, h * 0.34, w - h * 2.0)
      c.font = `bold ${Math.round(h * 0.24)}px Arial`
      fitText(c, names.en, h * 1.0, h * 0.74, w - h * 2.0)
      // exit letter in a white square
      c.fillStyle = '#fff'
      c.fillRect(w - h * 0.88, h * 0.14, h * 0.72, h * 0.72)
      c.fillStyle = GREEN
      c.textAlign = 'center'
      c.font = `bold ${Math.round(h * 0.6)}px Arial`
      c.fillText(L, w - h * 0.52, h * 0.53)
    })

  const greenSign = (bn: string, en: string, pict: (c: CanvasRenderingContext2D, s: number) => void) => (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = GREEN
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#fff'
    c.fillRect(h * 0.18, h * 0.18, h * 0.64, h * 0.64)
    c.save()
    c.translate(h * 0.5, h * 0.5)
    c.fillStyle = GREEN
    c.strokeStyle = GREEN
    pict(c, h * 0.5)
    c.restore()
    c.fillStyle = '#fff'
    c.textAlign = 'left'
    c.textBaseline = 'middle'
    c.font = `bold ${Math.round(h * 0.34)}px ${bnFont}`
    fitText(c, bn, h * 1.05, h * 0.38, w - h * 1.2)
    c.font = `${Math.round(h * 0.2)}px Arial`
    fitText(c, en, h * 1.05, h * 0.74, w - h * 1.2)
  }
  draw('toilet', greenSign('টয়লেট', 'Toilet', (c, s) => {
    c.beginPath()
    c.arc(-s * 0.22, -s * 0.32, s * 0.1, 0, Math.PI * 2)
    c.arc(s * 0.22, -s * 0.32, s * 0.1, 0, Math.PI * 2)
    c.fill()
    c.fillRect(-s * 0.32, -s * 0.18, s * 0.2, s * 0.62)
    c.beginPath()
    c.moveTo(s * 0.22, -s * 0.2)
    c.lineTo(s * 0.4, s * 0.2)
    c.lineTo(s * 0.04, s * 0.2)
    c.fill()
    c.fillRect(s * 0.14, s * 0.2, s * 0.16, s * 0.25)
  }))
  draw('logo', (c, w, h) => {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, w, h)
    logo(c, w / 2, h / 2, h * 0.38)
  })

  // LED departure boards (int013, platform-10): amber dot text on black.
  const led = (dest: { en: string; bn: string }, time: string) => (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = LED_BLACK
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#9a9a9a'
    c.font = `${Math.round(h * 0.13)}px Arial`
    c.textAlign = 'left'
    c.textBaseline = 'middle'
    c.fillText('গন্তব্য/Destination', 18, h * 0.13)
    c.textAlign = 'right'
    c.fillText('সময়/Time', w - 18, h * 0.13)
    ledInk(c, () => {
      c.textAlign = 'left'
      c.font = `bold ${Math.round(h * 0.3)}px ${bnFont}`
      c.fillText(dest.bn, 18, h * 0.42, w * 0.6)
      c.font = `bold ${Math.round(h * 0.26)}px Arial`
      c.fillText(dest.en, 18, h * 0.76, w * 0.6)
      c.textAlign = 'right'
      c.font = `bold ${Math.round(h * 0.36)}px "Courier New", monospace`
      c.fillText(time, w - 18, h * 0.58)
    })
    ledGrid(c, 0, 0, w, h)
  }
  draw('ledNorth', led(names.north, '11:20'))
  draw('ledSouth', led(names.south, '11:24'))

  draw('clock', (c, w, h) => {
    const r = w / 2
    c.clearRect(0, 0, w, h)
    c.fillStyle = '#1c1f22'
    c.beginPath()
    c.arc(r, r, r - 2, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#fbfbf8'
    c.beginPath()
    c.arc(r, r, r * 0.9, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#1c1f22'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = `${Math.round(r * 0.2)}px Arial`
    for (let i = 1; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2
      c.fillText(String(i), r + Math.cos(a) * r * 0.7, r + Math.sin(a) * r * 0.7)
    }
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2
      const l = i % 5 ? 0.04 : 0.08
      c.lineWidth = i % 5 ? 2 : 4
      c.strokeStyle = '#1c1f22'
      c.beginPath()
      c.moveTo(r + Math.cos(a) * r * 0.86, r + Math.sin(a) * r * 0.86)
      c.lineTo(r + Math.cos(a) * r * (0.86 - l), r + Math.sin(a) * r * (0.86 - l))
      c.stroke()
    }
    // the hands are geometry, turned by the shared clock uniform (materials.ts)
  })

  // Posters on the platform screen doors. Made-up public messages, no real brands.
  const posters: [string, string, string, string][] = [
    ['#e8f1f8', '#d8322b', 'মেট্রোরেল', 'সময় বাঁচায়'],
    ['#c9262f', '#ffffff', 'লাইন ৬', 'Every 8 minutes'],
    ['#1f6fb2', '#ffffff', 'র‍্যাপিড পাস', 'Tap in · Tap out'],
    ['#f3c63b', '#1b2a2a', 'নিরাপদ যাত্রা', 'Stand behind the line'],
  ]
  ;(['ad0', 'ad1', 'ad2', 'ad3'] as SignKey[]).forEach((key, i) => {
    const [bg, fg, bn, en] = posters[i]
    draw(key, (c, w, h) => {
      c.fillStyle = bg
      c.fillRect(0, 0, w, h)
      c.fillStyle = fg
      c.globalAlpha = 0.18
      c.beginPath()
      c.arc(w * 0.85, h * 0.2, h * 0.5, 0, Math.PI * 2)
      c.fill()
      c.globalAlpha = 1
      c.textAlign = 'left'
      c.textBaseline = 'middle'
      c.font = `bold ${Math.round(h * 0.2)}px ${bnFont}`
      c.fillText(bn, w * 0.08, h * 0.42, w * 0.84)
      c.font = `bold ${Math.round(h * 0.1)}px Arial`
      c.fillText(en, w * 0.08, h * 0.66, w * 0.84)
      logo(c, w * 0.86, h * 0.84, h * 0.1)
    })
  })

  draw('women', (c, w, h) => {
    c.fillStyle = '#c8264f'
    c.fillRect(0, 0, w, h)
    c.strokeStyle = '#fff'
    c.lineWidth = 4
    c.strokeRect(w * 0.12, h * 0.08, w * 0.76, h * 0.46)
    c.fillStyle = '#fff'
    for (const [x, s] of [
      [0.35, 1],
      [0.5, 1.25],
      [0.65, 0.9],
    ]) {
      c.beginPath()
      c.arc(w * x, h * (0.2 - 0.02 * s), w * 0.035 * s, 0, Math.PI * 2)
      c.fill()
      c.fillRect(w * (x - 0.035 * s), h * 0.25, w * 0.07 * s, h * 0.22 * s)
    }
    c.textAlign = 'center'
    c.font = `bold ${Math.round(h * 0.07)}px ${bnFont}`
    c.fillText('প্রথম কোচ শুধুমাত্র মহিলাদের', w / 2, h * 0.67, w * 0.9)
    c.font = `${Math.round(h * 0.055)}px Arial`
    c.fillText('First coach reserved for women', w / 2, h * 0.82, w * 0.9)
  })
  draw('noEntry', (c, w, h) => {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, w, h)
    c.fillStyle = RED
    c.beginPath()
    c.arc(w / 2, h / 2, w * 0.42, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#fff'
    c.fillRect(w * 0.18, h * 0.44, w * 0.64, h * 0.12)
  })
  draw('noParking', (c, w, h) => {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#d82b2b'
    c.beginPath()
    c.arc(w / 2, h * 0.42, w * 0.36, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#1f55b8'
    c.beginPath()
    c.arc(w / 2, h * 0.42, w * 0.28, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = '#d82b2b'
    c.lineWidth = w * 0.07
    c.beginPath()
    c.moveTo(w * 0.3, h * 0.22)
    c.lineTo(w * 0.7, h * 0.62)
    c.stroke()
    c.fillStyle = GREEN
    c.fillRect(0, h * 0.82, w, h * 0.18)
  })
  draw('dropOff', (c, w, h) => {
    c.fillStyle = GREEN
    c.fillRect(0, 0, w, h)
    c.strokeStyle = '#fff'
    c.lineWidth = 6
    c.strokeRect(w * 0.08, h * 0.08, w * 0.84, h * 0.6)
    c.fillStyle = '#fff'
    c.fillRect(w * 0.45, h * 0.35, w * 0.35, h * 0.15)
    c.fillRect(w * 0.52, h * 0.27, w * 0.2, h * 0.1)
    c.beginPath()
    c.arc(w * 0.3, h * 0.25, w * 0.05, 0, Math.PI * 2)
    c.fill()
    c.fillRect(w * 0.26, h * 0.32, w * 0.08, h * 0.3)
    c.textAlign = 'center'
    c.font = `bold ${Math.round(h * 0.1)}px ${bnFont}`
    c.fillText('নামা / উঠা', w / 2, h * 0.8)
    c.font = `${Math.round(h * 0.07)}px Arial`
    c.fillText('Drop Off / Pick Up', w / 2, h * 0.92)
  })
  draw('emergency', (c, w, h) => {
    c.fillStyle = GREEN
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#fff'
    c.textBaseline = 'middle'
    c.font = `bold ${Math.round(h * 0.36)}px ${bnFont}`
    c.fillText('জরুরি বহির্গমন', h * 0.3, h * 0.4, w * 0.6)
    c.font = `${Math.round(h * 0.2)}px Arial`
    c.fillText('Emergency Exit', h * 0.3, h * 0.76)
    arrow(c, w - h * 0.6, h / 2, h * 0.6, 'up')
  })
  draw('white', (c, w, h) => {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, w, h)
  })
  draw('black', (c, w, h) => {
    c.fillStyle = '#111416'
    c.fillRect(0, 0, w, h)
  })
  draw('lamp', (c, w, h) => {
    c.fillStyle = '#fffbf1'
    c.fillRect(0, 0, w, h)
  })
  draw('green', (c, w, h) => {
    c.fillStyle = GREEN
    c.fillRect(0, 0, w, h)
  })
  draw('red', (c, w, h) => {
    c.fillStyle = '#b8262a'
    c.fillRect(0, 0, w, h)
  })
  draw('liftDoor', (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0)
    g.addColorStop(0, '#9da3a6')
    g.addColorStop(0.5, '#d6dadb')
    g.addColorStop(1, '#a3a9ac')
    c.fillStyle = g
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#3a4044'
    c.fillRect(w / 2 - 2, 0, 4, h)
    c.fillStyle = 'rgba(30,40,45,0.6)'
    c.fillRect(w * 0.15, h * 0.12, w * 0.25, h * 0.5)
    c.fillRect(w * 0.6, h * 0.12, w * 0.25, h * 0.5)
  })

  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 8
  texture.flipY = true
  const rect = {} as Record<SignKey, Rect>
  for (const k of Object.keys(LAYOUT) as SignKey[]) {
    const [x, y, w, h] = LAYOUT[k]
    // half-texel inset against bleeding from neighbours
    const e = 1.5
    rect[k] = [(x + e) / SIZE, 1 - (y + h - e) / SIZE, (x + w - e) / SIZE, 1 - (y + e) / SIZE]
  }
  return { texture, rect, canvas }
}
