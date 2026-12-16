import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { type Sim, stations } from './sim'
import { merge } from './merge'

const black = 0x11191e,
  rubber = 0x252f35,
  slate = 0x394852,
  trim = 0x667680
const steel = 0xb0bec1,
  ivory = 0xe4e7da,
  seat = 0x334e61,
  mint = 0x43f1b4
const PI = Math.PI

function display(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')!
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.minFilter = T.LinearFilter
  texture.generateMipmaps = false
  return { c, texture, material: new T.MeshBasicMaterial({ map: texture, toneMapped: false }) }
}

// Three live LCDs share a single upload. Each panel uses one third of this atlas.
function instruments() {
  const screen = display(1536, 272)
  const { c } = screen
  const green = '#6ff9b7',
    blue = '#7fcbef',
    white = '#ebf8ff',
    amber = '#ffc662',
    red = '#ff755c'
  function text(t: string, x: number, y: number, size: number, color = white, center = false) {
    c.font = 'bold ' + size + 'px Arial'
    c.textAlign = center ? 'center' : 'left'
    c.fillStyle = color
    c.fillText(t, x, y)
  }
  function fill(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  function dial(x: number, y: number, radius: number, v: number, max: number, color: string) {
    const angle = (n: number) => (0.75 + (1.5 * n) / max) * PI
    const arc = (n: number, stroke: string, size: number) => {
      c.beginPath()
      c.arc(x, y, radius, angle(0), angle(n))
      c.lineWidth = size
      c.strokeStyle = stroke
      c.stroke()
    }
    arc(max, '#344759', 10)
    arc(v, color, 10)
    for (let n = 0; n <= 20; n++) {
      const a = angle((n * max) / 20)
      const dx = Math.cos(a),
        dy = Math.sin(a)
      c.beginPath()
      c.moveTo(x + dx * (radius - 9), y + dy * (radius - 9))
      c.lineTo(x + dx * (radius - (n % 2 ? 14 : 20)), y + dy * (radius - (n % 2 ? 14 : 20)))
      c.strokeStyle = '#bbcbd3'
      c.lineWidth = n % 2 ? 1.5 : 3
      c.stroke()
    }
  }
  let previous = ''
  function redraw(s: Sim) {
    const speed = Math.round(s.speed),
      distance = Math.round(s.distance)
    const state = [
      speed,
      distance,
      s.next,
      s.notch,
      s.reverser,
      Math.round(10 * s.doors),
      Math.ceil(s.dwell),
      +s.overspeed,
    ].join('/')
    if (state === previous) return
    previous = state
    fill(0, 0, 1536, 272, '#0c1b28')
    for (let i = 0; i < 3; i++) {
      const left = i * 512
      fill(left, 0, 512, 41, '#28445a')
      text(['TRAIN STATUS', 'DRIVER DISPLAY', 'LINE  6     /     SOUTHBOUND'][i], left + 16, 29, 23)
      text(['MRT 006', 'ATP', 'MRT'][i], left + 442 - (i ? 0 : 50), 29, 21, green)
    }
    text('DOOR INTERLOCK', 18, 85, 23, blue)
    text(s.doors ? 'RELEASED' : 'LOCKED', 335, 85, 24, s.doors ? amber : green)
    for (let i = 0; i < 6; i++) {
      const x = 16 + i * 81
      fill(x, 110, 74, 66, '#8ba3b2')
      fill(x + 3, 113, 68, 60, '#152937')
      for (let j = 0; j < 4; j++) {
        fill(x + 6 + j * 17, 110, 11, 9, green)
        fill(x + 6 + j * 17, 167, 11, 9, s.doors ? amber : green)
      }
      text(String(i + 1), x + 37, 153, 28, white, true)
    }
    fill(16, 198, 478, 2, '#40566b')
    text('DC  1500 V', 18, 241, 27, white)
    text('AUX   OK', 204, 241, 25, green)
    text('CBTC', 403, 241, 24, green)
    const status =
      s.notch === -8 ? 'EB' : s.notch === 0 ? 'COAST' : s.notch > 0 ? 'P' + s.notch : 'B' + Math.abs(s.notch)
    dial(666, 162, 103, Math.min(100, speed), 100, s.overspeed ? red : green)
    text(String(speed), 666, 181, 75, s.overspeed ? red : white, true)
    text('km/h', 666, 212, 20, blue, true)
    text('LIMIT', 815, 88, 21, blue)
    text(String(s.limit), 928, 94, 39, amber)
    text('DIR', 815, 139, 21, blue)
    text(['REV', 'N', 'FWD'][s.reverser + 1], 921, 141, 24)
    fill(812, 160, 190, 2, '#465d72')
    text(status, 905, 209, 37, s.notch < 0 ? amber : green, true)
    for (let i = -8; i <= 4; i++) {
      const active = i === 0 || (i < 0 && i >= s.notch) || (i > 0 && i <= s.notch)
      fill(810 + (i + 8) * 15, 228, 12, 17, active ? (i < 0 ? amber : green) : '#385366')
    }
    text(s.berthed ? 'AT PLATFORM' : 'NEXT STATION', 1043, 83, 21, blue)
    text(stations[s.next].en, 1042, 133, 40)
    fill(1045, 158, 460, 5, '#3b596d')
    const span = stations[s.next].at - stations[s.next - 1].at
    const fraction = T.MathUtils.clamp(1 - distance / span, 0, 1)
    fill(1045, 158, 460 * fraction, 5, green)
    fill(1040 + 460 * fraction, 152, 14, 17, white)
    text(s.doors ? 'DWELL' : 'DISTANCE', 1043, 228, 24, blue)
    text(s.doors ? Math.ceil(s.dwell) + ' s' : distance + ' m', 1373, 233, 34, green, true)
    screen.texture.needsUpdate = true
  }
  return { material: screen.material, redraw }
}

export function createCab() {
  const group = new T.Group()
  group.name = 'Driving cab'
  const handle = new T.Group()
  handle.position.set(0.209, 1.843, 0.83)
  const key = new T.Group()
  key.position.set(0.054, 1.866, 0.815)
  group.add(handle, key)
  const enamel = new T.MeshStandardMaterial({ roughness: 0.61, metalness: 0.13 })
  const alloy = new T.MeshStandardMaterial({ roughness: 0.29, metalness: 0.64 })
  const lit = new T.MeshBasicMaterial({ toneMapped: false })
  const box = new T.BoxGeometry()
  const round = new RoundedBoxGeometry(1, 1, 1, 1, 0.065)
  const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 18)
  const dummy = new T.Object3D()
  type Batch = {
    shape: T.BufferGeometry
    material: T.Material
    parent: T.Group
    matrices: T.Matrix4[]
    colors: number[]
  }
  const batches = new Map<string, Batch>()
  function add(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    shape: T.BufferGeometry = box,
    material: T.Material = enamel,
    rx = 0,
    ry = 0,
    rz = 0,
    parent = group,
  ) {
    const id = [shape.id, material.uuid, parent.uuid].join('-')
    if (!batches.has(id)) batches.set(id, { shape, material, parent, matrices: [], colors: [] })
    const batch = batches.get(id)!
    dummy.position.set(x, y, z)
    dummy.rotation.set(rx, ry, rz)
    dummy.scale.set(w, h, d)
    dummy.updateMatrix()
    batch.matrices.push(dummy.matrix.clone())
    batch.colors.push(color)
  }

  // Partition, passenger-facing equipment door, acoustic ceiling, and vinyl floor.
  add(0, 2.192, 2.338, 2.88, 2.2, 0.062, 0xd2d8d6)
  add(0.637, 2.105, 2.337, 0.834, 1.98, 0.081, trim)
  add(0.637, 2.105, 2.337, 0.79, 1.94, 0.085, ivory)
  add(0.637, 2.536, 2.338, 0.599, 0.66, 0.098, rubber, round)
  add(0.637, 2.536, 2.338, 0.542, 0.602, 0.105, 0x355269, round)
  for (const s of [-1, 1]) {
    add(0.345, 1.979, 2.338 + 0.063 * s, 0.041, 0.044, 0.035, steel, cylinder, alloy, PI / 2)
    add(0.406, 1.975, 2.338 + 0.089 * s, 0.15, 0.021, 0.028, steel, round, alloy)
    add(s * 1.367, 3.19, 1.375, 0.118, 0.17, 1.85, steel, round)
  }
  const sign = display(512, 104)
  sign.c.fillStyle = '#124a45'
  sign.c.fillRect(0, 0, 512, 104)
  sign.c.fillStyle = '#ffffff'
  sign.c.font = 'bold 38px Arial'
  sign.c.textAlign = 'center'
  sign.c.fillText('DRIVER ONLY', 256, 68)
  const plate = new T.Mesh(new T.PlaneGeometry(0.485, 0.098), sign.material)
  plate.position.set(0.637, 2.119, 2.383)
  group.add(plate)
  for (let i = 0; i < 15; i++) add(-0.955, 2.05 + i * 0.023, 2.298, 0.43, 0.009, 0.014, slate)
  add(0, 1.112, 1.353, 2.82, 0.026, 1.9, rubber)
  add(0, 3.271, 1.39, 2.78, 0.048, 1.91, ivory)
  for (const x of [-0.82, 0.82]) {
    add(x, 3.23, 1.39, 0.142, 0.05, 1.38, trim, round)
    add(x, 3.199, 1.39, 0.105, 0.017, 1.29, 0xfff0d5, round, lit)
  }

  // Recessed window reveal and mullion. Leave the exterior glazing clear.
  add(0.546, 2.613, 0.215, 0.066, 1.07, 0.078, rubber, round, enamel, 0.109)
  add(-0.352, 3.176, 0.322, 1.73, 0.092, 0.086, black, round)
  add(0.913, 3.176, 0.342, 0.692, 0.092, 0.086, black, round)
  for (let side of [-1, 1]) {
    add(1.261 * side, 2.585, 0.309, 0.079, 1.136, 0.116, rubber, round, enamel, 0.109)
    add(side * 1.396, 1.57, 1.51, 0.03, 0.79, 0.725, trim)
    add(side * 1.372, 1.952, 1.49, 0.048, 0.052, 0.727, slate, round)
  }

  // Driver's suspension seat with adjustable padded arms and headrest.
  const cx = -0.355
  add(cx, 1.158, 1.697, 0.51, 0.064, 0.47, black, round)
  add(cx, 1.336, 1.697, 0.207, 0.31, 0.207, trim, cylinder, alloy)
  for (let i = 0; i < 5; i++) add(cx, 1.26 + 0.039 * i, 1.697, 0.273, 0.027, 0.273, rubber, cylinder)
  add(cx, 1.51, 1.622, 0.562, 0.097, 0.568, black, round)
  add(cx, 1.59, 1.604, 0.534, 0.115, 0.531, seat, round)
  add(cx, 1.998, 1.945, 0.49, 0.812, 0.127, seat, round, enamel, 0.106)
  add(cx, 2.474, 2.004, 0.324, 0.185, 0.151, seat, round)
  for (const s of [-1, 1]) {
    add(cx + s * 0.215, 1.97, 1.88, 0.09, 0.678, 0.166, 0x273946, round, enamel, 0.106)
    add(cx + s * 0.296, 1.785, 1.852, 0.046, 0.346, 0.056, black, round)
    add(cx + s * 0.296, 1.924, 1.683, 0.07, 0.058, 0.38, rubber, round)
    add(cx + s * 0.132, 1.155, 1.012, 0.17, 0.038, 0.221, slate, round, enamel, 0.31)
  }

  // Instrument desk. A chamfered brow shades three tilted screens.
  add(-0.412, 1.474, 0.377, 1.82, 0.716, 0.25, slate, round)
  for (const x of [-1.105, 0.281]) {
    add(x, 1.46, 0.735, 0.376, 0.72, 0.65, slate, round)
    add(x, 1.466, 1.064, 0.317, 0.544, 0.015, trim, round)
    for (let i = 0; i < 8; i++) add(x, 1.295 + i * 0.024, 1.075, 0.207, 0.01, 0.012, black)
  }
  add(-0.411, 1.78, 0.751, 1.836, 0.107, 0.76, slate, round)
  add(-0.411, 1.78, 1.123, 1.834, 0.082, 0.041, rubber, round)
  add(-0.374, 1.937, 0.377, 1.703, 0.282, 0.246, slate, round)
  add(-0.374, 2.108, 0.414, 1.737, 0.045, 0.312, rubber, round)
  add(-0.374, 2.134, 0.389, 1.71, 0.017, 0.21, black, round)
  add(-0.374, 2.128, 0.557, 1.714, 0.009, 0.018, trim)
  add(0.916, 1.57, 0.383, 0.741, 0.899, 0.29, 0x587079, round)
  add(0.916, 2.039, 0.385, 0.741, 0.055, 0.325, slate, round)
  add(0.626, 1.69, 0.561, 0.03, 0.388, 0.033, steel, cylinder, alloy)
  for (let i = 0; i < 12; i++) add(0.934, 0.024 * i + 1.355, 0.53, 0.293, 0.014, 0.021, slate)

  const lcd = instruments()
  const tilt = -0.49
  const front = (x: number, localY: number, forward: number): [number, number, number] => [
    x,
    1.974 + localY * Math.cos(tilt) - forward * Math.sin(tilt),
    0.581 + localY * Math.sin(tilt) + forward * Math.cos(tilt),
  ]
  for (let i = 0; i < 3; i++) {
    const x = cx + (i - 1) * 0.454
    add(...front(x, 0, -0.014), 0.439, 0.265, 0.074, black, round, enamel, tilt)
    add(...front(x, 0, 0.024), 0.406, 0.227, 0.012, trim, round, alloy, tilt)
    add(...front(x, 0, 0.03), 0.4, 0.221, 0.008, black, round, enamel, tilt)
    const geo = new T.PlaneGeometry(0.385, 0.201)
    const uv = geo.attributes.uv
    for (let j = 0; j < uv.count; j++) uv.setX(j, (uv.getX(j) * 0.994 + 0.003 + i) / 3)
    add(...front(x, 0, 0.035), 1, 1, 1, 0xffffff, geo, lcd.material, tilt)
    for (const sign of [-1, 1]) {
      for (let b = 0; b < 6; b++) {
        add(
          ...front(x + sign * 0.21, -0.079 + b * 0.031, 0.025),
          0.012,
          0.021,
          0.012,
          slate,
          round,
          enamel,
          tilt,
        )
      }
      add(
        ...front(x + sign * 0.207, 0.112, 0.025),
        0.009,
        0.008,
        0.009,
        steel,
        cylinder,
        alloy,
        PI / 2 + tilt,
      )
    }
    add(...front(x + 0.173, -0.118, 0.026), 0.014, 0.004, 0.005, mint, box, lit, tilt)
  }
  // Loudspeaker grilles and an emergency stop mushroom.
  for (let i = 0; i < 11; i++) {
    add(...front(-1.117, -0.079 + i * 0.016, 0.015), 0.092, 0.005, 0.018, black, round, enamel, tilt)
    add(...front(0.382, -0.079 + i * 0.016, 0.015), 0.084, 0.005, 0.018, black, round, enamel, tilt)
  }
  add(-0.109, 1.85, 0.81, 0.153, 0.03, 0.153, 0xf6b334, cylinder)
  add(-0.109, 1.895, 0.81, 0.061, 0.065, 0.061, rubber, cylinder)
  add(-0.109, 1.931, 0.81, 0.11, 0.048, 0.11, 0xe32d26, cylinder)
  add(-0.109, 1.958, 0.81, 0.092, 0.012, 0.092, 0xff4831, cylinder)

  // Physical illuminated pushbuttons, horn switch and a row of rotary controls.
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 6; i++) {
      const x = -1.059 + 0.079 * i,
        z = 0.746 + j * 0.092
      const color = [
        [0x279967, mint, 0xf4b818, 0xe34c39, ivory, 0x3b78af],
        [0x4eabcf, ivory, 0xef8436, ivory, 0x36af78, 0xf4b818],
      ][j][i]
      add(x, 1.845, z, 0.059, 0.025, 0.059, black, cylinder)
      add(x, 1.866, z, 0.046, 0.023, 0.046, color, cylinder, i === 1 || i === 4 ? lit : enamel)
      add(x, 1.879, z, 0.036, 0.005, 0.036, color, cylinder, i === 1 || i === 4 ? lit : enamel)
    }
  for (let i = 0; i < 6; i++) {
    const x = -0.535 + 0.06 * i
    add(x, 1.854, 0.754, 0.041, 0.028, 0.041, black, cylinder)
    add(x, 1.884, 0.754, 0.039, 0.044, 0.039, rubber, cylinder)
    add(x, 1.906, 0.75, 0.005, 0.003, 0.022, ivory)
    add(x, 1.846, 0.887, 0.048, 0.023, 0.053, rubber, round)
    add(x, 1.858, 0.887, 0.032, 0.01, 0.037, i === 0 ? 0x4addb3 : trim, round, i === 0 ? lit : enamel)
  }

  // Combined master controller. The full travel is 61 degrees. A separate
  // three-position reverser sits to the left of the detent quadrant.
  add(0.209, 1.85, 0.83, 0.193, 0.032, 0.33, rubber, round)
  add(0.209, 1.87, 0.83, 0.046, 0.012, 0.278, black, round)
  for (let i = -8; i <= 4; i++) {
    const z = 0.83 + (i < 0 ? i * 0.016 : i * 0.031)
    add(0.263, 1.87, z, 0.029, 0.009, 0.005, i < 0 ? 0xf8a047 : i > 0 ? mint : ivory, box, lit)
  }
  add(0, 0.083, 0, 0.025, 0.166, 0.025, steel, cylinder, alloy, 0, 0, 0, handle)
  add(0, 0.16, 0, 0.055, 0.075, 0.053, black, round, enamel, 0, 0, 0, handle)
  add(0, 0.2, 0, 0.169, 0.06, 0.074, rubber, round, enamel, 0, 0, 0, handle)
  add(0, 0.227, 0, 0.137, 0.018, 0.057, black, round, enamel, 0, 0, 0, handle)
  for (const s of [-1, 1])
    add(s * 0.082, 0.2, 0, 0.05, 0.012, 0.05, trim, cylinder, alloy, 0, 0, PI / 2, handle)
  add(0.054, 1.851, 0.815, 0.082, 0.032, 0.082, steel, cylinder, alloy)
  add(0, 0.017, 0, 0.02, 0.054, 0.071, black, round, enamel, 0, 0, 0, key)

  // One draw per finish and moving assembly.
  const merged = new Map<string, Batch[]>()
  for (const batch of batches.values()) {
    const id = batch.material.uuid + batch.parent.uuid
    if (!merged.has(id)) merged.set(id, [])
    merged.get(id)!.push(batch)
  }
  for (const list of merged.values()) {
    const parts = list.flatMap(({ shape, matrices, colors }) =>
      matrices.map((matrix, i) => ({ geometry: shape, matrix, color: new T.Color(colors[i]) })),
    )
    const { material, parent } = list[0]
    if (material !== lcd.material) {
      material.vertexColors = true
    }
    parent.add(new T.Mesh(merge(parts), material))
  }
  function update(s: Sim) {
    handle.rotation.x = s.notch < 0 ? s.notch * 0.071 : s.notch * 0.126
    key.rotation.y = s.reverser * 0.67
    lcd.redraw(s)
  }
  return { group, update }
}
