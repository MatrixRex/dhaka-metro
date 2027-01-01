import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { assetUrl } from './assets'
import { registerLiveObject } from './editor/live'
import { castByDetail } from './casters'
import { LED_BLACK, ledGrid, ledInk } from './ledtext'
import { articulate } from './consist'
import { LodController, getActiveProfile, getActiveQuality, resolveClassRule } from './lod/index'
import { patchTree, reflect } from './nightlight'
import { bevelGeometry, chainBevelTree } from './train-bevel'
import { wear } from './collector'
import { pantograph, type Contact } from './pantograph'
import { trainEnvUniforms, trainReflect, reflectionConfig } from './reflections/shared'
import type { SaloonRig } from './saloon'

// Load once, before the synchronous factory is used by the game, Studio and probe baker.
const url = assetUrl('./train/mrt6.glb')
const { scene } = await new GLTFLoader().loadAsync(
  import.meta.env.DEV && url.startsWith('./') ? url.slice(1) : url,
)
const parts: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[] = []
scene.traverse((o) => {
  if (o instanceof T.Mesh) {
    o.geometry.userData.shared = true
    parts.push(o)
  }
})

// The saloon ceiling (src/saloon.ts, 3.72 m) rises through the head-rail box that build.py
// runs the length of each car (3.288-3.534), so its underside and top are folded flat
// against the car end: away in trailers, and kept only over the driver's cab in cab cars, up
// to the saloon bulkhead (tools/train/saloon.py SPLIT). Its sides stay behind the liner.
const PARTITION = 2.38
for (const part of parts) {
  const kind = /^(Trailer|Cab)_RunningGear_LOD\d$/.exec(part.name)?.[1]
  if (!kind) continue
  const g = part.geometry
  const p = g.attributes.position
  const n = g.attributes.normal
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i)
    const under = n.getY(i) < -0.5 && y > 3.284 && y < 3.32
    const over = n.getY(i) > 0.5 && y > 3.49 && y < 3.54
    if ((!under && !over) || Math.abs(p.getX(i)) > 1.436) continue
    p.setZ(i, kind === 'Cab' ? Math.min(p.getZ(i), PARTITION) : 0.15)
  }
  p.needsUpdate = true
  g.computeBoundingBox()
  g.computeBoundingSphere()
}

// Finishes that get the fake bevel (src/train-bevel.ts). Not glass, lamps, LED faces, or the
// Graphics/Number decals, which lie flat on the body with no edges of their own.
const BEVELLED = new Set(['Stainless', 'Enamel', 'Plant', 'RunningGear', 'Rubber'])

// Fan axes on the two roof units, as built by tools/train/build.py.
export const FANS = [6.512, 13.488].flatMap((z) => [z + 0.505, z + 1.47])
export const FAN_Y = 4.344

// Paint is sprayed on the rolled sheet, so it keeps the seams, rivets and grain of the steel.
const sheet = parts.find((p) => p.material.name === 'Stainless')!.material

// The dot-matrix displays, drawn like the station boards over their places in the
// markings atlas. Each face is laid out in its real millimetres, so dots and letters keep
// their shape, and both finishes share the atlas UVs.
const DOT = 7
function ledDisplays() {
  const atlas = () => {
    const canvas = document.createElement('canvas')
    canvas.width = 2048
    canvas.height = 1536
    const texture = new T.CanvasTexture(canvas)
    texture.flipY = false
    texture.colorSpace = T.SRGBColorSpace
    texture.anisotropy = 8
    return { c: canvas.getContext('2d')!, texture }
  }
  // Destination cassette on the forehead; then the side boards and the run number.
  const front = atlas(),
    other = atlas()
  const bn = '"Noto Sans Bengali", "Nirmala UI", sans-serif'
  function face(
    c: CanvasRenderingContext2D,
    [x, y, w, h]: number[],
    mm: [number, number],
    draw: () => void,
  ) {
    c.save()
    c.translate(x, y)
    c.scale(w / mm[0], h / mm[1])
    c.fillStyle = LED_BLACK
    c.fillRect(0, 0, mm[0], mm[1])
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    ledInk(c, draw)
    ledGrid(c, 0, 0, mm[0], mm[1], DOT)
    c.restore()
  }
  const text = (c: CanvasRenderingContext2D, value: string, font: string, x: number, y: number, max: number) => {
    c.font = font
    c.fillText(value, x, y, max)
  }
  let north = false
  function paint() {
    const [name, local] = north ? ['Uttara North', 'উত্তরা উত্তর'] : ['Motijheel', 'মতিঝিল']
    // Both halves of the atlas row, so the UVs never need to move.
    face(front.c, [0, 512, 1024, 512], [763, 265], () => {
      text(front.c, local, `bold 128px ${bn}`, 381, 88, 720)
      text(front.c, name, 'bold 88px Arial', 381, 207, 720)
    })
    face(other.c, [0, 512, 1024, 512], [880, 109], () => {
      text(other.c, local, `bold 66px ${bn}`, 250, 57, 360)
      text(other.c, name, 'bold 54px Arial', 640, 57, 360)
    })
    face(other.c, [530, 1030, 512, 220], [294, 178], () =>
      text(other.c, '6405', 'bold 118px "Courier New", monospace', 147, 94, 270),
    )
    front.texture.needsUpdate = other.texture.needsUpdate = true
  }
  paint()
  document.fonts.ready.then(paint)
  return {
    front: front.texture,
    other: other.texture,
    setNorthbound() {
      north = true
      paint()
    },
    dispose() {
      front.texture.dispose()
      other.texture.dispose()
    },
  }
}

function halo(tail: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const ramp = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  ramp.addColorStop(0, '#ffffffff')
  ramp.addColorStop(0.22, '#ffffff55')
  ramp.addColorStop(0.6, '#ffffff12')
  ramp.addColorStop(1, '#ffffff00')
  ctx.fillStyle = ramp
  ctx.fillRect(0, 0, 128, 128)
  return new T.SpriteMaterial({
    map: new T.CanvasTexture(canvas),
    color: tail ? 0xff1422 : 0xfff3ce,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
}

// The glass shader is shared by both trains. Use the undeformed pane coordinates
// so the wipe pattern follows the rear cab and is identical on the Studio glass.
const wiped = new WeakSet<T.Material>()
function windscreen(glass: T.Material) {
  if (wiped.has(glass)) return
  wiped.add(glass)
  const previous = glass.onBeforeCompile
  const key = glass.customProgramCacheKey()
  glass.customProgramCacheKey = () => key + '|windscreen'
  glass.onBeforeCompile = (shader, renderer) => {
    previous.call(glass, shader, renderer)
    shader.vertexShader =
      'varying vec3 vPane;\n' +
      shader.vertexShader.replace('void main() {', 'void main() { vPane = position;')
    shader.uniforms.uWindscreenDust = trainEnvUniforms.uWindscreenDust
    shader.fragmentShader =
      'uniform float uWindscreenDust; varying vec3 vPane;\n' +
      shader.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        `
      if(vPane.z < .35 && gl_FrontFacing){
        vec2 p=vPane.xy;
        float r=p.x>.57 ? length(p-vec2(1.021,1.969)) :
          min(length(p-vec2(-1.04,1.969)),length(p-vec2(-.50,1.969)));
        float edge = r - (p.x > 0.57 ? 0.91 : 1.048);
        float dirt=smoothstep(-.012,.016,edge)+.76*exp(-abs(edge+.024)*190.);
        gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(.44,.41,.36),dirt*uWindscreenDust);
      }
      #include <tonemapping_fragment>`,
      )
  }
}

/** Six cars, car-local GLB modules, global consist coordinates for the existing fittings.
 * Only the end shell turns around. The platform doors slide on -X; at an island station the door
 * batches are drawn turned 180 degrees about the car's centre, which puts them on +X. */
export function createTrain(_steel: T.Material, glass: T.Material, ...fittings: T.Object3D[]) {
  windscreen(glass)
  const source = new T.Group()
  // The saloon is mounted on the cars as instanced levels; other fittings are merged.
  const rig = fittings.find((f) => f.userData.saloon)?.userData.saloon as SaloonRig | undefined
  const merged = fittings.filter((f) => !f.userData.saloon)
  if (merged.length) source.add(...merged)
  const train = articulate(source, [])
  patchTree(train.group, { interior: 'attribute', station: true })
  const saloon = rig?.mount(train.cars)
  if (saloon) train.group.add(saloon.group)
  const exterior = new T.Group()
  exterior.name = 'MRT 6 exterior'
  const controller = new LodController()
  const cars = train.cars.map((car, i) => {
    const bounds = new T.Box3()
    const levels = [0, 1, 2].map((l) => {
      const level = new T.Group()
      level.name = 'Car' + i + '_LOD' + l
      level.visible = l === 0
      return level
    })
    controller.register({ id: 'Car' + i, lodClass: 'large', levels, bounds })
    const collector = i === 1 || i === 4 ? pantograph() : null
    if (collector) {
      // The only collector part with the fake bevel: the links and blocks are scaled per axis.
      // Baked here so src/collector.ts stays importable by Node (tools/train/inspection.mjs).
      const box = collector.carbon.geometry
      ;(collector.carbon as T.InstancedMesh).geometry = bevelGeometry(box, 'Carbon contact pair')
      box.dispose()
    }
    if (collector) {
      collector.group.position.z = i * 20
      car.add(collector.group)
      patchTree(collector.group, { station: true })
      chainBevelTree(collector.group, 'train-bevel', () => false)
    }
    if (i === 0 || i === 5) {
      const material = halo(i === 5)
      for (const sign of [-1, 1]) {
        const sprite = new T.Sprite(material)
        sprite.position.set(sign * 1.133, 1.558, i === 5 ? 120.05 : -0.05)
        sprite.scale.setScalar(i === 5 ? 0.48 : 0.56)
        car.add(sprite)
      }
    }
    return { i, car, levels, bounds, collector }
  })
  const finishes = new Map<string, T.Material>()
  const displays = ledDisplays()
  function finish(src: T.MeshStandardMaterial, car: number, part: string) {
    const name = src.name
    if (name === 'Glazing') return glass
    // The fixed collector base weathers like the arm it carries.
    const base = part === 'Pedestal'
    const key = name + (name === 'Lamp' || name === 'Number' ? car : '') + (base ? part : '')
    const prior = finishes.get(key)
    if (prior) return prior
    let material: T.Material
    if (name === 'Lamp') {
      material = new T.MeshBasicMaterial({
        color: new T.Color(car === 5 ? 0xff0a14 : 0xfff1ce).multiplyScalar(4),
        toneMapped: false,
      })
      material.userData.glow = 'lamp'
    } else if (name === 'Destination' || name === 'LED') {
      material = new T.MeshBasicMaterial({
        map: name === 'LED' ? displays.other : displays.front,
        color: new T.Color(1.35, 1.35, 1.35),
        toneMapped: false,
      })
    } else {
      const m = src.clone()
      m.side = T.FrontSide
      m.transparent = false
      m.depthWrite = true
      if (name === 'Graphics' || name === 'Number') m.alphaTest = 0.4
      if (name === 'Number') {
        m.map = src.map!.clone()
        m.map.offset.set((car % 2) * 0.25, (Math.floor(car / 2) * 168) / 1536)
      }
      if (name === 'Enamel') {
        m.userData.coachEnamel = trainEnvUniforms.uEnamelStationFill
        m.normalMap = sheet.normalMap
        m.normalScale.copy(sheet.normalScale)
        m.roughnessMap = sheet.roughnessMap
        m.roughness = 1.1
      }
      if ((name === 'Stainless' || name === 'Enamel') && glass instanceof T.ShaderMaterial) {
        trainReflect(m, name === 'Stainless' ? 'steel' : 'paint')
      } else if (['Plant', 'RunningGear', 'Stainless', 'Enamel'].includes(name)) {
        reflect(m)
        // Studio samples the static sky. Keep the same surface controls as the
        // moving game probe, compensating for the different lighting model.
        const apply = (target: T.MeshStandardMaterial, params: typeof reflectionConfig) => {
          const weights: Record<string, number> = {
            Plant: params.roofIntensity,
            RunningGear: params.metalIntensity * 0.45,
            Stainless: params.steelIntensity * 0.78,
            Enamel: (params.paintClearcoat * 2) / 3,
          }
          target.envMapIntensity = params.enabled ? weights[name] : 0
        }
        apply(m, reflectionConfig)
        m.addEventListener('dispose', registerLiveObject('reflections', m, apply))
      }
      if (base) wear(m, false)
      material = m
    }
    for (const map of [src.map, src.normalMap, src.roughnessMap, (material as T.MeshStandardMaterial).map]) {
      if (map) map.anisotropy = 8
    }
    material.name = key
    finishes.set(key, material)
    return material
  }
  const batches: {
    mesh: T.InstancedMesh
    members: typeof cars
    level: number
    partName: string
    slide: number
    cab: boolean
    door: boolean
    at: T.Vector3[]
  }[] = []
  for (const src of parts) {
    const [part, name, lod] = src.name.split('_')
    const level = Number(lod.slice(3))
    const members = cars.filter(({ i, collector }) =>
      part === 'Cab'
        ? i === 0 || i === 5
        : part === 'Trailer'
          ? i > 0 && i < 5
          : part === 'Pedestal'
            ? !!collector
            : true,
    )
    const separate = name === 'Lamp' || name === 'Number'
    for (const list of separate ? members.map((c) => [c]) : [members]) {
      const at = part === 'Rotor' ? FANS.map((z) => new T.Vector3(0, FAN_Y, z)) : [new T.Vector3()]
      const geometry = level < 2 && BEVELLED.has(name) ? bevelGeometry(src.geometry, src.name) : src.geometry
      const mesh = new T.InstancedMesh(geometry, finish(src.material, list[0].i, part), list.length * at.length)
      mesh.name = src.name
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.castShadow =
        level < 2 &&
        name !== 'Glazing' &&
        name !== 'LED' &&
        name !== 'Destination' &&
        name !== 'Graphics' &&
        name !== 'Number'
      mesh.receiveShadow = true
      mesh.userData.canCast = mesh.castShadow
      if (mesh.castShadow) castByDetail(mesh, 'fine')
      exterior.add(mesh)
      batches.push({
        mesh,
        members: list,
        level,
        partName: name,
        slide: part === 'SlideA' ? -1 : part === 'SlideB' ? 1 : 0,
        cab: part === 'Cab',
        door: part === 'Fixed' || part === 'SlideA' || part === 'SlideB',
        at,
      })
    }
  }
  patchTree(exterior, { station: true })
  // Rolled edges come from the bevel sub shader, chained after the night patch.
  chainBevelTree(exterior, 'train-bevel', (m) => !BEVELLED.has(m.name.replace(/\d+$|Pedestal$/, '')))
  train.group.add(exterior)
  const local = new T.Matrix4(),
    matrix = new T.Matrix4(),
    inverse = new T.Matrix4()
  const box = new T.Box3(new T.Vector3(-1.56, 0, 0), new T.Vector3(1.56, 5.25, 20))
  const rear = new T.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, 20)
  let doors = 0,
    side: -1 | 1 = -1,
    last = -1,
    shadowLevel = -1,
    lastPlantKey = -1,
    lastCabOnly = false
  const plantDist = new T.Vector3()
  // Compact only cars selected by LodController into the shared draws for that level.
  function refresh(cam?: T.Camera, cabOnly = false) {
    lastCabOnly = cabOnly
    const selected = cars.map((c) => c.levels.findIndex((l) => l.visible))
    const lowPlant = getActiveQuality() === 'Low' || getActiveProfile().distanceScale < 0.8
    // Roof/underbody Plant_LOD0 is 33.4k tris/car vs 3.5k for LOD1; drop to LOD1 past 45 m (always on Low).
    const plantLevel = cars.map((c, idx) => {
      if (selected[idx] !== 0) return selected[idx]
      if (lowPlant) return 1
      if (!cam) return 0
      c.bounds.getCenter(plantDist)
      return plantDist.distanceTo(cam.position) > 45 ? 1 : 0
    })
    // On Low/iGPU, drop distant car bogies/bodies (RunningGear/Stainless) to LOD1 past 28 m.
    const lowCarLevel = cars.map((c, idx) => {
      if (selected[idx] !== 0 || !lowPlant || !cam) return selected[idx]
      c.bounds.getCenter(plantDist)
      return plantDist.distanceTo(cam.position) > 28 ? 1 : 0
    })
    lastPlantKey =
      plantLevel.reduce((k, v) => k * 3 + v, 0) * 729 +
      lowCarLevel.reduce((k, v) => k * 3 + v, 0)
    train.bellows.select(Math.min(...selected))
    for (const c of cars) c.collector?.select(selected[c.i])
    for (const { mesh, members, level, partName, slide, cab, door, at } of batches) {
      mesh.count = 0
      for (const { i, car, levels } of members) {
        if (cabOnly && i > 0) continue
        if (partName === 'Plant') {
          if (plantLevel[i] !== level) continue
        } else if (partName === 'RunningGear' || partName === 'Stainless') {
          if (lowCarLevel[i] !== level) continue
        } else if (!levels[level].visible) continue
        for (const p of at) {
          if (door && side > 0) {
            // Slid before it is turned, so that the leaves still move apart.
            matrix.copy(car.matrix).multiply(local.makeTranslation(0, 0, i * 20))
            matrix.multiply(rear).multiply(local.makeTranslation(0, 0, slide * doors))
          } else matrix.copy(car.matrix).multiply(local.makeTranslation(p.x, p.y, p.z + i * 20 + slide * doors))
          if (cab && i === 5) matrix.multiply(rear)
          mesh.setMatrixAt(mesh.count++, matrix)
        }
      }
      mesh.visible = mesh.count > 0
      if (mesh.visible) {
        mesh.instanceMatrix.needsUpdate = true
        mesh.computeBoundingSphere()
      }
    }
  }
  function bounds() {
    for (const c of cars)
      c.bounds
        .copy(box)
        .applyMatrix4(matrix.copy(c.car.matrix).multiply(local.makeTranslation(0, 0, c.i * 20)))
  }
  bounds()
  refresh()
  let wire: Contact | undefined,
    track = 0
  let location = ''
  return {
    ...train,
    controller,
    exterior,
    saloon,
    setNorthbound() {
      displays.setNorthbound()
      saloon?.setNorthbound()
    },
    setWire(contact: Contact, k = 0) {
      wire = contact
      track = k
      location = ''
    },
    /** `platform`: -1 the doors on -X open, 1 those on +X. It changes only while they are shut. */
    setDoors(fraction: number, platform: -1 | 1 = -1) {
      const next = 0.751 * T.MathUtils.clamp(fraction, 0, 1)
      const turned = doors === 0 ? platform : side
      if (next === doors && turned === side) return
      doors = next
      side = turned
      saloon?.setDoors(doors, side)
      refresh()
    },
    /** `s` is metres along the track the train is on; `chainage`, where that differs. */
    place(frameAt: Parameters<typeof train.place>[0], s: number, origin: { x: number; z: number }, chainage = s) {
      const key = [s, origin.x, origin.z].join()
      if (location === key) return
      location = key
      train.place(frameAt, s, origin)
      bounds()
      for (const { i, car, collector } of cars) {
        if (!collector || !wire) continue
        inverse
          .makeTranslation(origin.x, 0, origin.z)
          .multiply(car.matrix)
          .multiply(local.makeTranslation(0, 0, i * 20))
          .invert()
        const p = s - i * 20 - 10.19
        const hit = wire(p, inverse, 10.19, track)
        collector.pose(hit.y, hit.x)
      }
      saloon?.placed(chainage, origin)
      refresh()
    },
    updateLod(camera: T.Camera, insideSaloon = false, cabOnly = false, hideSaloon = false) {
      controller.update(camera)
      if (saloon) {
        saloon.group.visible = !hideSaloon
        if (!hideSaloon) saloon.update(camera, insideSaloon)
      }
      const selection = cars.reduce((key, c) => key * 3 + c.levels.findIndex((l) => l.visible), 0)
      const lowPlant = getActiveQuality() === 'Low' || getActiveProfile().distanceScale < 0.8
      let plantKey = 0
      for (const c of cars) {
        const sel = c.levels.findIndex((l) => l.visible)
        const pl = sel !== 0 ? sel : lowPlant ? 1 : c.bounds.getCenter(plantDist).distanceTo(camera.position) > 45 ? 1 : 0
        plantKey = plantKey * 3 + pl
      }
      let lowCarKey = 0
      for (const c of cars) {
        const sel = c.levels.findIndex((l) => l.visible)
        const cl = sel !== 0 || !lowPlant ? sel : c.bounds.getCenter(plantDist).distanceTo(camera.position) > 28 ? 1 : 0
        lowCarKey = lowCarKey * 3 + cl
      }
      plantKey = plantKey * 729 + lowCarKey
      if (last !== selection || lastPlantKey !== plantKey || lastCabOnly !== cabOnly) refresh(camera, cabOnly)
      const max = resolveClassRule('large').shadowMaxLod
      if (max !== shadowLevel) {
        for (const { mesh, level } of batches) mesh.castShadow = level <= max && !!mesh.userData.canCast
        shadowLevel = max
      }
      last = selection
    },
    dispose() {
      controller.dispose()
      saloon?.dispose()
      train.bellows.dispose()
      for (const c of cars) c.collector?.dispose()
      for (const m of finishes.values()) {
        if (m.name.startsWith('Number')) (m as T.MeshStandardMaterial).map?.dispose()
        m.dispose()
      }
      displays.dispose()
      for (const { mesh } of batches) mesh.dispose()
    },
  }
}
