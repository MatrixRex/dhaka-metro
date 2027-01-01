import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { assetUrl } from './assets'
import { night, patchTree, reflect } from './nightlight'
import { type Sim, stations } from './sim'
import { cabCameras } from './cab-cctv'
import { deskLighting, screenSurface } from './cab-shader'
import { bevelGeometry, chainBevelTree } from './train-bevel'

const url = assetUrl('./train/cab.glb')
const { scene } = await new GLTFLoader().loadAsync(
  import.meta.env.DEV && url.startsWith('./') ? url.slice(1) : url,
)

// Same driver alignment in Studio and in the game. Aim through the middle of the TCMS.
export const driver = {
  eye: [-0.365, 2.785, 1.63],
  target: [-0.365, -1.02, -9],
  fov: 67,
} as const

// UVs in cab.py reserve three 512 × 384 panels above the lenses and the radio.
function instruments(feeds: ReturnType<typeof cabCameras>) {
  const canvas = document.createElement('canvas')
  canvas.width = 1536
  canvas.height = 448
  const c = canvas.getContext('2d')!
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  texture.colorSpace = T.SRGBColorSpace
  texture.minFilter = T.LinearFilter
  texture.generateMipmaps = false
  const material = screenSurface(texture, feeds)
  const white = '#f7fbff',
    blue = '#a7cee6',
    amber = '#ffc662',
    red = '#ff6149',
    green = '#64efab'
  const ink = '#101b29',
    header = '#29455f'
  function text(t: string | number, x: number, y: number, size: number, color = white, max = 480) {
    c.font = 'bold ' + size + 'px Arial'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = color
    c.fillText(String(t), x, y, max)
  }
  function fill(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  let previous = ''

  function redraw(s: Sim, compact: boolean) {
    const speed = Math.round(s.speed)
    const distance = Math.round(s.distance)
    const stop = stations[s.next]
    const limit = s.limit
    const open = s.doors > 0
    const locked = !open
    const eb = s.notch === -8
    const braking = s.atpBraking || s.notch < 0
    const alarm = s.atpBraking || s.overspeed
    // The platform is on -X (the LEFT camera) at side stations, on +X at islands.
    const right = stop.side > 0
    const ahead = s.distance * s.reverser
    const arrival = s.berthed || open || (ahead >= 0 && ahead < 150)
    feeds.arrival.value = arrival ? (right ? 2 : 1) : 0
    const upcoming = s.upcoming && s.upcoming.distance < 800 ? s.upcoming : undefined
    const near = upcoming ? Math.round(upcoming.distance / 10) * 10 : 0
    const mode = s.assisted ? 'ATO ASSIST' : 'MANUAL'
    // Indicative traction supply: sags under power and rises while regenerating.
    const load = Math.min(1, speed / 40)
    const volts = Math.round((1500 + (s.notch > 0 ? -22 * s.notch : -15 * s.notch) * load) / 10) * 10
    const margin = Math.abs(s.distance) < 150 ? s.distance.toFixed(Math.abs(s.distance) < 10 ? 1 : 0) : ''
    const notch = eb ? 'EB' : !s.notch ? 'COAST' : s.notch > 0 ? 'P' + s.notch : 'B' + -s.notch
    const atp = s.atpBraking ? 'ATP BRAKE' : s.overspeed ? 'OVERSPEED' : 'ATP'
    const state = [
      speed,
      distance,
      s.next,
      s.notch,
      s.reverser,
      open,
      s.doors === 1,
      Math.ceil(s.dwell),
      limit,
      atp,
      s.berthed,
      s.complete,
      compact,
      arrival,
      right,
      upcoming?.limit,
      near,
      mode,
      volts,
      margin,
      ...feeds.carLabels,
    ].join('/')
    material.color.setScalar(1.18 - 0.46 * night.uLamps.value)
    if (state === previous) return
    previous = state

    fill(0, 0, 512, 384, ink)
    const cars = feeds.carLabels.map((car) => (car ? 'CAR 0' + car : 'STANDBY'))
    if (arrival) {
      // Platform side fills the screen; the others stay as a strip beneath it.
      fill(2, 0, 508, 32, '#1f6b4a')
      text(right ? 'PLATFORM SIDE   CAM 02 RIGHT ▶' : '◀ PLATFORM SIDE   CAM 01 LEFT', 256, 17, 26, white, 496)
      c.strokeStyle = green
      c.lineWidth = 6
      c.strokeRect(3, 33, 506, 222)
      const names = [right ? 'CAM 01 LEFT' : 'CAM 02 RIGHT', cars[0] + ' L2', cars[1] + ' R3']
      names.forEach((name, i) => {
        fill(i * 171 + 1, 257, 169, 23, header)
        text(name, i * 171 + 85, 269, 17, i ? green : white, 162)
      })
    } else {
      const names = ['CAM 01 LEFT', 'CAM 02 RIGHT', cars[0] + '  L2', cars[1] + '  R3']
      names.forEach((name, i) => {
        const x = (i % 2) * 256,
          y = i < 2 ? 0 : 192
        fill(x + 2, y, 252, 32, header)
        text(name, x + 128, y + 17, 25, i < 2 ? white : green, 244)
      })
    }
    fill(1150, 384, 150, 64, '#1c352d')
    text('LINE 6', 1225, 402, 23, '#cffe9b')
    text('CH 01   OCC', 1225, 431, 18, '#cffe9b')

    c.save()
    c.translate(512, 0)
    fill(0, 0, 512, 384, ink)
    fill(0, 0, 512, 52, alarm || eb ? '#9e241e' : header)
    text(s.complete ? 'END' : s.berthed ? 'STOP' : 'NEXT', 78, 28, 34)
    text(eb ? 'EMERGENCY' : alarm ? atp : 'TIS    014', 353, 28, 33, white, 293)
    text(stop.en, 256, 98, 66, white)
    text(distance + ' m', 134, 171, 62, green, 240)
    fill(274, 141, 222, 60, s.assisted ? '#1d5a86' : '#6b4a17')
    text(mode, 385, 172, 34, white, 206)
    if (compact) {
      // Portrait shows only this screen, so it repeats the driving essentials.
      fill(12, 222, 488, 150, '#20354b')
      text(speed, 103, 298, 101, alarm ? red : white, 165)
      text('LIMIT', 254, 256, 30, blue)
      text(limit, 254, 325, 66, amber)
      text(notch, 410, 262, 36, braking ? amber : green, 147)
      text(open ? 'OPEN' : 'LOCK', 410, 328, 48, open ? amber : green, 147)
    } else {
      for (let i = 0; i < 6; i++) {
        const x = 18 + i * 81
        fill(x, 218, 71, 46, '#476174')
        for (let j = 0; j < 4; j++) {
          fill(x + 4 + j * 17, 218, 12, 8, open ? amber : green)
          fill(x + 4 + j * 17, 256, 12, 8, green)
        }
        text(i + 1, x + 35, 242, 26)
      }
      const doors = !open ? 'DOORS LOCKED' : s.doors === 1 ? (right ? 'RIGHT DOORS OPEN' : 'LEFT DOORS OPEN') : 'DOORS UNLOCKED'
      text(
        doors + (open ? '   ' + Math.ceil(s.dwell) + ' s' : ''),
        256,
        289,
        30,
        open ? amber : green,
        484,
      )
      fill(14, 310, 484, 2, '#607f93')
      text('DC LINE', 68, 331, 22, blue)
      text(volts + ' V', 190, 331, 27, white, 112)
      fill(18, 350, 230, 20, '#263b4f')
      fill(18, 350, (230 * (volts - 1000)) / 800, 20, volts < 1420 ? amber : green)
      fill(18 + 230 * 0.625, 346, 3, 28, white)
      fill(262, 318, 2, 60, '#607f93')
      if (margin) {
        const on = Math.abs(s.distance) <= 6
        text('STOP MARK', 340, 331, 22, blue)
        text(margin + ' m', 448, 331, 27, on ? green : amber, 104)
        fill(280, 350, 214, 20, '#263b4f')
        fill(387 - 21, 350, 42, 20, '#245c45') // +/- 6 m stopping window in a +/- 30 m scale
        fill(384 - Math.max(-30, Math.min(30, s.distance)) * 3.45, 346, 6, 28, on ? green : amber)
      } else {
        text('PLATFORM', 385, 331, 22, blue)
        text(right ? 'RIGHT ▶' : '◀ LEFT', 385, 360, 30, white)
      }
    }
    c.translate(512, 0)
    fill(0, 0, 512, 384, ink)
    fill(0, 0, 512, 48, alarm ? '#9e241e' : header)
    text(atp, 130, 26, 33, alarm ? white : green, 240)
    text('km/h', 420, 26, 30)
    // 0-110 km/h dial.
    const cx = 178,
      cy = 214
    const angle = (v: number) => Math.PI * (0.75 + (Math.min(v, 110) / 110) * 1.5)
    const at = (v: number, r: number) =>
      [cx + r * Math.cos(angle(v)), cy + r * Math.sin(angle(v))] as const
    function line(from: readonly [number, number], to: readonly [number, number], w: number, color: string) {
      c.beginPath()
      c.moveTo(...from)
      c.lineTo(...to)
      c.lineWidth = w
      c.strokeStyle = color
      c.stroke()
    }
    function arc(from: number, to: number, r: number, w: number, color: string) {
      c.beginPath()
      c.arc(cx, cy, r, angle(from), angle(to))
      c.lineWidth = w
      c.strokeStyle = color
      c.stroke()
    }
    arc(0, limit, 138, 9, '#46627a')
    arc(limit, 110, 138, 9, '#af4842')
    for (let v = 0; v <= 110; v += 5) line(at(v, v % 20 ? 122 : 113), at(v, 132), v % 10 ? 3 : 5, blue)
    for (let v = 0; v <= 100; v += 20) text(v, ...at(v, 91), 24, white, 52)
    function chevron(v: number, color: string, filled: boolean) {
      const a = angle(v)
      c.beginPath()
      c.moveTo(...at(v, 135))
      for (const side of [-1, 1])
        c.lineTo(cx + 163 * Math.cos(a + side * 0.085), cy + 163 * Math.sin(a + side * 0.085))
      c.closePath()
      c.fillStyle = c.strokeStyle = color
      c.lineWidth = 4
      if (filled) c.fill()
      else c.stroke()
    }
    chevron(limit, amber, true)
    if (upcoming) chevron(upcoming.limit, white, false)
    line(at(speed, -18), at(speed, 126), 7, alarm ? red : white)
    c.beginPath()
    c.arc(cx, cy, 11, 0, Math.PI * 2)
    c.fillStyle = white
    c.fill()
    fill(cx - 66, cy + 34, 132, 72, '#0a121c')
    text(speed, cx, cy + 72, 68, alarm ? red : white, 124)
    text('LIMIT', 424, 90, 30, blue)
    text(limit, 424, 146, 74, amber, 150)
    fill(356, 189, 138, 3, header)
    text('NEXT', 424, 215, 24, blue)
    if (upcoming) {
      text(upcoming.limit, 424, 251, 46, upcoming.limit < limit ? amber : green, 140)
      text(near + ' m', 424, 287, 24, white, 140)
    } else text('—', 424, 254, 40, blue)
    fill(356, 306, 138, 3, header)
    text(notch, 424, 335, s.notch ? 46 : 32, braking ? amber : green, 140)
    text(['REV', 'N', 'FWD'][s.reverser + 1], 424, 368, 26, blue)
    c.restore()

    // General fault has no simulated fault input. Keep that lens unlit.
    const enabled = [open, locked, locked, braking, !alarm, eb, false, false, false, false]
    const colors = [amber, green, green, amber, green, red, white, white, white, red]
    enabled.forEach((on, i) => {
      const x = i * 64
      const g = c.createRadialGradient(x + 26, 407, 2, x + 32, 416, 31)
      g.addColorStop(0, on ? '#ffffed' : colors[i] + 'aa')
      g.addColorStop(0.6, on ? colors[i] : colors[i] + '54')
      g.addColorStop(1, colors[i] + (on ? 'ab' : '32'))
      fill(x, 384, 64, 64, '#0b1015')
      c.fillStyle = g
      c.fillRect(x, 384, 64, 64)
    })
    texture.needsUpdate = true
  }
  return { material, redraw }
}

// A moving assembly has its own local origin, so give it its own lighting uniforms.
scene.traverse((o) => {
  if (o instanceof T.Mesh && !o.name.startsWith('Driving_')) o.material = o.material.clone()
})

// Rolled edges on the desk, controller and panels come from the bevel sub shader
// (src/train-bevel.ts). Not the LCDs, the lamp lenses, or the printed labels, which are flat
// decals over the plates.
const BEVELLED = new Set(['CabCloth', 'CabEnamel', 'CabGrip', 'CabMetal', 'CabPlate', 'CabVinyl'])
scene.traverse((o) => {
  if (o instanceof T.Mesh && BEVELLED.has(o.material.name)) o.geometry = bevelGeometry(o.geometry, o.name)
})

export function createCab(onboard?: T.IUniform<boolean>) {
  const group = scene.clone()
  group.name = 'Driving cab'
  const feeds = cabCameras(onboard)
  const lcd = instruments(feeds)
  const handles: T.Mesh[] = [],
    selectors: T.Mesh[] = []
  const axis = new T.Vector3(0, 0, 1).applyAxisAngle(new T.Vector3(1, 0, 0), T.MathUtils.degToRad(-77))
  group.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    o.geometry.userData.shared = true
    if (o.name.startsWith('Master_')) handles.push(o)
    if (o.name.startsWith('Reverser_')) selectors.push(o)
    const m: T.MeshStandardMaterial = o.material
    if (m.name === 'CabLCD') {
      o.material = lcd.material
      return
    }
    if (!m.userData.shared) {
      m.userData.shared = true
      for (const t of [m.map, m.roughnessMap, m.normalMap, m.emissiveMap]) {
        if (t) t.anisotropy = 8
      }
      if (m.name === 'CabMetal') reflect(m)
      if (['CabPrint', 'CabGrip', 'CabEnamel', 'CabPlate', 'CabMetal'].includes(m.name)) deskLighting(m, o.position)
    }
  })
  patchTree(group, { interior: 'always', cabin: 0.48, station: true })
  chainBevelTree(group, 'cab-bevel', (m) => !BEVELLED.has(m.name))

  function update(s: Sim, aspect = 16 / 9) {
    for (const mesh of handles) mesh.rotation.x = mesh.userData.notchAngles[s.notch + 8]
    for (const mesh of selectors) mesh.quaternion.setFromAxisAngle(axis, -s.reverser * 0.67)
    lcd.redraw(s, aspect < 1.22)
  }
  function video(renderer: T.WebGLRenderer, world: T.Scene, eye: T.PerspectiveCamera, cars: T.Group[]) {
    feeds.capture(renderer, world, eye, cars, lcd.material)
  }
  return { group, update, video, clearVideo: () => feeds.clear() }
}
