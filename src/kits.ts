// The procedural models the streamed city is filled with, and the light they are given.
import * as T from 'three'
import { night } from './nightlight'
import { spotless } from './spotless'
import { stage } from './loading'
import { Fleet, loadVehicleMaterials } from './vehiclegen/index.ts'
import { cngVariant } from './vehiclegen/cng.ts'
import { setVehicleLight, vehicleLight } from './vehiclegen/shader.ts'
import { VEHICLE_TYPES, type Lod, type VehicleType } from './vehiclegen/types.ts'
import { TreeKit, loadTreeTextures, type TreeAsset } from './treegen/index'
import { bakeTreeline, treelineUniforms } from './treegen/treeline'
import { MODELS, type TreeSize } from './treeplan.ts'
import { assetUrl } from './assets.ts'
import { createBuildingMaterials } from './buildinggen/materials'
import { LAYER_COUNT, TEX_SIZE, loadBuildingMaps } from './buildinggen/textures'
import { buildingWorker } from './buildings'
import { loadKitAssets } from './buildingkit/game/assets'
import { useBuildingKit } from './buildingkit/game/flag.ts'
import { kitWorker } from './buildingkit/game/stream'
import { GROUND } from './city'
import { kept, signOf } from './keep.ts'
import { unpack, type ModelsRequest, type Packed } from './modelpack.ts'
import ModelsWorker from './models.worker.ts?worker&inline'

/** Vehicles simulated at once, and the capacity of every instance buffer. */
export const POOL = 300

/** What the camera sees, in surveyed metres. */
export type View = {
  eye: T.Vector3
  frustum: T.Frustum
  /** Pixels covered by one metre at one metre. */
  projScale: number
}

/** Has a worker of its own build one kind of model. */
function build<R>(request: ModelsRequest) {
  return new Promise<R>((resolve, reject) => {
    const worker = new ModelsWorker()
    worker.onmessage = ({ data }) => {
      resolve(data)
      worker.terminate()
    }
    worker.onerror = (e) => {
      reject(new Error('The city models could not be built. ' + (e.message ?? '')))
      worker.terminate()
    }
    worker.postMessage(request)
  })
}

// The light the tree billboards are baked in, whatever the clock says while loading.
const BAKE = {
  sun: new T.Color(0xffe2bc).multiplyScalar(3),
  sky: new T.Color(0xe0efff).multiplyScalar(2.33),
  dir: new T.Vector3(0.35, 0.87, 0.35).normalize(),
}

type Mark = (step: string, parallel?: boolean) => void

async function loadTrees(renderer: T.WebGLRenderer, mark?: Mark) {
  const file = (name: string) => assetUrl('./trees/' + name)
  const textures = loadTreeTextures(
    {
      foliage: file('foliage-atlas.webp'),
      barkBroad: file('bark-broadleaf.webp'),
      barkBroadNormal: file('bark-broadleaf-normal.webp'),
      barkPalm: file('bark-palm.webp'),
      barkPalmNormal: file('bark-palm-normal.webp'),
      barkKathbadam: file('bark-kathbadam.webp'),
      barkKathbadamNormal: file('bark-kathbadam-normal.webp'),
      foliageKathbadam: file('foliage-kathbadam.webp'),
    },
    renderer.capabilities.getMaxAnisotropy(),
  )
  const atlas = await (await fetch(file('atlas.json'))).json()
  type Built = Pick<TreeAsset, 'crown' | 'height' | 'drop'> &
    Record<'near' | 'mid', { foliage: Packed; bark: Packed }>
  const [maps, built] = await Promise.all([textures, kept('trees', signOf(atlas), () => build<Built[]>({ kind: 'trees', atlas }))])
  mark?.('trees: textures + model worker', true)
  const kit = new TreeKit(renderer, atlas, maps)
  const sizes: TreeSize[] = []
  const assets: TreeAsset[] = built.map((b, i) => {
    const near = { foliage: unpack(b.near.foliage), bark: unpack(b.near.bark) },
      mid = { foliage: unpack(b.mid.foliage), bark: unpack(b.mid.bark) }
    let radius = 0,
      top = 0
    for (const g of [near.foliage, near.bark, mid.foliage, mid.bark]) {
      const p = g.attributes.position
      for (let v = 0; v < p.count; v++) radius = Math.max(radius, Math.hypot(p.getX(v), p.getZ(v)))
      top = Math.max(top, g.boundingBox!.max.y)
    }
    sizes.push({ radius, top })
    const { crown, height, drop } = b
    // Triangle statistics are only for the preview; the bake writes its own entry there.
    return { ...MODELS[i], near, mid, crown, height, drop, stats: {} } as unknown as TreeAsset
  })
  // The distant rows, baked from the same trees, before their materials are patched for the game.
  const treeline = { atlas: bakeTreeline(renderer, kit, assets), uniforms: treelineUniforms() }
  // No room left for spot light shadows in these shaders (spotless.ts).
  for (const m of [kit.materials.foliage, kit.materials.foliageKathbadam, kit.materials.barkBroad, kit.materials.barkPalm, kit.materials.barkKathbadam]) spotless(m)
  // The billboards are lit once, then dimmed and tinted by this as the day goes.
  const light = { value: new T.Vector3(1, 1, 1) }
  const sun = new T.DirectionalLight(0xffe2bc, 3)
  sun.position.copy(BAKE.dir)
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.04
  const hemi = new T.HemisphereLight(0xe0efff, 0xb8b2a9, 2.33)
  for (const asset of assets) {
    kit.bakeImpostor(asset, { sun, hemi }, { cell: 128, light })
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  mark?.('trees: treeline + billboard bake', true)
  // The game draws with MSAA (post.ts); the billboard bake above does not.
  kit.materials.foliage.alphaToCoverage = true
  kit.materials.foliageKathbadam.alphaToCoverage = true
  return { kit, assets, sizes, light, treeline }
}
export type TreeModels = Awaited<ReturnType<typeof loadTrees>>

/** The building materials, with the shared textures made in the building worker. */
async function loadBuildings(renderer: T.WebGLRenderer, mark?: Mark) {
  // Two, so that the start is not held up and close-up detail keeps ahead of the train.
  const builders = [buildingWorker(), buildingWorker()]
  const array = (data: Uint8Array) => {
    const t = new T.DataArrayTexture(data as Uint8Array<ArrayBuffer>, TEX_SIZE, TEX_SIZE, LAYER_COUNT)
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.generateMipmaps = true
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    t.needsUpdate = true
    return t
  }
  const both = (maps: { albedo: Uint8Array; normal: Uint8Array }) => ({ albedo: array(maps.albedo), normal: array(maps.normal) })
  const textures = both(
    await kept('building textures', '', async () => {
      const { albedo, normal } = await builders[0]({ kind: 'textures' })
      mark?.('buildings: texture worker', true)
      await loadBuildingMaps(both({ albedo: albedo!, normal: normal! }), (name) => assetUrl('./buildings/' + name + '.png'))
      return { albedo: albedo!, normal: normal! }
    }),
  )
  mark?.('buildings: textures', true)
  const offset = { value: new T.Vector3(0, -GROUND, 0) }
  const materials = createBuildingMaterials(renderer, {
    textures,
    offset,
    windows: night.uWindows,
    litFraction: night.uLitFraction,
  })
  spotless(materials.wall)
  spotless(materials.cutout)
  // Nothing near enough to a lamp is drawn as a far box.
  spotless(materials.far, true)
  // The Studio's live view changes buildings one at a time, which only the earlier ones can do.
  const assets = useBuildingKit() && !('__studio' in window) ? await loadKitAssets(renderer) : undefined
  const kit = assets && { assets, workers: [kitWorker(assets), kitWorker(assets)] }
  mark?.('buildings: kit', true)
  return { materials, builders, offset, kit }
}

export async function loadKits(sun: T.Vector3, renderer: T.WebGLRenderer, mark?: Mark) {
  const timed = <V>(step: string, work: Promise<V>) => work.then((value) => (mark?.(step, true), value))
  const light = vehicleLight()
  light.lamps = light.night = night.uLamps
  light.lampBoost.value = 3
  light.amber.value = 0
  type Vehicle = { type: VehicleType; lod: Lod; geometry: Packed }
  const cng = cngVariant()
  const [materials, vehicles, trees, buildings] = await Promise.all([
    timed(
      'vehicle textures + materials',
      loadVehicleMaterials(
        sun,
        { family: 'Noto Sans Bengali' },
        (name) => assetUrl('./vehicles/' + name + '.webp'),
        light,
        cng,
      ),
    ),
    timed('vehicle model worker', kept('vehicles', signOf(cng), () => build<Vehicle[]>({ kind: 'vehicles', cng }))),
    loadTrees(renderer, mark),
    loadBuildings(renderer, mark),
  ])
  for (const m of Object.values(materials)) spotless(m, true)
  // Contact shadows ground the small LOD, which casts none.
  const fleet = new Fleet(materials, POOL, 1)
  const reference = BAKE.sky.clone().add(BAKE.sun)
  return {
    fleet,
    trees,
    buildings: buildings.materials,
    builders: buildings.builders,
    /** The building kit, unless the address asks for the earlier facades. */
    buildingKit: buildings.kit,
    /** Building weathering is fixed to the ground, so it follows the drawing origin. */
    setOrigin(origin: T.Vector3) {
      buildings.offset.value.set(origin.x, -GROUND, origin.z)
    },
    /** Follows the clock: the same sun and sky the rest of the city is lit by. */
    setLight(s: {
      sunColour: T.Color
      sunPower: number
      sky: T.Color
      ground: T.Color
      ambient: number
      level: number
      fog: T.Color
    }) {
      buildings.materials.setSky(s.fog)
      setVehicleLight(light, s)
      fleet.contacts.material.uniforms.daylight.value = s.level
      const up = s.sunPower * Math.max(0, sun.y)
      const line = trees.treeline.uniforms
      line.uSunDir.value = sun
      line.uSun.value.copy(s.sunColour).multiplyScalar(s.sunPower)
      line.uSky.value.copy(s.sky).multiplyScalar(s.ambient)
      line.uGroundLight.value.copy(s.ground).multiplyScalar(s.ambient)
      trees.light.value.set(
        (s.sky.r * s.ambient + s.sunColour.r * up) / reference.r,
        (s.sky.g * s.ambient + s.sunColour.g * up) / reference.g,
        (s.sky.b * s.ambient + s.sunColour.b * up) / reference.b,
      )
    },
    /** Makes the fleet's batches from the built geometry. */
    async prebuild(progress: number) {
      await stage(progress, 'Building vehicles…')
      for (const v of vehicles) fleet.batch(v.type, v.lod, unpack(v.geometry))
    },
  }
}
export type FleetKit = Awaited<ReturnType<typeof loadKits>>
