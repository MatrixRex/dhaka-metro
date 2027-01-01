// Modular Dhaka Metro (MRT Line 6) station kit.
//
//   const spec = stationSpec('island', names)          // or 'side'; see layout.ts
//   const atlas = createSignAtlas(names)               // after the Bangla font has loaded
//   const mats = createStationMaterials(atlas.texture)
//   const station = buildStation(spec, mats, atlas)    // T.Group at layout x = 2.15
//   station.update(secondsSinceMidnight)              // each frame: clocks and escalators
//
// A station is composed from independent parameterised parts (structure, facades, roof,
// platform level, concourse, stairs/escalators/lifts, street entrances, ground, approaches),
// each writing into shared buffers: one mesh per scene group and material.
import * as T from 'three'
import { Ctx, type MatKey } from './geom'
import type { StationMaterials } from './materials'
import type { SignAtlas } from './signs'
import type { StationSpec } from './types'
import { structure } from './structure'
import { facades } from './facade'
import { roof } from './roof'
import { platformLevel } from './platform'
import { concourse } from './concourse'
import { circulationSet } from './vertical'
import { entrances, type EntranceLod } from './entrance'
import { ground, approach } from './ground'
import { buildStandardStationLod, type StandardFarLod } from './standardLod'
import { uttaraSteps } from './uttara'
import { surfaceMeshes } from './instancing'

export * from './types'
export { type AtlasMaterials } from './materials'
export { stationSpec } from './layout'
export { uttaraSpec, UTTARA, type UttaraParams } from './uttara'
export * from './entrance-shape'
export { createStationMaterials, STEP_PITCH, ESC_SPEED } from './materials'
export type { StationMaterials, StationLook } from './materials'
export { createSignAtlas, signRects } from './signs'
export type { SignAtlas, SignNames } from './signs'
export { createStationTextures } from './textures'
export { Ctx, PART, MOVE, style, rectMinus } from './geom'
export { doorCentres, trackway } from './platform'

/** Scene groups, in the order a preview lists its toggles. */
export const GROUPS = ['roof', 'platform', 'circulation', 'concourse', 'facade', 'structure', 'entrances', 'ground'] as const
export type StationGroup = (typeof GROUPS)[number]

export interface BuiltStation {
  group: T.Group
  parts: Map<string, T.Group>
  stats: { triangles: number; meshes: number; perGroup: Record<string, number> }
  /**
   * Turns the clocks and runs the escalators: `seconds` since midnight (local time; may keep
   * counting past 86400). Sets two uniforms on the shared materials, so every station built
   * with the same materials follows; call once a frame for any one of them.
   */
  update(seconds: number): void
  dispose(): void
}

export interface BuildOptions {
  ground?: boolean
  approach?: boolean
  entrances?: boolean
  concourse?: boolean
  /** The entrances' far levels too, as the parts 'entrances_LOD1' and 'entrances_LOD2'; 'entrances' is LOD0. */
  lods?: boolean
  /** Which level of detail the part 'entrances' is built at, without `lods`. */
  entranceLod?: EntranceLod
  /** Draw the most repeated pieces as InstancedMesh copies of masters shared by all stations
   *  (instancing.ts). Only for stations that stand straight: a bent one needs its vertices. */
  copies?: boolean
  /** The level of detail of a whole 'uttara' or standard station (0..3). */
  lod?: EntranceLod | 3
}

/** The game's centre line between the tracks (src/scenery.ts, src/guideway.ts). */
export const CENTRE_X = 2.15

export function buildStation(spec: StationSpec, materials: StationMaterials, atlas: SignAtlas, opts: BuildOptions = {}): BuiltStation {
  const steps = buildStationSteps(spec, materials, atlas, opts)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/** The same build, pausing between its parts. */
export function* buildStationSteps(
  spec: StationSpec,
  materials: Record<MatKey, T.Material> & { setTime(seconds: number): void; surfaceBevel?: T.Material },
  atlas: SignAtlas,
  opts: BuildOptions = {},
): Generator<void, BuiltStation> {
  const ctx = new Ctx()
  if (spec.variant === 'uttara') yield* uttaraSteps(ctx, spec, atlas, Math.min(2, opts.lod ?? 0) as EntranceLod, opts)
  else if (opts.lod && opts.lod >= 1) {
    buildStandardStationLod(ctx, spec, atlas, opts.lod as StandardFarLod)
    yield
  } else {
    structure(ctx, spec)
    yield
    facades(ctx, spec, atlas)
    yield
    roof(ctx, spec)
    yield
    platformLevel(ctx, spec, atlas)
    yield
    for (const c of spec.circulation) {
      ctx.group = 'circulation'
      circulationSet(ctx, spec, c)
      yield
    }
    if (opts.concourse !== false) concourse(ctx, spec)
    if (opts.entrances !== false) {
      entrances(ctx, spec, atlas, opts.entranceLod)
      yield
      if (opts.lods)
        for (const lod of [1, 2] as const) {
          entrances(ctx, spec, atlas, lod, 'entrances_LOD' + lod)
          yield
        }
    }
    if (opts.ground !== false) ground(ctx, spec)
    if (opts.approach !== false) approach(ctx, spec)
  }
  // the bevel sub shader on the Uttara North variant, up close only
  const bevel = spec.variant === 'uttara' && !opts.lod && !!materials.surfaceBevel
  // the far levels are a few thousand triangles: not worth a draw per master
  const copies = !!opts.copies && !opts.lod
  const repeats = bevel || copies
  const parts = ctx.finish(materials, repeats ? 'surface' : undefined)
  if (repeats) {
    yield
    const buffers = new Map([...ctx.buffers].flatMap(([name, m]) => (m.get('surface')?.idx.length ? [[name, m.get('surface')!] as const] : [])))
    for (const [name, meshes] of yield* surfaceMeshes(buffers, bevel ? materials.surfaceBevel! : materials.surface, { bevel, copies })) {
      const g = parts.get(name)!
      // surface first, as finish() orders them
      const others = [...g.children]
      g.clear()
      g.add(...meshes, ...others)
    }
  }
  const group = new T.Group()
  group.name = 'station:' + spec.names.en
  group.position.x = CENTRE_X
  let triangles = 0,
    meshes = 0
  const perGroup: Record<string, number> = {}
  for (const [name, g] of parts) {
    group.add(g)
    if (spec.variant === 'uttara') for (const m of g.children) m.name = 'uttara_LOD' + (opts.lod ?? 0) + ':' + m.name
    let t = 0
    g.traverse((o) => {
      const m = o as T.Mesh
      if (m.isMesh) {
        meshes++
        const n = (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3
        t += n * ((m as T.InstancedMesh).isInstancedMesh ? (m as T.InstancedMesh).count : 1)
      }
    })
    perGroup[name] = t
    triangles += t
  }
  return {
    group,
    parts,
    stats: { triangles, meshes, perGroup },
    update(seconds: number) {
      materials.setTime(seconds)
    },
    dispose() {
      group.traverse((o) => {
        const m = o as T.Mesh
        if (!m.isMesh) return
        // a master stays for the stations still to come; only its places go
        if ((m as T.InstancedMesh).isInstancedMesh) (m as T.InstancedMesh).dispose()
        if (!m.geometry.userData.shared) m.geometry.dispose()
      })
    },
  }
}
