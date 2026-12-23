// Vehicles modelled in Blender: one full-colour atlas (no palette tint), three compact LOD
// meshes and rigid wheels. tools/vehicle-preview/convert.ts writes the mesh JSON.
import { BufferAttribute, BufferGeometry } from 'three'
import busMesh from './city-bus-mesh.json' with { type: 'json' }
import busSkins from './bus-skins.json' with { type: 'json' }
import cngMesh from './cng-mesh.json' with { type: 'json' }
import cngSkins from './cng-skins.json' with { type: 'json' }
import sedanMesh from './sedan-mesh.json' with { type: 'json' }
import { sedanPaint, type BodyPaint } from './paint.ts'
import microbusMesh from './microbus-mesh.json' with { type: 'json' }
import { microbusPaint } from './microbus-paint.ts'
import truckMesh from './truck-mesh.json' with { type: 'json' }
import truckSkins from './truck-skins.json' with { type: 'json' }
import vanCutouts from './cycle-van-cutouts.json' with { type: 'json' }
import vanMesh from './cycle-van-mesh.json' with { type: 'json' }
import rickshawCutouts from './cycle-rickshaw-cutouts.json' with { type: 'json' }
import rickshawMesh from './cycle-rickshaw-mesh.json' with { type: 'json' }
import { RICKSHAW, VAN, type Regions } from './regions.ts'
import motorcycleMesh from './motorcycle-mesh.json' with { type: 'json' }
import { motorcyclePaint, motorcycleRider, type RiderColours } from './motorcycle.ts'
import pickupMesh from './pickup-mesh.json' with { type: 'json' }
import pickupSkins from './pickup-skins.json' with { type: 'json' }
import { axles, SPECS } from './specs.ts'
import { cngInterior, truckInterior, type tuning } from './tuning.ts'
import { PEDALS } from './pedals.ts'
import { JOINT, type Lod, type VehicleType } from './types.ts'

export interface ProjectedMesh {
  /** Position units per metre. An Int16 reaches 32767 / units metres from the rear axle. */
  units: number
  /** Kingpin distance from the centreline in metres, for `frontLeft` and `frontRight`. */
  steerX?: number
  /** `rider` is the first index of a rider, who comes last, so that a parked vehicle can be drawn without him. */
  levels: { vertices: string; indices: string; rider?: number }[]
}

/**
 * A lens painted in the atlas, masked in metres so that the lit area is the same at every LOD.
 * It is mirrored across the centreline. Each `[full, none]` pair is a half size: lit inside the
 * first, dark outside the second.
 */
export interface LampMask {
  /** `turn` blinks amber on the side that signals. It may overlap a lamp. */
  kind: 'head' | 'tail' | 'turn'
  /** Lit ahead of this z when positive, behind it when negative. */
  z: number
  /** Centre, from the centreline and the ground. */
  at: [x: number, y: number]
  radius?: [full: number, none: number]
  size?: [x: [full: number, none: number], y: [full: number, none: number]]
}

export interface ProjectedModel {
  mesh: ProjectedMesh
  /** Lens footprints on the body. Skins carry their lamps in the atlas alpha instead. */
  lamps?: LampMask[]
  /** Skin names, one `<type>-<skin>` texture each, all one size and held in a texture array.
   * Without it the texture is `<type>-projected`.
   *
   * Each skin also has a `<type>-<skin>-surface` map with the same UVs, not a colour but four
   * masks: red gloss (inverse roughness), green cabin light, blue turn signal and, in the upper
   * half of alpha, painted metal that may rust and dent. The truck's bare steel is at 70%. */
  skins?: string[]
  /** Cabin light uniforms, when they are not the bus's. */
  interior?: Pick<typeof tuning, 'interiorTint' | 'interiorLight'>
  /** One body colour per vehicle, by its seed. The atlas then leaves the paint black, and the alpha
   * of the surface map is the paint's shade as well as its place. */
  paint?: BodyPaint
  /** The atlas alpha cuts out a bull bar, and shadows are cut in the same places. Its soft edges are
   * no lamps: those are only higher than `under` and further than `within` from the middle, in metres. */
  bars?: { under: number; within: number }
  /** For a model without skins: it has a `<type>-projected-surface` map, with only the red and alpha masks. */
  surface?: boolean
  /** Parts in colours picked by the seed (regions.ts), with a `<type>-segments` mask. The atlas is
   * then cut out by its alpha. */
  regions?: Regions
  /** Its cut-out tiles: x, y, width and height in texels. */
  cutouts?: number[][]
  /** Clothes, helmet and skin by the seed, for a model with `paint` whose mesh has rider regions. */
  rider?: RiderColours
  /** Openwork cut out by the atlas alpha, in shadows too. The edge of a hole, and in small mips the edge
   * of a tile beside one, passes through the alpha of a lit lamp. So lamps only count above `lampY`,
   * ahead of `headZ` and behind `tailZ`, in metres with the wheels straight. */
  openwork?: { lampY: number; headZ: number; tailZ: number }
  /** Where the steering axis stands, for a head tube well behind the front axle. */
  steerZ?: number
  /** It has a crank and a rider whose legs follow it (pedals.ts). */
  pedals?: boolean
  /** The atlas alpha cuts openings, such as between slats. Above this height, in metres, which must
   * leave a margin under the lowest one for the mipmaps, alpha holds no lamps.
   * Shadows are cut in the same places. */
  openAbove?: number
  /** Share of the vehicles that light their cabin by night, in place of the one in params.json. */
  cabinShare?: number
}

export const PROJECTED: Partial<Record<VehicleType, ProjectedModel>> = {
  'city-bus': { mesh: busMesh, skins: busSkins },
  pickup: { mesh: pickupMesh, skins: pickupSkins, openAbove: 0.9, cabinShare: 0.15 },
  cng: { mesh: cngMesh, skins: cngSkins, interior: cngInterior },
  sedan: { mesh: sedanMesh, skins: ['base'], paint: sedanPaint },
  microbus: { mesh: microbusMesh, skins: ['base'], paint: microbusPaint, bars: { under: 0.77, within: 1.7 } },
  truck: { mesh: truckMesh, skins: truckSkins, interior: truckInterior },
  'cycle-rickshaw': { mesh: rickshawMesh, regions: RICKSHAW, cutouts: rickshawCutouts, surface: true, steerZ: 0.64, pedals: true },
  'cycle-van': { mesh: vanMesh, regions: VAN, cutouts: vanCutouts, surface: true, steerZ: 0.785, pedals: true },
  motorcycle: {
    mesh: motorcycleMesh, skins: ['base'], paint: motorcyclePaint, rider: motorcycleRider, steerZ: 0.48,
    openwork: { lampY: 0.69, headZ: 0.53, tailZ: -0.82 },
  },
}

/** A stable pick from `count` skins for a vehicle's seed. */
export function skinIndex(seed: number, count: number) {
  // An integer hash: neighbouring seeds must not run through the skins in order.
  let h = Math.imul(seed ^ 0x5b8d, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  return ((h ^ (h >>> 13)) >>> 0) % count
}

const float = (n: number) => (Number.isInteger(n) ? n + '.' : String(n))
const fade = ([full, none]: [number, number], value: string) =>
  `(1.-smoothstep(${float(full)},${float(none)},${value}))`

/** GLSL that sets `lamp`, `coverage` and `turn`, from the lens footprints or a skin's masks. */
export function lampGlsl({ lamps = [], skins, bars, openwork, openAbove }: ProjectedModel) {
  // Alpha runs from 1, unlit, to .5, fully lit. The nose holds headlamps and the tail rear lamps.
  if (skins)
    return (
      'coverage=clamp(2.-2.*texel.a,0.,1.);' +
      (bars ? `if(localPos.y<${float(bars.under)}||abs(localPos.z)<${float(bars.within)})coverage=0.;` : '') +
      (openwork
        ? `coverage*=step(${float(openwork.lampY)},tint.y)*(step(${float(openwork.headZ)},tint.z)+step(tint.z,${float(openwork.tailZ)}));`
        : '') +
      (openAbove === undefined ? '' : `if(localPos.y>${float(openAbove)})coverage=0.;`) +
      'lamp=coverage<.02?0.:localPos.z>0.?1.:2.;turn=surf.b;'
    )
  const lines = lamps.map(({ kind, z, at, radius, size }) => {
    const d = `xy-vec2(${at.map(float)})`
    const mask = radius
      ? fade(radius, `length(${d})`)
      : fade(size![0], `abs(${d}).x`) + '*' + fade(size![1], `abs(${d}).y`)
    const lit = kind === 'turn' ? 'turn=max(turn,m);' : `if(m>coverage){coverage=m;lamp=${kind === 'head' ? '1.' : '2.'};}`
    return ` if(localPos.z${z < 0 ? '<' : '>'}${float(z)}){float m=${mask};${lit}}`
  })
  return ['vec2 xy=vec2(abs(localPos.x),localPos.y);coverage=0.;', ...lines].join('\n')
}

function decode(encoded: string) {
  const bytes = atob(encoded)
  return Uint8Array.from(bytes, (c) => c.charCodeAt(0)).buffer
}

/** Static bind pose. Fleet rolls and steers the rigid wheels in its vertex shader, with no
 * per-instance skeleton. */
export function decodeProjected(type: VehicleType, lod: Lod, { units, steerX = 0, levels }: ProjectedMesh) {
  const { frontZ, rearZ, wheelR } = axles(SPECS[type])
  // 1 steers about the axle itself; more moves the steering axis back by the rest.
  const steers = 1 + frontZ - (PROJECTED[type]?.steerZ ?? frontZ)
  const level = levels[lod]
  const src = new Int16Array(decode(level.vertices))
  const count = src.length / 9
  const position = new BufferAttribute(new Float32Array(count * 3), 3)
  const normal = new BufferAttribute(new Float32Array(count * 3), 3)
  const uv = new BufferAttribute(new Float32Array(count * 2), 2)
  const surface = new BufferAttribute(new Float32Array(count * 2), 2)
  const pivot = new BufferAttribute(new Float32Array(count * 4), 4)
  for (let i = 0; i < count; i++) {
    const k = i * 9
    // The GLB is +Z forward in metres, with the origin on the ground under the rear axle.
    position.setXYZ(i, src[k] / units, src[k + 1] / units, src[k + 2] / units + rearZ)
    normal.setXYZ(i, src[k + 3] / 32767, src[k + 4] / 32767, src[k + 5] / 32767)
    uv.setXY(i, src[k + 6] / 32767, src[k + 7] / 32767)
    // 8: full-colour albedo, no palette substitution. 9 and up: the rider's regions (REGION).
    const joint = src[k + 8] & 7
    const above = src[k + 8] >> 3
    surface.setXY(i, joint === JOINT.pedal ? 8 : 8 + above, joint === JOINT.pedal ? above : 0)
    if (joint === JOINT.rear) pivot.setXYZW(i, wheelR, rearZ, 0, 0)
    // The crank's axle: surface.y says which part it is.
    else if (joint === JOINT.pedal) pivot.setXYZW(i, 0, PEDALS.axis[0], frontZ + PEDALS.axis[1], 0)
    // A single front wheel, and the fork and fender that turn with it but do not roll.
    else if (joint === JOINT.front || joint === JOINT.fork) pivot.setXYZW(i, joint === JOINT.front ? wheelR : 0, frontZ, 0, steers)
    // +X is the vehicle's left.
    else if (joint) pivot.setXYZW(i, wheelR, frontZ, joint === JOINT.frontLeft ? steerX : -steerX, steers)
  }
  const g = new BufferGeometry()
  g.name = type + '_LOD' + lod
  g.setAttribute('position', position)
  g.setAttribute('normal', normal)
  g.setAttribute('uv', uv)
  g.setAttribute('surface', surface)
  g.setAttribute('pivot', pivot)
  g.setAttribute('pigment', new BufferAttribute(new Float32Array(count * 3).fill(1), 3))
  g.setIndex(new BufferAttribute(new Uint16Array(decode(level.indices)), 1))
  return g
}
