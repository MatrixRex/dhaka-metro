// The roads of the live 3D view, off the main thread: what a changed network needs worked out before
// it can be shown (cross-sections under the line, viaduct supports, pillar islands, chunks), which
// chunks look different from before, the meshes of a chunk, and where bushes and street lamps stand.
import { createRoadBuilder, makeChainageLookup, originOf, type RoadBuilder, type RoadLayout } from '../../../src/roads/chunks'
import { changedChunks } from '../../../src/roads/diff.ts'
import type { Decal } from '../../../src/roads/decals.ts'
import type { Lod, RoadGeometry } from '../../../src/roads/mesh.ts'
import type { MedianSpot, PropGeometry } from '../../../src/roads/props.ts'
import { createRoadSections, type RoadSectionTable, type RoadSections } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import type { Lamp } from '../../../src/placement.ts'
import { lampRoadsFromNetwork, placeLamps } from '../../../src/streetlights'
import { planKey, planLine6 } from '../../../src/viaductgen/plan'
import type { ViaductSection } from '../../../src/worldmap/types.ts'

export type LiveRequest =
  | { kind: 'network'; version: number; network: RoadNetwork; marks: ViaductSection[]; /** Building outlines, once. */ houses?: Float32Array[] }
  | { kind: 'chunk'; id: number; lod: Lod }
  | { kind: 'extras'; version: number }
  /** The building outlines changed: the next extras have other lamps. */
  | { kind: 'houses'; houses: Float32Array[] }
export type LiveReply =
  | { kind: 'network'; version: number; ms: number; table: RoadSectionTable; layout: RoadLayout; changed: number[]; planKey: string }
  | { kind: 'chunk'; id: number; lod: Lod; meshes?: { road: RoadGeometry; props?: PropGeometry; decals?: Decal[] } }
  | { kind: 'extras'; version: number; bushes: MedianSpot[]; lamps: Lamp[] }
  | { kind: 'error'; of: LiveRequest['kind']; version: number; error: string }

const chainageAt = makeChainageLookup()
let houses: Float32Array[] = []
let now: { version: number; network: RoadNetwork; sections: RoadSections; builder: RoadBuilder } | undefined

function answer(data: Exclude<LiveRequest, { kind: 'houses' }>): [LiveReply, Transferable[]] {
  if (data.kind === 'network') {
    const began = performance.now()
    if (data.houses) houses = data.houses
    const { network } = data
    const sections = createRoadSections(network)
    const plan = planLine6(sections, data.marks)
    const builder = createRoadBuilder(network, sections, plan.footprints, chainageAt)
    const { layout } = builder
    const changed = now ? changedChunks({ network: now.network, ...now.builder.layout }, { network, ...layout }) : []
    now = { version: data.version, network, sections, builder }
    return [{ kind: 'network', version: data.version, ms: performance.now() - began, table: sections.table, layout, changed, planKey: planKey(plan) }, []]
  }
  if (!now) throw new Error('no roads yet')
  const { network, sections, builder } = now
  if (data.kind === 'chunk') {
    const part = builder.layout.parts.get(data.id)
    if (!part) return [{ kind: 'chunk', id: data.id, lod: data.lod }, []]
    const origin = originOf(network, part, builder.layout.islands)
    const road = builder.road(part, origin, data.lod),
      props = builder.props(part, origin, data.lod)
    const buffers = [road, props].flatMap((g) => (g ? Object.values(g).flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer] : [])) : []))
    const decals = data.lod === 'near' ? builder.decals(part) : undefined
    return [{ kind: 'chunk', id: data.id, lod: data.lod, meshes: { road, props, decals } }, [...new Set(buffers)] as Transferable[]]
  }
  return [
    {
      kind: 'extras',
      version: now.version,
      bushes: builder.medianBushes(),
      lamps: placeLamps(lampRoadsFromNetwork(network), houses, sections.groundAt),
    },
    [],
  ]
}

onmessage = ({ data }: MessageEvent<LiveRequest>) => {
  if (data.kind === 'houses') return void (houses = data.houses)
  try {
    const [reply, transfer] = answer(data)
    postMessage(reply, { transfer })
  } catch (e) {
    postMessage({ kind: 'error', of: data.kind, version: 'version' in data ? data.version : -1, error: e instanceof Error ? e.message : String(e) } satisfies LiveReply)
    if (data.kind === 'chunk') postMessage({ kind: 'chunk', id: data.id, lod: data.lod } satisfies LiveReply)
  }
}
