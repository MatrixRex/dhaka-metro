// What the traffic is doing, drawn over World 3D: queues, waiting bays, junction names, the
// overseer's rings and the inspected vehicle. Everything sits under world.overlays in surveyed
// metres, so origin rebasing needs nothing here.
import '@fontsource/noto-sans-bengali/bengali-700.css'
import * as T from 'three'
import { GROUND } from '../../../src/placement'
import { line6 } from '../../../src/route'
import type { SimVehicle, VehicleInspect } from '../../../src/traffic/types.ts'
import { SPECS } from '../../../src/vehiclegen/specs.ts'
import type { StudioStage } from '../adapters/types'
import { junctionName } from '../traffic-model'
import type { World3d } from './world'

/** Names, rings and bays are drawn this far round the sim's focus, and again once it has moved REBUILD. */
const ROAD_REACH = 700
const REBUILD = 150
/** Junction names are fully shown within NAME_NEAR of the camera and fade out by NAME_FAR. */
const NAME_NEAR = 150
const NAME_FAR = 300
/** Inspector colours: the chosen way, its part in the junction box, and lines to the vehicles involved. */
export const INSPECT_COLOURS = { path: '#2ee6ff', box: '#ffd21f', limit: '#ff3b30', why: '#ff9f0a', yieldTo: '#d65bff', me: '#ffffff' }
const PATH_MAX = 600
/** The street, where the vehicles drive (src/traffic/index.ts). */
const SURFACE = GROUND + 0.01
const UP = new T.Vector3(0, 1, 0)

export function createTrafficOverlay(stage: StudioStage, world: World3d) {
  const debug = world.traffic!
  const root = new T.Group()
  root.name = 'traffic-overlay'

  const queueMat = new T.MeshBasicMaterial({ color: 0xff3df2, transparent: true, opacity: 0.6, depthWrite: false })
  const queueGeo = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const queues = new T.InstancedMesh(queueGeo, queueMat, 6000)
  queues.frustumCulled = false
  queues.count = 0
  // The kerb strips kept for waiting vehicles.
  const bayMat = new T.MeshBasicMaterial({ color: 0x3d8bfd, transparent: true, opacity: 0.35, depthWrite: false })
  const bays = new T.InstancedMesh(queueGeo, bayMat, 4000)
  bays.frustumCulled = false
  bays.count = 0
  const names = new T.Group()
  // A pulsing red ring and a floating badge over any junction the Traffic Overseer controls.
  const overseerGroup = new T.Group()
  const overseerMarkers: { junction: number; ring: T.Mesh; ringMat: T.MeshBasicMaterial; badge: T.Sprite; active: boolean }[] = []
  let overseerBadgeTex: T.CanvasTexture | null = null
  // Per-vehicle Overseer command rings: green = GO, amber = HOLD, cyan = BACK (no instances when idle).
  const ovRoleGeo = new T.RingGeometry(1.3, 1.75, 24).rotateX(-Math.PI / 2)
  const ovRoleMat = new T.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9, side: T.DoubleSide, toneMapped: false, fog: false })
  const ovRoleRings = new T.InstancedMesh(ovRoleGeo, ovRoleMat, 128)
  ovRoleRings.frustumCulled = false
  ovRoleRings.renderOrder = 14
  ovRoleRings.count = 0
  const OV_ROLE_COLOURS = [null, new T.Color('#22e05a'), new T.Color('#ffb400'), new T.Color('#2ee6ff')] as const
  overseerGroup.add(ovRoleRings)

  // Inspector: the selected vehicle's chosen way and lines to whoever holds it up.
  const inspected = new T.Group()
  const lineMat = (colour: string) => new T.LineBasicMaterial({ color: colour, depthTest: false, transparent: true, toneMapped: false, fog: false })
  const attribute = (points: number) => new T.BufferAttribute(new Float32Array(points * 3), 3)
  const pathLine = new T.Line(new T.BufferGeometry().setAttribute('position', attribute(PATH_MAX)), lineMat(INSPECT_COLOURS.path))
  const boxLine = new T.Line(new T.BufferGeometry().setAttribute('position', attribute(PATH_MAX)), lineMat(INSPECT_COLOURS.box))
  const links3 = new T.LineSegments(
    new T.BufferGeometry().setAttribute('position', attribute(6)).setAttribute('color', attribute(6)),
    new T.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, toneMapped: false, fog: false }),
  )
  const ringGeo = new T.RingGeometry(2.6, 3.1, 40).rotateX(-Math.PI / 2)
  const ringMats = Object.fromEntries(
    Object.entries(INSPECT_COLOURS).map(([k, c]) => [
      k,
      new T.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, side: T.DoubleSide, toneMapped: false, fog: false }),
    ]),
  ) as Record<keyof typeof INSPECT_COLOURS, T.MeshBasicMaterial>
  const rings = (['me', 'limit', 'why', 'yieldTo'] as const).map((k) => new T.Mesh(ringGeo, ringMats[k]))
  for (const o of [pathLine, boxLine, links3, ...rings]) {
    o.frustumCulled = false
    o.renderOrder = 20
  }
  inspected.add(pathLine, boxLine, links3, ...rings)
  inspected.visible = false

  root.add(queues, bays, names, overseerGroup, inspected)
  world.overlays.add(root)

  let selected = -1
  let labels = true
  let namesOn = true
  const eye = new T.Vector3()
  let simSeen = debug.sim
  let built: { x: number; z: number } | null = null
  let queueWait = 0

  const focus = () => debug.drive.focusAt?.() ?? line6.frame(world.position.chainage)
  const near = (x: number, z: number) => Math.hypot(x - built!.x, z - built!.z) <= ROAD_REACH

  function clearNames() {
    for (const s of names.children) {
      const { material } = s as T.Sprite
      material.map!.dispose()
      material.dispose()
    }
    names.clear()
  }

  /** Names near the camera stay, farther ones fade out, so far crossings don't pile up into a band. */
  function fadeNames() {
    names.worldToLocal(stage.camera.getWorldPosition(eye))
    for (const s of names.children) {
      const d = s.position.distanceTo(eye)
      const a = Math.min(1, Math.max(0, (NAME_FAR - d) / (NAME_FAR - NAME_NEAR)))
      s.visible = a > 0
      ;(s as T.Sprite).material.opacity = a
    }
  }

  /** A name floating over every crossing, the same size at any distance. */
  function buildNames() {
    clearNames()
    for (const j of debug.graph.junctions) {
      if (j.arms.length < 3 || !near(j.x, j.z)) continue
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
      s.position.set(j.x, GROUND + 9, j.z)
      s.scale.set(0.15, 0.025, 1)
      s.renderOrder = 10
      names.add(s)
    }
  }

  function clearOverseerMarkers() {
    for (const m of overseerMarkers) {
      m.ring.geometry.dispose()
      m.ringMat.dispose()
      m.badge.material.dispose()
      overseerGroup.remove(m.ring, m.badge)
    }
    overseerMarkers.length = 0
    ovRoleRings.count = 0
  }

  function badgeTexture() {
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
    const tex = badgeTexture()
    for (const j of debug.graph.junctions) {
      if (j.arms.length < 3 || !near(j.x, j.z)) continue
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
      ring.position.set(j.x, GROUND + 0.28, j.z)
      ring.renderOrder = 12
      ring.visible = false
      const badge = new T.Sprite(
        new T.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, toneMapped: false, fog: false }),
      )
      badge.position.set(j.x, GROUND + 15, j.z)
      badge.scale.set(0.18, 0.029, 1)
      badge.renderOrder = 15
      badge.visible = false
      overseerGroup.add(ring, badge)
      overseerMarkers.push({ junction: j.id, ring, ringMat, badge, active: false })
    }
  }

  const matrix = new T.Matrix4(),
    quat = new T.Quaternion(),
    pos = new T.Vector3(),
    size = new T.Vector3()

  function updateOverseer(t: number): boolean {
    const sim = debug.sim
    if (!sim.overseerActive) return false
    let changed = false,
      any = false
    const pulse = 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(t * 7))
    for (const m of overseerMarkers) {
      const on = sim.overseerActive(m.junction)
      if (on !== m.active) {
        m.active = on
        m.ring.visible = on
        m.badge.visible = on
        changed = true
      }
      if (on) {
        m.ringMat.opacity = pulse
        any = true
      }
    }
    // overseerRole looks through the whole pool, so it is only asked while an overseer is at work.
    if (any && sim.overseerRole) {
      let n = 0
      sim.forEach((v: SimVehicle) => {
        if (n >= 128) return
        const role = sim.overseerRole!(v.id)
        const colour = role ? OV_ROLE_COLOURS[role] : null
        if (!colour) return
        const scale = Math.max(0.85, Math.min(2.2, SPECS[v.type].dims.L * 0.34))
        matrix.makeTranslation(v.x, GROUND + 0.32, v.z).scale(size.set(scale, 1, scale))
        ovRoleRings.setMatrixAt(n, matrix)
        ovRoleRings.setColorAt(n, colour)
        n++
      })
      ovRoleRings.count = n
      ovRoleRings.instanceMatrix.needsUpdate = true
      if (ovRoleRings.instanceColor) ovRoleRings.instanceColor.needsUpdate = true
    } else ovRoleRings.count = 0
    return changed
  }

  function drawQueues(t: number, at: { x: number; z: number }) {
    let n = 0
    const range = debug.params.range
    for (const link of debug.graph.links) {
      const count = link.x.length
      const mid = count >> 1
      if (Math.hypot(link.x[mid] - at.x, link.z[mid] - at.z) > range + link.length / 2) continue
      const length = debug.control.queue(link.id, t)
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
        pos.set((ax + bx) / 2 + (dz / d) * off, GROUND + 0.12, (az + bz) / 2 - (dx / d) * off)
        quat.setFromAxisAngle(UP, Math.atan2(dx, dz))
        queues.setMatrixAt(n++, matrix.compose(pos, quat, size.set(1, 1, d)))
      }
    }
    queues.count = n
    queues.instanceMatrix.needsUpdate = true
  }

  function drawBays() {
    let n = 0
    for (const bay of debug.sim.bays()) {
      const link = debug.graph.links[bay.link]
      if (!near(link.x[0], link.z[0])) continue
      for (let i = 1; i < link.x.length && n < 4000; i++) {
        const from = Math.max(bay.from, link.cum[i - 1]),
          to = Math.min(bay.to, link.cum[i])
        if (to <= from) continue
        const span = link.cum[i] - link.cum[i - 1]
        const dx = (link.x[i] - link.x[i - 1]) / span,
          dz = (link.z[i] - link.z[i - 1]) / span
        const along = (from + to) / 2 - link.cum[i - 1]
        const off = link.outer[i] - bay.width / 2
        pos.set(link.x[i - 1] + dx * along + dz * off, GROUND + 0.1, link.z[i - 1] + dz * along - dx * off)
        quat.setFromAxisAngle(UP, Math.atan2(dx, dz))
        bays.setMatrixAt(n++, matrix.compose(pos, quat, size.set(bay.width, 1, to - from)))
      }
    }
    bays.count = n
    bays.instanceMatrix.needsUpdate = true
  }

  function setLine(line: T.Line, points: number[]) {
    const attr = line.geometry.getAttribute('position') as T.BufferAttribute
    const n = Math.min(PATH_MAX, points.length / 2)
    for (let i = 0; i < n; i++) attr.setXYZ(i, points[i * 2], GROUND + 0.45, points[i * 2 + 1])
    attr.needsUpdate = true
    line.geometry.setDrawRange(0, n)
  }

  const colour = new T.Color()
  /** Redraws the selected vehicle's way and links; null when nothing is selected or it is gone. */
  function inspect(): VehicleInspect | null {
    const info = selected >= 0 ? (debug.sim.inspect?.(selected) ?? null) : null
    inspected.visible = !!info
    if (!info) return null
    setLine(pathLine, info.path)
    setLine(boxLine, info.box)
    const [me, ...marks] = rings
    me.position.set(info.path[0], GROUND + 0.4, info.path[1])
    const at = links3.geometry.getAttribute('position') as T.BufferAttribute
    const col = links3.geometry.getAttribute('color') as T.BufferAttribute
    let n = 0
    ;(['limit', 'why', 'yieldTo'] as const).forEach((kind, i) => {
      const id = kind === 'limit' ? info.limitBy : kind === 'why' ? info.whyBy : info.yieldTo
      const other = info.others.find((o) => o.id === id)
      marks[i].visible = !!other
      if (!other) return
      marks[i].position.set(other.x, GROUND + 0.4 + i * 0.05, other.z)
      colour.set(INSPECT_COLOURS[kind])
      at.setXYZ(n, info.path[0], GROUND + 0.5, info.path[1])
      at.setXYZ(n + 1, other.x, GROUND + 0.5, other.z)
      col.setXYZ(n, colour.r, colour.g, colour.b)
      col.setXYZ(n + 1, colour.r, colour.g, colour.b)
      n += 2
    })
    at.needsUpdate = col.needsUpdate = true
    links3.geometry.setDrawRange(0, n)
    return info
  }

  const ray = new T.Raycaster(),
    ndc = new T.Vector2(),
    // The street, not y = 0, which is the rails.
    ground = new T.Plane(UP, -GROUND),
    hit = new T.Vector3(),
    local = new T.Ray(),
    rot = new T.Matrix4(),
    box = new T.Box3()

  /** The vehicle under a click (canvas-relative pixels), or -1. */
  function pick(px: number, py: number, width: number, height: number) {
    ndc.set((px / width) * 2 - 1, -(py / height) * 2 + 1)
    ray.setFromCamera(ndc, stage.camera)
    const origin = world.origin
    // The nearest vehicle body the ray passes through, so a tall bus is picked by its roof.
    let best = -1,
      d = Infinity
    debug.sim.forEach((v) => {
      const { L, W, H } = SPECS[v.type].dims
      local.copy(ray.ray)
      local.origin.add(origin)
      local.origin.x -= v.x
      local.origin.y -= SURFACE
      local.origin.z -= v.z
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
    world.toSurveyed(hit)
    return nearest(hit.x, hit.z, 4)
  }

  /** The vehicle nearest a surveyed point within `reach` metres, or -1. */
  function nearest(x: number, z: number, reach: number) {
    let best = -1,
      d = reach
    debug.sim.forEach((v) => {
      const e = Math.hypot(v.x - x, v.z - z)
      if (e < d) {
        d = e
        best = v.id
      }
    })
    return best
  }

  return {
    pick,
    nearest,
    inspect,
    select(id: number) {
      selected = id
      inspect()
    },
    get selected() {
      return selected
    },
    showLabels(on: boolean) {
      labels = on
      queues.visible = bays.visible = overseerGroup.visible = on
      names.visible = on && namesOn
      built = null
    },
    /** Junction names on their own, under the overlay switch. */
    showNames(on: boolean) {
      namesOn = on
      names.visible = labels && namesOn
    },
    /** Every frame, after the world has moved. */
    update() {
      // A rebuild or a quality change makes a new sim: what was selected is gone.
      if (debug.sim !== simSeen) {
        simSeen = debug.sim
        selected = -1
        inspected.visible = false
        built = null
      }
      if (!labels) return
      const at = focus()
      if (!built || Math.hypot(at.x - built.x, at.z - built.z) > REBUILD) {
        built = { x: at.x, z: at.z }
        buildNames()
        buildOverseerMarkers()
        drawBays()
        queueWait = 0
      }
      const changed = updateOverseer(debug.t)
      if (changed || --queueWait <= 0) {
        queueWait = 10
        drawQueues(debug.t, at)
      }
      if (names.visible) fadeNames()
    },
    dispose() {
      root.removeFromParent()
      clearNames()
      clearOverseerMarkers()
      overseerBadgeTex?.dispose()
      overseerBadgeTex = null
      for (const mesh of [queues, bays, ovRoleRings]) mesh.dispose()
      for (const x of [queueGeo, queueMat, bayMat, ovRoleGeo, ovRoleMat, ringGeo, pathLine.geometry, boxLine.geometry, links3.geometry]) x.dispose()
      for (const m of [pathLine.material, boxLine.material, links3.material, ...Object.values(ringMats)]) (m as T.Material).dispose()
    },
  }
}
