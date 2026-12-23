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
export const JOINT = { body: 0, front: 1, rear: 2, frontLeft: 3, frontRight: 4 } as const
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
