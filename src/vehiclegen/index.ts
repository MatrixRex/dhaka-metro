import * as T from 'three'
import { Parts } from './parts.ts'
import { closed } from './closed.ts'
import { cycle, cng, motorcycle } from './open.ts'
import { SPECS } from './specs.ts'
import { material } from './shader.ts'
import { VEHICLE_TYPES, type InstanceData, type Lod, type VehicleType } from './types.ts'

export function buildVehicle(type: VehicleType, lod: Lod) {
  const b = new Parts(SPECS[type], lod)
  b.wheels()
  if (type.startsWith('cycle')) cycle(b)
  else if (type === 'cng') cng(b)
  else if (type === 'motorcycle') motorcycle(b)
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
  g.setIndex(new T.BufferAttribute(data.index, 1))
  return g
}

async function lettering(fontUrl: string) {
  const font = await new FontFace('VehicleBangla', 'url(' + fontUrl + ')', { weight: '700' }).load()
  document.fonts.add(font)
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
  const aspect = [8.54, 5.04, 12.89, 8.9, 6.48, 3.57, 3.61, 8.56, 8.1, 4.15, 3.3]
  lines.forEach((text, k) => {
    ctx.save()
    ctx.translate(512, 128 * k + 65)
    ctx.font = '700 94px VehicleBangla, Arial'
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

export async function loadVehicleMaterials(
  sun: T.Vector3,
  fontUrl: string,
  url: (name: string) => string = (n) => '/vehicles/' + n + '.png',
) {
  const loader = new T.TextureLoader()
  const textures: Record<string, T.Texture> = {}
  const names = ['film', 'wear', 'impact', ...VEHICLE_TYPES.flatMap((t) => [t, t + '-segments'])]
  await Promise.all(
    names.map(async (name) => {
      const t = await loader.loadAsync(url(name))
      t.flipY = false
      t.anisotropy = 4
      if (['film', 'wear', 'impact'].includes(name)) t.wrapS = t.wrapT = T.RepeatWrapping
      textures[name] = t
    }),
  )
  textures.letters = await lettering(fontUrl)
  return Object.fromEntries(
    VEHICLE_TYPES.map((type) => {
      const { W, L, H } = SPECS[type].dims
      return [type, material(textures[type], textures[type + '-segments'], textures, sun, W, L, H)]
    }),
  ) as Record<VehicleType, T.ShaderMaterial>
}

export type FleetItem = InstanceData & { type: VehicleType; lod: Lod }
const contactMaterial = () =>
  new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 v;void main(){
 vec2 d=abs(v);float a=1.-smoothstep(.58,1.,max(d.x,d.y)+.035*dot(d,d));
 gl_FragColor=vec4(.035,.026,.021,.67*a);}`,
  })

// A fleet owns its geometry and instance buffers. Materials can be shared
// between fleets and LODs. Rendering needs one draw per occupied bucket.
export class Fleet extends T.Group {
  batches = new Map<string, T.InstancedMesh<T.BufferGeometry, T.ShaderMaterial>>()
  contacts: T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial>
  materials: Record<VehicleType, T.ShaderMaterial>
  matrixScratch = new T.Matrix4()
  constructor(materials: Record<VehicleType, T.ShaderMaterial>, capacity: number) {
    super()
    this.materials = materials
    this.contacts = new T.InstancedMesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), contactMaterial(), capacity)
    this.contacts.frustumCulled = false
    this.contacts.count = 0
    this.add(this.contacts)
  }
  batch(type: VehicleType, lod: Lod) {
    const key = type + lod,
      old = this.batches.get(key)
    if (old) return old
    const g = buildVehicle(type, lod),
      n = this.contacts.instanceMatrix.count
    for (const name of ['body', 'stripe', 'trim', 'condition']) {
      const size = name === 'condition' ? 4 : 3
      g.setAttribute(
        name,
        new T.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(T.DynamicDrawUsage),
      )
    }
    const batch = new T.InstancedMesh(g, this.materials[type], n)
    batch.castShadow = batch.receiveShadow = true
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
    batch.frustumCulled = false
    batch.count = 0
    batch.visible = false
    this.add(batch)
    this.batches.set(key, batch)
    return batch
  }
  update(items: FleetItem[]) {
    if (items.length > this.contacts.instanceMatrix.count) throw new RangeError('Fleet capacity exceeded')
    for (const batch of this.batches.values()) batch.count = 0
    this.contacts.count = items.length
    const m = this.matrixScratch
    items.forEach((v, i) => {
      const batch = this.batch(v.type, v.lod),
        k = batch.count++,
        g = batch.geometry
      m.makeRotationY(v.heading).setPosition(v.x, v.y, v.z)
      batch.setMatrixAt(k, m)
      g.attributes.body.setXYZ(k, ...v.body)
      g.attributes.stripe.setXYZ(k, ...v.stripe)
      g.attributes.trim.setXYZ(k, ...v.trim)
      g.attributes.condition.setXYZW(k, v.weather, v.damage, v.seed, v.lights)
      const { W, L } = SPECS[v.type].dims
      m.scale(scale.set(W * 1.38, 1, L * 1.19)).setPosition(v.x, v.y + 0.009, v.z)
      this.contacts.setMatrixAt(i, m)
    })
    this.contacts.instanceMatrix.needsUpdate = true
    for (const b of this.batches.values()) {
      b.visible = b.count > 0
      if (!b.visible) continue
      b.instanceMatrix.needsUpdate = true
      for (const name of ['body', 'stripe', 'trim', 'condition']) b.geometry.attributes[name].needsUpdate = true
    }
  }
  dispose() {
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
