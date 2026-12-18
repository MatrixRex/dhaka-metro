// Plans and builds the generated buildings of one chunk at a time, off the main thread.
import type { BufferGeometry } from 'three'
import { buildFarGeometry, buildLodGeometry, resolveAll } from './buildinggen/facade'
import { farParapet } from './buildinggen/index'
import { mergeBuildingGeos } from './buildinggen/geom'
import { createBuildingTextures } from './buildinggen/textures'
import { planBuilding, type Mapped, type Planned } from './buildingspec.ts'
import { pack, type Packed } from './modelpack.ts'
import type { BuildingRequest, BuildingReply, Span } from './buildings'

function farOf({ spec }: Planned) {
  const { fam, seed, dims, pal } = resolveAll(spec)
  return buildFarGeometry(spec, fam, dims.roofY, dims.floors, dims.groundH, pal.wall, seed & 0xffff, farParapet(spec.type)).wall
}

/** One building at full or middle detail; a plain box where the generator cannot manage its outline. */
function detailOf(plan: Planned, detail: 'near' | 'mid') {
  try {
    return buildLodGeometry(plan.spec, detail)
  } catch (e) {
    console.warn('Could not detail a building', e)
    return null
  }
}

function far(plans: Planned[]) {
  const out: BufferGeometry[] = []
  for (const plan of plans)
    try {
      const g = farOf(plan)
      if (g) out.push(g)
    } catch (e) {
      console.warn('Could not build a building', e)
    }
  return mergeBuildingGeos(out)
}

onmessage = ({ data }: MessageEvent<BuildingRequest>) => {
  const buffers: ArrayBuffer[] = []
  const send = (g: BufferGeometry | null): Packed | null => (g ? pack(g, buffers) : null)
  const reply = (message: BuildingReply) => postMessage(message, { transfer: [...new Set(buffers)] })
  if (data.kind === 'textures') {
    const { albedo, normal } = createBuildingTextures()
    const a = albedo.image.data as Uint8Array,
      n = normal.image.data as Uint8Array
    buffers.push(a.buffer as ArrayBuffer, n.buffer as ArrayBuffer)
    return reply({ albedo: a, normal: n })
  }
  const { features, ox, oz, hint, roads } = data
  const plans = features.map((f: Mapped) => planBuilding(f, ox, oz, hint, roads))
  if (data.kind === 'far')
    return reply({ inner: send(far(plans.filter((p) => p.band < 2))), outer: send(far(plans.filter((p) => p.band === 2))) })

  if (data.kind === 'near') {
    const walls: BufferGeometry[] = [],
      cuts: BufferGeometry[] = []
    for (const plan of plans) {
      if (plan.band !== 0 || plan.cell !== data.cell) continue
      const g = detailOf(plan, 'near')
      if (!g) {
        const box = farOf(plan)
        if (box) walls.push(box)
        continue
      }
      if (g.wall) walls.push(g.wall)
      if (g.cutout) cuts.push(g.cutout)
    }
    return reply({ wall: send(mergeBuildingGeos(walls)), cutout: send(mergeBuildingGeos(cuts)) })
  }

  // Middle detail: the street front first, then the close band cell by cell, so that any run of
  // cells is one stretch of each index buffer and can be left out while it is shown close up.
  const list = plans.filter((p) => p.band < 2).sort((a, b) => +!a.band - +!b.band || a.cell - b.cell)
  const walls: BufferGeometry[] = [],
    cuts: BufferGeometry[] = [],
    cells: Record<number, [Span, Span]> = {}
  let wallAt = 0,
    cutAt = 0
  for (const plan of list) {
    const g = detailOf(plan, 'mid')
    if (!g) continue
    const w = g.wall?.index?.count ?? 0,
      c = g.cutout?.index?.count ?? 0
    if (g.wall) walls.push(g.wall)
    if (g.cutout) cuts.push(g.cutout)
    if (plan.band === 0) {
      const cell = (cells[plan.cell] ??= [
        [wallAt, wallAt],
        [cutAt, cutAt],
      ])
      cell[0][1] = wallAt + w
      cell[1][1] = cutAt + c
    }
    wallAt += w
    cutAt += c
  }
  reply({ wall: send(mergeBuildingGeos(walls)), cutout: send(mergeBuildingGeos(cuts)), cells })
}
