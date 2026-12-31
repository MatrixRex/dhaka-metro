/**
 * Where the Sound Mix panel's listener is: the game's train standing on a plain viaduct, and how
 * loud each family of sounds is from the camera. The train does not move; only its sound does.
 */
import * as T from 'three'
import { BOGIES } from '../../../src/consist'
import { createSaloon } from '../../../src/saloon'
import { createTrain, FANS, FAN_Y } from '../../../src/train'
import { reflect } from '../../../src/nightlight'
import type { CameraPreset, StudioStage } from './types'

/** Height of the rails above the street. */
const DECK = 11
const CARS = 6
const CAR = 20
const LENGTH = CARS * CAR
/** The overhead-wire masts beside the track: how far apart, and where one stands before the train moves. */
export const MAST_GAP = 28
export const MAST_AT = 4
/** Their distance to the side of the track's centre. */
const MAST_SIDE = 2.9
/** Where the two collectors touch the wire, along the train (src/train.ts puts them on cars 2 and 5). */
const PANTOGRAPHS = [1, 4].map((car) => car * CAR + 10.6)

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
export function nearness(camera: T.Vector3) {
  return (z: number) => 1 / (1 + (Math.max(0, Math.hypot(camera.x, camera.y - DECK - 0.5, camera.z - z) - 3) / 6) ** 2)
}

export function listen(camera: T.Vector3): Heard {
  const { x, z } = camera
  const y = camera.y - DECK
  const inside = Math.abs(x) < 1.35 && y > 1.05 && y < 3.7 && z > 0 && z < LENGTH
  const nearest = (points: number[], height: number) =>
    Math.min(...points.map((pz) => Math.hypot(x, y - height, z - pz)))
  const cars = [...Array(CARS).keys()]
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
  // Fades with distance from the nearest part of the train.
  const away = Math.hypot(x, y - 2, z - Math.min(LENGTH, Math.max(0, z)))
  // Outside, it swells as the train comes and dies as it goes: every car adds, the near ones by far
  // the most. Level with the middle of the train it is as loud as from the nearest part alone.
  const along = (at: number) =>
    cars.reduce((sum, i) => sum + 1 / (1 + (Math.hypot(x, y - 2, Math.max(0, i * CAR - at, at - (i + 1) * CAR)) / 16) ** 4) ** 2, 0)
  // Made up for what the falloff and the outside shares take off, so that it is as loud as before.
  // Loudest with the middle of the train level with the listener.
  const crest = 1 / (1 + ((z - LENGTH / 2) / 100) ** 2)
  const far = 1.35 * crest * Math.min(1, Math.sqrt(along(z) / along(LENGTH / 2))) / (1 + Math.max(0, Math.hypot(x, y - 2) - 4) / 14)
  const nearBogie = Math.exp(-bogie / 3.5)
  // Inside, how loud each sound is comes from the mix's own inside levels.
  if (inside) return { inside, track: 1, collector: 1, roof: 1, fan: 0, wind: 1, pass: 1, deck: 1, station: 1, street: 1 }
  const above = Math.min(1, Math.max(0, (y - 2.5) / 2))
  // Distance to the viaduct itself: its deck, or the line of piers under it.
  const beyond = z - Math.min(LENGTH + 20, Math.max(-20, z))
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

export const PRESETS: CameraPreset[] = [
  { label: 'Platform', eye: [-4.7, DECK + 2.3, 30], target: [0, DECK + 2.2, 34], fov: 55 },
  { label: 'Inside', eye: [0, DECK + 2.54, 24.35], target: [0.25, DECK + 2.27, 28], fov: 73 },
  { label: 'Bogie', eye: [-3.5, DECK + 0.7, 1.3], target: [0, DECK + 0.65, 3.25], fov: 40 },
  { label: 'Roof AC', eye: [-4.9, DECK + 7, 3.4], target: [0, DECK + 4, 6.6], fov: 35 },
  { label: 'Pantograph', eye: [-2.6, DECK + 5.3, PANTOGRAPHS[0] - 2], target: [0, DECK + 4.6, PANTOGRAPHS[0]], fov: 55 },
  { label: 'At a mast', eye: [5, DECK + 2.6, MAST_AT + MAST_GAP], target: [1, DECK + 2.6, MAST_AT + 2 * MAST_GAP], fov: 60 },
  { label: 'At a fan', eye: [-0.9, DECK + 5.1, FANS[0] - 0.9], target: [0, DECK + FAN_Y, FANS[0]], fov: 60 },
  { label: 'Under viaduct', eye: [-9, 2, 30], target: [0, DECK - 1, 45], fov: 55 },
  { label: 'Far', eye: [-70, DECK + 14, 10], target: [0, DECK, 55], fov: 49 },
]

export async function createScene(stage: StudioStage) {
  const glass = new T.MeshStandardMaterial({
    color: 0x284147,
    roughness: 0.13,
    metalness: 0.23,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    side: T.DoubleSide,
  })
  reflect(glass)
  const train = await stage.runBusy('Fitting the six cars…', () => createTrain(glass, glass, createSaloon()))
  const group = new T.Group()
  group.position.y = DECK
  train.setWire((_s, _inv, z) => new T.Vector3(0.2, 5.25, z))
  train.place((s) => ({ x: 0, z: -s }), 0, { x: 0, z: 0 })
  group.add(train.group)
  const concrete = new T.MeshStandardMaterial({ color: 0x9a968d, roughness: 0.9 })
  const steel = new T.MeshStandardMaterial({ color: 0x6b625a, roughness: 0.5, metalness: 0.6 })
  function box(material: T.Material, w: number, h: number, d: number, x: number, y: number, z: number) {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  }
  box(concrete, 10, 1.4, LENGTH + 40, 0, -0.95, LENGTH / 2)
  for (const x of [-0.75, 0.75]) box(steel, 0.08, 0.18, LENGTH + 40, x, -0.09, LENGTH / 2)
  for (let z = -10; z <= LENGTH + 10; z += 28) box(concrete, 2, DECK - 1.6, 1.8, 0, -DECK + (DECK - 1.6) / 2, z)
  // The cantilever masts, which slide past the standing train as it "travels".
  const masts = new T.Group()
  group.add(masts)
  const galvanised = new T.MeshStandardMaterial({ color: 0xaab0b4, roughness: 0.45, metalness: 0.7 })
  const pole = new T.CylinderGeometry(0.13, 0.13, 7.2, 12)
  const boom = new T.TubeGeometry(
    new T.QuadraticBezierCurve3(new T.Vector3(MAST_SIDE, 5.9, 0), new T.Vector3(MAST_SIDE, 6.55, 0), new T.Vector3(-0.3, 6.55, 0)),
    16, 0.11, 8,
  )
  for (let z = MAST_AT - 2 * MAST_GAP; z <= LENGTH + 2 * MAST_GAP; z += MAST_GAP) {
    const upright = new T.Mesh(pole, galvanised)
    upright.position.set(MAST_SIDE, 3.1, z)
    const arm = new T.Mesh(boom, galvanised)
    arm.position.z = z
    masts.add(upright, arm)
  }
  stage.adapterRoot.add(group)
  return {
    train,
    /** Puts the masts where they are after the train has gone `metres`. */
    travel(metres: number) {
      masts.position.z = metres % MAST_GAP
    },
    dispose: () => train.dispose(),
  }
}
