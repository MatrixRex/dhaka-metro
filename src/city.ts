// Meshes for the mapped city: buildings, roads, water, parks and trees.
import * as T from 'three'
import { BUILDING, GREEN, ROAD, WATER, type Corridor, type Feature } from './corridor'
import { patch, reflect } from './nightlight'

export const GROUND = -14
const BAY = 3.2,
  FLOOR = 3.2,
  SHOP = 3.6

const tints = [
  '#ffedda',
  '#edc8a1',
  '#ecebdc',
  '#dabab2',
  '#f9efe0',
  '#d2d6cc',
  '#c78970',
  '#f2d6c1',
  '#d7d6ba',
  '#c2d5d7',
].map((c) => new T.Color(c))
// Average colour of each facade texture, for the untextured far blocks.
const shade = ['#b0aaa2', '#a7a29b', '#a8a39c', '#b6b1a8', '#557b91', '#a05340', '#bdb8ae'].map(
  (c) => new T.Color(c),
)
const roofs = ['#baa995', '#a9a49a', '#c4b8a2', '#9d8f80'].map((c) => new T.Color(c))
const white = new T.Color('#ffffff'),
  hut = new T.Color('#cfc8b8'),
  tank = new T.Color('#4d4b47'),
  marking = new T.Color('#d9d6c8'),
  path = new T.Color('#aba392')

/** A stable number from a position, for details that are not in the data. */
function hash(x: number, z: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return n - Math.floor(n)
}

function canvas(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  paint(el.getContext('2d')!)
  const tex = new T.CanvasTexture(el)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  return tex
}

let seed = 601
function rand() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}
function pick<V>(a: V[]) {
  return a[Math.floor(rand() * a.length)]
}

function acUnit(c: CanvasRenderingContext2D, x: number, y: number) {
  c.fillStyle = '#615f5a'
  c.fillRect(x, y, 36, 24)
  c.fillStyle = '#e7e4db'
  c.fillRect(x + 2, y + 2, 32, 20)
  c.fillStyle = '#8c918f'
  c.beginPath()
  c.arc(x + 24, y + 12, 8, 0, 7)
  c.fill()
  c.strokeStyle = '#4a504f'
  c.lineWidth = 1.5
  c.beginPath()
  c.arc(x + 24, y + 12, 5, 0, 7)
  c.stroke()
  c.fillStyle = '#6c7271'
  for (let k = 0; k < 5; k++) c.fillRect(x + 5, y + 5 + k * 4, 12, 2)
  c.fillStyle = '#56534d'
  c.fillRect(x + 2, y + 24, 4, 5)
  c.fillRect(x + 30, y + 24, 4, 5)
  c.fillStyle = 'rgba(52,47,40,.13)'
  c.fillRect(x + 7, y + 28, 22, 12)
}

/** Four bays by six floors, styled by building kind. */
function facadeTexture(style: number, plaster: T.MeshStandardMaterial) {
  return canvas(512, 768, (c) => {
    const glass = style === 4,
      brick = style === 5,
      concrete = style === 3 || style === 6,
      residential = style <= 2
    c.fillStyle = glass ? '#6f93a4' : brick ? '#c7b6a3' : concrete ? (style === 3 ? '#d2cfc6' : '#c8c4b9') : '#fffcf7'
    c.fillRect(0, 0, 512, 768)

    if (brick) {
      // Running bond brickwork with slightly varied fired clay tones.
      const rows = 77,
        bh = 10
      for (let r = 0; r < rows; r++) {
        const y = r * bh,
          off = (r % 2) * 13
        for (let x = -26; x < 512; x += 26) {
          c.fillStyle = pick(['#9c4b3b', '#a65340', '#8f4134', '#b05a45', '#94473a', '#a04f3d'])
          c.fillRect(x + off + 1, y + 1, 24, bh - 2)
        }
      }
      // Concrete floor bands and corner piers.
      for (let j = 0; j < 6; j++) {
        const y = j * 128
        c.fillStyle = '#d9d0bf'
        c.fillRect(0, y + 108, 512, 15)
        c.fillStyle = 'rgba(50,38,30,.25)'
        c.fillRect(0, y + 123, 512, 5)
      }
      c.fillStyle = '#ddd5c5'
      c.fillRect(0, 0, 9, 768)
      c.fillRect(503, 0, 9, 768)
    } else if (concrete) {
      c.globalAlpha = 0.28
      c.drawImage(plaster.map!.image as HTMLImageElement, 0, 0, 512, 768)
      c.globalAlpha = 1
      // Concrete panels, floor slab edges and weathering.
      for (let j = 0; j < 6; j++) {
        const y = j * 128
        c.fillStyle = style === 3 ? 'rgba(232,230,222,.75)' : 'rgba(222,219,210,.8)'
        c.fillRect(0, y + 108, 512, 14)
        c.fillStyle = 'rgba(70,66,58,.22)'
        c.fillRect(0, y + 122, 512, 6)
        c.fillRect(0, y, 512, 3)
      }
      for (let i = 0; i <= 4; i++) {
        const x = i * 128
        c.fillStyle = style === 3 ? 'rgba(225,222,213,.9)' : 'rgba(214,210,200,.9)'
        c.fillRect(x - 7, 0, 15, 768)
        c.fillStyle = 'rgba(70,66,58,.25)'
        c.fillRect(x + 8, 0, 3, 768)
        c.fillStyle = 'rgba(255,253,247,.5)'
        c.fillRect(x - 6, 0, 2, 768)
      }
    } else if (residential) {
      c.globalAlpha = 0.72
      c.drawImage(plaster.map!.image as HTMLImageElement, 0, 0, 512, 768)
      c.globalAlpha = 1
    }

    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 4; i++) {
        const x = i * 128,
          y = j * 128
        if (glass) {
          // Curtain wall: tinted panes, spandrels and aluminium mullions.
          const gx = x + 3,
            gy = y + 6,
            gw = 122,
            gh = 116
          c.fillStyle = pick(['#3f6e86', '#4d7f97', '#5a8ea4', '#45738a', '#6396aa'])
          c.fillRect(gx, gy, gw, gh)
          c.fillStyle = 'rgba(215,235,242,.16)'
          c.beginPath()
          c.moveTo(gx, gy + gh * 0.55)
          c.lineTo(gx + gw * 0.6, gy)
          c.lineTo(gx + gw * 0.85, gy)
          c.lineTo(gx + gw * 0.12, gy + gh)
          c.lineTo(gx, gy + gh)
          c.closePath()
          c.fill()
          if (rand() < 0.42) {
            c.fillStyle = pick(['rgba(236,231,214,.55)', 'rgba(197,206,204,.5)', 'rgba(226,214,190,.45)'])
            c.fillRect(gx + 4, gy + 4, gw - 8, 10 + rand() * 24)
          }
          c.strokeStyle = 'rgba(28,46,58,.55)'
          c.lineWidth = 2
          c.beginPath()
          c.moveTo(gx + gw / 2, gy)
          c.lineTo(gx + gw / 2, gy + gh)
          c.moveTo(gx, gy + gh * 0.42)
          c.lineTo(gx + gw, gy + gh * 0.42)
          c.stroke()
          c.fillStyle = '#aebcbf'
          c.fillRect(x, y + 4, 4, 120)
          c.fillRect(x + 62, y + 6, 3, 112)
          c.fillStyle = '#93a2a6'
          c.fillRect(x, y + 52, 128, 3)
          c.fillStyle = '#5c6a70'
          c.fillRect(x, y, 128, 6)
          c.fillStyle = '#c5d0d2'
          c.fillRect(x, y, 128, 2)
          continue
        }
        if (brick) {
          // Tall stone-trimmed windows in the brick wall.
          const w = 68,
            h = 78,
            x0 = x + (128 - w) / 2,
            y0 = y + 16
          c.fillStyle = '#dcd3c1'
          c.fillRect(x0 - 8, y0 - 9, w + 16, h + 20)
          c.fillStyle = 'rgba(60,45,35,.3)'
          c.fillRect(x0 - 10, y0 + h + 11, w + 20, 4)
          c.fillStyle = '#dfd7c6'
          c.fillRect(x0 - 11, y0 + h + 7, w + 22, 6)
          c.fillStyle = pick(['#2e3d45', '#344750', '#26343b', '#3c5059'])
          c.fillRect(x0, y0, w, h)
          c.fillStyle = 'rgba(190,210,214,.26)'
          c.beginPath()
          c.moveTo(x0, y0 + h * 0.5)
          c.lineTo(x0 + w * 0.55, y0)
          c.lineTo(x0 + w * 0.8, y0)
          c.lineTo(x0 + w * 0.2, y0 + h)
          c.lineTo(x0, y0 + h)
          c.closePath()
          c.fill()
          if (rand() < 0.3) {
            c.fillStyle = 'rgba(232,216,189,.55)'
            c.fillRect(x0 + 3, y0 + 3, w * 0.42, h * 0.86)
          }
          c.fillStyle = '#d8cfbd'
          c.fillRect(x0 + w / 2 - 2, y0, 4, h)
          c.fillRect(x0, y0 + h * 0.5 - 2, w, 4)
          c.fillRect(x0, y0, w, 5)
          c.fillStyle = 'rgba(20,16,14,.35)'
          c.fillRect(x0, y0, w, 7)
          continue
        }
        if (concrete) {
          if (style === 3) {
            // Narrow paired vertical windows between concrete fins.
            for (const k of [0, 1]) {
              const wx = x + 28 + k * 44,
                wy = y + 18,
                ww = 26,
                wh = 78
              c.fillStyle = '#6f6d66'
              c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4)
              c.fillStyle = pick(['#334957', '#2b3d48', '#3e5765', '#49626e'])
              c.fillRect(wx, wy, ww, wh)
              c.fillStyle = 'rgba(206,224,228,.2)'
              c.fillRect(wx + 2, wy + 2, ww * 0.4, wh * 0.8)
              c.fillStyle = '#4a4843'
              c.fillRect(wx + ww / 2 - 1, wy, 2, wh)
              c.fillRect(wx, wy + wh * 0.5, ww, 2)
              c.fillStyle = '#e4e1d8'
              c.fillRect(wx - 4, wy - 8, ww + 8, 6)
            }
          } else {
            // Ribbon windows under projecting concrete sunshades.
            const wx = x + 17,
              wy = y + 20,
              ww = 94,
              wh = 66
            c.fillStyle = '#6c6a63'
            c.fillRect(wx - 3, wy - 3, ww + 6, wh + 6)
            c.fillStyle = pick(['#344b59', '#2c3f4a', '#3d5664', '#4b6572'])
            c.fillRect(wx, wy, ww, wh)
            c.fillStyle = 'rgba(208,226,230,.2)'
            c.fillRect(wx + 4, wy + 4, ww * 0.35, wh * 0.75)
            c.fillStyle = '#55534d'
            for (let k = 1; k < 4; k++) c.fillRect(wx + (ww * k) / 4 - 1, wy, 2, wh)
            c.fillRect(wx, wy + wh * 0.55, ww, 2)
            if (rand() < 0.3) {
              c.fillStyle = 'rgba(230,222,200,.5)'
              c.fillRect(wx + 4, wy + 4, ww * 0.3, wh - 8)
            }
            c.fillStyle = '#e2dfd5'
            c.fillRect(wx - 8, wy - 10, ww + 16, 7)
            c.fillStyle = 'rgba(60,56,48,.28)'
            c.fillRect(wx - 8, wy - 3, ww + 16, 3)
          }
          continue
        }

        // Residential plaster: balconies, grilles, AC units, curtains and washing.
        const balcony = (style === 1 && i % 2 === 0) || (style === 2 && i % 2 === 1)
        const w = balcony ? 112 : style === 0 ? 78 : 86
        const h = balcony ? 96 : 72
        const x0 = x + (128 - w) / 2,
          y0 = y + (balcony ? 16 : 22)
        c.fillStyle = '#c4bcb3'
        c.fillRect(x0 - 4, y0 - 4, w + 8, h + 10)
        c.fillStyle = pick(['#385163', '#263945', '#405563', '#5d6f7a', '#2a3338'])
        c.fillRect(x0, y0, w, h)
        if (rand() < 0.44) {
          // Curtains half drawn across the glass.
          c.fillStyle = pick(['#d9d2c0', '#c9b79c', '#93a7a8', '#e6dcc4', '#b0a596'])
          const cw = w * (0.25 + rand() * 0.35)
          c.fillRect(x0 + 1, y0 + 1, cw, h - 2)
          if (rand() < 0.5) c.fillRect(x0 + w - cw * 0.7 - 1, y0 + 1, cw * 0.7, h - 2)
        } else if (rand() < 0.28) {
          // Lit room or ceiling light inside.
          c.fillStyle = 'rgba(244,220,160,.5)'
          c.fillRect(x0 + 4, y0 + h * 0.35, w - 8, h * 0.35)
        }
        c.fillStyle = 'rgba(14,17,22,.4)'
        c.fillRect(x0, y0, w, 7)
        c.fillStyle = '#a8a9a3'
        c.fillRect(x0 + w * 0.5 - 1, y0, 2, h)
        c.fillRect(x0, y0 + h * 0.52, w, 2)

        // Iron window grilles: bars, rails and a projecting sill cage.
        const grille = style === 2 || (style === 1 && rand() < 0.55) || (style === 0 && rand() < 0.4)
        if (grille && !balcony) {
          c.fillStyle = '#2c3337'
          for (let q = x0 + 4; q < x0 + w - 2; q += 9) c.fillRect(q, y0 + 2, 2, h - 4)
          c.fillRect(x0, y0 + 2, w, 3)
          c.fillRect(x0, y0 + h * 0.58, w, 3)
          if (style === 2) {
            c.fillRect(x0 - 3, y0 - 2, 3, h + 8)
            c.fillRect(x0 + w, y0 - 2, 3, h + 8)
            c.fillRect(x0 - 3, y0 + h + 3, w + 6, 3)
            c.fillStyle = '#d6d2c6'
            c.fillRect(x0 - 7, y0 + h + 6, w + 14, 8)
          }
        }
        if (balcony) {
          // Railing, balusters, sometimes a security cage and drying clothes.
          c.fillStyle = '#2d3337'
          for (let q = x0 + 2; q < x0 + w; q += 9) c.fillRect(q, y0 + 52, 2, 28)
          c.fillRect(x0 - 2, y0 + 50, w + 4, 3)
          c.fillRect(x0 - 2, y0 + 79, w + 4, 3)
          if (style === 2) {
            c.fillRect(x0 - 4, y0 - 2, 3, 92)
            c.fillRect(x0 + w + 1, y0 - 2, 3, 92)
            c.fillRect(x0 - 4, y0 - 2, w + 8, 3)
          }
          c.fillStyle = '#dedcd1'
          c.fillRect(x0 - 8, y0 + 82, w + 16, 15)
          c.fillStyle = 'rgba(60,55,48,.18)'
          c.fillRect(x0 - 8, y0 + 97, w + 16, 4)
          if (rand() < 0.42) {
            const col = pick(['#ad4343', '#197992', '#df8934', '#f0ece2', '#5c8a4b', '#7c4e8c'])
            const cx = x0 + 6 + rand() * (w - 42)
            c.fillStyle = col
            c.fillRect(cx, y0 + 56, 24 + rand() * 12, 26)
            c.fillStyle = 'rgba(255,255,255,.22)'
            c.fillRect(cx + 3, y0 + 59, 6, 18)
          }
        }
        // Split air-conditioner unit on most floors.
        const acChance = style === 2 ? 0.56 : style === 1 ? 0.44 : 0.34
        if (rand() < acChance) {
          const ax = balcony ? x + 114 : x0 + w - 28
          acUnit(c, Math.min(500, ax), y0 + h + 8)
        }
        // Floor slab shadow.
        c.fillStyle = 'rgba(28,29,34,.2)'
        c.fillRect(x, y, 128, 6)
      }

    if (residential) {
      for (let k = 0; k < 2600; k++) {
        c.fillStyle = 'rgba(20,19,16,.055)'
        c.fillRect(rand() * 512, rand() * 768, rand() * 4, rand() * 10)
      }
      // Rain streaks below sills and along the parapet.
      for (let k = 0; k < 46; k++) {
        const sx = rand() * 512,
          sy = Math.floor(rand() * 6) * 128 + 100
        c.fillStyle = 'rgba(54,48,40,.07)'
        c.fillRect(sx, sy, 2 + rand() * 4, 10 + rand() * 22)
      }
    } else if (concrete || brick) {
      for (let k = 0; k < 34; k++) {
        c.fillStyle = 'rgba(36,32,27,.07)'
        c.fillRect(rand() * 512, Math.floor(rand() * 6) * 128 + 112, 3 + rand() * 5, 8 + rand() * 18)
      }
    }
  })
}
/** The facade's window panes alone, white on black, for the light they give after dark.
 *  It follows facadeTexture's layout at a quarter of the size and must not use rand(). */
function glowTexture(style: number) {
  return canvas(128, 192, (c) => {
    c.fillStyle = '#000'
    c.fillRect(0, 0, 128, 192)
    c.scale(0.25, 0.25)
    const pane = (x: number, y: number, w: number, h: number) => {
      c.fillStyle = '#fff'
      c.fillRect(x, y, w, h)
    }
    const dim = (x: number, y: number, w: number, h: number, a = 0.6) => {
      c.fillStyle = 'rgba(0,0,0,' + a + ')'
      c.fillRect(x, y, w, h)
    }
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 4; i++) {
        const x = i * 128,
          y = j * 128
        if (style === 4) {
          pane(x + 6, y + 10, 116, 108)
          dim(x + 62, y + 6, 4, 116, 1)
          dim(x, y + 52, 128, 5, 0.8)
        } else if (style === 5) {
          pane(x + 30, y + 21, 68, 73)
          dim(x + 62, y + 16, 4, 78, 1)
          dim(x + 30, y + 53, 68, 4, 1)
        } else if (style === 3) {
          pane(x + 28, y + 18, 26, 78)
          pane(x + 72, y + 18, 26, 78)
          dim(x + 28, y + 57, 70, 3, 1)
        } else if (style === 6) {
          pane(x + 17, y + 20, 94, 66)
          for (let k = 1; k < 4; k++) dim(x + 17 + (94 * k) / 4 - 1, y + 20, 3, 66, 1)
        } else {
          const balcony = (style === 1 && i % 2 === 0) || (style === 2 && i % 2 === 1)
          const w = balcony ? 112 : style === 0 ? 78 : 86,
            h = balcony ? 96 : 72,
            x0 = x + (128 - w) / 2,
            y0 = y + (balcony ? 16 : 22)
          pane(x0, y0, w, h)
          // A curtain to one side, then frames and railings against the light.
          dim((i + j) % 2 ? x0 : x0 + w * 0.6, y0, w * (0.2 + ((i * 3 + j) % 3) * 0.1), h, 0.45)
          dim(x0 + w * 0.5 - 2, y0, 4, h, 1)
          dim(x0, y0 + h * 0.52, w, 4, 1)
          if (balcony) {
            dim(x0, y0 + 50, w, 46, 0.55)
            for (let q = x0 + 2; q < x0 + w; q += 9) dim(q, y0 + 52, 3, 28, 1)
          } else if (style === 2) for (let q = x0 + 4; q < x0 + w - 2; q += 9) dim(q, y0, 2, h, 0.8)
        }
      }
  })
}

/** Ground floor: shutters and blank signboards, four bays wide. */
function shopTexture() {
  return canvas(512, 128, (c) => {
    c.fillStyle = '#b7aea0'
    c.fillRect(0, 0, 512, 128)
    for (let i = 0; i < 4; i++) {
      const x = i * 128
      // A plain coloured signboard with an empty panel: no lettering or brands.
      const board = pick(['#2f6f63', '#a8433a', '#28527a', '#c39a3b', '#d9d5c9', '#6d3f68'])
      c.fillStyle = board
      c.fillRect(x + 6, 8, 116, 30)
      c.fillStyle = 'rgba(255,255,255,.16)'
      c.fillRect(x + 11, 13, 106, 20)
      c.fillStyle = pick(['#f0ece2', '#e7d7a8', '#cddbe0'])
      c.fillRect(x + 28, 18, 72, 10)
      const open = rand() < 0.6
      c.fillStyle = open ? '#2a2d2f' : '#7e8588'
      c.fillRect(x + 10, 42, 108, 86)
      c.fillStyle = open ? '#8a7a5c' : '#666d71'
      for (let y = 48; y < 128; y += open ? 26 : 9) c.fillRect(x + 12, y, 104, open ? 7 : 2)
      if (open && rand() < 0.5) {
        // Goods stacked inside the open shop.
        c.fillStyle = pick(['#c76b3b', '#3f7d8c', '#d4b04a', '#8f4c6c'])
        for (let k = 0; k < 4; k++) c.fillRect(x + 16 + k * 24, 62 + (k % 2) * 16, 18, 24)
      }
      c.fillStyle = 'rgba(20,18,15,.25)'
      c.fillRect(x + 4, 4, 120, 4)
    }
  })
}

/** A triangle list with its own vertex colours. */
class Soup {
  position: number[] = []
  normal: number[] = []
  uv: number[] = []
  color: number[] = []
  index: number[] = []
  /** Given to every vertex added from now on, to vary which windows of a building are lit. */
  seed = 0
  glowSeed: number[] = []
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: T.Color) {
    this.position.push(x, y, z)
    this.normal.push(nx, ny, nz)
    this.uv.push(u, v)
    this.color.push(c.r, c.g, c.b)
    this.glowSeed.push(this.seed)
    return this.position.length / 3 - 1
  }
  /** An upright face from a to b, facing left of that direction seen from above. */
  wall(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, u0: number, u1: number, v1: number, c: T.Color) {
    const len = Math.hypot(bx - ax, bz - az) || 1,
      nx = -(bz - az) / len,
      nz = (bx - ax) / len
    const i = this.vertex(ax, y0, az, nx, 0, nz, u0, 0, c)
    this.vertex(bx, y0, bz, nx, 0, nz, u1, 0, c)
    this.vertex(bx, y1, bz, nx, 0, nz, u1, v1, c)
    this.vertex(ax, y1, az, nx, 0, nz, u0, v1, c)
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  /** A flat polygon with holes, facing up. */
  cap(rings: Float32Array[], ox: number, oz: number, y: number, c: T.Color) {
    const [contour, ...holes] = rings.map((r) =>
      Array.from({ length: r.length / 2 }, (_, i) => new T.Vector2(r[i * 2] - ox, r[i * 2 + 1] - oz)),
    )
    const faces = T.ShapeUtils.triangulateShape(contour, holes)
    const points = contour.concat(...holes)
    const base = this.position.length / 3
    for (const p of points) this.vertex(p.x, y, p.y, 0, 1, 0, p.x, p.y, c)
    for (const [i, j, k] of faces) {
      const a = points[i],
        b = points[j],
        d = points[k]
      const up = (b.y - a.y) * (d.x - a.x) - (b.x - a.x) * (d.y - a.y) > 0
      this.index.push(base + i, base + (up ? j : k), base + (up ? k : j))
    }
  }
  solid(geometry: T.BufferGeometry, x: number, y: number, z: number, sx: number, sy: number, sz: number, c: T.Color, turn = 0) {
    const p = geometry.attributes.position,
      n = geometry.attributes.normal,
      cos = Math.cos(turn),
      sin = Math.sin(turn)
    const base = this.position.length / 3
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i) * sx,
        pz = p.getZ(i) * sz,
        nx = n.getX(i) / sx,
        ny = n.getY(i) / sy,
        nz = n.getZ(i) / sz,
        l = Math.hypot(nx, ny, nz) || 1
      this.vertex(
        x + px * cos + pz * sin,
        y + p.getY(i) * sy,
        z - px * sin + pz * cos,
        (nx * cos + nz * sin) / l,
        ny / l,
        (nz * cos - nx * sin) / l,
        0,
        0,
        c,
      )
    }
    const index = geometry.index
    for (let i = 0; i < (index?.count ?? p.count); i++) this.index.push(base + (index ? index.getX(i) : i))
  }
  mesh(group: T.Group, material: T.Material, order = 0) {
    if (!this.index.length) return
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.position, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normal, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(this.color, 3))
    g.setAttribute('glowSeed', new T.Float32BufferAttribute(this.glowSeed, 1))
    g.setIndex(
      this.position.length / 3 > 65535
        ? new T.Uint32BufferAttribute(this.index, 1)
        : new T.Uint16BufferAttribute(this.index, 1),
    )
    const mesh = new T.Mesh(g, material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    return mesh
  }
}

export function cityMeshes(corridor: Corridor, plaster: T.MeshStandardMaterial, asphalt: T.Material) {
  // Styles 0-2 residential plaster, 3 and 6 concrete, 4 glass curtain wall, 5 red brick.
  const facades = [0, 1, 2, 3, 4, 5, 6].map((type) => {
    const map = facadeTexture(type, plaster)
    const glow = { emissive: 0xffffff, emissiveMap: glowTexture(type) }
    if (type === 4)
      return reflect(new T.MeshStandardMaterial({
        map,
        ...glow,
        // Whole walls of panes would outshine everything else at full strength.
        emissiveIntensity: 0.3,
        metalness: 0.32,
        roughness: 0.27,
        vertexColors: true,
      }))
    return new T.MeshStandardMaterial({
      map,
      ...glow,
      normalMap: type === 5 ? null : plaster.normalMap,
      normalScale: plaster.normalScale,
      roughnessMap: type === 5 ? null : plaster.roughnessMap,
      vertexColors: true,
    })
  })
  // Beyond 150 m the plaster relief is below a pixel.
  const distant = facades.map((m, type) => {
    if (type === 4) return m
    const flat = m.clone()
    flat.normalMap = flat.roughnessMap = null
    flat.roughness = 0.9
    return flat
  })
  for (const m of [...facades, ...distant]) patch(m, { windows: 'map' })
  const shop = new T.MeshLambertMaterial({ map: shopTexture(), vertexColors: true })
  const solid = new T.MeshLambertMaterial({ vertexColors: true })
  const farSolid = patch(solid.clone(), { windows: 'grid' })
  // Flat layers are drawn in order over the ground and leave the depth alone, so they
  // cannot fight with each other however far away they are.
  asphalt.depthWrite = false
  const flat = new T.MeshLambertMaterial({ vertexColors: true, depthWrite: false })
  const water = reflect(
    new T.MeshStandardMaterial({
      color: '#5c8288',
      roughness: 0.15,
      metalness: 0.15,
      vertexColors: true,
      depthWrite: false,
    }),
  )
  const box = new T.BoxGeometry(),
    cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 8)

  function group(j: number) {
    const g = new T.Group()
    const [x, z] = corridor.origin(j)
    g.position.set(x, 0, z)
    return g
  }

  function road(soup: Soup, ring: Float32Array, width: number, ox: number, oz: number, c: T.Color) {
    const n = ring.length / 2
    let along = 0
    const base = soup.position.length / 3
    for (let i = 0; i < n; i++) {
      const x = ring[i * 2] - ox,
        z = ring[i * 2 + 1] - oz
      const unit = (a: number, b: number) => {
        const dx = ring[b * 2] - ring[a * 2],
          dz = ring[b * 2 + 1] - ring[a * 2 + 1],
          l = Math.hypot(dx, dz) || 1
        return [dx / l, dz / l]
      }
      const into = unit(Math.max(0, i - 1), Math.max(1, i)),
        out = unit(Math.min(n - 2, i), Math.min(n - 1, i + 1))
      let tx = into[0] + out[0],
        tz = into[1] + out[1]
      const l = Math.hypot(tx, tz) || 1
      tx /= l
      tz /= l
      const half = width / 2 / Math.max(0.5, tx * out[0] + tz * out[1])
      if (i) along += Math.hypot(ring[i * 2] - ring[i * 2 - 2], ring[i * 2 + 1] - ring[i * 2 - 1])
      soup.vertex(x + tz * half, GROUND, z - tx * half, 0, 1, 0, 0, along, c)
      soup.vertex(x - tz * half, GROUND, z + tx * half, 0, 1, 0, width, along, c)
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2
      soup.index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
  }

  function roads(g: T.Group, features: Feature[], ox: number, oz: number, ranks: number) {
    const footways = new Soup(),
      minor = new Soup(),
      main = new Soup(),
      lines = new Soup()
    for (const f of features) {
      if (f.kind !== ROAD || f.param > ranks) continue
      const ring = f.rings[0]
      if (f.param === 4) road(footways, ring, f.height, ox, oz, path)
      else road(f.param >= 2 ? minor : main, ring, f.height, ox, oz, white)
      if (f.param === 0) road(lines, ring, 0.18, ox, oz, marking)
    }
    footways.mesh(g, flat, 5)
    minor.mesh(g, asphalt, 6)
    main.mesh(g, asphalt, 7)
    lines.mesh(g, flat, 8)
  }

  /** Water and parks of a run of chunks. They are cheap, so they are built once and kept. */
  function areas(from: number, to: number) {
    const g = group(from),
      [ox, oz] = corridor.origin(from)
    const green = new Soup(),
      blue = new Soup()
    const park = new T.Color('#6d8749')
    for (let j = from; j < to; j++)
      for (const f of corridor.features(j))
        if (f.kind === GREEN) green.cap(f.rings, ox, oz, GROUND, park)
        else if (f.kind === WATER) blue.cap(f.rings, ox, oz, GROUND, white)
    green.mesh(g, flat, 2)
    blue.mesh(g, water, 3)
    return g
  }

  /** Full detail: textured facades, roof furniture, all roads and trees. */
  function* near(j: number) {
    const g = group(j),
      [ox, oz] = corridor.origin(j),
      features = corridor.features(j)
    const walls = facades.map(() => new Soup()),
      shops = new Soup(),
      details = new Soup()
    let done = 0
    for (const f of features) {
      if (f.kind !== BUILDING) continue
      const style = f.param & 7,
        tint = style === 4 ? white : tints[(f.param >> 3) % tints.length],
        first = f.rings[0],
        r = hash(first[0], first[1])
      const roof = GROUND + f.height,
        band = style <= 2 && f.height > 6 && r < 0.6 ? SHOP : 0,
        floors = (f.height - band) / FLOOR / 6,
        offset = Math.floor(r * 4) / 4
      for (const ring of f.rings) {
        const n = ring.length / 2
        for (let i = 0; i < n; i++) {
          const k = (i + 1) % n
          const ax = ring[i * 2] - ox,
            az = ring[i * 2 + 1] - oz,
            bx = ring[k * 2] - ox,
            bz = ring[k * 2 + 1] - oz
          walls[style].seed = shops.seed = r
          const length = Math.hypot(bx - ax, bz - az)
          const bays = length < 2 ? length / BAY : Math.round(length / BAY)
          const u0 = offset,
            u1 = offset + bays / 4
          if (band) shops.wall(ax, az, bx, bz, GROUND, GROUND + band, u0, u1, 1, tint)
          walls[style].wall(ax, az, bx, bz, GROUND + band, roof, u0, u1, floors, tint)
          // Parapet, both faces.
          details.wall(ax, az, bx, bz, roof, roof + 0.85, 0, 0, 0, tint)
          details.wall(bx, bz, ax, az, roof, roof + 0.85, 0, 0, 0, roofs[0])
        }
      }
      details.cap(f.rings, ox, oz, roof, roofs[Math.floor(r * 131) % roofs.length])
      // Stair hut and water tank, only where the roof clearly has room.
      const n = first.length / 2
      let cx = 0,
        cz = 0,
        twice = 0
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n
        cx += first[i * 2] / n
        cz += first[i * 2 + 1] / n
        twice += (first[i * 2] - first[0]) * (first[k * 2 + 1] - first[1])
        twice -= (first[k * 2] - first[0]) * (first[i * 2 + 1] - first[1])
      }
      if (Math.abs(twice) > 120) {
        const turn = Math.atan2(first[2] - first[0], first[3] - first[1])
        details.solid(box, cx - ox, roof + 1.3, cz - oz, 2.8, 2.6, 2.8, hut, turn)
        details.solid(cylinder, cx - ox + 2.2 * Math.sin(turn), roof + 0.8, cz - oz + 2.2 * Math.cos(turn), 1.6, 1.6, 1.6, tank)
      }
      if (++done % 12 === 0) yield
    }
    yield
    for (const [type, soup] of walls.entries()) {
      const mesh = soup.mesh(g, facades[type])
      if (mesh) mesh.userData.style = type
      yield
    }
    shops.mesh(g, shop)
    details.mesh(g, solid)
    yield
    roads(g, features, ox, oz, 4)
    return g
  }

  /** Far detail: flat-coloured blocks and the main roads. */
  function* far(j: number) {
    const g = group(j),
      [ox, oz] = corridor.origin(j),
      features = corridor.features(j)
    const blocks = new Soup(),
      color = new T.Color()
    let done = 0
    for (const f of features) {
      if (f.kind !== BUILDING) continue
      const style = f.param & 7,
        roof = GROUND + f.height + 0.4
      color.copy(shade[style])
      if (style !== 4) color.multiply(tints[(f.param >> 3) % tints.length])
      blocks.seed = hash(f.rings[0][0], f.rings[0][1])
      for (const ring of f.rings) {
        const n = ring.length / 2
        for (let i = 0; i < n; i++) {
          const k = (i + 1) % n
          blocks.wall(ring[i * 2] - ox, ring[i * 2 + 1] - oz, ring[k * 2] - ox, ring[k * 2 + 1] - oz, GROUND, roof, 0, 0, 0, color)
        }
      }
      blocks.cap(f.rings, ox, oz, roof, roofs[Math.floor(hash(f.rings[0][0], f.rings[0][1]) * 131) % roofs.length])
      if (++done % 40 === 0) yield
    }
    yield
    const mesh = blocks.mesh(g, farSolid)
    const flats = new T.Group()
    roads(flats, features, ox, oz, 1)
    g.add(flats)
    return { group: g, blocks: mesh, roads: flats }
  }

  /** Swaps the facade relief with distance. */
  function detail(g: T.Group, close: boolean) {
    for (const child of g.children) {
      const type = child.userData.style as number | undefined
      if (type !== undefined) (child as T.Mesh).material = (close ? facades : distant)[type]
    }
  }

  return { areas, near, far, detail }
}
