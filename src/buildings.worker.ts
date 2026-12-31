// Plans and builds the generated buildings of one chunk at a time, off the main thread.
import type { BufferGeometry } from 'three'
import { buildFarGeometry, buildLodGeometry, resolveAll } from './buildinggen/facade'
import { farParapet } from './buildinggen/index'
import { mergeBuildingGeos } from './buildinggen/geom'
import { createBuildingTextures } from './buildinggen/textures'
import { planBuilding, type Planned } from './buildingspec.ts'
import { pack, type Packed } from './modelpack.ts'
import type { BuildingRequest, BuildingReply, LooseReply, Marks, Span } from './buildings'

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

type Listed = Planned & { index: number }

/** Geometries to merge, with the stretch of the merged index each building takes. */
function gather() {
  const list: BufferGeometry[] = [],
    marks: Marks = []
  let at = 0
  return {
    marks,
    add(index: number, g: BufferGeometry | null | undefined) {
      const from = at
      if (g) {
        list.push(g)
        at += g.index?.count ?? 0
      }
      marks.push(index, from, at)
    },
    merged: () => mergeBuildingGeos(list),
  }
}

function far(plans: Listed[]) {
  const out = gather()
  for (const plan of plans)
    try {
      out.add(plan.index, farOf(plan))
    } catch (e) {
      console.warn('Could not build a building', e)
    }
  return out
}

/** One building close up; its box where the generator cannot manage it. */
function near(plan: Planned, detail: 'near' | 'mid' = 'near') {
  return detailOf(plan, detail) ?? { wall: farOf(plan), cutout: null }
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
  const plans = features.map((f, index): Listed => ({ ...planBuilding(f, ox, oz, hint, roads), index }))
  if (data.kind === 'loose')
    return reply({
      loose: plans.map((plan): LooseReply => {
        const began = performance.now()
        const made: LooseReply = { ms: 0 }
        // As it is seen from the train there.
        if (plan.band === 2) made.far = send(farOf(plan) ?? null)
        else {
          const { wall, cutout } = near(plan, plan.band === 1 ? 'mid' : data.detail)
          made.wall = send(wall ?? null)
          made.cutout = send(cutout ?? null)
        }
        made.ms = performance.now() - began
        return made
      }),
    })
  if (data.kind === 'far') {
    const inner = far(plans.filter((p) => p.band < 2)),
      outer = far(plans.filter((p) => p.band === 2))
    return reply({ inner: send(inner.merged()), outer: send(outer.merged()), marks: { inner: inner.marks, outer: outer.marks } })
  }

  if (data.kind === 'near') {
    const walls = gather(),
      cuts = gather()
    for (const plan of plans) {
      if (plan.band !== 0 || plan.cell !== data.cell) continue
      const g = near(plan)
      walls.add(plan.index, g.wall)
      cuts.add(plan.index, g.cutout)
    }
    return reply({ wall: send(walls.merged()), cutout: send(cuts.merged()), marks: { wall: walls.marks, cutout: cuts.marks } })
  }

  // Middle detail: the street front first, then the close band cell by cell, so that any run of
  // cells is one stretch of each index buffer and can be left out while it is shown close up.
  const list = plans.filter((p) => p.band < 2).sort((a, b) => +!a.band - +!b.band || a.cell - b.cell)
  const walls = gather(),
    cuts = gather(),
    cells: Record<number, [Span, Span]> = {}
  for (const plan of list) {
    const g = detailOf(plan, 'mid')
    walls.add(plan.index, g?.wall)
    cuts.add(plan.index, g?.cutout)
    if (plan.band !== 0 || !g) continue
    const [wallFrom, wallTo] = walls.marks.slice(-2),
      [cutFrom, cutTo] = cuts.marks.slice(-2)
    const cell = (cells[plan.cell] ??= [
      [wallFrom, wallTo],
      [cutFrom, cutTo],
    ])
    cell[0][1] = wallTo
    cell[1][1] = cutTo
  }
  reply({ wall: send(walls.merged()), cutout: send(cuts.merged()), cells, marks: { wall: walls.marks, cutout: cuts.marks } })
}
