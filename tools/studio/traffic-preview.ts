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
import { createSimA } from '../../src/traffic/sim-a.ts'
import type { Control, Link, Sim, SimVehicle, TrafficGraph, TrafficMap, TrafficParams, VehicleInspect } from '../../src/traffic/types.ts'
import { Fleet, loadVehicleMaterials, type FleetItem } from '../../src/vehiclegen/index.ts'
import { SPECS, samplePalette } from '../../src/vehiclegen/specs.ts'
import type { StudioStage } from './adapters/types'
import { junctionName, placeOf } from './traffic-model'

const CAPACITY = 1000
const ROAD_REACH = 700
const ROAD_CHUNK = 250
/** Road chunks this near the centre get the full kerbs and footpaths. */
const ROAD_NEAR = 350
/** Inspector colours: the chosen way, its part in the junction box, and lines to the vehicles involved. */
export const INSPECT_COLOURS = { path: '#2ee6ff', box: '#ffd21f', limit: '#ff3b30', why: '#ff9f0a', yieldTo: '#d65bff', me: '#ffffff' }
const PATH_MAX = 600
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
  // Visible Traffic Overseer markers (pulsing red ring + floating badge over any junction currently under Overseer control)
  const overseerGroup = new T.Group()
  const overseerMarkers: { junction: number; ring: T.Mesh; ringMat: T.MeshBasicMaterial; badge: T.Sprite; active: boolean }[] = []
  let overseerBadgeTex: T.CanvasTexture | null = null
  // Per-vehicle live Overseer command rings: green = GO, amber = HOLD, cyan = BACK (0 instances when idle!)
  const ovRoleGeo = new T.RingGeometry(1.3, 1.75, 24).rotateX(-Math.PI / 2)
  const ovRoleMat = new T.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9, side: T.DoubleSide, toneMapped: false, fog: false })
  const ovRoleRings = new T.InstancedMesh(ovRoleGeo, ovRoleMat, 128)
  ovRoleRings.frustumCulled = false
  ovRoleRings.renderOrder = 14
  ovRoleRings.count = 0
  const OV_ROLE_COLOURS = [null, new T.Color('#22e05a'), new T.Color('#ffb400'), new T.Color('#2ee6ff')] as const
  overseerGroup.add(ovRoleRings)
  // The kerb strips kept for waiting vehicles.
  const bayMat = new T.MeshBasicMaterial({ color: 0x3d8bfd, transparent: true, opacity: 0.35, depthWrite: false })
  const bays = new T.InstancedMesh(queueGeo, bayMat, 4000)
  bays.frustumCulled = false
  bays.count = 0
  /** Whether roads the train never sees get traffic here as well. */
  let everything = false
  // Inspector: the selected vehicle's chosen way and lines to whoever holds it up.
  const inspected = new T.Group()
  inspected.renderOrder = 20
  const lineMat = (colour: string) => new T.LineBasicMaterial({ color: colour, depthTest: false, transparent: true, toneMapped: false, fog: false })
  const pathLine = new T.Line(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(PATH_MAX * 3), 3)), lineMat(INSPECT_COLOURS.path))
  const boxLine = new T.Line(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(PATH_MAX * 3), 3)), lineMat(INSPECT_COLOURS.box))
  const links3 = new T.LineSegments(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(6 * 3), 3)).setAttribute('color', new T.BufferAttribute(new Float32Array(6 * 3), 3)), new T.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, toneMapped: false, fog: false }))
  const ringGeo = new T.RingGeometry(2.6, 3.1, 40).rotateX(-Math.PI / 2)
  const ringMats = Object.fromEntries(Object.entries(INSPECT_COLOURS).map(([k, c]) => [k, new T.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, side: T.DoubleSide, toneMapped: false, fog: false })])) as Record<keyof typeof INSPECT_COLOURS, T.MeshBasicMaterial>
  const rings = (['me', 'limit', 'why', 'yieldTo'] as const).map((k) => new T.Mesh(ringGeo, ringMats[k]))
  for (const o of [pathLine, boxLine, links3, ...rings]) {
    o.frustumCulled = false
    o.renderOrder = 20
  }
  inspected.add(pathLine, boxLine, links3, ...rings)
  inspected.visible = false
  let selected = -1
  root.add(roads, fleet, queues, bays, names, overseerGroup, inspected)
  root.visible = false
  stage.adapterRoot.add(root)

  let graph: TrafficGraph | null = null
  let control: Control | null = null
  let sim: Sim | null = null
  let range = 300
  let pool = 300
  let engineLabel = 'Prototype A'
  let simMsAvg = 0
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

  function clearOverseerMarkers() {
    for (const m of overseerMarkers) {
      m.ring.geometry.dispose()
      m.ringMat.dispose()
      m.badge.material.dispose()
    }
    overseerMarkers.length = 0
    overseerGroup.clear()
    overseerGroup.add(ovRoleRings)
    ovRoleRings.count = 0
  }

  function makeOverseerBadgeTex() {
    if (overseerBadgeTex) return overseerBadgeTex
    const c = document.createElement('canvas')
    c.width = 448
    c.height = 72
    const g = c.getContext('2d')!
    g.fillStyle = 'rgba(220, 28, 28, 0.94)'
    g.roundRect(2, 2, c.width - 4, c.height - 4, 14)
    g.fill()
    g.strokeStyle = '#ffd60a'
    g.lineWidth = 4
    g.stroke()
    g.fillStyle = '#ffffff'
    g.font = '700 30px system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('OVERSEER · ALL RED', c.width / 2, c.height / 2)
    const tex = new T.CanvasTexture(c)
    tex.colorSpace = T.SRGBColorSpace
    return (overseerBadgeTex = tex)
  }

  function buildOverseerMarkers() {
    clearOverseerMarkers()
    const tex = makeOverseerBadgeTex()
    for (const j of graph!.junctions) {
      if (j.arms.length < 3 || Math.hypot(j.x - origin.x, j.z - origin.z) > ROAD_REACH) continue
      const r = Math.max(8, j.radius)
      const geo = new T.RingGeometry(r - 1.3, r + 0.7, 48).rotateX(-Math.PI / 2)
      const ringMat = new T.MeshBasicMaterial({
        color: 0xff2424,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        side: T.DoubleSide,
        toneMapped: false,
        fog: false,
      })
      const ring = new T.Mesh(geo, ringMat)
      ring.position.set(j.x - origin.x, 0.28, j.z - origin.z)
      ring.renderOrder = 12
      ring.visible = false
      const badge = new T.Sprite(
        new T.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, toneMapped: false, fog: false }),
      )
      badge.position.set(j.x - origin.x, 15, j.z - origin.z)
      badge.scale.set(0.18, 0.029, 1)
      badge.renderOrder = 15
      badge.visible = false
      overseerGroup.add(ring, badge)
      overseerMarkers.push({ junction: j.id, ring, ringMat, badge, active: false })
    }
  }

  function updateOverseerVisuals(t: number): boolean {
    if (!sim?.overseerActive) return false
    let changed = false
    let anyActive = false
    const pulse = 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(t * 7))
    for (let i = 0; i < overseerMarkers.length; i++) {
      const m = overseerMarkers[i]
      const on = sim.overseerActive(m.junction)
      if (on !== m.active) {
        m.active = on
        m.ring.visible = on
        m.badge.visible = on
        changed = true
      }
      if (on) {
        m.ringMat.opacity = pulse
        anyActive = true
      }
    }
    if (anyActive && sim.overseerRole) {
      let n = 0
      const mat = new T.Matrix4()
      sim.forEach((v) => {
        if (n >= 128) return
        const role = sim!.overseerRole!(v.id)
        if (!role) return
        const col = OV_ROLE_COLOURS[role]
        if (!col) return
        const scale = Math.max(0.85, Math.min(2.2, SPECS[v.type].dims.L * 0.34))
        mat.makeTranslation(v.x - origin.x, 0.32, v.z - origin.z).scale(new T.Vector3(scale, 1, scale))
        ovRoleRings.setMatrixAt(n, mat)
        ovRoleRings.setColorAt(n, col)
        n++
      })
      ovRoleRings.count = n
      ovRoleRings.instanceMatrix.needsUpdate = true
      if (ovRoleRings.instanceColor) ovRoleRings.instanceColor.needsUpdate = true
    } else if (ovRoleRings.count !== 0) {
      ovRoleRings.count = 0
    }
    return changed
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
    police.forEach((p, i) => {
      const sig = sim?.overseerActive?.(p.junction) ? 'stop' : control!.signal(p.junction, p.arm, t)
      lamps!.setColorAt(i, SIGNAL_COLOURS[sig])
    })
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

  function setLine(line: T.Line, pts: number[]) {
    const attr = line.geometry.getAttribute('position') as T.BufferAttribute
    const n = Math.min(PATH_MAX, pts.length / 2)
    for (let i = 0; i < n; i++) attr.setXYZ(i, pts[i * 2] - origin.x, 0.45, pts[i * 2 + 1] - origin.z)
    attr.needsUpdate = true
    line.geometry.setDrawRange(0, n)
  }

  /** Redraws the selected vehicle's way and links; null when it is gone. */
  function drawInspect(): VehicleInspect | null {
    const info = selected >= 0 ? (sim?.inspect?.(selected) ?? null) : null
    inspected.visible = !!info
    if (!info) return null
    setLine(pathLine, info.path)
    setLine(boxLine, info.box)
    const [me, ...marks] = rings
    me.position.set(info.path[0] - origin.x, 0.4, info.path[1] - origin.z)
    const pos = links3.geometry.getAttribute('position') as T.BufferAttribute
    const col = links3.geometry.getAttribute('color') as T.BufferAttribute
    const c = new T.Color()
    let n = 0
    ;(['limit', 'why', 'yieldTo'] as const).forEach((kind, i) => {
      const id = kind === 'limit' ? info.limitBy : kind === 'why' ? info.whyBy : info.yieldTo
      const o = info.others.find((x) => x.id === id)
      marks[i].visible = !!o
      if (!o) return
      marks[i].position.set(o.x - origin.x, 0.4 + i * 0.05, o.z - origin.z)
      c.set(INSPECT_COLOURS[kind])
      pos.setXYZ(n, info.path[0] - origin.x, 0.5, info.path[1] - origin.z)
      pos.setXYZ(n + 1, o.x - origin.x, 0.5, o.z - origin.z)
      col.setXYZ(n, c.r, c.g, c.b)
      col.setXYZ(n + 1, c.r, c.g, c.b)
      n += 2
    })
    pos.needsUpdate = col.needsUpdate = true
    links3.geometry.setDrawRange(0, n)
    return info
  }

  const ray = new T.Raycaster(),
    ndc = new T.Vector2(),
    ground = new T.Plane(new T.Vector3(0, 1, 0), 0),
    hit = new T.Vector3(),
    local = new T.Ray(),
    rot = new T.Matrix4(),
    box = new T.Box3()

  return {
    origin,
    root,
    /** The vehicle under a click (canvas-relative pixels), or -1. */
    pick(px: number, py: number, width: number, height: number) {
      if (!sim) return -1
      ndc.set((px / width) * 2 - 1, -(py / height) * 2 + 1)
      ray.setFromCamera(ndc, stage.camera)
      // The nearest vehicle body the ray passes through, so a tall bus is picked by its roof.
      let best = -1,
        d = Infinity
      sim.forEach((v) => {
        const { L, W, H } = SPECS[v.type].dims
        local.copy(ray.ray)
        local.origin.x -= v.x - origin.x
        local.origin.z -= v.z - origin.z
        rot.makeRotationY(-v.heading)
        local.origin.applyMatrix4(rot)
        local.direction.applyMatrix4(rot)
        box.min.set(-W / 2, 0, -L / 2)
        box.max.set(W / 2, H, L / 2)
        if (local.intersectBox(box, hit)) {
          const e = hit.distanceTo(local.origin)
          if (e < d) {
            d = e
            best = v.id
          }
        }
      })
      if (best >= 0 || !ray.ray.intersectPlane(ground, hit)) return best
      // Otherwise the nearest one to where the click meets the road.
      const x = hit.x + origin.x,
        z = hit.z + origin.z
      let near = 4
      sim.forEach((v) => {
        const e = Math.hypot(v.x - x, v.z - z)
        if (e < near) {
          near = e
          best = v.id
        }
      })
      return best
    },
    select(id: number) {
      selected = id
      drawInspect()
    },
    get selected() {
      return selected
    },
    /** Redraws the selection and returns its state, or null when nothing is selected or it is gone. */
    inspect: drawInspect,
    get count() {
      return sim?.count ?? 0
    },
    /** Starts the traffic afresh around a new origin. */
    build(
      nextGraph: TrafficGraph,
      map: TrafficMap,
      params: TrafficParams,
      x: number,
      z: number,
      engine: 'proto-a' | 'current' = 'proto-a',
    ) {
      origin.x = x
      origin.z = z
      graph = nextGraph
      const routes = resolveRoutes(graph, map, params, params.seed)
      control = createControl(graph, routes, params)
      sim = engine === 'proto-a' ? createSimA(graph, routes, control, params, params.seed) : createSim(graph, routes, control, params, params.seed)
      engineLabel = engine === 'proto-a' ? 'Prototype A' : 'Current'
      simMsAvg = 0
      sim.recordHistory?.(true)
      range = params.range
      pool = params.pool
      colours.clear()
      selected = -1
      inspected.visible = false
      buildRoads()
      buildLamps()
      buildNames()
      buildOverseerMarkers()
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
      const steps = Math.min(12, Math.ceil(dt / 0.05)) || 1
      const t0 = performance.now()
      for (let i = 1; i <= steps; i++) sim.step(dt / steps, t - dt + (dt * i) / steps, focus)
      const ms = (performance.now() - t0) / steps
      simMsAvg = simMsAvg ? simMsAvg * 0.92 + ms * 0.08 : ms
      sun.copy(stage.getDayState().light).normalize()
      const hour = (t / 3600) % 24
      drawVehicles(hour < 6 || hour > 18)
      const ovChanged = updateOverseerVisuals(t)
      if (ovChanged || --overlayWait <= 0) {
        overlayWait = 10
        drawOverlay(t, focus)
      }
    },
    showQueues(on: boolean) {
      queues.visible = on
      names.visible = on
      bays.visible = on
    },
    showUnseen(on: boolean) {
      everything = on
    },
    overseerSummary(): string {
      const st = (sim as { overseerStats?: () => { activeJunctions: number[]; activations: number; cleared: number } } | null)?.overseerStats?.()
      if (!st) return 'N/A (Current)'
      if (st.activeJunctions.length) {
        const list = st.activeJunctions.map((id) => `J${id}`).join(', ')
        return `ACTIVE: ${list} · ALL RED (${st.cleared} cleared)`
      }
      return st.cleared > 0 ? `Idle (${st.cleared} cleared)` : 'Idle'
    },
    stats() {
      const st = (sim as { overseerStats?: () => { activeJunctions: number[]; activations: number; cleared: number } } | null)?.overseerStats?.()
      const ov = st?.activeJunctions.length
        ? ` · OVERSEER ACTIVE (${st.activeJunctions.map((id) => `J${id}`).join(', ')})`
        : st && st.cleared > 0
          ? ` · Overseer: ${st.cleared} cleared`
          : ''
      return `${lookingAt()} · ${engineLabel} · ${simMsAvg.toFixed(2)} ms/step · ${sim?.count ?? 0} vehicles (pool ${pool})${ov}`
    },
    dispose() {
      sim = null
      for (const child of roads.children) (child as T.Mesh).geometry.dispose()
      roads.clear()
      clearNames()
      clearOverseerMarkers()
      ovRoleRings.dispose()
      ovRoleGeo.dispose()
      ovRoleMat.dispose()
      overseerBadgeTex?.dispose()
      overseerBadgeTex = null
      lamps?.dispose()
      queues.dispose()
      bays.dispose()
      bayMat.dispose()
      fleet.dispose()
      road.dispose()
      for (const x of [lampGeo, lampMat, queueMat, queueGeo, ringGeo, pathLine.geometry, boxLine.geometry, links3.geometry]) x.dispose()
      for (const m of [pathLine.material, boxLine.material, links3.material, ...Object.values(ringMats)]) (m as T.Material).dispose()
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
