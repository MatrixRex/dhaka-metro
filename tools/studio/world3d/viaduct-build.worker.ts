// What the live 3D view builds after an edit, off the main thread: viaduct segments, stations and the
// cells of the drawn tracks, as plain arrays (src/viaductgen/build-parts.ts, src/stationmeshes.ts). The
// segments are kept between page loads here (keep-db.ts), under the sign the page makes for them.
import * as T from 'three'
import { keeperNow, keepIn, signOf } from '../../../src/keep.ts'
import { lineCurve } from '../../../src/metro/yard-edit.ts'
import { layYard, type Yard } from '../../../src/metro/yard.ts'
import { portsOf } from '../../../src/metro/ports.ts'
import { createRoadSections, unpackTable, type PackedTable, type RoadSections } from '../../../src/roads/section.ts'
import { line6, type RouteData } from '../../../src/route.ts'
import type { MatKey } from '../../../src/stationgen/geom'
import { signRects, type SignAtlas } from '../../../src/stationgen/index'
import { stationRecords, type StationMade, type StationRecord } from '../../../src/stationmeshes'
import { buffersOf, cellParts, segmentParts, stands, type SegmentWire } from '../../../src/viaductgen/build-parts'
import type { ChunkParts } from '../../../src/viaductgen/lod'
import { piecesFor } from '../../../src/viaductgen/plan'
import { planYard } from '../../../src/viaductgen/yard-build'
import type { YardAnswer, YardRequest } from '../../../src/viaductgen/yard'
import { handovers } from '../../../src/viaductgen/yard-handover'
import { openKeeper } from '../keep-db'

export type BuildRequest =
  | { kind: 'line'; line: RouteData }
  | { kind: 'sections'; table: PackedTable | null }
  | { kind: 'segment'; token: number; wire: SegmentWire; slot: string; key: string }
  | { kind: 'station'; token: number; index: number; origin: [number, number, number] }
  | ({ kind: 'yard'; token: number } & YardRequest)
export type BuildReply =
  | { kind: 'segment'; token: number; parts: ChunkParts[] | null }
  | { kind: 'station'; token: number; made: StationMade | null }
  | { kind: 'yard'; token: number; answer: YardAnswer }

const opened = openKeeper('world').then(keepIn)
let sections: RoadSections | undefined
let yard: Yard | undefined
/** The yard asked for last: an older one is given up between two cells. */
let latest = 0

const send = (reply: BuildReply, transfer: ArrayBufferLike[] = []) => postMessage(reply, { transfer: [...new Set(transfer)] as ArrayBuffer[] })
const run = <V>(work: Generator<unknown, V>): V => {
  for (;;) {
    const next = work.next()
    if (next.done) return next.value
  }
}

async function segment({ token, wire, slot, key }: Extract<BuildRequest, { kind: 'segment' }>) {
  await opened
  const keeper = keeperNow()
  const roads = piecesFor(wire).flatMap((p) => (p.spec.type === 'station' ? [] : p.supports.filter(stands).map((sup) => sections?.roadSectionAt(wire.start + sup.s) ?? null)))
  const sign = keeper ? signOf(key, roads) : ''
  const had = await keeper?.get(slot)
  let parts = had?.sign === sign && (had.data as ChunkParts[]).length ? (had.data as ChunkParts[]) : undefined
  if (!parts) {
    parts = run(segmentParts(wire, sections))
    keeper?.put(slot, sign, parts)
  }
  send({ kind: 'segment', token, parts }, buffersOf(parts))
}

/** The meshes only stand for their keys. */
const materials: Record<MatKey | 'surfaceBevel', T.Material> & { setTime(): void } = {
  ...(Object.fromEntries((['surface', 'surfaceBevel', 'glass', 'sign', 'glow', 'move'] as const).map((k) => [k, new T.MeshBasicMaterial({ name: k })])) as Record<MatKey | 'surfaceBevel', T.MeshBasicMaterial>),
  setTime() {},
}

function station({ token, index, origin }: Extract<BuildRequest, { kind: 'station' }>) {
  const work = stationRecords(index, new T.Vector3(...origin), materials, { rect: signRects() } as SignAtlas)
  const records: StationRecord[] = []
  let next = work.next()
  while (!next.done) {
    if (next.value) records.push(next.value)
    next = work.next()
  }
  const transfer = records.flatMap((r) => [...r.attributes.map(([, a]) => a.buffer), r.index.buffer])
  send({ kind: 'station', token, made: { records, triangles: next.value } }, transfer)
}

async function cells(request: Extract<BuildRequest, { kind: 'yard' }>) {
  const { token, features, points, spans, links, stations = [], segments, have } = request
  const curve = lineCurve(points, spans, stations)
  yard = layYard(features, yard, curve, false, links, portsOf(stations, curve))
  const plan = planYard(yard, handovers(segments, yard))
  const answer = (a: YardAnswer, transfer?: ArrayBufferLike[]) => send({ kind: 'yard', token, answer: a }, transfer)
  answer({ keys: [...plan.cells.values()].map((c) => [c.key, c.sign]) })
  const held = new Map(have)
  for (const cell of plan.cells.values()) {
    if (held.get(cell.key) === cell.sign) continue
    // A turn of the loop, for a later request to come in.
    await new Promise((r) => setTimeout(r))
    if (latest !== token) return
    const made = run(cellParts(plan, cell))
    answer({ cell: { ...made, key: cell.key, sign: cell.sign, ox: cell.ox, oz: cell.oz } }, [...buffersOf(made.parts), made.sleepers.buffer])
  }
  answer({ done: true })
}

function failed(data: BuildRequest, error: unknown) {
  console.error(`[viaduct build] ${data.kind}:`, error)
  if (data.kind === 'segment') send({ kind: 'segment', token: data.token, parts: null })
  else if (data.kind === 'station') send({ kind: 'station', token: data.token, made: null })
  else if (data.kind === 'yard') send({ kind: 'yard', token: data.token, answer: { failed: true } })
}

onmessage = ({ data }: MessageEvent<BuildRequest>) => {
  try {
    if (data.kind === 'line') line6.set(data.line)
    else if (data.kind === 'sections') sections = data.table ? createRoadSections({ edges: [], junctions: [], islands: [] } as never, unpackTable(data.table)) : undefined
    else if (data.kind === 'segment') segment(data).catch((e) => failed(data, e))
    else if (data.kind === 'station') station(data)
    else {
      latest = data.token
      cells(data).catch((e) => failed(data, e))
    }
  } catch (e) {
    failed(data, e)
  }
}
