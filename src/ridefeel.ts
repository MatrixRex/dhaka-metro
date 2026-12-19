// How the camera rides with the train: a shake that is never the same twice, thumps at the
// rail joints and a lens that widens with speed. All of it follows from where the train is
// and how fast, so it stops when the train does and needs no state.

/** Metres between rail joints, and where the two axles sit that are heard crossing them. */
const JOINT = 25
const AXLES = [0, 2.2]

const fract = (x: number) => x - Math.floor(x)
const random = (i: number, seed: number) => fract(Math.sin(i * 127.1 + seed * 311.7) * 43758.5453) * 2 - 1
/** Smooth noise between -1 and 1. */
const noise = (x: number, seed: number) => {
  const i = Math.floor(x),
    f = x - i
  const a = random(i, seed)
  return a + (random(i + 1, seed) - a) * f * f * (3 - 2 * f)
}

/**
 * `position` in metres, `speed` in km/h, `way` is 1 going forward and -1 reversing.
 * `rush` runs from 0 to 1 with speed; the rest is how far the camera is knocked about.
 */
export function rideFeel(position: number, speed: number, way: number) {
  const t = Math.min(1, Math.max(0, (speed - 10) / 70))
  const rush = t * t * (3 - 2 * t)
  const force = rush * rush

  let thump = 0
  for (const axle of AXLES) {
    const past = (((way * (position - axle)) % JOINT) + JOINT) % JOINT
    thump += Math.exp(-past / 0.9) * Math.sin(past * 3.6)
  }
  thump *= rush

  // Some stretches of track are rougher than others.
  const rough = force * (0.75 + 0.55 * noise(position / 63, 7))
  const shake = (seed: number) => rough * (0.65 * noise(position / 3.1, seed) + 0.35 * noise(position / 1.4, seed + 1))
  const lurch = (seed: number) => rush * noise(position / 11, seed)

  return {
    rush,
    /** Metres sideways and up. */
    x: 0.05 * lurch(11) + 0.025 * shake(13),
    y: 0.03 * lurch(17) + 0.035 * shake(19) - 0.035 * thump,
    /** Radians. */
    pitch: 0.004 * shake(23) - 0.0045 * thump,
    yaw: 0.003 * shake(29),
    roll: 0.006 * lurch(31) + 0.004 * shake(37),
  }
}
