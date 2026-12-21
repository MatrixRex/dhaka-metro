import { Parts, rows, sides, PI, cos, sin, black, glass, rubber, iron, steel, amber, red, mix, white } from './parts.ts'
import type { Vec3 } from './geo.ts'

const skin = '#935f44',
  shirt = '#48889c',
  denim = '#334354'
function rider(b: Parts, y: number, z: number, grip: Vec3, mode: 'pedal' | 'motor' | 'cab') {
  const pedal = mode === 'pedal',
    motor = mode === 'motor'
  const lean = pedal ? 0.195 : motor ? 0.123 : 0.052
  const chest = z + lean,
    sweater = motor ? '#72564b' : pedal ? shirt : '#a2aaa3'
  b.ball([0, y + 0.01, z], [0.158, 0.115, 0.154], denim)
  b.ball([0, y + 0.276, z + 0.5 * lean], [0.184, 0.308, 0.128], sweater, 0, lean * 1.9)
  b.line(skin, 0.063, [0, y + 0.446, chest], [0, y + 0.59, chest + 0.042])
  b.ball([0, y + 0.644, chest + 0.058], [0.098, 0.135, 0.108], skin, 0, 0.13)
  if (motor) {
    b.ball([0, y + 0.678, chest + 0.045], [0.128, 0.145, 0.146], black)
    b.ball([0, y + 0.665, chest + 0.128], [0.121, 0.08, 0.091], glass)
    b.ball([0, y + 0.602, chest + 0.117], [0.101, 0.049, 0.093], rubber)
  } else b.ball([0, y + 0.718, chest + 0.043], [0.101, 0.075, 0.112], black)
  for (const s of sides) {
    const a: Vec3 = [s * 0.147, y + 0.438, chest]
    const e: Vec3 = [s * (grip[0] + 0.022), y + 0.227, mix(chest, grip[2], 0.46)]
    const hand: Vec3 = [s * grip[0], grip[1], grip[2]]
    b.ball(a, [0.072, 0.071, 0.078], sweater)
    b.line(sweater, 0.068, a, e)
    b.ball(e, [0.057, 0.057, 0.057], skin)
    b.line(skin, 0.044, e, hand)
    b.ball(hand, [0.047, 0.046, 0.068], skin)
    const hip: Vec3 = [s * 0.09, y, z]
    const foot: Vec3 = pedal
      ? [s * 0.121, 0.34 + s * 0.149, z + 0.144 + s * 0.07]
      : motor
        ? [s * 0.178, 0.32, z + 0.07]
        : [s * 0.135, 0.409, z + 0.375]
    const knee: Vec3 = [
      s * (motor ? 0.184 : 0.128),
      pedal ? y - 0.199 + s * 0.127 : y - 0.074,
      z + (pedal ? 0.309 + s * 0.065 : 0.354),
    ]
    b.line(denim, 0.079, hip, knee)
    b.ball(knee, [0.079, 0.08, 0.08], denim)
    b.line(denim, 0.06, knee, foot)
    b.ball([foot[0], foot[1] - 0.027, foot[2] + 0.039], [0.066, 0.051, 0.126], rubber)
  }
}
function fender(b: Parts, x: number, z: number, r: number, w: number, m: string) {
  const shell = (u: number, t: number): Vec3 => {
    const a = mix(-0.24, 1.29, t) * PI,
      radius = r + 0.019 + 0.018 * (1 - u * u)
    return [x + u * w, r + radius * sin(a), z + radius * cos(a)]
  }
  const ring = rows(b.n(24, 12, 6))
  for (let i = 1; i < ring.length; i++) {
    const a = 0.16 + ring[i - 1] * 0.68,
      c = 0.16 + ring[i] * 0.68
    for (const s of sides) b.quad(m, shell(0, a), shell(s, a), shell(s, c), shell(0, c))
  }
  if (b.detail) for (const s of sides) b.line(steel, 0.004, ...ring.map((t) => shell(s, 0.16 + t * 0.68)))
}
function hood(b: Parts) {
  const { rear } = b
  const at = (t: number, v: number): Vec3 => {
    const angle = t * PI
    const x = -cos(angle) * (0.461 + 0.025 * sin(PI * v))
    const arc = sin(angle)
    return [x, 1.233 + arc * (0.504 + 0.09 * v) + 0.028 * sin(PI * v * 5), -0.489 - 0.731 * v - 0.051 * arc]
  }
  const ring = rows(b.n(24, 12, 8)),
    ribs = rows(b.n(10, 5, 2))
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1],
      c = ring[i]
    for (let k = 1; k < ribs.length; k++) {
      const l = ribs[k - 1],
        r = ribs[k]
      b.quad('stripe', at(a, l), at(c, l), at(c, r), at(a, r), 'fabric', 0, [a, r, c, l])
    }
    b.quad('stripe', at(a, 1), at(c, 1), [at(c, 1)[0], 1.12, -1.16], [at(a, 1)[0], 1.12, -1.16])
  }
  for (const v of [0, 0.4, 0.8, 1]) b.line('trim', 0.012, ...ring.map((t) => at(t, v)))
  for (const s of sides) {
    const pivot: Vec3 = [s * 0.472, 0.997, rear]
    for (const v of ribs) {
      const edge = at(s > 0 ? 1 : 0, v)
      b.line(steel, 0.008, pivot, edge)
      b.quad('stripe', pivot, edge, at(s > 0 ? 1 : 0, Math.min(1, v + 0.145)), pivot)
    }
    b.line('trim', 0.021, pivot, [s * 0.468, 1.205, -0.492], [s * 0.452, 1.104, -0.36], [s * 0.45, 0.936, -0.416])
    b.ball(pivot, [0.029, 0.048, 0.048], 'trim')
  }
  if (b.detail)
    for (const t of rows(b.near ? 18 : 9)) {
      const [x, y, z] = at(t, 0)
      b.ball([x, y, z + 0.013], [0.056, 0.061, 0.016], 'trim')
      b.ball([x, y, z + 0.029], [0.037, 0.038, 0.012], '#259880')
      b.ball([x, y, z + 0.041], [0.018, 0.02, 0.007], red)
      b.line('trim', 0.004, [x, y - 0.04, z], [x, y - 0.105, z])
    }
}
export function cycle(b: Parts) {
  const van = b.spec.type === 'cycle-van',
    { front, rear, W, Z, R } = b
  const seat = front - 0.751,
    stem = front - 0.126,
    crank = seat + 0.16
  const hip = 0.978,
    grip: Vec3 = [0.26, 1.035, stem - 0.089]
  const bb: Vec3 = [0, 0.279, crank],
    head: Vec3 = [0, 0.816, stem],
    saddle: Vec3 = [0, 0.881, seat]
  b.line('body', 0.024, bb, saddle)
  b.line('body', 0.021, bb, [0, 0.689, stem + 0.022], head, [0, 0.782, seat + 0.02])
  b.line('body', 0.019, [0, 0.737, stem + 0.01], [0, 0.732, seat + 0.035])
  b.steerPivot = [0, front, 1]
  b.line(steel, 0.016, head, [0, 1.005, stem - 0.047], [0, 1.071, stem + 0.03])
  b.steerPivot = [0, 0, 0]
  b.ball(saddle, [0.114, 0.042, 0.163], rubber)
  b.line(steel, 0.018, [0, 0.791, seat + 0.026], saddle)
  b.line(steel, 0.052, [-0.043, 0.279, crank], [0.043, 0.279, crank])
  for (const s of sides) {
    b.steerPivot = [0, front, 1]
    b.line('body', 0.017, [s * 0.041, R, front], [s * 0.046, 0.494, front - 0.052], [s * 0.035, 0.751, stem])
    b.line(steel, 0.013, [0, 1.07, stem + 0.03], [s * 0.19, 1.083, stem + 0.017], [s * 0.294, 1.027, stem - 0.114])
    b.line(black, 0.022, [s * 0.214, 1.052, stem - 0.048], [s * 0.314, 1.02, stem - 0.144])
    b.steerPivot = [0, 0, 0]
    b.line('body', 0.021, bb, [s * 0.111, 0.325, rear], [s * 0.133, 0.659, rear - 0.196])
    b.line('body', 0.016, saddle, [s * 0.213, 0.38, rear])
    b.line('body', 0.022, [s * (W - 0.083), R, rear], [s * (W - 0.102), 0.641, rear + 0.336], [s * 0.042, 0.279, crank])
    const pz = crank + s * 0.07,
      py = 0.279 + s * 0.149
    b.line(steel, 0.013, [s * 0.064, 0.279, crank], [s * 0.077, py, pz], [s * 0.152, py, pz])
    b.box([s * 0.121, py, pz], [0.109, 0.026, 0.069], black)
    if (b.detail) {
      b.line(iron, 0.005, [0.049, 0.279 + s * 0.077, crank], [0.049, R + s * 0.04, rear])
      b.steerPivot = [0, front, 1]
      b.line(iron, 0.005, [s * 0.044, R, front], [s * 0.044, R + 0.119, front - 0.341])
      b.steerPivot = [0, 0, 0]
    }
  }
  if (b.detail)
    b.line(
      steel,
      0.006,
      ...rows(24).map((t): Vec3 => [0.056, 0.279 + 0.083 * sin(t * 2 * PI), crank + 0.083 * cos(t * 2 * PI)]),
    )
  b.steerPivot = [0, front, 1]
  fender(b, 0, front, R, 0.038, 'body')
  b.steerPivot = [0, 0, 0]
  rider(b, hip, seat, grip, 'pedal')
  if (van) {
    const start = seat - 0.142,
      len = Z + start
    for (const s of sides) {
      b.box([s * 0.298, 0.68, start - len / 2], [0.063, 0.101, len], 'trim')
      b.line('body', 0.022, [s * 0.28, R, rear], [s * 0.28, 0.674, start - 0.124])
      b.box([s * 0.51, 0.69, -Z], [0.104, 0.056, 0.02], red, 0.009)
    }
    for (let i = 0; i < 7; i++) {
      const x = (W * (i - 3)) / 3.5,
        w = (2 * W) / 7 - 0.007
      b.box([x, 0.741, start - len / 2], [w, 0.057, len], 'stripe', 0.009)
      b.quad(
        'stripe',
        [x - w / 2, 0.77, start],
        [x + w / 2, 0.77, start],
        [x + w / 2, 0.77, -Z],
        [x - w / 2, 0.77, -Z],
        'wood',
        0,
        [0, i / 7, 1, (i + 1) / 7],
      )
      if (b.near) for (const z of [start - 0.053, -Z + 0.056]) b.ball([x, 0.772, z], [0.009, 0.004, 0.009], iron)
    }
    b.box([0, 0.681, -Z + 0.029], [1.14, 0.093, 0.057], 'trim')
    b.text(8, [0, 0.684, -Z - 0.004], 0.64, 0.079, -1)
  } else {
    for (const s of sides) {
      fender(b, s * (W - 0.034), rear, R, 0.041, steel)
      b.line(
        'body',
        0.022,
        [s * 0.33, R, rear],
        [s * 0.35, 0.86, -1.11],
        [s * 0.38, 0.865, -0.42],
        [s * 0.294, 0.456, -0.196],
        [s * 0.28, 0.385, rear],
      )
      b.box([s * 0.44, 0.654, -1.157], [0.07, 0.071, 0.046], red, 0.015)
    }
    b.box([0, 0.462, -0.342], [0.764, 0.056, 0.432], 'body', 0.023)
    b.box([0, 0.742, -0.799], [0.836, 0.244, 0.715], 'body', 0.061)
    for (const s of sides) {
      b.panel([s * 0.42, 0.763, -0.795], 0.604, 0.121, s * 2, '#ffcb60', 'art')
      for (const y of [0.678, 0.841]) b.line('trim', 0.009, [s * 0.421, y, -1.071], [s * 0.421, y, -0.506])
    }
    b.box([0, 0.915, -0.779], [0.866, 0.143, 0.672], 'stripe', 0.064)
    b.box([0, 1.135, -1.084], [0.857, 0.429, 0.113], 'stripe', 0.055)
    b.box([0, 0.675, -1.164], [0.833, 0.524, 0.066], 'trim', 0.029)
    b.panel([0, 0.726, -1.201], 0.78, 0.36, -1, '#ffce6b', 'art')
    b.text(7, [0, 0.485, -1.202], 0.745, 0.087, -1)
    hood(b)
  }
}

export function cng(b: Parts) {
  const { W, Z, front, rear } = b
  b.box([0, 0.315, -0.18], [1.199, 0.128, 2.18], 'body', 0.061)
  b.box([0, 0.635, -0.914], [1.234, 0.694, 0.766], 'body', 0.127)
  b.box([0, 0.713, -0.591], [1.151, 0.186, 0.508], black, 0.086)
  b.box([0, 0.955, -0.849], [1.129, 0.535, 0.128], rubber, 0.057)
  b.box([0, 0.534, 0.312], [0.563, 0.279, 0.376], black, 0.086)
  b.box([0, 0.651, 0.364], [0.684, 0.112, 0.405], rubber, 0.048)
  b.box([0, 1.257, -1.092], [1.249, 0.695, 0.333], 'stripe', 0.135)
  b.box([0, 1.577, -0.179], [1.274, 0.127, 2.124], 'stripe', 0.061)
  const canopy = rows(b.n(16, 10, 5))
  const peak = (t: number, v: number): Vec3 => [
    0.649 * cos(t * PI),
    1.573 + 0.131 * sin(t * PI) * (0.89 + 0.11 * sin(v * PI * 4)),
    mix(-1.264, 0.891, v),
  ]
  for (let i = 1; i < canopy.length; i++)
    for (let j = 1; j < canopy.length; j++) {
      const a = canopy[i - 1],
        c = canopy[i],
        l = canopy[j - 1],
        r = canopy[j]
      b.quad('stripe', peak(a, l), peak(c, l), peak(c, r), peak(a, r), 'fabric', 0, [a, r, c, l])
    }
  for (const v of [0, 0.25, 0.5, 0.75, 1]) b.line(rubber, 0.011, ...canopy.map((t) => peak(t, v)))
  b.box([0, 1.3, -1.267], [0.499, 0.258, 0.02], glass, 0.009)
  const arc = rows(b.n(20, 10, 6))
  // Curved apron and raked windscreen. The central mudguard projects beyond the apron.
  const point = (t: number, v: number): Vec3 => {
    const a = (t - 0.5) * PI,
      w = v < 0.51 ? 0.493 + v * 0.216 : 0.602 - 0.115 * (v - 0.51)
    return [w * sin(a), 0.328 + 1.263 * v, 0.703 + 0.403 * cos(a) - 0.279 * Math.max(0, v - 0.5) * 2]
  }
  const levels = [0, 0.24, 0.463, 0.535, 0.925, 1]
  for (let i = 1; i < arc.length; i++)
    for (let j = 1; j < levels.length; j++) {
      const a = arc[i - 1],
        c = arc[i],
        lo = levels[j - 1],
        hi = levels[j]
      const screen = j === 4 && i > 1 && i < arc.length - 1
      b.quad(screen ? glass : 'body', point(a, lo), point(c, lo), point(c, hi), point(a, hi))
    }
  for (const v of [0.506, 0.539, 0.925]) b.line(v === 0.506 ? 'trim' : black, 0.013, ...arc.map((t) => point(t, v)))
  if (b.near) b.line(black, 0.012, [0.188, 1.004, 1.081], [-0.185, 1.376, 0.895])
  b.steerPivot = [0, front, 1]
  b.line(steel, 0.033, [0, 0.23, front], [0, 0.69, 0.779], [0, 0.914, 0.644])
  b.line(steel, 0.021, [-0.289, 0.923, 0.697], [0.289, 0.923, 0.697])
  fender(b, 0, front, b.R, 0.103, 'body')
  b.steerPivot = [0, 0, 0]
  b.ball([0, 0.699, 1.124], [0.142, 0.141, 0.103], steel)
  b.panel([0, 0.699, 1.228], 0.222, 0.222, 1, white, 'round', 1)
  for (const s of sides) {
    fender(b, s * 0.553, rear, b.R, 0.099, 'body')
    b.box([s * 0.61, 0.542, rear], [0.067, 0.131, 0.473], 'body', 0.03)
    b.box([s * 0.515, 0.668, -1.305], [0.116, 0.202, 0.048], red, 0.021, 2)
    b.ball([s * 0.427, 0.863, 1.006], [0.056, 0.043, 0.051], amber, 3)
    b.box([s * 0.576, 1.246, -0.904], [0.092, 0.637, 0.655], 'stripe', 0.044)
    b.line('trim', 0.013, [s * 0.647, 1.525, 0.785], [s * 0.65, 1.53, -0.941], [s * 0.62, 1.44, -1.185])
    b.line(
      'body',
      0.026,
      [s * 0.593, 0.346, 0.691],
      [s * 0.593, 1.421, 0.68],
      [s * 0.572, 1.545, 0.606],
      [s * 0.576, 1.55, -0.742],
      [s * 0.586, 0.348, -0.742],
    )
    for (const z of [-0.102, 0.022]) b.line('body', 0.023, [s * 0.611, 0.32, z], [s * 0.611, 1.559, z])
    for (const [l, r] of [
      [-0.721, -0.112],
      [0.027, 0.683],
    ]) {
      b.box([s * 0.607, 0.522, (l + r) / 2], [0.042, 0.336, r - l], 'body', 0.018)
      b.line(
        black,
        0.012,
        [s * 0.631, 0.729, l],
        [s * 0.631, 0.729, r],
        [s * 0.631, 1.49, r],
        [s * 0.631, 1.49, l],
        [s * 0.631, 0.729, l],
      )
      if (b.detail) {
        for (let j = 1; j < 13; j++) {
          const z = mix(l, r, j / 13),
            y = mix(0.73, 1.49, j / 13)
          b.line(iron, 0.003, [s * 0.627, 0.719, z], [s * 0.627, 1.49, z])
          b.line(iron, 0.003, [s * 0.627, y, l], [s * 0.627, y, r])
        }
        b.line(steel, 0.016, [s * 0.642, 0.938, l], [s * 0.642, 0.938, r])
      }
    }
    b.text(9, [s * 0.632, 0.542, 0.343], 0.552, 0.133, s * 2)
    if (b.detail)
      for (let k = 0; k < 6; k++) b.box([s * 0.178, 0.461 + k * 0.063, -1.297], [0.288, 0.026, 0.019], black)
  }
  b.text(10, [0, 0.913, -1.302], 0.416, 0.126, -1)
  b.mirror(0.551, 1.067, 0.714, 1.095, 0.168)
  rider(b, 0.729, 0.268, [0.238, 0.924, 0.697], 'cab')
}

export function motorcycle(b: Parts) {
  const { rear, front } = b
  b.steerPivot = [0, front, 1]
  fender(b, 0, front, 0.3, 0.058, 'body')
  b.steerPivot = [0, 0, 0]
  fender(b, 0, rear, 0.309, 0.065, black)
  b.line(iron, 0.049, [0, 0.728, -0.697], [0, 0.564, -0.06], [0, 0.744, 0.426])
  b.ball([0, 0.757, 0.204], [0.169, 0.171, 0.296], 'body', 0, -0.086)
  b.ball([0, 0.703, 0.19], [0.17, 0.066, 0.232], 'stripe')
  b.ball([0, 0.735, -0.411], [0.149, 0.076, 0.455], black, 0, 0.127)
  b.ball([0, 0.662, -0.493], [0.131, 0.084, 0.404], 'body', 0, 0.157)
  b.ball([0, 0.557, -0.197], [0.144, 0.122, 0.193], rubber)
  b.box([0, 0.432, 0.093], [0.274, 0.269, 0.29], iron, 0.058)
  b.line(steel, 0.13, [-0.149, 0.358, 0.064], [0.149, 0.358, 0.064])
  for (const s of sides) {
    b.steerPivot = [0, front, 1]
    b.line(steel, 0.03, [s * 0.071, 0.303, front], [s * 0.071, 0.965, 0.407])
    b.line(iron, 0.038, [s * 0.071, 0.303, front], [s * 0.071, 0.541, 0.562])
    b.steerPivot = [0, 0, 0]
    b.line(iron, 0.032, [s * 0.081, 0.308, rear], [s * 0.094, 0.316, 0.111])
    b.line(steel, 0.018, [s * 0.106, 0.312, rear], [s * 0.106, 0.676, -0.451])
    b.steerPivot = [0, front, 1]
    b.line(steel, 0.021, [0, 0.96, 0.417], [s * 0.221, 1.01, 0.397], [s * 0.343, 0.976, 0.335])
    b.line(black, 0.026, [s * 0.224, 1.01, 0.393], [s * 0.347, 0.976, 0.326])
    b.steerPivot = [0, 0, 0]
    b.line(iron, 0.017, [s * 0.084, 0.294, -0.092], [s * 0.208, 0.294, -0.092])
    for (const d of sides) {
      b.steerPivot = d > 0 ? [0, front, 1] : [0, 0, 0]
      b.ball([s * 0.161, d > 0 ? 0.867 : 0.757, d > 0 ? 0.561 : -0.847], [0.039, 0.036, 0.05], amber, 3)
    }
    b.steerPivot = [0, 0, 0]
    if (b.detail) {
      b.steerPivot = [0, front, 1]
      b.line(steel, 0.012, [s * 0.234, 1, 0.39], [s * 0.292, 1.184, 0.397])
      b.ball([s * 0.31, 1.196, 0.397], [0.071, 0.046, 0.023], black)
      b.steerPivot = [0, 0, 0]
      for (let i = 0; i < 9; i++)
        b.line(
          iron,
          0.009,
          [s * 0.106, 0.369 + 0.027 * i, rear + 0.014 * i],
          [s * 0.106, 0.382 + 0.027 * i, rear + 0.014 * i],
        )
    }
  }
  if (b.detail) for (let i = 0; i < 7; i++) b.box([0, 0.479 + i * 0.024, 0.16], [0.259, 0.011, 0.166], steel)
  b.line(steel, 0.029, [-0.075, 0.436, 0.204], [-0.122, 0.329, 0.289], [-0.144, 0.204, 0.165], [-0.144, 0.225, -0.419])
  b.line(iron, 0.068, [-0.143, 0.241, -0.234], [-0.143, 0.392, -0.883])
  b.line(steel, 0.046, [-0.177, 0.256, -0.295], [-0.177, 0.39, -0.848])
  b.steerPivot = [0, front, 1]
  b.ball([0, 0.929, 0.511], [0.149, 0.158, 0.128], 'body', 0, 0.215)
  b.ball([0, 0.917, 0.61], [0.106, 0.111, 0.052], white, 1)
  b.panel([0, 0.918, 0.657], 0.195, 0.193, 1, white, 'round', 1)
  b.steerPivot = [0, 0, 0]
  b.box([0, 0.749, -0.884], [0.236, 0.11, 0.089], red, 0.038, 2)
  b.box([0, 0.581, -0.904], [0.19, 0.116, 0.023], white)
  b.text(6, [0, 0.583, -0.918], 0.178, 0.079, -1)
  rider(b, 0.855, -0.167, [0.286, 0.996, 0.358], 'motor')
}
