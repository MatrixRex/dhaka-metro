// Train-relative listener geometry shared by the game (src/audio.ts) and the Studio Sound Mix /
// Soundscape panels. Pure math with no Three.js or DOM dependency.
import { BOGIES } from '../consist.ts'
import { FANS, FAN_Y } from '../train.ts'

/** Height of the rails above the street (matches sound-space.ts convention). */
export const DECK = 11
const CARS = 6
const CAR = 20
export const TRAIN_LENGTH = CARS * CAR
/** The overhead-wire masts beside the track: how far apart, and where one stands before the train moves. */
export const MAST_GAP = 28
export const MAST_AT = 4
/** Their distance to the side of the track's centre. */
const MAST_SIDE = 2.9
/** Where the two collectors touch the wire, along the train (src/train.ts puts them on cars 2 and 5). */
export const PANTOGRAPHS = [1, 4].map((car) => car * CAR + 10.6)

export type Vec3 = { x: number; y: number; z: number }

export type Heard = {
  inside: boolean
  /** Motors, wheels, rumble of the car, brakes, horn. */
  track: number
  /** The pantographs on the wire, loudest on the roof beside one. */
  collector: number
  /** Air conditioning and machinery hum. */
  roof: number
  /** The whoosh of masts going by, only from right beside them. */
  pass: number
  /** A roof fan, only from right beside it. */
  fan: number
  wind: number
  /** The train's rumble, which the viaduct makes louder the nearer the camera is to it. */
  deck: number
  /** Station crowd, and the street far below. */
  station: number
  street: number
}

/** How loud a wheel `z` metres along the train is from the camera, 1 right beside it. */
export function nearness(camera: Vec3) {
  return (z: number) => 1 / (1 + (Math.max(0, Math.hypot(camera.x, camera.y - DECK - 0.5, camera.z - z) - 3) / 6) ** 2)
}

export function listen(camera: Vec3): Heard {
  const { x, z } = camera
  const y = camera.y - DECK
  const inside = Math.abs(x) < 1.35 && y > 1.05 && y < 3.7 && z > 0 && z < TRAIN_LENGTH
  const nearest = (points: number[], height: number) =>
    Math.min(...points.map((pz) => Math.hypot(x, y - height, z - pz)))
  const cars = [0, 1, 2, 3, 4, 5]
  const bogie = nearest(cars.flatMap((i) => BOGIES.map((b) => i * CAR + b)), 0.6)
  const pantograph = nearest(PANTOGRAPHS, 4.6)
  // Grows all the way in to the wire: nothing beyond 18 m, faint at 10 m, full right beside it.
  const nearPantograph = Math.max(0, 1 - pantograph / 18) ** 2
  // The masts stand on one side of the track: heard within a few metres of one, and not across the train.
  const fromMast = Math.hypot(x - MAST_SIDE, y - Math.min(6.5, Math.max(-0.5, y)))
  const acrossTrain = x < 1.35 && y < 4.3
  const pass = acrossTrain ? 0 : Math.min(1, Math.max(0, (7 - fromMast) / 5)) ** 2
  const fans = cars.flatMap((i) => FANS.map((f) => i * CAR + f))
  const fan = nearest(fans, FAN_Y)
  // Outside, it swells as the train comes and dies as it goes: every car adds, the near ones by far
  // the most. Level with the middle of the train it is as loud as from the nearest part alone.
  const along = (at: number) =>
    cars.reduce((sum, i) => sum + 1 / (1 + (Math.hypot(x, y - 2, Math.max(0, i * CAR - at, at - (i + 1) * CAR)) / 16) ** 4) ** 2, 0)
  // Made up for what the falloff and the outside shares take off, so that it is as loud as before.
  // Loudest with the middle of the train level with the listener.
  const crest = 1 / (1 + ((z - TRAIN_LENGTH / 2) / 100) ** 2)
  const far = 1.35 * crest * Math.min(1, Math.sqrt(along(z) / along(TRAIN_LENGTH / 2))) / (1 + Math.max(0, Math.hypot(x, y - 2) - 4) / 14)
  const nearBogie = Math.exp(-bogie / 3.5)
  // Inside, how loud each sound is comes from the mix's own inside levels.
  if (inside) return { inside, track: 1, collector: 1, roof: 1, fan: 0, wind: 1, pass: 1, deck: 1, station: 1, street: 1 }
  const above = Math.min(1, Math.max(0, (y - 2.5) / 2))
  // Distance to the viaduct itself: its deck, or the line of piers under it.
  const beyond = z - Math.min(TRAIN_LENGTH + 20, Math.max(-20, z))
  const toViaduct = Math.min(
    Math.hypot(Math.max(0, Math.abs(x) - 5), y - Math.min(-0.25, Math.max(-1.65, y)), beyond),
    Math.hypot(Math.max(0, Math.abs(x) - 1), Math.max(0, y + 1.65), beyond),
  )
  const below = y < -0.5
  return {
    inside,
    // The deck hides the wheels and motors from underneath.
    track: far * (0.6 + 0.85 * nearBogie) * (below ? 0.5 : 1),
    collector: below ? 0 : 3 * nearPantograph,
    roof: far * (0.3 + 0.7 * above) * (below ? 0.3 : 1),
    fan: Math.exp(-fan / 1.3),
    wind: far,
    pass,
    deck: far * (1 + (below ? 1.8 : 0.8) * Math.exp(-toViaduct / 9)),
    station: 1,
    // Full at street level, fading as the camera climbs.
    street: 1 / (1 + Math.max(0, camera.y - 2) / 18),
  }
}
