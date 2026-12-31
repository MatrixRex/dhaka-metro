import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { assetUrl } from './assets'
import { displayReferred } from './agx'
import { registerLiveHandler } from './editor/live'
import { LodController, getActiveProfile, type LodItemSpec } from './lod/index'
import { night, patch, reflect } from './nightlight'
import { reflectionConfig } from './reflections/shared'
import { rideFeel } from './ridefeel'
import { saloonDepth, saloonMaterial, saloonUniforms } from './saloon-shader'
import { stations } from './sim'
import { bevelGeometry, chainBevel } from './train-bevel'

// Passenger saloon built by tools/train/saloon.py, in each car's own metres. Trailer cars draw
// the gangway-end module and the body; cab cars hide the end module in the vertex shader, so
// both share one draw per finish and level.
const url = assetUrl('./train/saloon.glb')
const { scene } = await new GLTFLoader().loadAsync(
  import.meta.env.DEV && url.startsWith('./') ? url.slice(1) : url,
)
const source = new Map<string, T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>>()
scene.traverse((o) => {
  if (o instanceof T.Mesh) source.set(o.name, o)
})

const LEVELS = [0, 1, 2] as const
const KINDS = ['Floor', 'Light', 'LCD', 'Metal', 'Panel', 'Print', 'Strap', 'Leaves', 'LeafMetal', 'Glass'] as const
type Kind = (typeof KINDS)[number]
const RAIL_Y = 3.6

function tag(name: string, attribute: string, value: number) {
  const mesh = source.get(name)
  if (!mesh) return null
  const g = mesh.geometry.clone()
  g.setAttribute(attribute, new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(value), 1))
  return g
}

// The exporter writes custom vectors as given. The build stores game axes, so check once.
function pivots(g: T.BufferGeometry) {
  const p = g.getAttribute('_pivot') as T.BufferAttribute | undefined
  if (!p || Math.abs(p.getY(0) - RAIL_Y) < 0.05) return
  if (Math.abs(p.getZ(0) + RAIL_Y) < 0.05)
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i), -p.getZ(i), p.getY(i))
  else console.warn('Saloon strap pivots are not on the rail')
}

// Rolled edges come from the bevel sub shader (src/train-bevel.ts), on the near levels. Not the
// floor (flat with butt joints), the stickers and print overlays, the lit diffusers or screens.
const BEVELLED = new Set<Kind>(['Panel', 'Metal', 'Strap', 'LeafMetal'])

/** One geometry per finish and level, shared by every train. */
const geometries = new Map<string, T.BufferGeometry>()
for (const level of LEVELS) {
  for (const kind of KINDS) {
    const list =
      kind === 'Strap'
        ? [tag(`BodyStraps_Strap_LOD${level}`, 'saloonEnd', 0), tag(`EndStraps_Strap_LOD${level}`, 'saloonEnd', 1)]
        : kind === 'Leaves' || kind === 'LeafMetal'
          ? (['Fixed', 'SlideA', 'SlideB'] as const).map((n, k) =>
              tag(`${n}_${kind === 'Leaves' ? 'Print' : 'Metal'}_LOD${level}`, 'saloonSlide', [0, -1, 1][k]),
            )
          : [
              tag(`Body_${kind}_LOD${level}`, 'saloonEnd', 0),
              tag(`End_${kind}_LOD${level}`, 'saloonEnd', 1),
              // Closes the raised ceiling over the cab partition; cab cars only.
              tag(`Bulk_${kind}_LOD${level}`, 'saloonEnd', -1),
            ]
    const parts = list.filter((g): g is T.BufferGeometry => !!g)
    if (!parts.length) continue
    const merged = parts.length > 1 ? mergeGeometries(parts) : parts[0]
    if (!merged) throw new Error('Saloon parts do not merge: ' + kind + level)
    if (kind === 'Strap') pivots(merged)
    merged.userData.shared = true
    merged.computeBoundingSphere()
    geometries.set(kind + level, level <= 1 && BEVELLED.has(kind) ? bevelGeometry(merged, `Saloon_${kind}_LOD${level}`) : merged)
  }
}

// Finishes shared by every train; the straps and leaf stickers carry per-train uniforms.
function standard(name: string) {
  const m = source.get(name)!.material
  for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 8
  return m
}
const shared: Partial<Record<Kind, T.Material>> = {}
for (const kind of ['Floor', 'Metal', 'Panel', 'Print'] as const) {
  const m = standard(`Body_${kind}_LOD0`)
  m.userData.shared = true
  if (kind === 'Metal') reflect(m)
  saloonMaterial(m, { lit: true })
  patch(m, { interior: 'always', cabin: 0.4, station: true })
  if (BEVELLED.has(kind)) chainBevel(m, 'saloon-bevel')
  shared[kind] = m
}
{
  // LED diffusers stay white at any exposure, like the train's other lit strips.
  const m = new T.MeshBasicMaterial({
    map: source.get('Body_Light_LOD0')!.material.map,
    color: new T.Color(0.93, 0.96, 1),
    toneMapped: false,
  })
  m.userData.shared = true
  displayReferred(m, 2.2)
  saloonMaterial(m, { lit: false })
  shared.Light = m
}

const g = 9.81
type Swing = { lat: number; lon: number; vl: number; vn: number }

/** Door header screens, station information only. The canvas holds both screens of a
 *  header side by side, each 512 x 272 px for its 1.88 : 1 face (tools/train/saloon.py):
 *  the big next-station screen, then the split screen with the previous and next stations
 *  in small boxes and a route page beside them. */
function screens() {
  const W = 1024,
    H = 272,
    L = 512
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')!
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  texture.flipY = false // glTF UVs: v = 0 is the top row
  const bn = '"Noto Sans Bengali", "Nirmala UI", sans-serif'
  let shown = ''
  function paint(next: number, here: boolean, northbound: boolean) {
    const key = [next, here, northbound].join()
    if (key === shown) return
    shown = key
    const n = stations.length
    const at = (i: number) => stations[Math.max(0, Math.min(n - 1, i))]
    const step = northbound ? -1 : 1
    const stop = at(next)
    const prev = at(next - step)
    const after = here ? at(next + step) : stop
    const end = northbound ? stations[0] : stations[n - 1]
    c.textAlign = 'center'
    c.textBaseline = 'middle'

    // Next station: cyan page, the name in Bangla and English, the route dots along the foot.
    c.fillStyle = '#35c6ec'
    c.fillRect(0, 0, L, H)
    c.fillStyle = '#123a5a'
    c.font = `bold 25px ${bn}`
    c.fillText(here ? 'এই স্টেশন' : 'পরবর্তী স্টেশনের নাম', L / 2, 28)
    c.font = 'bold 14px Arial'
    c.fillText(here ? 'This station' : 'Next station', L / 2, 52)
    c.font = `bold 58px ${bn}`
    c.fillText(stop.bn, L / 2, 104, L - 30)
    c.font = 'bold 27px Arial'
    c.fillText(stop.en, L / 2, 154, L - 30)
    // Route strip: pale orange band, a red arrow, orange dots, the next stop in red.
    c.fillStyle = '#f9cf8a'
    c.fillRect(0, 206, L, 66)
    c.fillStyle = '#e8462e'
    c.beginPath()
    c.moveTo(10, 228)
    c.lineTo(30, 228)
    c.lineTo(30, 219)
    c.lineTo(44, 239)
    c.lineTo(30, 259)
    c.lineTo(30, 250)
    c.lineTo(10, 250)
    c.fill()
    const shownStops = 7
    const first = Math.max(0, Math.min(n - shownStops, northbound ? next - shownStops + 2 : next - 1))
    for (let j = 0; j < shownStops; j++) {
      const i = northbound ? first + shownStops - 1 - j : first + j
      const x = 74 + (j * (L - 96)) / (shownStops - 1)
      c.beginPath()
      c.arc(x, 246, 11, 0, Math.PI * 2)
      const passed = northbound ? i > next : i < next
      c.fillStyle = i === next ? '#d32f2f' : passed ? '#c9bfae' : '#f08c2e'
      c.fill()
      c.save()
      c.translate(x + 4, 228)
      c.rotate(-0.5)
      c.fillStyle = '#5a3b1a'
      c.font = `bold 12px ${bn}`
      c.textAlign = 'left'
      c.fillText(at(i).bn, 0, 0, 70)
      c.restore()
    }

    // Split screen: previous / next boxes on the left, the route page beside them.
    const box = 150
    c.fillStyle = '#35c6ec'
    c.fillRect(L, 0, box, H)
    c.fillStyle = '#ffffff'
    c.fillRect(L + 10, 34, box - 20, 92)
    c.fillRect(L + 10, 170, box - 20, 92)
    c.fillStyle = '#123a5a'
    c.font = `bold 15px ${bn}`
    c.fillText(here ? 'এই স্টেশন' : 'আগের', L + box / 2, 18)
    c.fillText('পরবর্তী', L + box / 2, 152)
    c.font = `bold 27px ${bn}`
    c.fillText((here ? stop : prev).bn, L + box / 2, 80, box - 30)
    c.fillText(after.bn, L + box / 2, 216, box - 30)
    const R = L + box,
      RW = W - R
    c.fillStyle = '#0f4a7a'
    c.fillRect(R, 0, RW, H)
    c.fillStyle = '#ffffff'
    c.font = `bold 22px ${bn}`
    c.fillText('লাইন ৬ · ' + end.bn + ' গামী', R + RW / 2, 30, RW - 20)
    c.font = 'bold 14px Arial'
    c.fillText('MRT Line 6 to ' + end.en, R + RW / 2, 56, RW - 20)
    // Line diagram: the stops either side of the next one, on the green line.
    c.strokeStyle = '#3cc06a'
    c.lineWidth = 8
    c.beginPath()
    c.moveTo(R + 26, 150)
    c.lineTo(W - 26, 150)
    c.stroke()
    for (let j = -2; j <= 2; j++) {
      const i = next + j * step
      if (i < 0 || i >= n) continue
      const x = R + RW / 2 + j * ((RW - 60) / 4)
      c.beginPath()
      c.arc(x, 150, j === 0 ? 13 : 9, 0, Math.PI * 2)
      c.fillStyle = j === 0 ? '#ffd23f' : j < 0 ? '#9fb3c4' : '#ffffff'
      c.fill()
      c.fillStyle = j === 0 ? '#ffd23f' : '#ffffff'
      c.font = `bold ${j === 0 ? 17 : 13}px ${bn}`
      c.fillText(stations[i].bn, x, j % 2 ? 186 : 116, (RW - 60) / 4 + 8)
    }
    c.fillStyle = '#082c4a'
    c.fillRect(R, 226, RW, 46)
    c.fillStyle = '#ffffff'
    c.font = `bold 17px ${bn}`
    c.fillText('দরজা থেকে দূরে থাকুন', R + RW / 2, 241, RW - 16)
    c.font = 'bold 12px Arial'
    c.fillText('Please stand clear of the doors', R + RW / 2, 261, RW - 16)
    texture.needsUpdate = true
  }
  return { texture, paint }
}

export type SaloonRig = ReturnType<typeof rig>

function rig() {
  const uSwing = { value: Array.from({ length: 6 }, () => new T.Vector4()) }
  const uDoors = { value: 0 }
  const strap = standard('BodyStraps_Strap_LOD0').clone()
  saloonMaterial(strap, { lit: true, strap: { uSwing } })
  patch(strap, { interior: 'always', cabin: 0.4, station: true })
  chainBevel(strap, 'saloon-bevel')
  const leaves = (shared.Print as T.MeshStandardMaterial).clone()
  leaves.userData = {}
  saloonMaterial(leaves, { lit: true, leaves: { uDoors } })
  patch(leaves, { interior: 'always', cabin: 0.4, station: true })
  // The stainless saloon face of the leaves slides with them too.
  const leafMetal = reflect((shared.Metal as T.MeshStandardMaterial).clone())
  leafMetal.userData = {}
  saloonMaterial(leafMetal, { lit: true, leaves: { uDoors } })
  patch(leafMetal, { interior: 'always', cabin: 0.4, station: true })
  chainBevel(leafMetal, 'saloon-bevel')
  const display = screens()
  const lcd = new T.MeshBasicMaterial({ map: display.texture, toneMapped: false })
  displayReferred(lcd, 2.2)
  saloonMaterial(lcd, { lit: false })
  // End door window: thin clear glass, drawn after the opaque saloon, both faces.
  const glass = new T.MeshStandardMaterial({
    color: 0x9fb2b4,
    roughness: 0.04,
    metalness: 0,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const materials: Record<Kind, T.Material> = {
    ...(shared as Record<Kind, T.Material>),
    Strap: strap,
    Leaves: leaves,
    LeafMetal: leafMetal,
    LCD: lcd,
    Glass: glass,
  }

  const casterDepth = saloonDepth()

  function mount(cars: T.Group[]) {
    const group = new T.Group()
    group.name = 'Line 6 • Passenger saloon'
    const controller = new LodController()
    const specs: LodItemSpec[] = []
    const items = cars.map((car, i) => {
      const levels = LEVELS.map((l) => {
        const level = new T.Group()
        level.name = `Saloon${i}_LOD${l}`
        level.visible = l === 0
        return level
      })
      const bounds = new T.Box3()
      const spec: LodItemSpec = {
        id: 'Saloon' + i,
        lodClass: 'medium',
        levels,
        bounds,
        switchDistances: [reflectionConfig.saloonLod0, reflectionConfig.saloonLod1],
        cullDistance: reflectionConfig.saloonCull,
      }
      specs.push(spec)
      controller.register(spec)
      // Car 0's saloon starts at its partition; car 5 is the same car turned round.
      const local = new T.Box3(
        new T.Vector3(-1.45, 1.05, i === 0 ? 2.38 : 0.1),
        new T.Vector3(1.45, 3.75, i === 5 ? 17.62 : 19.9),
      )
      return { i, car, levels, bounds, local, swing: { lat: 0, lon: 0, vl: 0, vn: 0 } as Swing }
    })
    const batches = LEVELS.flatMap((level) =>
      KINDS.flatMap((kind) => {
        const geometry = geometries.get(kind + level)
        if (!geometry) return []
        const mesh = new T.InstancedMesh(geometry, materials[kind], 6)
        mesh.name = `Saloon_${kind}_LOD${level}`
        mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
        // Instance data travels with the mesh, not the shared geometry.
        const keep = new T.InstancedBufferAttribute(new Float32Array(6), 1)
        const index = new T.InstancedBufferAttribute(new Float32Array(6), 1)
        mesh.receiveShadow = kind !== 'Light' && kind !== 'LCD' && kind !== 'Glass'
        // The double-sided lining casts, as the closed inner shell of the car: the shell's skin
        // is single-sided, so three draws only its back faces into the shadow map and the sun
        // side of the car would let low sun through onto the coves and ceiling. It also lets
        // the benches, end screens and header boxes shade the window light. Near cars only;
        // tubes and straps are thinner than a shadow texel and stay out.
        mesh.castShadow = level <= 1 && kind === 'Panel'
        if (mesh.castShadow) mesh.customDepthMaterial = casterDepth
        group.add(mesh)
        return [{ mesh, level, kind, keep, index }]
      }),
    )
    // Per-instance attributes are bound per draw, from the geometry, so give each batch its own
    // lightweight geometry view sharing the buffers.
    for (const b of batches) {
      const view = new T.BufferGeometry()
      const src = b.mesh.geometry
      for (const [name, attribute] of Object.entries(src.attributes)) view.setAttribute(name, attribute)
      view.setIndex(src.index)
      view.boundingSphere = src.boundingSphere
      view.setAttribute('saloonKeepEnd', b.keep)
      view.setAttribute('saloonCar', b.index)
      view.userData.shared = false
      b.mesh.geometry = view
    }
    const rear = new T.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, 20)
    // the side the door leaves open on (train.ts)
    let doorSide: -1 | 1 = -1
    const matrix = new T.Matrix4(),
      offset = new T.Matrix4()
    function refresh() {
      for (const { mesh, level, kind, keep, index } of batches) {
        mesh.count = 0
        for (const { i, car, levels } of items) {
          if (!levels[level].visible) continue
          matrix.copy(car.matrix).multiply(offset.makeTranslation(0, 0, i * 20))
          const leaf = kind === 'Leaves' || kind === 'LeafMetal'
          if (leaf ? doorSide > 0 : i === 5) matrix.multiply(rear)
          keep.array[mesh.count] = i === 0 || i === 5 ? 0 : 1
          index.array[mesh.count] = i
          mesh.setMatrixAt(mesh.count++, matrix)
        }
        mesh.visible = mesh.count > 0
        if (mesh.visible) {
          mesh.instanceMatrix.needsUpdate = true
          keep.needsUpdate = index.needsUpdate = true
          mesh.computeBoundingSphere()
        }
      }
    }
    function bounds() {
      for (const it of items)
        it.bounds.copy(it.local).applyMatrix4(matrix.copy(it.car.matrix).multiply(offset.makeTranslation(0, 0, it.i * 20)))
    }
    bounds()
    refresh()

    // Fake strap physics: a damped pendulum per car, driven by the car's own acceleration
    // (from where it is drawn), the curve it is on and the track roughness the camera feels.
    let chainage = 0,
      last = -1,
      selection = -1,
      northbound = false
    const origin = new T.Vector3()
    const motion = cars.map(() => ({ at: new T.Vector3(), v: new T.Vector3(), a: new T.Vector3(), ready: false }))
    const centre = new T.Vector3(),
      raw = new T.Vector3(),
      turn = new T.Quaternion(),
      scale = new T.Vector3(),
      accel = new T.Vector3()
    const test = { on: false, accel: 0, lateral: 0, speed: 0 }
    group.userData.saloonTest = test
    function step(dt: number) {
      const swing = reflectionConfig.strapSwing,
        damping = reflectionConfig.strapDamping,
        shake = reflectionConfig.strapShake
      let speed = 0
      for (const it of items) {
        const m = motion[it.i]
        centre.set(0, 0, it.i * 20 + 10).applyMatrix4(it.car.matrix).add(origin)
        if (!m.ready || dt <= 0) {
          m.at.copy(centre)
          m.v.set(0, 0, 0)
          m.a.set(0, 0, 0)
          m.ready = true
          continue
        }
        raw.copy(centre).sub(m.at).divideScalar(dt)
        m.at.copy(centre)
        if (raw.length() > 45) {
          // A jump, not a motion: the world origin moved or the train was placed anew.
          m.v.set(0, 0, 0)
          m.a.set(0, 0, 0)
          continue
        }
        const k = 1 - Math.exp(-dt / 0.1)
        accel.copy(m.v)
        m.v.lerp(raw, k)
        accel.subVectors(m.v, accel).divideScalar(dt)
        // Long enough to ride over uneven frame times, which make finite differences noisy.
        m.a.lerp(accel, 1 - Math.exp(-dt / 0.3))
        speed = Math.max(speed, m.v.length())
      }
      if (test.on) speed = test.speed / 3.6
      const ride = rideFeel(chainage, speed * 3.6, 1)
      const n = Math.max(1, Math.ceil(dt / 0.008)),
        h = dt / n
      for (const it of items) {
        it.car.matrix.decompose(centre, turn, scale)
        // Into the car's frame: x across, z along (the front is -z).
        accel.copy(motion[it.i].a).applyQuaternion(turn.invert())
        if (test.on) accel.set(test.lateral, 0, -test.accel)
        const s = it.swing
        // Service braking and curves stay under 1.5 m/s² (about 0.15 rad); cap the lean a
        // little above that so a bad frame can never fling the straps.
        const lat = swing * T.MathUtils.clamp(Math.atan2(-accel.x, g) + shake * (5 * ride.roll + 1.2 * ride.x), -0.22, 0.22)
        const lon = swing * T.MathUtils.clamp(Math.atan2(-accel.z, g) + shake * 4 * ride.pitch, -0.22, 0.22)
        for (let j = 0; j < n; j++) {
          // Free about the rail (about 0.9 Hz); stiffer and better damped along it.
          s.vl += (-34 * (s.lat - lat) - 2 * 0.05 * damping * 5.85 * s.vl) * h
          s.vn += (-81 * (s.lon - lon) - 2 * 0.14 * damping * 9 * s.vn) * h
          s.lat = T.MathUtils.clamp(s.lat + s.vl * h, -0.7, 0.7)
          s.lon = T.MathUtils.clamp(s.lon + s.vn * h, -0.6, 0.6)
        }
        const flip = it.i === 5 ? -1 : 1
        uSwing.value[it.i].set(flip * s.lat, flip * s.lon, shake * 0.035 * ride.rush, 0)
      }
    }
    function screensFor() {
      if (northbound) return display.paint(stations.length - 1, false, true)
      let next = stations.findIndex((st) => st.at > chainage + 8)
      if (next < 0) next = stations.length - 1
      const here = stations.some((st) => Math.abs(st.at - chainage) <= 8)
      display.paint(here ? Math.max(0, stations.findIndex((st) => Math.abs(st.at - chainage) <= 8)) : next, here, false)
    }
    const stopLive = registerLiveHandler('reflections', (p) => {
      for (const spec of specs) {
        spec.switchDistances = [p.saloonLod0, p.saloonLod1]
        spec.cullDistance = p.saloonCull
      }
    })
    let lastInside = false
    const panelBatches = batches.filter((b) => b.level <= 1 && b.kind === 'Panel')
    let then = performance.now()
    return {
      group,
      controller,
      test,
      setNorthbound() {
        northbound = true
      },
      setDoors(travel: number, side: -1 | 1 = -1) {
        uDoors.value = travel
        if (side === doorSide) return
        doorSide = side
        refresh()
      },
      placed(s: number, at: { x: number; z: number }) {
        chainage = s
        origin.set(at.x, 0, at.z)
        bounds()
        refresh()
      },
      update(camera: T.Camera, inside = false) {
        const now = performance.now()
        const dt = Math.min(0.1, (now - then) / 1000)
        then = now
        const prof = getActiveProfile()
        const lowMode = !inside && prof.distanceScale < 0.8
        // Tighter interior LOD & culling from outside the train (174k tris saved at mid/far views).
        for (const spec of specs) {
          spec.switchDistances = inside
            ? [reflectionConfig.saloonLod0, reflectionConfig.saloonLod1]
            : lowMode
              ? [0.5, 16]
              : [0.5, 32]
          spec.cullDistance = inside
            ? reflectionConfig.saloonCull
            : lowMode
              ? 42
              : 90
        }
        if (inside !== lastInside) {
          lastInside = inside
          for (const b of panelBatches) b.mesh.castShadow = inside
        }
        controller.update(camera)
        selection = items.reduce((key, it) => key * 4 + (it.levels.findIndex((l) => l.visible) + 1), 0)
        if (selection !== last) refresh()
        last = selection
        step(dt)
        saloonUniforms.uSaloonTime.value = now / 1000
        screensFor()
        lcd.color.setScalar(reflectionConfig.saloonScreens * (1.1 - 0.4 * night.uLamps.value))
      },
      dispose() {
        stopLive()
        controller.dispose()
        for (const { mesh } of batches) {
          mesh.geometry.dispose()
          mesh.dispose()
        }
        strap.dispose()
        leaves.dispose()
        lcd.dispose()
        glass.dispose()
        display.texture.dispose()
      },
    }
  }
  return { mount }
}

/** The saloon fittings for one train. Pass to createTrain, which mounts them on the cars. */
export function createSaloon(): T.Group {
  const group = new T.Group()
  group.name = 'Line 6 • Passenger saloon (unmounted)'
  group.userData.saloon = rig()
  return group
}
