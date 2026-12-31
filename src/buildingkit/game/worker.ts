// Plans and builds the kit's buildings of one chunk at a time, off the main thread.
import { Color, type BufferGeometry } from 'three'
import { buildFarGeometry } from '../../buildinggen/facade'
import { mergeBuildingGeos } from '../../buildinggen/geom'
import { FAMILIES } from '../../buildinggen/types.ts'
import { planBuilding as mapped, type Mapped } from '../../buildingspec.ts'
import { pack, type Packed } from '../../modelpack.ts'
import { createKit } from '../../shopgen/kit/ctx.ts'
import { Builder } from '../../shopgen/build.ts'
import type { ShopSurfaces } from '../../shopgen/shared'
import { buildBuilding, type Layer, type Layers } from '../assemble.ts'
import { building } from '../floors/common.ts'
import { buildShell } from '../shell.ts'
import { kitBuilding, roofOf, type KitBuilding } from './map.ts'
import { packKit, type PackedKit } from './pack.ts'
import type { AtlasInfo, KitReply, KitRequest, Span } from './protocol.ts'
import { picker, signPool } from './signpool.ts'

let atlases: (AtlasInfo & { pick: NonNullable<Layer['pick']> })[] = []
let surfaces: ShopSurfaces

function createLayers(lod: 0 | 1): Layers {
  return new Map(
    atlases.map((a) => {
      const b = new Builder(a.art)
      const layer: Layer = { atlas: a.atlas, b, kit: createKit(b, a.meta, surfaces, lod), rects: a.rects, pick: a.pick, baked: true, signs: 0, lamps: [], ages: [], used: false }
      return [a.atlas, layer]
    }),
  )
}

/** Runs `build` for one building; what it throws takes that building alone. */
function guard(build: () => void) {
  try {
    build()
  } catch (e) {
    console.warn('Could not build a building', e)
  }
}

/** The colour that stands for a building from far off: its wall, or what its glass floors mostly are. */
function farColour(k: KitBuilding) {
  const { floors, style } = k.plan
  const glass = floors.filter((f) => f !== 'residential').length / (floors.length + 1)
  const r = building(style, 'office')
  const mix = (a: string, b: string, t: number) => {
    const n = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16)
    return '#' + [0, 1, 2].map((i) => Math.round(n(a, i) * (1 - t) + n(b, i) * t).toString(16).padStart(2, '0')).join('')
  }
  return mix(style.surface === 'brick' ? '#a4604c' : style.wall, r.pick(['#4f7480', '#50688a', '#5c6e78']), glass * 0.6)
}

function farOf(k: KitBuilding) {
  const { plan } = k
  const floors = plan.floors.length + 1
  const spec = { ...k.place.spec, footprint: plan.footprint }
  const colour = FAMILIES['shop-house']
  return buildFarGeometry(spec, colour, roofOf(plan), floors, plan.lift + plan.groundH, new Color(farColour(k)), k.place.spec.seed & 0xffff, floors > 1 ? 0.97 : 0.35).wall
}

function far(features: Mapped[], plans: (KitBuilding | null)[], ox: number, oz: number, hint: number, roads: Float32Array[]) {
  const inner: BufferGeometry[] = [],
    outer: BufferGeometry[] = []
  plans.forEach((k, i) => {
    guard(() => {
      if (k) {
        const g = farOf(k)
        if (g) (k.place.band < 2 ? inner : outer).push(g)
        return
      }
      // no building the kit can make: its plain box stays, however near
      const { spec } = mapped(features[i], ox, oz, hint, roads)
      const g = buildFarGeometry(spec, FAMILIES[spec.type], Math.max(3, spec.floors * 3.1), spec.floors, 3.6, new Color('#c9c6c0'), spec.seed & 0xffff, 0.4).wall
      if (g) outer.push(g)
    })
  })
  return { inner: mergeBuildingGeos(inner), outer: mergeBuildingGeos(outer) }
}

function packLayers(sets: { layers: Layers; bevel: boolean }[]) {
  const out: Record<string, PackedKit> = {}
  for (const a of atlases) {
    const built = sets.flatMap(({ layers, bevel }) => {
      const layer = layers.get(a.atlas)!
      return layer.used && layer.b.count ? [layer.b.build(bevel)] : []
    })
    const packed = packKit(built)
    if (packed) out[a.atlas] = packed
  }
  return out
}

onmessage = ({ data }: MessageEvent<KitRequest>) => {
  if (data.kind === 'init') {
    atlases = data.atlases.map((a) => ({ ...a, pick: picker(signPool(a.trade), a.rects) }))
    surfaces = { layers: data.surfaces } as ShopSurfaces
    return
  }
  const began = performance.now()
  const buffers: ArrayBuffer[] = []
  const reply = (message: Omit<KitReply, 'ms'>) => {
    for (const layer of Object.values(message.layers ?? {})) {
      for (const [, array] of layer.attributes) buffers.push(array.buffer as ArrayBuffer)
      buffers.push(layer.index.buffer as ArrayBuffer)
    }
    postMessage({ ...message, ms: performance.now() - began }, { transfer: buffers })
  }
  const { features, ox, oz, hint, roads } = data
  const plans = features.map((f) => {
    let out: KitBuilding | null = null
    guard(() => (out = kitBuilding(f, ox, oz, hint, roads)))
    return out as KitBuilding | null
  })
  const beside = plans.filter((k): k is KitBuilding => !!k && k.place.band < 2)

  if (data.kind === 'far') {
    const { inner, outer } = far(features, plans, ox, oz, hint, roads)
    const send = (g: BufferGeometry | null): Packed | null => (g ? pack(g, buffers) : null)
    return reply({ inner: send(inner), outer: send(outer) })
  }

  const origin = { x: 0, z: 0 }
  if (data.kind === 'mid') {
    const layers = createLayers(1)
    const cells: Record<number, Record<string, Span>> = {}
    for (const k of beside.sort((a, b) => a.place.cell - b.place.cell)) {
      const before = atlases.map((a) => layers.get(a.atlas)!.b.count)
      guard(() => buildShell(k.plan, origin, layers))
      const cell = (cells[k.place.cell] ??= {})
      atlases.forEach((a, i) => {
        const to = layers.get(a.atlas)!.b.count
        if (to > before[i]) cell[a.atlas] = [cell[a.atlas]?.[0] ?? before[i], to]
      })
    }
    const front = [...new Set(beside.filter((k) => k.place.band === 0).map((k) => k.place.cell))]
    return reply({ layers: packLayers([{ layers, bevel: false }]), cells, front })
  }

  const inCell = beside.filter((k) => k.place.cell === data.cell).sort((a, b) => a.place.band - b.place.band)
  if (data.kind === 'near') {
    const layers = createLayers(0)
    for (const k of inCell) if (k.place.band === 0) guard(() => buildBuilding(k.plan, origin, layers, 0, true))
    return reply({ layers: packLayers([{ layers, bevel: true }]) })
  }
  // those beside the line first, so that near to they can be left out as one stretch
  const layers = createLayers(1)
  let split: Record<string, number> = {}
  const mark = () => Object.fromEntries(atlases.map((a) => [a.atlas, layers.get(a.atlas)!.b.count]))
  for (const k of inCell) {
    if (k.place.band === 0) guard(() => buildBuilding(k.plan, origin, layers, 1, true))
    else {
      if (!Object.keys(split).length) split = mark()
      guard(() => buildBuilding(k.plan, origin, layers, 1, true))
    }
  }
  if (!Object.keys(split).length) split = mark()
  reply({ layers: packLayers([{ layers, bevel: false }]), split })
}
