import { Parts, rows, sides, PI, cos, sin, black, glass, rubber, iron, steel, amber, red, mix, white } from './parts.ts'
import type { Vec3 } from './geo.ts'

// Longitudinal stations share a fixed section. The lower edge follows the
// actual arch opening, with a recessed liner behind the rolled lip.
function shell(b: Parts, rear: number, nose: number, sill: number, belt: number, frontDrop: number, rearDrop: number) {
  const { W, R, front } = b,
    truck = b.spec.type === 'truck',
    bus = b.spec.type === 'city-bus'
  const arches = truck ? [front] : [front, b.rear],
    radius = R + (truck ? 0.1 : bus ? 0.08 : 0.044)
  const stations = new Set<number>()
  for (const z of arches) {
    for (const t of rows(b.n(24, 12, 6))) stations.add(z + radius * cos(t * PI))
    for (const s of sides) stations.add(z + s * (radius + 0.035))
  }
  const corner = bus || truck ? 0.17 : 0.2
  for (const t of rows(b.n(6, 3, 2)))
    for (const s of sides) stations.add((s > 0 ? nose : rear) - s * corner * (1 - cos((t * PI) / 2)))
  for (const t of rows(b.n(32, 12, 4))) stations.add(mix(rear, nose, t))
  const zs = [...stations].filter((z) => z >= rear && z <= nose).sort((a, c) => a - c)
  const section = (z: number, s: number): Vec3[] => {
    const edge = Math.min(nose - z, z - rear)
    const taper = corner * (1 - Math.sqrt(Math.max(0, 1 - Math.max(0, 1 - edge / corner) ** 2)))
    const dist = Math.min(...arches.map((a) => Math.abs(z - a)))
    const h = dist <= radius + 1e-5 ? R + Math.sqrt(Math.max(0, radius * radius - dist * dist)) : sill
    const flare = Math.max(0, 1 - Math.max(0, dist - radius) / 0.12)
    const w = W - taper - 0.022 * (1 - flare)
    const top =
      belt - frontDrop * Math.max(0, 1 - (nose - z) / 1.05) ** 1.5 - rearDrop * Math.max(0, 1 - (z - rear) / 0.6) ** 2
    const pickupBed = b.spec.type === 'pickup' && z < -0.938
    const peak = Math.max(h + 0.04, top - 0.068)
    const pt = (x: number, y: number): Vec3 => [s * x, y, z]
    return [
      pt(W * 0.52, h),
      pt(w - 0.035, h),
      pt(w, h + 0.027),
      pt(w - 0.018, mix(h, peak, 0.26)),
      pt(w - 0.004, mix(h, peak, 0.76)),
      pt(w, peak),
      pt(w - 0.018, peak + 0.039),
      pt(w - 0.073, top),
      pt(w * 0.7, pickupBed ? 0.868 : top + 0.019),
      pt(0, pickupBed ? 0.868 : top + 0.045),
    ]
  }
  for (const s of sides) {
    let prev: Vec3[] | undefined
    for (const z of zs) {
      const p = section(z, s)
      if (prev)
        for (let j = 0; j < p.length - 1; j++) {
          const m = j === 0 ? black : b.spec.type === 'pickup' && z < -0.93 && j >= 7 ? rubber : 'skin'
          if (s > 0) b.quad(m, prev[j], prev[j + 1], p[j + 1], p[j])
          else b.quad(m, p[j], p[j + 1], prev[j + 1], prev[j])
        }
      prev = p
    }
    for (const z of [rear, nose]) {
      const p = section(z, s),
        center: Vec3 = [0, (sill + belt) * 0.5, z]
      p.unshift([0, sill, z])
      for (let i = 1; i < p.length; i++)
        if ((z === nose) === s > 0) b.addTri(center, p[i - 1], p[i])
        else b.addTri(center, p[i], p[i - 1])
    }
    if (b.detail)
      for (const z of arches) {
        const arc = rows(b.n(24, 12, 6)).map((t): Vec3 => [
          s * (W + 0.003),
          R + 0.022 + radius * sin(PI * t),
          z + radius * cos(PI * t),
        ])
        b.line(truck ? rubber : 'body', truck ? 0.035 : 0.014, ...arc)
      }
  }
  b.box([0, sill + 0.065, (rear + nose) / 2], [W * 1.22, 0.155, nose - rear - 0.06], black)
}

// A tapered passenger cell with curved windscreens, opaque side glazing,
// separate pillars and a crowned roof. All trim follows the same surface.
function cabin(
  b: Parts,
  base: number,
  back: number,
  front: number,
  roofBack: number,
  roofFront: number,
  inset: number,
  pillars: number[],
) {
  const { W, H } = b,
    type = b.spec.type,
    bus = type === 'city-bus',
    truck = type === 'truck',
    car = type === 'sedan',
    van = type === 'microbus'
  const height = H - base - (car ? 0.109 : 0.084)
  const width = (t: number) => W - 0.047 - inset * t + 0.024 * sin(PI * t)
  const end = (d: number, t: number) => (d > 0 ? mix(front, roofFront, t) : mix(back, roofBack, t))
  const y = (t: number) => base + t * height - 0.095 * (1 - t) ** 5
  for (const s of sides) {
    const surface = (z: number, t: number, off = 0): Vec3 => [s * (width(t) + off), y(t), z]
    const stops = (t: number) => [end(-1, t), ...pillars, end(1, t)]
    const ts = rows(b.n(8, 4, 2))
    for (let i = 0; i < ts.length - 1; i++) {
      const a = ts[i],
        c = ts[i + 1]
      for (let k = 0; k <= pillars.length; k++) {
        const p = (t: number, u: number) => surface(mix(stops(t)[k], stops(t)[k + 1], u), t)
        const m = bus ? 'stripe' : 'body'
        if (s > 0) b.quad(m, p(a, 0), p(c, 0), p(c, 1), p(a, 1))
        else b.quad(m, p(a, 1), p(c, 1), p(c, 0), p(a, 0))
      }
    }
    for (let k = 0; k <= pillars.length; k++) {
      const door = bus && s === 1 && k === pillars.length
      const at = (u: number, v: number, extra = 0): Vec3 => {
        const t = mix(truck ? 0.136 : 0.098, truck ? 0.89 : 0.967, v),
          st = stops(t)
        let left = 0.023,
          right = 0.023
        if (!k) left += car ? 0.25 : 0.066
        if (k === pillars.length) right += car ? 0.095 : 0.045
        const round = 0.038 * Math.max(0, 1 - Math.min(v, 1 - v) * 13)
        if (car) {
          if (k === 0) left += 0.126 * v ** 4
          else right += 0.102 * v ** 4
        }
        return surface(mix(st[k] + left + round, st[k + 1] - right - round, u), t, 0.009 + extra)
      }
      const levels = [0, 0.07, 0.24, 0.39, 0.52, 0.67, 0.83, 0.93, 1]
      for (let j = 1; j < levels.length; j++) {
        const a = levels[j - 1],
          c = levels[j]
        b.quad(glass, at(0, a), at(0, c), at(1, c), at(1, a))
      }
      if (b.detail) {
        const outline = [
          ...levels.map((t) => at(0, t)),
          ...levels
            .slice()
            .reverse()
            .map((t) => at(1, t)),
          at(0, 0),
        ]
        b.line(rubber, 0.018, ...outline)
        b.line(bus ? steel : black, 0.014, at(0, 0, 0.012), at(1, 0, 0.012))
        if ((k && car) || (!car && !bus && k && k < pillars.length))
          b.line(black, 0.038, ...levels.map((t) => at(0, t)))
        if (bus || (van && k < pillars.length)) {
          b.line(rubber, 0.021, at(0.5, 0), at(0.5, 1))
          if (bus && !door) for (const v of [0.17, 0.33, 0.49]) b.line(steel, 0.014, at(0, v, 0.03), at(1, v, 0.03))
        }
      }
      if (door) {
        b.line(black, 0.033, at(0.5, 0, 0.016), at(0.5, 1, 0.016))
        const l = pillars[k - 1],
          r = front - 0.095
        b.box([W, 0.5 * (base + 0.39), (l + r) * 0.5], [0.034, base - 0.39, r - l], rubber)
        for (const z of [l + 0.25 * (r - l), l + 0.75 * (r - l)]) {
          b.box([W + 0.021, 1.06, z], [0.016, 1.3, (r - l) * 0.465], 'stripe')
          b.box([W + 0.035, 1.32, z], [0.017, 0.69, (r - l) * 0.39], glass)
        }
        for (const dir of sides) {
          const hinge = (l + r) / 2 + dir * 0.082
          b.line(
            steel,
            0.016,
            [W + 0.058, 0.873, hinge],
            [W + 0.094, 0.912, hinge],
            [W + 0.094, 1.487, hinge],
            [W + 0.058, 1.534, hinge],
          )
          b.box([W + 0.058, 0.637, hinge], [0.024, 0.087, 0.059], iron, 0.01)
        }
        b.box([W + 0.016, 0.385, (l + r) * 0.5], [0.09, 0.06, r - l], steel)
      }
    }
    const d = s
    const screen = (u: number, t: number, off = 0): Vec3 => [
      u * width(t),
      y(t),
      end(d, t) + d * ((1 - u * u) * (car ? 0.115 : 0.073) + off),
    ]
    const us = [-1, ...rows(b.n(16, 8, 4)).map((t) => (2 * t - 1) * (bus ? 0.933 : 0.907)), 1]
    const vs = [0, 0.108, 0.23, 0.38, 0.5, 0.64, 0.76, bus && d > 0 ? 0.807 : 0.957, 1]
    for (let i = 1; i < us.length; i++)
      for (let j = 1; j < vs.length; j++) {
        const l = us[i - 1],
          r = us[i],
          bottom = vs[j - 1],
          top = vs[j]
        const frame = j === 1 || j === vs.length - 1 || i === 1 || i === us.length - 1
        const m = frame ? (bus ? 'stripe' : 'body') : glass
        b.quad(m, screen(l, bottom), screen(r, bottom), screen(r, top), screen(l, top))
      }
    if (b.detail) {
      const edge = us[1],
        top = vs[vs.length - 2]
      for (const v of [0.108, top])
        b.line(rubber, 0.018, ...us.filter((u) => Math.abs(u) <= Math.abs(edge) + 0.001).map((u) => screen(u, v)))
      for (const dir of sides) {
        b.line(black, 0.014, ...vs.slice(1, -1).map((v) => screen(edge * dir, v)))
        if (d > 0) {
          b.line(black, 0.011, screen(dir * 0.49, 0.115, 0.024), screen(dir * 0.24, bus ? 0.38 : 0.186, 0.033))
          b.line(
            rubber,
            0.013,
            screen(dir * 0.06, bus ? 0.59 : 0.21, 0.036),
            screen(dir * 0.4, bus ? 0.18 : 0.141, 0.037),
          )
        }
      }
      if (bus) b.line(rubber, 0.025, screen(0, 0.108), screen(0, top))
    }
    if (d < 0 && !bus) b.box([0, y(0.89), end(-1, 0.89) - 0.077], [0.28, 0.026, 0.022], red, 0, 2)
  }
  // Crown and shoulders run continuously into the windscreen and pillars.
  const uSteps = rows(b.n(20, 10, 6)),
    vSteps = rows(b.n(16, 8, 4))
  const roof = (u: number, v: number): Vec3 => {
    const x = sin(PI * (u - 0.5)),
      z = sin(PI * (v - 0.5))
    const cross = Math.sqrt(Math.max(0, 1 - x * x)),
      long = Math.sqrt(Math.max(0, 1 - z * z))
    return [
      x * width(1),
      y(1) + (H - y(1)) * (cross * 0.58 + long * 0.42),
      mix(roofBack, roofFront, (1 + z) * 0.5) + z * (1 - x * x) * (car ? 0.115 : 0.073),
    ]
  }
  const roofPaint = bus ? 'stripe' : 'body'
  for (let i = 1; i < uSteps.length; i++)
    for (let j = 1; j < vSteps.length; j++) {
      const a = uSteps[i - 1],
        c = uSteps[i],
        l = vSteps[j - 1],
        r = vSteps[j]
      b.quad(roofPaint, roof(a, l), roof(a, r), roof(c, r), roof(c, l))
    }
  for (const s of [0, 1])
    for (const along of [true, false]) {
      const range = along ? vSteps : uSteps
      for (let i = 1; i < range.length; i++) {
        const a = along ? roof(s, range[i - 1]) : roof(range[i - 1], s)
        const c = along ? roof(s, range[i]) : roof(range[i], s)
        b.quad(roofPaint, a, c, [c[0], y(1) - 0.007, c[2]], [a[0], y(1) - 0.007, a[2]])
      }
    }
  if (b.detail && (bus || van || truck || type === 'pickup')) {
    for (let i = -3; i <= 3; i++)
      b.line(roofPaint, 0.01, ...rows(8).map((v) => roof(0.5 + i * 0.074, 0.141 + v * 0.718)))
    if (bus)
      for (const z of [-2.85, 1.62]) {
        b.box([0, H + 0.051, z], [0.78, 0.12, 0.92], iron, 0.05)
        b.box([0, H + 0.093, z], [0.74, 0.084, 0.88], 'stripe', 0.04)
        for (let i = -3; i <= 3; i++) b.box([0, H + 0.136, z + i * 0.09], [0.56, 0.012, 0.035], rubber)
      }
  }
}
function cargo(b: Parts, truck: boolean) {
  const { W, Z } = b,
    back = -Z + 0.04,
    front = truck ? 1.29 : -0.94,
    mid = (back + front) / 2,
    len = front - back
  const floor = truck ? 1.15 : 0.894,
    top = truck ? 2.56 : 1.23
  b.box([0, floor, mid], [2 * W - 0.085, 0.102, len], rubber, 0.035)
  for (const z of [back, front])
    b.box([0, (top + floor) * 0.5, z], [W * 2 - 0.076, top - floor, 0.09], truck ? 'stripe' : 'body', 0.036)
  for (const s of sides) {
    if (truck) {
      for (let i = 0; i < 6; i++) {
        const y = floor + 0.113 + i * 0.207 + (i >= 3 ? 0.112 * (i - 2) : 0)
        b.box([s * (W - 0.069), y, mid], [0.092, i < 3 ? 0.195 : 0.132, len], 'stripe', 0.014)
      }
      for (let i = 0; i <= 6; i++) {
        const z = mix(back, front, i / 6)
        b.box([s * (W - 0.015), 1.843, z], [0.083, 1.59, 0.084], 'stripe', 0.012)
        if (b.detail)
          for (const y of [1.25, 1.72, 2.4]) {
            b.box([s * (W + 0.027), y, z], [0.022, 0.085, 0.094], iron)
            b.ball([s * (W + 0.039), y, z], [0.013, 0.018, 0.018], steel)
          }
      }
      for (const y of [1.32, 1.735, 2.51])
        b.line('trim', 0.011, [s * (W - 0.017), y, back], [s * (W - 0.017), y, front])
      b.box([s * 0.67, 0.68, 0.036], [0.66, 0.58, 1.31], iron, 0.08)
      for (const z of [-0.38, 0.46]) b.box([s * 0.67, 0.68, z], [0.684, 0.604, 0.062], black, 0.02)
      b.box([s * 0.86, 0.57, b.rear - 0.62], [0.54, 0.7, 0.06], rubber)
    } else {
      b.box([s * (W - 0.052), (top + floor) * 0.5, mid], [0.128, top - floor + 0.04, len], 'body', 0.035)
      b.box([s * (W - 0.061), top + 0.013, mid], [0.119, 0.039, len], rubber, 0.016)
      b.box([s * (W - 0.244), floor + 0.11, b.rear], [0.196, 0.24, 0.86], black, 0.084)
    }
  }
  if (b.detail) {
    for (let i = -7; i <= 7; i++) b.box([i * W * 0.112, floor + 0.056, mid], [0.04, 0.019, len - 0.13], iron)
    for (let i = -2; i <= 2; i++)
      b.box([i * W * 0.38, (top + floor) * 0.5, back - 0.052], [0.049, top - floor, 0.031], truck ? 'stripe' : 'body')
  }
  if (truck) {
    for (const s of sides) {
      b.box([s * 0.874, 0.838, back + 0.029], [0.453, 0.264, 0.182], iron, 0.033)
      b.box([s * 0.874, 0.682, back + 0.016], [0.414, 0.149, 0.219], black, 0.025)
      b.line(iron, 0.052, [s * 0.86, 0.59, back + 0.096], [s * 0.86, 1.209, back + 0.096])
    }
    for (const y of [1.223, 1.524, 1.985, 2.246, 2.516]) {
      b.box([0, y, -Z - 0.035], [2.129, 0.068, 0.035], 'stripe', 0.01)
      b.box([0, y + 0.016, -Z - 0.055], [2.056, 0.011, 0.012], 'trim')
    }
    for (const s of sides) {
      b.box([s * 0.976, 1.823, -Z - 0.052], [0.068, 1.373, 0.049], iron, 0.01)
      for (const y of [1.297, 1.949, 2.346]) {
        b.box([s * 0.975, y, -Z - 0.082], [0.146, 0.073, 0.042], steel, 0.012)
        b.ball([s * 0.975, y, -Z - 0.103], [0.016, 0.016, 0.012], iron)
      }
    }
    b.text(4, [0, 1.76, -Z - 0.039], 1.798, 0.29, -1)
    b.box([0, 0.9, -0.962], [1.43, 0.266, 4.88], black)
    b.box([0, 0.58, -Z + 0.084], [2.18, 0.162, 0.15], iron, 0.024)
  } else b.box([0, 1.13, -Z - 0.022], [0.25, 0.067, 0.03], rubber, 0.01)
}

export function closed(b: Parts) {
  const { type } = b.spec,
    bus = type === 'city-bus',
    truck = type === 'truck',
    van = type === 'microbus',
    pickup = type === 'pickup',
    car = type === 'sedan'
  const { W, Z, H } = b
  const belt = bus ? 1.63 : truck ? 1.875 : van ? 1.09 : pickup ? 1.078 : 0.876
  const sill = bus ? 0.365 : truck ? 0.405 : pickup ? 0.338 : 0.209
  shell(
    b,
    truck ? 1.46 : -Z,
    Z,
    sill,
    belt,
    bus ? 0.016 : truck ? 0.044 : van ? 0.039 : pickup ? 0.11 : 0.133,
    car ? 0.033 : pickup ? 0.075 : 0.014,
  )
  if (bus) {
    cabin(b, belt, -Z + 0.095, Z - 0.105, -Z + 0.16, Z - 0.25, 0.026, [-3.75, -2.39, -1.03, 0.33, 1.69, 2.84, 3.77])
    b.box([0, 2.845, Z - 0.124], [1.87, 0.219, 0.071], black, 0.033)
    b.text(0, [0, 2.845, Z - 0.084], 1.77, 0.207, 1)
    for (const s of sides) {
      b.text(1, [s * (W + 0.015), 1.275, 1.325], 2.42, 0.48, 2 * s)
      b.text(2, [s * (W + 0.015), 0.946, 1.325], 2.05, 0.159, 2 * s)
      if (b.detail)
        for (const y of [0.465, 0.78, 1.61]) {
          const gap = y > 1.1 ? 0 : 0.65
          for (const [from, to] of [
            [-Z + 0.18, b.rear - gap],
            [b.rear + gap, b.front - gap],
            [b.front + gap, Z - 0.17],
          ])
            b.line(iron, 0.013, [s * (W - 0.012), y, from], [s * (W - 0.012), y, to])
        }
    }
    b.text(5, [0, 1.225, -Z - 0.01], 0.91, 0.255, -1)
  } else if (truck) {
    cabin(b, belt, 1.462, Z - 0.094, 1.49, Z - 0.44, 0.073, [])
    b.box([0, 2.781, Z - 0.245], [2.03, 0.26, 0.281], 'body', 0.06)
    b.text(3, [0, 2.771, Z - 0.098], 1.79, 0.201, 1)
  } else if (van) cabin(b, belt, -Z + 0.069, Z - 0.129, -Z + 0.131, Z - 0.603, 0.074, [-1.28, 0.132, 0.947])
  else if (car) cabin(b, belt, -1.65, 1.104, -0.891, 0.337, 0.168, [-0.315])
  else cabin(b, belt, -0.9, 1.365, -0.796, 0.731, 0.123, [0.026])
  if (truck || pickup) cargo(b, truck)
  if (car || van) {
    const top = car ? 0.88 : 1.017,
      low = car ? 0.485 : 0.457
    b.box([0, top - 0.08, -Z - 0.013], [0.552, 0.042, 0.041], van ? black : steel, 0.019)
    b.box([0, top - 0.178, -Z - 0.014], [0.476, 0.144, 0.031], rubber, 0.012)
    b.box([0, top - 0.178, -Z - 0.033], [0.415, 0.116, 0.017], '#ece7d3', 0.008)
    b.text(6, [0, top - 0.178, -Z - 0.044], 0.374, 0.106, -1)
    for (const s of sides)
      b.line(iron, 0.005, [s * (W - 0.231), top, -Z - 0.005], [s * (W - 0.381), low, -Z - 0.007], [0, low, -Z - 0.007])
    if (van) b.line(black, 0.012, [0.381, 1.198, -Z - 0.042], [-0.356, 1.24, -Z - 0.065])
  }
  if (car) b.line(black, 0.008, [0, H, -0.74], [0, H + 0.146, -0.853])
  if (b.detail && !bus) {
    const cuts = car
      ? [-1.32, -0.315, 1.01]
      : pickup
        ? [-0.84, 0.026, 1.23]
        : van
          ? [-1.28, 0.947, 2.058]
          : [1.59, 3.23]
    for (const s of sides) {
      for (const z of cuts) {
        const low = Math.min(Math.abs(z - b.front), Math.abs(z - b.rear)) < b.R + 0.08 ? b.R * 2 + 0.058 : sill + 0.07
        const seam = s * (W - 0.011)
        b.line(iron, 0.004, [seam, belt - 0.02, z], [seam, belt - 0.13, z], [seam, low, z])
        if (car && z === cuts[0])
          b.line(
            iron,
            0.005,
            [seam, low, z],
            [seam, 0.645, -1.139],
            [seam, 0.55, -0.963],
            [seam, 0.338, -0.889],
            [seam, 0.301, -0.808],
          )
      }
      for (const z of cuts.slice(0, -1)) {
        const pos = van && z < 0 ? 0.756 : z + 0.173
        b.box([s * (W - 0.009), belt - 0.127, pos], [0.052, 0.049, 0.165], rubber, 0.021)
        b.box([s * (W + 0.018), belt - 0.117, pos], [0.036, 0.026, 0.132], truck ? black : steel, 0.01)
      }
      b.line(
        truck ? iron : 'body',
        0.013,
        [s * (W - 0.02), sill + 0.091, truck ? cuts[0] : b.rear + b.R + 0.082],
        [s * (W - 0.02), sill + 0.091, b.front - b.R - (truck ? 0.131 : 0.08)],
      )
      if (van) {
        b.box([s * W, 0.921, -0.68], [0.031, 0.039, 2.61], iron, 0.014)
        b.box([s * W, 0.873, -0.69], [0.018, 0.033, 2.621], 'stripe', 0.008)
      }
      if (pickup) b.box([s * W, 0.267, 0.124], [0.144, 0.067, 2.235], rubber, 0.03)
    }
  }
  const ly = bus ? 0.79 : truck ? 0.839 : van ? 0.79 : pickup ? 0.91 : 0.653
  const lx = bus ? 0.94 : truck ? 0.855 : van ? 0.67 : pickup ? 0.705 : 0.645
  const bumper = bus ? 'body' : truck ? 'body' : pickup || van ? 'trim' : 'body'
  for (const d of sides) {
    if (!(truck && d === -1)) {
      b.box([0, sill + 0.126, d * (Z - 0.121)], [W * 2 - 0.044, 0.259, 0.319], bumper, 0.101)
      b.box([0, sill + 0.068, d * (Z + 0.054)], [W * 1.37, 0.061, 0.021], rubber, 0.009)
    }
    if (d === 1 || !(car || van)) {
      const plate = truck && d === -1 ? Z + 0.016 : Z + 0.067
      b.box([0, sill + 0.164, d * plate], [0.416, 0.139, 0.02], '#e4dec8', 0.009)
      b.text(6, [0, sill + 0.164, d * (plate + 0.012)], 0.383, 0.106, d)
    }
  }
  const gw = lx * 2 - (bus ? 0.52 : truck ? 0.44 : 0.38)
  if (truck || bus) {
    const cy = truck ? 1.199 : 1.146
    b.box([0, cy, Z + 0.013], [truck ? 1.681 : 1.55, truck ? 0.256 : 0.098, 0.041], black, 0.017)
    for (const v of truck ? [-0.084, 0, 0.084] : [0])
      b.box([0, cy + v, Z + 0.038], [truck ? 1.644 : 1.52, 0.026, 0.016], steel, 0.007)
    if (truck)
      for (const s of sides) {
        b.box([s * 0.95, 1.384, Z + 0.013], [0.183, 0.078, 0.041], amber, 0.02, 3)
        b.box([s * 1.012, 0.368, 1.594], [0.29, 0.087, 0.248], iron, 0.027)
        b.line(steel, 0.014, [s * 1.13, 0.585, 1.662], [s * 1.13, 0.585, 1.734])
        b.line(iron, 0.006, [s * 1.14, 1.599, 1.526], [s * 1.14, 1.599, 3.307])
      }
  } else {
    const low = sill + 0.105
    b.box([0, low, Z + 0.041], [W * 1.237, 0.126, 0.031], black, 0.015)
    for (const v of [-0.033, 0, 0.033]) b.box([0, low + v, Z + 0.059], [W * 1.167, 0.012, 0.011], iron)
    for (const s of sides) {
      b.box([s * (W - 0.196), low, Z + 0.018], [0.17, 0.124, 0.055], rubber, 0.027)
      b.ball([s * (W - 0.184), low, Z + 0.051], [0.044, 0.041, 0.013], steel)
      if (b.detail && !van) {
        const crease = rows(12).map((t): Vec3 => [
          s * mix(W * 0.697, W * 0.703, t),
          belt + 0.017 - (pickup ? 0.11 : 0.133) * (1 - t) ** 1.5,
          Z - 1.05 * t,
        ])
        b.line(iron, 0.0037, ...crease)
      }
    }
  }
  b.box([0, ly - 0.026, Z + 0.012], [gw, 0.264, 0.052], black, 0.026)
  b.panel([0, ly - 0.026, Z + 0.041], gw * 0.98, 0.233, 1, steel, 'grille')
  if (b.detail) b.ball([0, ly, Z + 0.053], [0.067, 0.048, 0.015], steel)
  for (const s of sides) {
    if (bus || truck) b.lamp(Z + 0.012, ly, s * lx, 0.445, 0.204, 'pair')
    else sweptLamp(b, s, 1, ly, gw / 2, van ? 0.295 : 0.17)
    if (bus || truck) b.box([s * (W - 0.104), ly, Z - 0.078], [0.078, 0.096, 0.137], amber, 0.024, 3)
    else b.ball([s * (W - 0.034), ly + 0.039, Z - 0.187], [0.023, 0.032, 0.057], amber, 3)
    const ry = bus ? 0.97 : truck ? 0.688 : van ? 1.035 : pickup ? 0.974 : 0.768
    const rx = bus ? 1.055 : truck ? 0.88 : van ? 0.75 : pickup ? 0.799 : 0.639
    if (car) sweptLamp(b, s, -1, ry, 0.463, 0.178)
    else if (truck) {
      b.lamp(-Z - 0.088, ry, s * rx, 0.362, 0.163, 'tail')
      b.box([s * rx, 0.839, -Z - 0.076], [0.347, 0.081, 0.029], amber, 0.012, 3)
      b.box([s * 0.684, 0.689, -Z - 0.106], [0.047, 0.128, 0.035], white, 0.009)
    } else {
      const len = bus ? 0.665 : 0.493
      b.box([s * rx, ry, -Z + 0.096], [0.132, len, 0.244], red, 0.042, 2)
      for (const d of sides)
        b.box(
          [s * rx, ry + d * len * 0.156, -Z - 0.029],
          [0.132, 0.076, 0.018],
          d > 0 ? amber : white,
          0.009,
          d > 0 ? 3 : 0,
        )
    }
    if (bus) b.box([s * (W - 0.163), H - 0.164, -Z + 0.125], [0.143, 0.068, 0.08], red, 0.024, 2)
    if (bus || truck)
      b.box([s * (W - 0.163), H - 0.174, Z - (bus ? 0.199 : 0.22)], [0.15, 0.076, 0.093], amber, 0.034, 4)
  }
  if (bus || truck) {
    for (const s of sides) {
      const x = s * (W + 0.139)
      b.line(black, 0.022, [s * (W - 0.12), H - 0.18, Z - 0.324], [x, H - 0.17, Z - 0.214], [x, H - 0.62, Z - 0.173])
      b.box([x, H - 0.712, Z - 0.17], [0.168, 0.377, 0.122], black, 0.052)
      b.box([x, H - 0.712, Z - 0.235], [0.138, 0.32, 0.02], steel, 0.009)
    }
  } else b.mirror(W - 0.066, belt - 0.031, van ? 1.89 : pickup ? 1.136 : 0.816, van ? 1.42 : 1, 0.175)
}
function sweptLamp(b: Parts, s: number, d: number, y: number, inner: number, h: number) {
  const { Z, W } = b
  const path = [
    [inner, Z + 0.029],
    [W - 0.238, Z + 0.02],
    [W - 0.136, Z - 0.012],
    [W - 0.066, Z - 0.068],
    [W - 0.032, Z - 0.137],
    [W - 0.017, Z - 0.224],
    [W - 0.017, Z - 0.345],
  ]
  const corner = (i: number, v: number, off = 0): Vec3 => {
    const [x, z] = path[i],
      t = i / (path.length - 1)
    return [s * (x + off * t), y + h * ((v - 0.5) * (1 - 0.28 * t) + t * 0.36 - 0.081), d * (z + (1 - t) * off)]
  }
  for (let i = 1; i < path.length; i++) {
    const u0 = (i - 1) / 6,
      u1 = i / 6
    b.quad(
      d === 1 ? iron : red,
      corner(i - 1, 0, -0.005),
      corner(i, 0, -0.005),
      corner(i, 1, -0.005),
      corner(i - 1, 1, -0.005),
    )
    b.quad(
      d === 1 ? white : '#ff4951',
      corner(i - 1, 0),
      corner(i, 0),
      corner(i, 1),
      corner(i - 1, 1),
      d === 1 ? 'head' : 'tail',
      d === 1 ? 1 : 2,
      [u0, 0.09, u1, 0.92],
    )
    for (const v of [0, 1]) b.quad(iron, corner(i - 1, v), corner(i, v), corner(i, v, -0.051), corner(i - 1, v, -0.051))
  }
  if (b.detail) {
    for (const v of [0, 1]) b.line(iron, 0.007, ...path.map((_, i) => corner(i, v)))
    b.line(iron, 0.007, corner(6, 0), corner(6, 1))
  }
}
