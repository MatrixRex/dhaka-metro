// The roads of the live 3D view, off the main thread: what a changed network needs worked out before
// it can be shown (cross-sections under the line, viaduct supports, pillar islands, chunks), which
// chunks look different from before, the meshes of a chunk, and where bushes and street lamps stand.
// All of it is kept between page loads (keep-db.ts). A chunk carries the sign of the network it last changed
// with: after a reload only the chunks that differ from the roads seen last are built.
import { createRoadBuilder, makeChainageLookup, originOf, type RoadBuilder, type RoadLayout } from '../../../src/roads/chunks'
import { changedChunks } from '../../../src/roads/diff.ts'
import type { Decal } from '../../../src/roads/decals.ts'
import type { Lod, RoadGeometry } from '../../../src/roads/mesh.ts'
import type { MedianSpot, PropGeometry } from '../../../src/roads/props.ts'
import { createRoadSections, packTable, type PackedTable, type RoadSectionTable, type RoadSections } from '../../../src/roads/section.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import type { Lamp } from '../../../src/placement.ts'
import { lampRoadsFromNetwork, placeLamps } from '../../../src/streetlights'
import { planKey, planLine6 } from '../../../src/viaductgen/plan'
import { signOf } from '../../../src/keep.ts'
import { line6, type RouteData } from '../../../src/route.ts'
import { openKeeper } from '../keep-db'
import type { MetroPlanInput } from '../../../src/metro/plan-input.ts'

export type LiveRequest =
  | { kind: 'network'; version: number; network: RoadNetwork; marks: MetroPlanInput; line: RouteData; /** Building outlines, once. */ houses?: Float32Array[]; /** Not to be kept: a slider is moving. */ trial?: boolean }
  | { kind: 'chunk'; id: number; lod: Lod }
  | { kind: 'extras'; version: number }
  /** The building outlines changed: the next extras have other lamps. */
  | { kind: 'houses'; houses: Float32Array[] }
export type LiveReply =
  | { kind: 'network'; version: number; ms: number; table: PackedTable; layout: RoadLayout; changed: number[]; planKey: string }
  | { kind: 'chunk'; id: number; lod: Lod; meshes?: { road: RoadGeometry; props?: PropGeometry; decals?: Decal[] } }
  | { kind: 'extras'; version: number; bushes: MedianSpot[]; lamps: Lamp[] }
  | { kind: 'error'; of: LiveRequest['kind']; version: number; error: string }

let chainageAt = makeChainageLookup()
line6.onChange(() => (chainageAt = makeChainageLookup()))
let houses: Float32Array[] = []
/** What of a network is kept. `stamps`: for each chunk, the sign of the network it last looked different in. */
type Worked = { network: RoadNetwork; table: RoadSectionTable; layout: RoadLayout; planKey: string; stamps: Map<number, string> }
type Now = Worked & { version: number; sign: string; marks: MetroPlanInput; made?: { sections: RoadSections; builder: RoadBuilder } }
let now: Now | undefined
const opened = openKeeper('live')

/** Works a network out, or only what builds its chunks when the rest was kept. */
function workOut(network: RoadNetwork, marks: MetroPlanInput) {
  const sections = createRoadSections(network)
  const plan = planLine6(sections, marks)
  return { sections, plan, builder: createRoadBuilder(network, sections, plan.footprints, chainageAt) }
}
const makerOf = (n: Now) => (n.made ??= workOut(n.network, n.marks))

async function answer(data: Exclude<LiveRequest, { kind: 'houses' }>): Promise<[LiveReply, Transferable[]]> {
  const keeper = await opened
  if (data.kind === 'network') {
    const began = performance.now()
    if (data.houses) houses = data.houses
    line6.set(data.line)
    const { network, marks } = data
    const sign = signOf(line6.sign(), network, marks)
    const left = now ? undefined : await keeper?.get('network')
    const reply = (n: Now, changed: number[]): [LiveReply, Transferable[]] => {
      const table = packTable(n.table)
      return [{ kind: 'network', version: data.version, ms: performance.now() - began, table, layout: n.layout, changed, planKey: n.planKey }, [table.samples.buffer]]
    }
    if (left?.sign === sign) return reply((now = { ...(left.data as Worked), version: data.version, sign, marks }), [])
    const before = now ?? (left?.data as Worked | undefined)
    const made = workOut(network, marks)
    const { layout } = made.builder
    const changed = before ? changedChunks({ network: before.network, ...before.layout }, { network, ...layout }) : []
    const fresh = new Set(changed)
    const stamps = new Map([...layout.parts.keys()].map((id) => [id, (!fresh.has(id) && before?.stamps.get(id)) || sign]))
    // The first network of a page has nothing on screen to be put right.
    const shown = now ? changed : []
    now = { version: data.version, sign, network, marks, table: made.sections.table, layout, planKey: planKey(made.plan), stamps, made }
    if (!data.trial) keeper?.put('network', sign, { network, table: now.table, layout, planKey: now.planKey, stamps } satisfies Worked)
    return reply(now, shown)
  }
  if (!now) throw new Error('no roads yet')
  const { network, layout, stamps } = now
  if (data.kind === 'chunk') {
    const part = layout.parts.get(data.id)
    if (!part) return [{ kind: 'chunk', id: data.id, lod: data.lod }, []]
    type Meshes = Extract<LiveReply, { kind: 'chunk' }>['meshes'] & {}
    const send = (meshes: Meshes): [LiveReply, Transferable[]] => {
      const buffers = [meshes.road, meshes.props].flatMap((g) => (g ? Object.values(g).flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer] : [])) : []))
      return [{ kind: 'chunk', id: data.id, lod: data.lod, meshes }, [...new Set(buffers)] as Transferable[]]
    }
    const slot = `chunk ${data.id} ${data.lod}`,
      stamp = stamps.get(data.id)!
    const had = await keeper?.get(slot)
    if (had?.sign === stamp) return send(had.data as Meshes)
    const { builder } = makerOf(now)
    const origin = originOf(network, part, layout.islands)
    const road = builder.road(part, origin, data.lod),
      props = builder.props(part, origin, data.lod)
    const meshes = { road, props, decals: data.lod === 'near' ? builder.decals(part) : undefined }
    keeper?.put(slot, stamp, meshes)
    return send(meshes)
  }
  type Extras = { bushes: MedianSpot[]; lamps: Lamp[] }
  const sign = signOf(now.sign, houses)
  const had = await keeper?.get('extras')
  let extras = had?.sign === sign ? (had.data as Extras) : undefined
  if (!extras) {
    const { builder, sections } = makerOf(now)
    extras = { bushes: builder.medianBushes(), lamps: placeLamps(lampRoadsFromNetwork(network), houses, sections.groundAt) }
    keeper?.put('extras', sign, extras)
  }
  return [{ kind: 'extras', version: now.version, ...extras }, []]
}

/** One after another: an answer may wait for the database. */
let tail = Promise.resolve()
onmessage = ({ data }: MessageEvent<LiveRequest>) => void (tail = tail.then(() => take(data)))
async function take(data: LiveRequest) {
  if (data.kind === 'houses') return void (houses = data.houses)
  try {
    const [reply, transfer] = await answer(data)
    postMessage(reply, { transfer })
  } catch (e) {
    postMessage({ kind: 'error', of: data.kind, version: 'version' in data ? data.version : -1, error: e instanceof Error ? e.message : String(e) } satisfies LiveReply)
    if (data.kind === 'chunk') postMessage({ kind: 'chunk', id: data.id, lod: data.lod } satisfies LiveReply)
  }
}
