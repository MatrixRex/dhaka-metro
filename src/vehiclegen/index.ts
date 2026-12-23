import * as T from 'three'
import { Parts } from './parts.ts'
import { cullCasters } from '../casters.ts'
import { closed } from './closed.ts'
import { cng } from './open.ts'
import { cngVariant, type CngVariant } from './cng.ts'
import { decodeProjected, PROJECTED, skinIndex } from './projected.ts'
import { cutoutTexture, regionPicks } from './regions.ts'
import { axles, SPECS } from './specs.ts'
import { material, type VehicleLight } from './shader.ts'
import { setBlink } from './tuning.ts'
import { packSignals, VEHICLE_TYPES, type InstanceData, type Lod, type VehicleType } from './types.ts'

export function buildVehicle(type: VehicleType, lod: Lod, variant: CngVariant = 'projected') {
  const model = PROJECTED[type]
  if (model && !(type === 'cng' && variant === 'classic')) return decodeProjected(type, lod, model.mesh)
  const b = new Parts(SPECS[type], lod)
  b.wheels()
  if (type === 'cng') cng(b)
  else closed(b)
  const data = b.finalize(52),
    g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(data.position, 3))
  g.setAttribute('normal', new T.BufferAttribute(data.normal, 3))
  g.setAttribute('uv', new T.BufferAttribute(data.uv, 2))
  g.setAttribute('pigment', new T.BufferAttribute(data.color, 3))
  const surface = new T.BufferAttribute(new Float32Array(2 * data.cls.length), 2)
  data.cls.forEach((k, i) => surface.setXY(i, k, data.light[i]))
  g.setAttribute('surface', surface)
  // Pack rolling axle + steering pivot into one vec4 to stay under WebGL's 16-attribute limit.
  const count = data.axle.length / 2
  const pivot = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const ar = data.axle[i * 2],
      az = data.axle[i * 2 + 1]
    const sx = data.steerPivot[i * 3],
      sz = data.steerPivot[i * 3 + 1],
      se = data.steerPivot[i * 3 + 2]
    pivot[i * 4] = ar
    pivot[i * 4 + 1] = se > 0.5 ? sz : az
    pivot[i * 4 + 2] = sx
    pivot[i * 4 + 3] = se
  }
  g.setAttribute('pivot', new T.BufferAttribute(pivot, 4))
  g.setIndex(new T.BufferAttribute(data.index, 1))
  return g
}

/** A font file to load, or a family the page has already declared. */
export type LetteringFont = string | { family: string }

async function lettering(source: LetteringFont) {
  let family = 'VehicleBangla'
  if (typeof source === 'string') {
    const font = await new FontFace(family, 'url(' + source + ')', { weight: '700' }).load()
    document.fonts.add(font)
  } else family = '"' + source.family + '"'
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 2048
  const ctx = c.getContext('2d')!
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lines = [
    'মিরপুর ১০ • ফার্মগেট',
    'মেঘডানা ৭১',
    'M E G H D A N A   7 1',
    'নীলঘুড়ি ৪২   NILGHURI 42',
    'নিরাপদ দূরত্ব বজায় রাখুন',
    'STOP',
    'ঢাকা মেট্রো',
    'চাঁদপাখি ২৭    CHANDPAKHI 27',
    'মালবাহী   GOODS',
    'ভাড়ায় চালিত',
    'CNG',
  ]
  await document.fonts.load('700 94px ' + family, lines.join(''))
  const aspect = [8.54, 5.04, 12.89, 8.9, 6.48, 3.57, 3.61, 8.56, 8.1, 4.15, 3.3]
  lines.forEach((text, k) => {
    ctx.save()
    ctx.translate(512, 128 * k + 65)
    ctx.font = '700 94px ' + family + ', Arial'
    ctx.scale(Math.min(987 / ctx.measureText(text).width, 8 / aspect[k]), 1)
    ctx.fillStyle = [1, 3, 6].includes(k) ? '#142939' : k === 2 ? '#ac2816' : k === 5 ? '#bd1811' : '#fff4ce'
    ctx.strokeStyle = k === 1 ? '#fff5db' : '#26292a'
    ctx.lineWidth = k === 1 ? 6 : 2
    if (k !== 6) ctx.strokeText(text, 0, 1)
    ctx.fillText(text, 0, 1)
    ctx.restore()
  })
  const tex = new T.CanvasTexture(c)
  tex.flipY = false
  return tex
}

/** Lets light through the openings that a skin's alpha cuts, in the same places as the colour pass. */
function openShadow(depth: T.Material, { uniforms }: T.ShaderMaterial) {
  const plain = depth.onBeforeCompile
  depth.onBeforeCompile = (shader, renderer) => {
    plain.call(depth, shader, renderer)
    shader.uniforms.baseMap = uniforms.baseMap
    shader.vertexShader =
      'attribute float skin;\nvarying vec3 cut;\n' +
      shader.vertexShader.replace('#include <project_vertex>', 'cut=vec3(uv,skin);\n#include <project_vertex>')
    shader.fragmentShader =
      'uniform sampler2DArray baseMap;\nvarying vec3 cut;\n' +
      shader.fragmentShader.replace('#include <alphatest_fragment>', 'if(texture(baseMap,cut).a<.26)discard;')
  }
  depth.customProgramCacheKey = () => 'vehicle-openings'
}

/** The skins of one type as layers of one texture, so that they share a draw call. */
function skinArray(skins: T.Texture<HTMLImageElement>[]) {
  const { width, height } = skins[0].image
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const data = new Uint8Array(width * height * 4 * skins.length)
  skins.forEach((skin, k) => {
    if (skin.image.width !== width || skin.image.height !== height) throw new Error('Skins must share one size')
    ctx.clearRect(0, 0, width, height) // or lamp alpha blends with the skin before
    ctx.drawImage(skin.image, 0, 0)
    data.set(ctx.getImageData(0, 0, width, height).data, k * width * height * 4)
    skin.dispose()
  })
  const array = new T.DataArrayTexture(data, width, height, skins.length)
  array.magFilter = T.LinearFilter
  array.minFilter = T.LinearMipmapLinearFilter
  array.generateMipmaps = true
  array.anisotropy = 4
  array.needsUpdate = true
  return array
}

function cutoutAtlas(source: T.Texture<HTMLImageElement>, cutouts: number[][]) {
  const texture = cutoutTexture(source.image, cutouts)
  texture.anisotropy = 4
  source.dispose()
  return texture
}

type VehicleModel = VehicleType | 'cng-classic'
type VehicleMaterials = Partial<Record<VehicleModel, T.ShaderMaterial>>

export async function loadVehicleMaterials(
  sun: T.Vector3,
  font: LetteringFont,
  url: (name: string) => string = (n) => '/vehicles/' + n + '.webp',
  light?: VehicleLight,
  variant: CngVariant | 'both' = cngVariant(),
) {
  const loader = new T.TextureLoader()
  const textures: Record<string, T.Texture> = {}
  const models: VehicleModel[] = VEHICLE_TYPES.filter((t) => t !== 'cng')
  if (variant !== 'classic') models.push('cng')
  if (variant !== 'projected') models.push('cng-classic')
  const names = ['film', 'wear', 'impact']
  for (const model of models) {
    const projected = model === 'cng-classic' ? undefined : PROJECTED[model]
    if (projected?.cutouts) names.push(model + '-segments')
    if (projected?.skins) for (const s of projected.skins) names.push(`${model}-${s}`, `${model}-${s}-surface`)
    else if (projected) names.push(model + '-projected', ...(projected.surface ? [model + '-projected-surface'] : []))
    else {
      const name = model === 'cng-classic' ? 'cng' : model
      names.push(name, name + '-segments')
    }
  }
  await Promise.all(
    names.map(async (name) => {
      const t = await loader.loadAsync(url(name))
      t.flipY = false
      t.anisotropy = 4
      if (['film', 'wear', 'impact'].includes(name)) t.wrapS = t.wrapT = T.RepeatWrapping
      textures[name] = t
    }),
  )
  textures.letters = await lettering(font)
  return Object.fromEntries(
    models.map((model) => {
      const type = model === 'cng-classic' ? 'cng' : model
      const { W, L, H } = SPECS[type].dims
      const projected = model === 'cng-classic' ? undefined : PROJECTED[model]
      const array = (part: string) =>
        skinArray(projected!.skins!.map((s) => textures[`${model}-${s}${part}`] as T.Texture<HTMLImageElement>))
      const base = !projected ? textures[type] : projected.skins ? array('') : projected.cutouts
          ? cutoutAtlas(textures[model + '-projected'] as T.Texture<HTMLImageElement>, projected.cutouts)
          : textures[model + '-projected']
      const { frontZ, rearZ } = axles(SPECS[type])
      const surfaceMap = projected?.skins ? array('-surface') : projected?.surface && textures[model + '-projected-surface']
      const surface = surfaceMap ? { map: surfaceMap, axles: [frontZ, rearZ] as [number, number] } : undefined
      const mask = projected && !projected.cutouts ? base : textures[type + '-segments']
      return [model, material(base, mask, textures, sun, W, L, H, light, projected, surface)]
    }),
  ) as VehicleMaterials
}

/** `distance` is from the camera; items given nearest first are culled per shadow cascade. */
export type FleetItem = InstanceData & {
  type: VehicleType
  lod: Lod
  distance?: number
  /** Index into the type's skins. Chosen by the seed when left out. */
  skin?: number
  /** Index into the colours of a type with body paint. Chosen by the seed when left out. */
  colour?: number
}
const contactMaterial = () =>
  new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.fog), daylight: { value: 0 } },
    vertexShader: `#include <fog_pars_vertex>
 attribute float casts;varying float vCasts;
 varying vec2 v;void main(){v=uv*2.-1.;vCasts=casts;vec4 mvPosition=modelViewMatrix*instanceMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;
 #include <fog_vertex>
 }`,
    // The shadow fades out into the fog instead of taking its colour.
    fragmentShader: `#include <fog_pars_fragment>
 uniform float daylight;varying float vCasts;
 varying vec2 v;void main(){
 vec2 d=abs(v);float a=1.-smoothstep(.58,1.,max(d.x,d.y)+.035*dot(d,d));
 #ifdef FOG_EXP2
 a*=exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
 #endif
 // Under a real shadow only the darkness right beneath the body is left to add.
 gl_FragColor=vec4(.035,.026,.021,.67*a*(1.-.65*vCasts*daylight));}`,
  })

// A fleet owns its geometry and instance buffers. Materials can be shared
// between fleets and LODs. Rendering needs one draw per occupied bucket.
export class Fleet extends T.Group {
  batches = new Map<string, T.InstancedMesh<T.BufferGeometry, T.ShaderMaterial>>()
  contacts: T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial>
  materials: VehicleMaterials
  cng: CngVariant
  matrixScratch = new T.Matrix4()
  /** The least detailed LOD that still casts a shadow. */
  shadowLod: Lod
  private warming = false
  constructor(materials: VehicleMaterials, capacity: number, shadowLod: Lod = 2) {
    super()
    this.materials = materials
    this.cng = materials.cng ? 'projected' : 'classic'
    this.shadowLod = shadowLod
    this.contacts = new T.InstancedMesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), contactMaterial(), capacity)
    this.contacts.frustumCulled = false
    this.contacts.count = 0
    this.contacts.geometry.setAttribute(
      'casts',
      new T.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(T.DynamicDrawUsage),
    )
    this.add(this.contacts)
  }
  batch(type: VehicleType, lod: Lod, geometry?: T.BufferGeometry) {
    const model = type === 'cng' && this.cng === 'classic' ? 'cng-classic' : type
    const key = model + lod,
      old = this.batches.get(key)
    if (old) return old
    const mat = this.materials[model]
    if (!mat) throw new Error('Missing vehicle material for ' + model)
    const g = geometry ?? buildVehicle(type, lod, this.cng),
      n = this.contacts.instanceMatrix.count
    // motion packs (travel, brake and signals, steer, lean) into one vec4 to stay within 16 vertex attributes.
    for (const name of ['body', 'stripe', 'trim', 'condition', 'motion']) {
      const size = name === 'condition' || name === 'motion' ? 4 : 3
      g.setAttribute(
        name,
        new T.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(T.DynamicDrawUsage),
      )
    }
    if (mat.defines?.SKINS)
      g.setAttribute('skin', new T.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(T.DynamicDrawUsage))
    const batch = new T.InstancedMesh(g, mat, n)
    batch.receiveShadow = true
    if (mat.uniforms?.blink) batch.onBeforeRender = () => setBlink()
    batch.castShadow = lod <= this.shadowLod
    // Exclude the transparent areas of the floating type from shadow casting.
    batch.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
    batch.customDepthMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute vec2 surface;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n if(surface.x==7.)gl_Position=vec4(2.,2.,2.,1.);',
        )
    }
    if (mat.defines?.CUTOUT) openShadow(batch.customDepthMaterial, mat)
    batch.frustumCulled = false
    batch.userData.distances = []
    if (batch.castShadow) cullCasters(batch, batch.userData.distances, () => this.warming)
    batch.count = 0
    batch.visible = false
    this.add(batch)
    this.batches.set(key, batch)
    return batch
  }
  /** Builds every type and LOD now, so that none is built in the middle of play. */
  prebuild() {
    for (const type of VEHICLE_TYPES) for (const lod of [0, 1, 2] as Lod[]) this.batch(type, lod)
  }
  /** While warming, every batch draws, so that a host can compile and upload them all. */
  set warm(on: boolean) {
    this.warming = on
    if (on) this.keepWarm()
  }
  private keepWarm() {
    for (const b of this.batches.values()) {
      b.count = Math.max(1, b.count)
      b.visible = true
    }
  }
  update(items: FleetItem[]) {
    if (items.length > this.contacts.instanceMatrix.count) throw new RangeError('Fleet capacity exceeded')
    for (const batch of this.batches.values()) batch.count = batch.userData.distances.length = 0
    this.contacts.count = items.length
    const m = this.matrixScratch
    items.forEach((v, i) => {
      const batch = this.batch(v.type, v.lod),
        k = batch.count++,
        g = batch.geometry
      m.makeRotationY(v.heading).setPosition(v.x, v.y, v.z)
      batch.setMatrixAt(k, m)
      batch.userData.distances[k] = v.distance ?? 0
      this.contacts.geometry.attributes.casts.setX(i, +batch.castShadow)
      const { regions, paint, rider } = PROJECTED[v.type] ?? {}
      if (regions) {
        const picks = regionPicks(v.seed, regions)
        g.attributes.body.setXYZ(k, picks[0], picks[1], picks[2])
        g.attributes.stripe.setXYZ(k, picks[3], picks[4], picks[5])
      } else {
        if (paint) paint.write(g.attributes.body, k, v.seed, v.colour)
        else g.attributes.body.setXYZ(k, ...v.body)
        if (!rider) g.attributes.stripe.setXYZ(k, ...v.stripe)
      }
      if (rider) rider.write(g.attributes.stripe, g.attributes.trim, k, v.seed)
      else g.attributes.trim.setXYZ(k, ...v.trim)
      g.attributes.condition.setXYZW(k, v.weather, v.damage, v.seed, v.lights)
      g.attributes.motion.setXYZW(k, v.travel ?? 0, packSignals(v.braking, v.turn, v.interior), v.steer ?? 0, v.lean ?? 0)
      // Read from the attribute, not the material, which the debug view swaps.
      if (g.attributes.skin) g.attributes.skin.setX(k, v.skin ?? skinIndex(v.seed, PROJECTED[v.type]!.skins!.length))
      const { W, L } = SPECS[v.type].dims
      m.scale(scale.set(W * 1.38, 1, L * 1.19)).setPosition(v.x, v.y + 0.009, v.z)
      this.contacts.setMatrixAt(i, m)
    })
    upload(this.contacts.instanceMatrix, items.length)
    upload(this.contacts.geometry.attributes.casts as T.BufferAttribute, items.length)
    for (const b of this.batches.values()) {
      b.visible = b.count > 0
      if (!b.visible) continue
      upload(b.instanceMatrix, b.count)
      for (const name of ['body', 'stripe', 'trim', 'condition', 'motion', 'skin'])
        if (b.geometry.attributes[name]) upload(b.geometry.attributes[name] as T.BufferAttribute, b.count)
    }
    if (this.warming) this.keepWarm()
  }
  private debugOn = false
  private debugMats?: T.MeshLambertMaterial[]
  private debugMat(lod: number) {
    if (!this.debugMats) {
      this.debugMats = ['#33c25b', '#f2c230', '#e5483d'].map((c) => new T.MeshLambertMaterial({ color: c }))
    }
    return this.debugMats[lod]
  }
  setDebug(on: boolean) {
    if (on === this.debugOn) return
    this.debugOn = on
    for (const [key, b] of this.batches) {
      const lod = Number(key.slice(-1))
      if (!b.userData.origMat) b.userData.origMat = b.material
      ;(b as T.InstancedMesh<T.BufferGeometry, T.Material>).material = on
        ? this.debugMat(lod)
        : (b.userData.origMat as T.Material)
    }
  }
  lodCounts() {
    let near = 0,
      mid = 0,
      far = 0
    for (const [key, b] of this.batches) {
      const lod = Number(key.slice(-1))
      if (lod === 0) near += b.count
      else if (lod === 1) mid += b.count
      else far += b.count
    }
    return { near, mid, far }
  }
  dispose() {
    for (const m of this.debugMats ?? []) m.dispose()
    for (const mesh of [...this.batches.values(), this.contacts]) {
      mesh.customDepthMaterial?.dispose()
      mesh.geometry.dispose()
      mesh.dispose()
    }
    this.contacts.material.dispose()
    this.clear()
    this.batches.clear()
  }
}
const scale = new T.Vector3()

/** Sends only the instances in use to the GPU. */
function upload(attribute: T.BufferAttribute, count: number) {
  attribute.clearUpdateRanges()
  if (!count) return
  attribute.addUpdateRange(0, count * attribute.itemSize)
  attribute.needsUpdate = true
}
