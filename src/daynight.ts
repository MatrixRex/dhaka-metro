// The clock of the day, and what the light looks like at each height of the sun.
import * as T from 'three'
import { elevationDeg, moonDir, sunDir } from './sun'
import { night } from './nightlight'

export const DEFAULT_HOUR = 15.5
/** Speed 1 runs this many game seconds in a real second: a day in 24 minutes. */
const RATE = 60
/**
 * Shadow contrast by day: the sky's fill is turned down and the sun up to match. Both ease
 * in from the horizon, so dusk and night keep the table's values. 1 and 1 switch it off.
 */
const DAY_FILL = 0.68,
  DAY_SUN = 1.2,
  /** Share of the sky fill taken away that goes back to surfaces inside the train. */
  INDOOR = 0.8

const colour = (hex: number) => new T.Color(hex)

type Row = {
  e: number
  sun: T.Color
  sunPower: number
  sky: T.Color
  ground: T.Color
  ambient: number
  fog: T.Color
  density: number
  exposure: number
  zenith: T.Color
  horizon: T.Color
  windows: number
  lamps: number
  cabin: number
}

type Values = [
  e: number,
  sun: number,
  sunPower: number,
  sky: number,
  ground: number,
  ambient: number,
  fog: number,
  density: number,
  exposure: number,
  zenith: number,
  horizon: number,
  windows: number,
  lamps: number,
  cabin: number,
]

// Rows by the sun's elevation in degrees, lowest first; colours are sRGB.
const rows: Row[] = (
  [
    [-14, 0x9fb4ff, 0.45, 0x364770, 0x2a2422, 0.7, 0x26252f, 1.2, 1.6, 0x070b1a, 0x3a333c, 1, 1, 1],
    [-8, 0x9fb4ff, 0.26, 0x42547e, 0x2e2826, 0.75, 0x343a4c, 1.2, 1.48, 0x0f1a38, 0x4a4550, 1, 1, 1],
    [-4, 0xff8a4c, 0, 0x6776a6, 0x403a37, 0.95, 0x6a6f86, 1.15, 1.32, 0x223a70, 0x9a7f86, 0.85, 0.9, 0.85],
    [0, 0xff8a4c, 0.9, 0x8e9cc4, 0x6a5c54, 1.25, 0xb49a90, 1.1, 1.18, 0x3a5590, 0xe0906a, 0.5, 0.6, 0.6],
    [4, 0xff9c52, 2.9, 0xb6c4e0, 0x9a8676, 1.5, 0xd8bfa3, 1.05, 1.08, 0x4a6fa8, 0xeab48a, 0.25, 0.3, 0.35],
    [12, 0xffc07c, 3.3, 0xd2e0fa, 0xb0a08e, 2.05, 0xddd8d2, 1.0, 1.0, 0x4f7fc0, 0xd9dde0, 0, 0, 0.1],
    [30, 0xffe2bc, 3.0, 0xe0efff, 0xb8b2a9, 2.33, 0xd1deeb, 1.0, 1.0, 0x4f7fc0, 0xd9dde0, 0, 0, 0],
  ] as Values[]
).map(([e, sun, sunPower, sky, ground, ambient, fog, density, exposure, zenith, horizon, windows, lamps, cabin]) => ({
  e,
  sun: colour(sun),
  sunPower,
  sky: colour(sky),
  ground: colour(ground),
  ambient,
  fog: colour(fog),
  density,
  exposure,
  zenith: colour(zenith),
  horizon: colour(horizon),
  windows,
  lamps,
  cabin,
}))

const moonColour = colour(0x9fb4ff)
const dayFill = new T.Color()
const interiorWarm = colour(0xffedd2),
  stationWarm = colour(0xffe8c4)

const lerp = T.MathUtils.lerp
const smooth = (x: number, a: number, b: number) => T.MathUtils.smoothstep(x, a, b)

/** Share of building windows that are lit, by the clock. */
const occupancy: [number, number][] = [
  [0, 0.45],
  [1, 0.3],
  [1.5, 0.2],
  [5, 0.2],
  [6, 0.35],
  [17.5, 0.35],
  [19, 0.6],
  [23, 0.6],
  [24, 0.45],
]
function litAt(hour: number) {
  const i = Math.max(1, occupancy.findIndex(([h]) => h >= hour))
  const [a, x] = occupancy[i - 1],
    [b, y] = occupancy[i]
  return lerp(x, y, (hour - a) / (b - a))
}

export function createDayNight(hour = DEFAULT_HOUR, speed = 1) {
  const clock = { hour, speed, frozen: speed === 0 }
  const state = {
    elevation: 0,
    /** Direction towards whatever casts the shadows: the sun, or the moon after dusk. */
    light: new T.Vector3(),
    sun: new T.Vector3(),
    moon: new T.Vector3(),
    sunColour: new T.Color(),
    sunPower: 0,
    sky: new T.Color(),
    ground: new T.Color(),
    ambient: 0,
    fog: new T.Color(),
    density: 1,
    exposure: 1,
    zenith: new T.Color(),
    horizon: new T.Color(),
    glow: 0,
    panorama: 1,
    stars: 0,
    lamps: 0,
    /** How bright the open surroundings are, against full day. */
    level: 1,
  }

  /** Recomputes everything from the clock. */
  function update() {
    const sun = sunDir(clock.hour),
      e = elevationDeg(sun)
    state.elevation = e
    state.sun.set(...sun)
    state.moon.set(...moonDir(clock.hour))
    // The swap happens while the light is at zero.
    state.light.copy(e >= -4 ? state.sun : state.moon)
    let i = 1
    while (i < rows.length - 1 && rows[i].e < e) i++
    const a = rows[i - 1],
      b = rows[i],
      t = smooth(e, a.e, b.e)
    if (e < -4) state.sunColour.copy(moonColour)
    else state.sunColour.lerpColors(a.sun, b.sun, t)
    state.sunPower = lerp(a.sunPower, b.sunPower, t)
    state.sky.lerpColors(a.sky, b.sky, t)
    state.ground.lerpColors(a.ground, b.ground, t)
    state.ambient = lerp(a.ambient, b.ambient, t)
    state.fog.lerpColors(a.fog, b.fog, t)
    state.density = lerp(a.density, b.density, t)
    state.exposure = lerp(a.exposure, b.exposure, t)
    state.zenith.lerpColors(a.zenith, b.zenith, t)
    state.horizon.lerpColors(a.horizon, b.horizon, t)
    state.panorama = e >= 4 ? 0.25 + 0.75 * smooth(e, 4, 18) : 0.25 * smooth(e, 0, 4)
    state.glow = smooth(e, -10, -1) * (1 - smooth(e, 6, 24))
    state.stars = 0.8 * smooth(-e, 6, 14)
    const lamps = lerp(a.lamps, b.lamps, t),
      cabin = lerp(a.cabin, b.cabin, t)
    state.lamps = lamps
    // Surfaces that light themselves, and reflections, follow the untouched values.
    const open = state.ambient
    state.level = Math.max(0.16, Math.min(1, open / 2.33))
    const day = smooth(e, 0, 14)
    state.ambient *= lerp(1, DAY_FILL, day)
    state.sunPower *= lerp(1, DAY_SUN, day)
    night.uLamps.value = lamps
    night.uWindows.value = lerp(a.windows, b.windows, t)
    night.uLitFraction.value = litAt(clock.hour)
    night.uInteriorFill.value.copy(interiorWarm).multiplyScalar(1.35 * cabin * (1 - open / 2.33))
    night.uInteriorFill.value.add(dayFill.copy(state.sky).multiplyScalar(open - state.ambient).multiplyScalar(INDOOR))
    night.uStationFill.value.copy(stationWarm).multiplyScalar(0.85 * lamps)
  }

  function set(hour: number, speed = clock.frozen ? 0 : clock.speed) {
    clock.hour = ((hour % 24) + 24) % 24
    clock.frozen = speed === 0
    if (speed) clock.speed = speed
    update()
  }

  function advance(dt: number) {
    if (clock.frozen || !(dt > 0)) return
    clock.hour = (clock.hour + (Math.min(dt, 0.25) * RATE * clock.speed) / 3600) % 24
    update()
  }

  update()
  return { clock, state, set, advance }
}
