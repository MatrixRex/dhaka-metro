// Builds the procedural vehicle and tree geometry off the main thread, while textures load.
import type { BufferGeometry } from 'three'
import { buildVehicle } from './vehiclegen/index.ts'
import { VEHICLE_TYPES, type Lod } from './vehiclegen/types.ts'
import { buildLod, makeSkeletonBundle } from './treegen/build'
import { PRESETS } from './treegen/species'
import type { AtlasMeta } from './treegen/types.ts'
import { MODELS } from './treeplan.ts'
import { pack, type ModelsRequest } from './modelpack.ts'

onmessage = ({ data }: MessageEvent<ModelsRequest>) => {
  const buffers: ArrayBuffer[] = []
  const send = (g: BufferGeometry) => pack(g, buffers)
  if (data.kind === 'vehicles') {
    const out = VEHICLE_TYPES.flatMap((type) =>
      ([0, 1, 2] as Lod[]).map((lod) => ({ type, lod, geometry: send(buildVehicle(type, lod, data.cng)) })),
    )
    postMessage(out, { transfer: buffers })
  } else {
    const atlas: AtlasMeta = data.atlas
    const out = MODELS.map(({ species, seed }) => {
      const bundle = makeSkeletonBundle(species, seed)
      const [near, mid] = (['near', 'mid'] as const).map((lod) => {
        const built = buildLod(PRESETS[species], bundle, atlas, lod)
        return { foliage: send(built.foliage), bark: send(built.bark) }
      })
      return { near, mid, crown: { ...bundle.skel.crown }, height: bundle.skel.height, drop: bundle.skel.drop }
    })
    postMessage(out, { transfer: buffers })
  }
}
