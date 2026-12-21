// Live traffic in the Studio's 3D view: the game's Fleet, police debug lights and queue overlay.
// Everything sits relative to `origin`, so the camera stays near the world origin.
import '@fontsource/noto-sans-bengali/bengali-700.css'
import * as T from 'three'
import { placeDecals, type Decal } from '../../src/roads/decals'
import { createRoadMaterial } from '../../src/roads/material'
import { buildRoadGeometry, splitRoads, toBufferGeometry, type RoadPart } from '../../src/roads/mesh'
import type { RoadNetwork } from '../../src/roads/types'
import { createControl } from '../../src/traffic/control.ts'
import { resolveRoutes } from '../../src/traffic/route.ts'
import { createSim } from '../../src/traffic/sim.ts'
import type { Control, Link, Sim, SimVehicle, TrafficGraph, TrafficMap, TrafficParams } from '../../src/traffic/types.ts'
import { Fleet, loadVehicleMaterials, type FleetItem } from '../../src/vehiclegen/index.ts'
import { SPECS, samplePalette } from '../../src/vehiclegen/specs.ts'
import type { StudioStage } from './adapters/types'
import { junctionName, placeOf } from './traffic-model'

const CAPACITY = 1000
const ROAD_REACH = 700
const ROAD_CHUNK = 250
/** Road chunks this near the centre get the full kerbs and footpaths. */
const ROAD_NEAR = 350
const SIGNAL_COLOURS = { go: new T.Color('#22e05a'), creep: new T.Color('#ffb400'), stop: new T.Color('#ff2a1f') }

export async function createPreview(stage: StudioStage, network: RoadNetwork, unseen: Set<number> = new Set()) {
  const sun = stage.getDayState().light.clone().normalize()
  const materials = await loadVehicleMaterials(sun, { family: 'Noto Sans Bengali' }, (name) => `/vehicles/${name}.webp`)
  for (const m of Object.values(materials)) m.userData.shared = true

  const root = new T.Group()
  root.name = 'traffic-preview'
  const roads = new T.Group()
  const fleet = new Fleet(materials, CAPACITY)
  const origin = { x: 0, z: 0 }

  const road = createRoadMaterial({ url: (file) => '/materials/road/' + file })
  road.material.userData.shared = true
  let parts: RoadPart[] | null = null
  const lampGeo = new T.SphereGeometry(0.7, 12, 8)
  const lampMat = new T.MeshBasicMaterial({ toneMapped: false })
  const queueMat = new T.MeshBasicMaterial({ color: 0xff3df2, transparent: true, opacity: 0.6, depthWrite: false })
  const queueGeo = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const queues = new T.InstancedMesh(queueGeo, queueMat, 6000)
  queues.frustumCulled = false
  queues.count = 0
  let lamps: T.InstancedMesh | null = null
  let police: { junction: number; arm: number }[] = []
  const names = new T.Group()
  // The kerb strips kept for waiting vehicles.
  const bayMat = new T.MeshBasicMaterial({ color: 0x3d8bfd, transparent: true, opacity: 0.35, depthWrite: false })
  const bays = new T.InstancedMesh(queueGeo, bayMat, 4000)
  bays.frustumCulled = false
  bays.count = 0
  /** Whether roads the train never sees get traffic here as well. */
  let everything = false
  root.add(roads, fleet, queues, bays, names)
  root.visible = false
  stage.adapterRoot.add(root)

  let graph: TrafficGraph | null = null
  let control: Control | null = null
  let sim: Sim | null = null
  let range = 300
  let pool = 300
  let overlayWait = 0
  const colours = new Map<number, Pick<FleetItem, 'body' | 'stripe' | 'trim'>>()
  const items: FleetItem[] = []
  const vec = (s: string) => new T.Color(s).toArray() as [number, number, number]

  /** The game's own road meshes and decals/markings, for the chunks round the centre. */
  function buildRoads() {
    for (const child of roads.children) (child as T.Mesh).geometry.dispose()
    roads.clear()
    const cell = (v: number) => Math.floor(v / ROAD_CHUNK)
    parts ??= [...splitRoads(network, (x, z) => cell(x) * 100003 + cell(z)).values()]
    road.setOrigin(origin)
    const picked: Decal[] = []
    for (const part of parts) {
      const first = part.spans[0]
      const points = first ? network.edges[first.edge].points : network.junctions[part.junctions[0]].outline
      const at = first ? first.from * 2 : 0
      const x = Math.round(points[at]),
        z = Math.round(points[at + 1])
      const d = Math.hypot(x - origin.x, z - origin.z)
      if (d > ROAD_REACH) continue
      const data = buildRoadGeometry(network, d < ROAD_NEAR ? 'near' : 'mid', { origin: [x, z], y: 0.02, part })
      if (!data.index.length) continue
      const m = new T.Mesh(toBufferGeometry(data), road.material)
      m.position.set(x - origin.x, 0, z - origin.z)
      m.receiveShadow = true
      roads.add(m)
      // Gather decals, markings and puddles inside the 768 m GPU grid wrap window.
      if (d <= ROAD_NEAR + ROAD_CHUNK) {
        for (const dec of placeDecals(network, { part })) {
          if (Math.abs(dec.x - origin.x) <= 360 && Math.abs(dec.z - origin.z) <= 360) picked.push(dec)
        }
      }
    }
    if (picked.length > 32767) {
      picked.sort((a, b) => (a.x - origin.x) ** 2 + (a.z - origin.z) ** 2 - ((b.x - origin.x) ** 2 + (b.z - origin.z) ** 2))
      picked.length = 32767
    }
    road.setDecals(picked)
  }

  /** A name floating over every crossing, the same size at any distance. */
  function buildNames() {
    clearNames()
    for (const j of graph!.junctions) {
      if (j.arms.length < 3 || Math.hypot(j.x - origin.x, j.z - origin.z) > ROAD_REACH) continue
      const c = document.createElement('canvas')
      c.width = 384
      c.height = 64
      const g = c.getContext('2d')!
      g.fillStyle = 'rgba(18,20,24,0.82)'
      g.roundRect(0, 0, c.width, c.height, 12)
      g.fill()
      g.fillStyle = '#fff'
      g.font = '600 32px system-ui, sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(junctionName(j), c.width / 2, c.height / 2, c.width - 24)
      const map = new T.CanvasTexture(c)
      map.colorSpace = T.SRGBColorSpace
      const s = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false, sizeAttenuation: false, toneMapped: false, fog: false }))
      s.position.set(j.x - origin.x, 9, j.z - origin.z)
      s.scale.set(0.15, 0.025, 1)
      s.renderOrder = 10
      names.add(s)
    }
  }

  function clearNames() {
    for (const s of names.children) {
      const { material } = s as T.Sprite
      material.map!.dispose()
      material.dispose()
    }
    names.clear()
  }

  /** The place and crossing in the middle of the view. */
  function lookingAt() {
    const t = stage.controls.target
    const x = origin.x + t.x,
      z = origin.z + t.z
    const { km, station } = placeOf(x, z)
    let best = '',
      d = 120
    for (const j of graph?.junctions ?? []) {
      const e = Math.hypot(j.x - x, j.z - z)
      if (j.arms.length >= 3 && e < d) {
        d = e
        best = `J${j.id} · `
      }
    }
    return `${best}near ${station}, ${km}`
  }

  function buildLamps() {
    if (lamps) {
      lamps.removeFromParent()
      lamps.dispose()
      lamps = null
    }
    police = []
    const at: T.Vector3[] = []
    for (const j of graph!.junctions) {
      if (j.control !== 'police' || Math.hypot(j.x - origin.x, j.z - origin.z) > ROAD_REACH) continue
      for (const arm of j.arms) {
        if (arm.in < 0) continue
        police.push({ junction: j.id, arm: arm.index })
        at.push(new T.Vector3(arm.x - origin.x, 4, arm.z - origin.z))
      }
    }
    lamps = new T.InstancedMesh(lampGeo, lampMat, Math.max(1, at.length))
    const m = new T.Matrix4()
    at.forEach((p, i) => {
      lamps!.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z))
      lamps!.setColorAt(i, SIGNAL_COLOURS.go)
    })
    lamps.count = at.length
    lamps.frustumCulled = false
    root.add(lamps)
  }

  function drawOverlay(t: number, focus: { x: number; z: number }) {
    police.forEach((p, i) => lamps!.setColorAt(i, SIGNAL_COLOURS[control!.signal(p.junction, p.arm, t)]))
    if (lamps?.instanceColor) lamps.instanceColor.needsUpdate = true

    let n = 0
    const m = new T.Matrix4()
    const q = new T.Quaternion()
    const up = new T.Vector3(0, 1, 0)
    const pos = new T.Vector3()
    const size = new T.Vector3()
    for (const link of graph!.links) {
      const count = link.x.length
      const mid = count >> 1
      if (Math.hypot(link.x[mid] - focus.x, link.z[mid] - focus.z) > range + link.length / 2) continue
      const length = control!.queue(link.id, t)
      if (length <= 0) continue
      const from = link.length - length
      for (let i = count - 1; i > 0 && link.cum[i] > from && n < 6000; i--) {
        const part = Math.min(1, (link.cum[i] - from) / (link.cum[i] - link.cum[i - 1] || 1))
        const bx = link.x[i],
          bz = link.z[i]
        const ax = bx + (link.x[i - 1] - bx) * part,
          az = bz + (link.z[i - 1] - bz) * part
        const dx = bx - ax,
          dz = bz - az
        const d = Math.hypot(dx, dz)
        if (d < 0.01) continue
        // Drawn along the outer (left) kerb of its own direction.
        const off = link.outer[i] - 0.5
        pos.set((ax + bx) / 2 + (dz / d) * off - origin.x, 0.12, (az + bz) / 2 - (dx / d) * off - origin.z)
        q.setFromAxisAngle(up, Math.atan2(dx, dz))
        queues.setMatrixAt(n++, m.compose(pos, q, size.set(1, 1, d)))
      }
    }
    queues.count = n
    queues.instanceMatrix.needsUpdate = true
  }

  function drawBays() {
    let n = 0
    const m = new T.Matrix4(),
      q = new T.Quaternion(),
      up = new T.Vector3(0, 1, 0),
      pos = new T.Vector3(),
      size = new T.Vector3()
    for (const bay of sim!.bays()) {
      const link = graph!.links[bay.link]
      if (Math.hypot(link.x[0] - origin.x, link.z[0] - origin.z) > ROAD_REACH) continue
      for (let i = 1; i < link.x.length && n < 4000; i++) {
        const from = Math.max(bay.from, link.cum[i - 1]),
          to = Math.min(bay.to, link.cum[i])
        if (to <= from) continue
        const span = link.cum[i] - link.cum[i - 1]
        const dx = (link.x[i] - link.x[i - 1]) / span,
          dz = (link.z[i] - link.z[i - 1]) / span
        const along = (from + to) / 2 - link.cum[i - 1]
        const off = link.outer[i] - bay.width / 2
        pos.set(link.x[i - 1] + dx * along + dz * off - origin.x, 0.1, link.z[i - 1] + dz * along - dx * off - origin.z)
        q.setFromAxisAngle(up, Math.atan2(dx, dz))
        bays.setMatrixAt(n++, m.compose(pos, q, size.set(bay.width, 1, to - from)))
      }
    }
    bays.count = n
    bays.instanceMatrix.needsUpdate = true
  }

  function drawVehicles(night: boolean) {
    items.length = 0
    const camera = stage.camera.position
    sim!.forEach((v: SimVehicle) => {
      if (items.length >= CAPACITY) return
      const spec = SPECS[v.type]
      let paint = colours.get(v.seed)
      if (!paint) {
        const p = samplePalette(spec, v.seed)
        paint = { body: vec(p.body), stripe: vec(p.stripe), trim: vec(p.trim) }
        colours.set(v.seed, paint)
      }
      const x = v.x - origin.x,
        z = v.z - origin.z
      const distance = Math.hypot(camera.x - x, camera.y, camera.z - z)
      items.push({
        ...paint,
        type: v.type,
        lod: distance < 25 ? 0 : distance < 70 ? 1 : 2,
        x,
        y: 0.03,
        z,
        heading: v.heading,
        travel: v.travel,
        seed: v.seed,
        weather: spec.defaultWeather,
        damage: spec.maxDamage * 0.3,
        lights: night && !v.parked ? 1 : 0,
        braking: !v.parked && v.braking ? 1 : 0,
        steer: v.parked ? 0 : v.steer,
        lean: v.parked ? 0 : v.lean,
        distance,
      })
    })
    items.sort((a, b) => a.distance! - b.distance!)
    fleet.update(items)
  }

  return {
    origin,
    root,
    get count() {
      return sim?.count ?? 0
    },
    /** Starts the traffic afresh around a new origin. */
    build(nextGraph: TrafficGraph, map: TrafficMap, params: TrafficParams, x: number, z: number) {
      origin.x = x
      origin.z = z
      graph = nextGraph
      const routes = resolveRoutes(graph, map, params, params.seed)
      control = createControl(graph, routes, params)
      sim = createSim(graph, routes, control, params, params.seed)
      range = params.range
      pool = params.pool
      colours.clear()
      buildRoads()
      buildLamps()
      buildNames()
      drawBays()
      overlayWait = 0
    },
    /** dt is simulated seconds (0 while paused); the focus follows the camera's centre of view. */
    update(dt: number, t: number) {
      if (!sim) return
      const target = stage.controls.target
      const sees = everything ? undefined : (link: Link) => !unseen.has(link.edge)
      const focus = { x: origin.x + target.x, z: origin.z + target.z, radius: range, sees }
      // Small steps keep the follow-the-leader model stable at high time scales.
      const steps = Math.min(10, Math.ceil(dt / 0.1)) || 1
      for (let i = 1; i <= steps; i++) sim.step(dt / steps, t - dt + (dt * i) / steps, focus)
      sun.copy(stage.getDayState().light).normalize()
      const hour = (t / 3600) % 24
      drawVehicles(hour < 6 || hour > 18)
      if (--overlayWait <= 0) {
        overlayWait = 10
        drawOverlay(t, focus)
      }
    },
    showQueues(on: boolean) {
      queues.visible = on
    },
    showUnseen(on: boolean) {
      everything = on
    },
    stats: () => `${lookingAt()} · ${sim?.count ?? 0} vehicles (pool ${pool})`,
    dispose() {
      sim = null
      for (const child of roads.children) (child as T.Mesh).geometry.dispose()
      roads.clear()
      clearNames()
      lamps?.dispose()
      queues.dispose()
      bays.dispose()
      bayMat.dispose()
      fleet.dispose()
      road.dispose()
      for (const x of [lampGeo, lampMat, queueMat, queueGeo]) x.dispose()
      for (const m of Object.values(materials)) {
        for (const uniform of Object.values(m.uniforms)) {
          if (uniform?.value instanceof T.Texture) uniform.value.dispose()
        }
        m.dispose()
      }
      root.removeFromParent()
      root.clear()
    },
  }
}
