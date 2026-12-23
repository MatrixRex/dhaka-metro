// Shared types for the procedural road-vehicle system (models, atlas, instancing).
export type VehicleType =
  'city-bus' | 'sedan' | 'microbus' | 'cng' | 'cycle-rickshaw' | 'cycle-van' | 'truck' | 'motorcycle' | 'pickup'

export const VEHICLE_TYPES: VehicleType[] = [
  'city-bus',
  'sedan',
  'microbus',
  'cng',
  'cycle-rickshaw',
  'cycle-van',
  'truck',
  'motorcycle',
  'pickup',
]

export type Lod = 0 | 1 | 2

/** Joint IDs in the ninth value of each packed vertex of a Blender model. */
export const JOINT = { body: 0, front: 1, rear: 2, frontLeft: 3, frontRight: 4, fork: 5, pedal: 6 } as const
/** What turns with the pedals, in the bits above `JOINT.pedal`. */
export const PEDAL = { knee: 1, ankle: 2, foot: 3, crank: 4 } as const
/** What a rider wears, in the bits of that value above the joint. Each region takes its own colour. */
export const REGION = { shirt: 1, trousers: 2, helmet: 3, skin: 4 } as const
export type WheelElem = 'heavy' | 'alloy' | 'steel' | 'wire' | 'moto'

export interface Dims {
  /** overall length (m) */
  L: number
  /** overall body width without mirrors (m) */
  W: number
  /** overall height from road (m) */
  H: number
  /** wheelbase, axle to axle (m) */
  wb: number
  /** front overhang, nose to front axle (m) */
  F: number
  /** wheel outer diameter (m) */
  wheelD: number
  /** wheel section width (m) */
  wheelW: number
  /** rim diameter (m) */
  rimD: number
}

export interface Palette {
  body: string
  stripe: string
  trim: string
}

export interface VehicleSpec {
  type: VehicleType
  label: string
  dims: Dims
  frontWheel: WheelElem
  rearWheel: WheelElem
  /** rear wheels are dual (twin tyres each side) */
  dualRear: boolean
  /** typical maximum damage for this class (slider scales 0..1 into this) */
  maxDamage: number
  /** typical dust/grime level for this class */
  defaultWeather: number
  palettes: Palette[]
}

export type TurnSignal = 'off' | 'left' | 'right' | 'hazard'
/** Cabin light. `auto` comes on by night with the headlamps, except on the few buses that keep theirs off. */
export type InteriorLight = 'auto' | 'on' | 'off'

/**
 * Brake and signals in one float, `motion.y`, as all 16 vertex attributes are taken:
 *   motion.y = brake + 2 * flags
 * `brake` is the 0..1 brake light, so without flags the value is what it always was. `flags` adds up
 * 1 (left signal), 2 (right signal; both blink as hazard), 4 (cabin light forced on) and 8 (forced off).
 * The vertex shader takes it apart again.
 */
export function packSignals(brake = 0, turn: TurnSignal = 'off', interior: InteriorLight = 'auto') {
  const flags = { off: 0, left: 1, right: 2, hazard: 3 }[turn] + { auto: 0, on: 4, off: 8 }[interior]
  return Math.min(1, Math.max(0, brake)) + 2 * flags
}

/** per-instance data fed to the instanced shader */
export interface InstanceData {
  x: number
  y: number
  z: number
  /** heading, radians about Y; 0 = facing +Z */
  heading: number
  body: [number, number, number]
  stripe: [number, number, number]
  trim: [number, number, number]
  weather: number
  damage: number
  seed: number
  lights: number
  /** 0..1 brake-light signal for shaders (0 = off, 1 = braking) */
  braking?: number
  /** Turn signal, for Blender models. Off by default: local traffic rarely uses it. */
  turn?: TurnSignal
  /** Cabin light, for skins with a surface map. */
  interior?: InteriorLight
  /** Front-wheel / handlebar steering angle in radians (+ = left, - = right). */
  steer?: number
  /** Body lean angle in radians for two-wheelers (+ = leaning left). */
  lean?: number
  /** metres rolled, which turns the wheels */
  travel?: number
}

/** axis-aligned geometry buffers produced for one vehicle + LOD */
export interface MeshData {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array
  color: Float32Array
  cls: Float32Array
  light: Float32Array
  /** vec2 per vertex: see Builder.axle */
  axle: Float32Array
  /** vec3 per vertex: (pivotX, pivotZ, isSteered) for front wheels and open-vehicle steering forks */
  steerPivot: Float32Array
  index: Uint32Array
}
