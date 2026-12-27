// The demo's heavy geometry, off the main thread: the viaduct along the curve and the station bent
// onto it, sent back as plain typed arrays for scene3d.ts to make meshes of. The materials here
// only stand for their keys.
import * as T from 'three'
import { frameAt } from '../../../src/metro/spline.ts'
import { bendAlong, bendMovingAlong, knotted } from '../../../src/stationbend.ts'
import type { MatKey } from '../../../src/stationgen/geom'
import { buildStation, dimsFor, stationSpec, type SignAtlas, type SignNames, type StationSpec } from '../../../src/stationgen/index'
import { partsOf, type ChunkParts } from '../../../src/viaductgen/lod'
import { buildLine, type Path } from '../../../src/viaductgen/index'
import { derive, ROAD } from './edit.ts'
import { hasTracks, type DemoModel } from './model.ts'

export type BuildRequest = { model: DemoModel; origin: { x: number; z: number }; names: SignNames; rect: SignAtlas['rect'] }
export type StationMesh = {
  name: string
  mat: MatKey
  cast: boolean
  receive: boolean
  order: number
  culled: boolean
  attributes: [string, Float32Array, number][]
  index: Uint16Array | Uint32Array
}
export type Built = {
  viaduct: ChunkParts[]
  triangles: number
  meshes: number
  warnings: string[]
  supports: { s: number; kind: string }[]
  station: StationMesh[]
}
export type BuildReply = { built: Built } | { error: string }

const materials = Object.fromEntries((['surface', 'glass', 'sign', 'glow', 'move'] as const).map((k) => [k, new T.MeshBasicMaterial({ name: k })])) as unknown as Record<MatKey, T.Material>

function build({ model, origin, names, rect }: BuildRequest): Built {
  const d = derive(model)
  const c = d.curve
  const o = new T.Vector3(origin.x, 0, origin.z)

  const path: Path = {
    frame(s, out = { x: 0, y: 0, z: 0, dx: 0, dz: -1 }) {
      const f = frameAt(c, s)
      out.x = f.x - o.x
      out.y = 0
      out.z = f.z - o.z
      out.dx = f.dx
      out.dz = f.dz
      return out
    },
  }
  const line = buildLine(d.specs, path, materials, { road: ROAD, lod: false, tracks: hasTracks(model) ? d.layout : undefined })

  const length = model.station.length
  const kind = model.station.kind
  const dims = { ...dimsFor(kind), length, bay: length / 24 }
  const spec: StationSpec = stationSpec(kind, names, dims)
  spec.columns = [0]
  spec.entrances = model.station.entrances
    .filter((e) => e.type === 'stair' || e.type === 'stair-lift')
    .map((e) => ({ side: e.side, z: -e.along, dir: -e.dir as 1 | -1, lifts: e.lifts, letter: 'ABCD'[(e.id.charCodeAt(0) - 65) % 4], x: e.out }))
  const built = buildStation(spec, { ...materials, setTime() {} } as never, { rect } as SignAtlas, { approach: false, ground: false })

  const bend = knotted((s) => frameAt(c, s), 5)
  const sOf = (z: number) => d.centre - z,
    uOf = (x: number) => x
  const found: T.Mesh[] = []
  built.group.traverse((x) => {
    if ((x as T.Mesh).isMesh) found.push(x as T.Mesh)
  })
  const station = found.map((mesh): StationMesh => {
    let g = mesh.geometry
    if (g.attributes.aMoveB) bendMovingAlong(g, bend, sOf, uOf, o)
    else g = bendAlong(g, bend, sOf, uOf, o)
    return {
      name: mesh.name,
      mat: (mesh.material as T.Material).name as MatKey,
      cast: mesh.castShadow,
      receive: mesh.receiveShadow,
      order: mesh.renderOrder,
      culled: mesh.frustumCulled && !g.attributes.aMoveB,
      attributes: Object.entries(g.attributes).map(([name, a]) => [name, a.array as Float32Array, a.itemSize]),
      index: g.index!.array as Uint32Array,
    }
  })

  return {
    viaduct: partsOf(line.chunks),
    triangles: line.stats.levels[0].triangles,
    meshes: line.stats.levels[0].meshes,
    warnings: line.warnings,
    supports: line.supports.map((s) => ({ s: s.s, kind: s.plan.type })),
    station,
  }
}

onmessage = ({ data }: MessageEvent<BuildRequest>) => {
  try {
    const built = build(data)
    const arrays: ArrayBufferView[] = [
      ...built.viaduct.flatMap((c) => [...c.levels.flat().flatMap(({ packed: p }) => [p.pos, p.nrm, p.uv, p.col, p.part, p.index]), ...c.boxes.map(([, b]) => b)]),
      ...built.station.flatMap((m) => [...m.attributes.map(([, a]) => a), m.index]),
    ]
    postMessage({ built } satisfies BuildReply, { transfer: [...new Set(arrays.map((a) => a.buffer as ArrayBuffer))] })
  } catch (e) {
    postMessage({ error: e instanceof Error ? e.message : String(e) } satisfies BuildReply)
  }
}
