// The demo in 3D: the viaduct kit along the curve, the station kit bent onto it, stand-ins for
// what the kits do not have, the drag ghost and the handles.
import * as T from 'three'
import { frameAt, nearest } from '../../../src/metro/spline.ts'
import { bendAlong, bendMovingAlong, knotted, type BendLine } from '../../../src/stationbend.ts'
import { buildStation, createSignAtlas, createStationMaterials, dimsFor, stationSpec, type StationSpec } from '../../../src/stationgen/index'
import { buildLine, createViaductMaterials, DIM, loadViaductTextures, type BuiltLine, type Path } from '../../../src/viaductgen/index'
import { night } from '../../../src/nightlight'
import { createSaloon } from '../../../src/saloon'
import { createTrain } from '../../../src/train'
import type { StudioStage } from '../adapters/types'
import { at, derive, halfOf, handles, pillarAt, pillarOf, ROAD, spanAt, trackAt, trackNear, type Handle, type Hit, type Selection } from './edit.ts'
import { hasTracks, namesOf, type DemoModel, type Entrance } from './model.ts'

const Y = DIM.ground
const FLAT = { road: 0x3b3e44, footpath: 0x8d8a82, median: 0x6f8a57, kerb: 0xb9b6ad, double: 0x4f9bd9, escalator: 0xd98b3a, lift: 0x9a6fd0 }

export type SceneEnv = {
  model(): DemoModel
  selection(): Selection
  /** A handle was pressed: returns what the drag does with the pointer on the ground. */
  begin(hit: Hit, x: number, z: number): { move(x: number, z: number): void; end(): void }
  /** The viaduct was clicked without turning the camera. */
  pick(selection: Selection): void
}

export async function createMetroScene(stage: StudioStage, origin: { x: number; z: number }, env: SceneEnv) {
  const viaduct = createViaductMaterials(await loadViaductTextures((layer, map) => `/materials/viaduct/${layer}-${map}.webp`))
  const station = createStationMaterials()
  const names = { ...namesOf(env.model()), north: { en: 'Uttara North', bn: 'উত্তরা উত্তর' }, south: { en: 'Motijheel', bn: 'মতিঝিল' } }
  const atlas = createSignAtlas(names)
  station.setAtlas(atlas.texture)
  const o = new T.Vector3(origin.x, 0, origin.z)

  const flat = new Map<number, T.MeshStandardMaterial>()
  const paint = (colour: number) => {
    let m = flat.get(colour)
    if (!m) flat.set(colour, (m = new T.MeshStandardMaterial({ color: colour, roughness: 0.9 })))
    return m
  }

  const root = new T.Group()
  root.name = 'metro-demo'
  const lineHolder = new T.Group(),
    stationHolder = new T.Group(),
    standins = new T.Group(),
    road = new T.Group(),
    ghost = new T.Group(),
    knobs = new T.Group()
  root.add(lineHolder, stationHolder, standins, road, ghost, knobs)
  stage.adapterRoot.add(root)

  let line: BuiltLine | null = null
  let built: ReturnType<typeof buildStation> | null = null
  let bend: BendLine | null = null
  /** Arc length of the station centre and half its length, as built. */
  let seated = { centre: 0, half: 0, length: 0 }
  let stationStats = { triangles: 0, meshes: 0 }
  let ms = 0

  const empty = (g: T.Object3D) => {
    g.traverse((x) => {
      const m = x as T.Mesh
      if (m.isMesh || (x as T.Line).isLine) m.geometry.dispose()
      const s = x as T.Sprite
      if (s.isSprite) {
        s.material.map?.dispose()
        s.material.dispose()
      }
    })
    g.clear()
  }

  /** A strip of ground along the line, u0..u1 across, its top at height `top` above the ground. */
  function strip(c: ReturnType<typeof derive>['curve'], s0: number, s1: number, u0: number, u1: number, top: number, colour: number, into: T.Group) {
    const pos: number[] = [],
      index: number[] = []
    const n = Math.max(1, Math.ceil((s1 - s0) / 4))
    // across: foot of the left kerb, its top, the right top, the right foot
    const section: [number, number][] = [
      [u0, Y - 0.05],
      [u0, Y + top],
      [u1, Y + top],
      [u1, Y - 0.05],
    ]
    for (let face = 0; face < 3; face++) {
      const base = pos.length / 3
      for (let i = 0; i <= n; i++)
        for (const [u, y] of [section[face], section[face + 1]]) {
          const p = at(c, s0 + ((s1 - s0) * i) / n, u)
          pos.push(p.x - o.x, y, p.z - o.z)
        }
      for (let i = 0; i < n; i++) {
        const a = base + i * 2
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    g.setIndex(index)
    g.computeVertexNormals()
    const mesh = new T.Mesh(g, paint(colour))
    mesh.receiveShadow = true
    mesh.userData.standin = true
    into.add(mesh)
  }

  function buildRoad(d: ReturnType<typeof derive>, wide: number) {
    empty(road)
    const c = d.curve,
      w = ROAD.width / 2,
      m = ROAD.median / 2
    strip(c, 0, c.length, -w, -m, 0.02, FLAT.road, road)
    strip(c, 0, c.length, m, w, 0.02, FLAT.road, road)
    strip(c, 0, c.length, -m, m, 0.2, FLAT.median, road)
    for (const s of [-1, 1]) strip(c, 0, c.length, s < 0 ? -30 : w, s < 0 ? -w : 30, 0.06, FLAT.footpath, road)
    // islands the outer station columns stand on
    const half = seated.half + 2
    for (const s of [-1, 1]) strip(c, d.centre - half, d.centre + half, s * (wide - 0.2) - 1.1, s * (wide - 0.2) + 1.1, 0.18, FLAT.kerb, road)
  }

  function label(text: string) {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 64
    const c = canvas.getContext('2d')!
    c.fillStyle = 'rgba(15,17,22,0.85)'
    c.fillRect(0, 0, 256, 64)
    c.fillStyle = '#fff'
    c.font = '600 28px system-ui, sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(text, 128, 33)
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    const sprite = new T.Sprite(new T.SpriteMaterial({ map }))
    sprite.scale.set(6, 1.5, 1)
    return sprite
  }

  /** Blocks for the entrance types the station kit lacks, in station space (z = -along). */
  function standIn(e: Entrance, d: ReturnType<typeof derive>, yConcourse: number, half: number) {
    const x = e.side * e.out,
      z = -e.along,
      H = yConcourse - Y
    const colour = e.type === 'double-stair' ? FLAT.double : e.type === 'escalator' ? FLAT.escalator : FLAT.lift
    const parts: { g: T.BufferGeometry; colour: number }[] = []
    const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c = colour) =>
      parts.push({ g: new T.BoxGeometry(x1 - x0, y1 - y0, z1 - z0, 1, 1, Math.max(1, Math.round((z1 - z0) / 2))).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), colour: c })
    /** A solid flight from the landing down to the street, running towards z0 + r * run. */
    const flight = (r: number, run: number) => {
      const shape = new T.Shape([new T.Vector2(0, 0), new T.Vector2(run, 0), new T.Vector2(0, H)])
      const g = new T.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false, steps: 1 })
      // shape x runs along z (towards r), extruded across
      g.rotateY(r > 0 ? -Math.PI / 2 : Math.PI / 2).translate(x + (r > 0 ? 1.5 : -1.5), Y, z + r * 1.7)
      g.setIndex([...Array(g.attributes.position.count).keys()])
      parts.push({ g, colour })
    }
    // the footbridge to the facade
    const xa = e.side * (half - 0.1)
    box(Math.min(xa, x), Math.max(xa, x), yConcourse - 0.7, yConcourse, z - 1.5, z + 1.5, FLAT.kerb)
    if (e.type === 'lift') {
      box(x - 1.6, x + 1.6, Y, yConcourse + 3.6, z - 1.6, z + 1.6)
    } else {
      box(x - 1.8, x + 1.8, yConcourse - 0.7, yConcourse, z - 1.8, z + 1.8)
      for (const sx of [-1.4, 1.4]) box(x + sx - 0.2, x + sx + 0.2, Y, yConcourse - 0.6, z - 0.2, z + 0.2, FLAT.kerb)
      // kit space: z = -along, and `dir` is the other way round there
      if (e.type === 'double-stair') for (const r of [-1, 1]) flight(r, 15)
      else flight(e.dir, 14)
    }
    for (const { g, colour } of parts) {
      const bent = bendAlong(g, bend!, (qz) => d.centre - qz, (qx) => qx, o)
      const mesh = new T.Mesh(bent, paint(colour))
      mesh.castShadow = mesh.receiveShadow = true
      mesh.userData.standin = true
      standins.add(mesh)
    }
    const text = label(`${e.id}: ${e.type}`)
    const p = at(d.curve, d.centre + e.along, x)
    text.position.set(p.x - o.x, yConcourse + 5.5, p.z - o.z)
    text.userData.standin = true
    standins.add(text)
  }

  function rebuild(model: DemoModel) {
    const began = performance.now()
    const d = derive(model)
    const c = d.curve
    empty(lineHolder)
    line?.dispose()
    empty(stationHolder)
    built = null
    empty(standins)

    const path: Path = {
      frame(s, out = { x: 0, y: 0, z: 0, dx: 0, dz: -1 }) {
        const f = frameAt(c, s)
        out.x = f.x - o.x
        out.y = 0
        out.z = f.z - o.z
        out.dx = f.dx
        out.dz = f.dz
        return out
      },
    }
    line = buildLine(d.specs, path, viaduct, { road: ROAD, lod: false, tracks: hasTracks(model) ? d.layout : undefined })
    lineHolder.add(line.group)

    const length = model.station.length
    const kind = model.station.kind
    const dims = { ...dimsFor(kind), length, bay: length / 24 }
    const spec: StationSpec = stationSpec(kind, names, dims)
    spec.columns = [0]
    spec.entrances = model.station.entrances
      .filter((e) => e.type === 'stair' || e.type === 'stair-lift')
      .map((e) => ({ side: e.side, z: -e.along, dir: -e.dir as 1 | -1, lifts: e.lifts, letter: 'ABCD'[(e.id.charCodeAt(0) - 65) % 4], x: e.out }))
    built = buildStation(spec, station, atlas, { approach: false, ground: false })

    bend = knotted((s) => frameAt(c, s), 5)
    seated = { centre: d.centre, half: length / 2, length }
    const sOf = (z: number) => d.centre - z,
      uOf = (x: number) => x
    let triangles = 0,
      meshes = 0
    const found: T.Mesh[] = []
    built.group.traverse((x) => {
      if ((x as T.Mesh).isMesh) found.push(x as T.Mesh)
    })
    for (const mesh of found) {
      if (mesh.geometry.attributes.aMoveB) {
        bendMovingAlong(mesh.geometry, bend, sOf, uOf, o)
        mesh.frustumCulled = false
      } else mesh.geometry = bendAlong(mesh.geometry, bend, sOf, uOf, o)
      triangles += mesh.geometry.index!.count / 3
      meshes++
      stationHolder.add(mesh)
    }
    stationStats = { triangles, meshes }

    for (const e of model.station.entrances) if (e.type !== 'stair' && e.type !== 'stair-lift') standIn(e, d, dims.yConcourse, dims.half)
    buildRoad(d, halfOf(model))
    measureTrack(model)
    stage.invalidateShadows()
    ms = performance.now() - began
  }

  // ---- a train on the left-hand track (track 0), its cars spaced along that track

  const steel = new T.MeshStandardMaterial()
  const glazing = new T.MeshStandardMaterial({ color: 0x223036, roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.55 })
  const train = createTrain(steel, glazing, createSaloon())
  root.add(train.group)
  /** The track as world points, and the metres along it to each. */
  let track: { x: number; z: number; at: number }[] = []
  let builds = 0
  function measureTrack(model: DemoModel) {
    const c = derive(model).curve
    const n = Math.ceil(c.length / 0.5)
    track = []
    for (let i = 0; i <= n; i++) {
      const s = (c.length * i) / n,
        p = at(c, s, -trackAt(model, s)),
        last = track.at(-1)
      track.push({ x: p.x, z: p.z, at: last ? last.at + Math.hypot(p.x - last.x, p.z - last.z) : 0 })
    }
    builds++
  }
  /** The point `d` metres along the track, carried straight on past its ends. */
  function onTrack(d: number) {
    let lo = 0,
      hi = track.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (track[mid].at <= d) lo = mid
      else hi = mid
    }
    const a = track[lo],
      b = track[hi],
      f = (d - a.at) / (b.at - a.at || 1)
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }
  }
  /** `front` is metres along the track; the key changes with a rebuild, so that the cars are set again. */
  const placeTrain = (front: number) => train.place(onTrack, front + (builds % 2) * 1e-6, o)

  // ---- ghost of the drag

  const ghostSolid = new T.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.4, depthWrite: false, side: T.DoubleSide })
  const ghostLine = new T.LineBasicMaterial({ color: 0x00e5ff, depthTest: false })

  const edgeLine = new T.LineBasicMaterial({ color: 0xffe6a3, depthTest: false })

  /** Every track and deck edge as lines over the built viaduct. */
  function ghostTracks(model: DemoModel) {
    const d = derive(model),
      c = d.curve
    const line = (s0: number, s1: number, u: (s: number) => number, material: T.LineBasicMaterial) => {
      const n = Math.max(1, Math.ceil((s1 - s0) / 3))
      const pts = Array.from({ length: n + 1 }, (_, i) => {
        const s = s0 + ((s1 - s0) * i) / n,
          p = at(c, s, u(s))
        return new T.Vector3(p.x - o.x, 0.3, p.z - o.z)
      })
      const l = new T.Line(new T.BufferGeometry().setFromPoints(pts), material)
      l.renderOrder = 18
      ghost.add(l)
    }
    for (const t of d.layout.tracks) line(t.s0, t.s1, t.u, ghostLine)
    for (const p of d.pieces)
      for (const g of p.girders)
        for (const side of [-1, 1])
          line(g.a, g.b, (s) => g.params(s).c + side * g.params(s).e, edgeLine)
  }

  function setGhost(model: DemoModel | null, tracksOnly = false) {
    empty(ghost)
    if (!model) return
    if (tracksOnly) return ghostTracks(model)
    const d = derive(model),
      c = d.curve
    const pos: number[] = [],
      index: number[] = []
    for (const piece of d.pieces)
      for (const g of piece.girders) {
        const k = Math.max(1, Math.ceil((g.b - g.a) / 4)),
          base = pos.length / 3
        for (let i = 0; i <= k; i++) {
          const s = g.a + ((g.b - g.a) * i) / k,
            box = g.params(s)
          for (const side of [-1, 1]) {
            const p = at(c, s, box.c + side * box.e)
            pos.push(p.x - o.x, -0.3, p.z - o.z)
          }
        }
        for (let i = 0; i < k; i++) {
          const q = base + i * 2
          index.push(q, q + 1, q + 2, q + 1, q + 3, q + 2)
        }
      }
    const deck = new T.BufferGeometry()
    deck.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    deck.setIndex(index)
    ghost.add(new T.Mesh(deck, ghostSolid))
    for (const { sup, plan } of d.supports)
      for (const [u0, u1] of plan.footprints) {
        const p = at(c, sup.s, (u0 + u1) / 2)
        const m = new T.Mesh(new T.BoxGeometry(u1 - u0, -2 - Y, 2), ghostSolid)
        m.position.set(p.x - o.x, (Y - 2) / 2, p.z - o.z)
        m.rotation.y = Math.atan2(-p.dx, -p.dz)
        ghost.add(m)
      }
    // the crossbeams of the portal frames
    for (const { sup, plan } of d.supports) {
      if (plan.type !== 'portal' && !(plan.type === 'pier' && plan.l)) continue
      const u0 = plan.top[0],
        u1 = plan.top[1],
        p = at(c, sup.s, (u0 + u1) / 2)
      const beam = new T.Mesh(new T.BoxGeometry(u1 - u0, plan.type === 'portal' ? plan.depth : 1.5, 2), ghostSolid)
      beam.position.set(p.x - o.x, -3.5, p.z - o.z)
      beam.rotation.y = Math.atan2(-p.dx, -p.dz)
      ghost.add(beam)
    }
    ghostTracks(model)
    const half = model.station.length / 2
    for (const y of [1, Y + 0.3]) {
      const pts: T.Vector3[] = []
      const ring = (s0: number, s1: number, u: number) => {
        for (let i = 0; i <= 30; i++) {
          const p = at(c, s0 + ((s1 - s0) * i) / 30, u)
          pts.push(new T.Vector3(p.x - o.x, y, p.z - o.z))
        }
      }
      ring(d.centre - half, d.centre + half, -halfOf(model))
      ring(d.centre + half, d.centre - half, halfOf(model))
      ghost.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(pts), ghostLine))
    }
  }

  // ---- handles

  const ball = new T.SphereGeometry(1, 14, 10)
  const stem = new T.CylinderGeometry(0.12, 0.12, 1, 6).translate(0, -0.5, 0)
  const knobLooks = new Map<string, T.MeshBasicMaterial>()
  const look = (colour: number) => {
    let m = knobLooks.get('' + colour)
    if (!m) knobLooks.set('' + colour, (m = new T.MeshBasicMaterial({ color: colour, depthTest: false, transparent: true, fog: false })))
    return m
  }
  const colourOf = (h: Handle, sel: Selection) => {
    const k = h.hit
    if (k.kind === 'track-point' || k.kind === 'track-end' || k.kind === 'link') return (sel?.type === 'track' || sel?.type === 'link') && sel.id === k.id ? 0x00e5ff : k.kind === 'track-point' ? 0xff9a2e : k.kind === 'link' ? 0xff6bd0 : 0xffd23f
    if ((k.kind === 'point' && sel?.type === 'point' && sel.id === k.id) || (k.kind === 'entrance' && sel?.type === 'entrance' && sel.id === k.id)) return 0x00e5ff
    return k.kind === 'point' ? 0xffffff : k.kind === 'approach' ? 0xffd23f : k.kind === 'leg' || k.kind === 'column' ? 0xff9a2e : k.kind === 'entrance' ? 0xffe45c : k.kind === 'move' ? 0x00e5ff : 0x9ec5ff
  }
  let shown: Handle[] = []
  let knobsFor: DemoModel | null = null
  let knobsSel: Selection = null

  /** An outline round the selected pillar. */
  const picked = new T.Group()
  root.add(picked)
  function mark(model: DemoModel, sel: Selection) {
    empty(picked)
    if (sel?.type !== 'pillar') return
    const d = derive(model),
      p = pillarOf(d, sel.i, sel.k)
    if (!p) return
    for (const [u0, u1] of p.plan.footprints) {
      const q = at(d.curve, p.s, (u0 + u1) / 2)
      const box = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(u1 - u0 + 0.3, -2.8 - Y, 3.8)), ghostLine)
      box.position.set(q.x - o.x, (Y - 2.8) / 2, q.z - o.z)
      box.rotation.y = Math.atan2(-q.dx, -q.dz)
      picked.add(box)
    }
  }

  function drawKnobs() {
    const model = env.model(),
      sel = env.selection()
    if (model !== knobsFor || sel !== knobsSel) {
      knobsFor = model
      knobsSel = sel
      knobs.clear()
      mark(model, sel)
      shown = handles(model)
      for (const h of shown) {
        const group = new T.Group()
        group.position.set(h.x - o.x, h.y, h.z - o.z)
        const top = new T.Mesh(ball, look(colourOf(h, sel)))
        top.renderOrder = 20
        group.add(top)
        if (h.hit.kind === 'point') {
          const s = new T.Mesh(stem, look(0x8892a0))
          s.scale.y = h.y - Y
          s.renderOrder = 19
          group.add(s)
        }
        knobs.add(group)
      }
    }
    for (const g of knobs.children) g.children[0].scale.setScalar(Math.min(2.2, Math.max(0.12, stage.camera.position.distanceTo(g.position) * 0.006)))
  }

  // ---- pointer

  const canvas = stage.renderer.domElement
  const ray = new T.Raycaster()
  const plane = new T.Plane(new T.Vector3(0, 1, 0), 0)
  const ndc = new T.Vector2()
  const aim = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect()
    ndc.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2)
    stage.camera.updateMatrixWorld()
    ray.setFromCamera(ndc, stage.camera)
  }
  const onPlane = (e: PointerEvent) => {
    aim(e)
    const p = ray.ray.intersectPlane(plane, new T.Vector3())
    // near the horizon the ground point runs away
    return p && p.distanceTo(stage.camera.position) < 1500 ? { x: p.x + o.x, z: p.z + o.z } : null
  }
  function screenOf(x: number, y: number, z: number) {
    const box = canvas.getBoundingClientRect()
    const v = new T.Vector3(x - o.x, y, z - o.z)
    stage.camera.updateMatrixWorld()
    v.project(stage.camera)
    return v.z > 1 ? null : { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height }
  }

  let drag: ReturnType<SceneEnv['begin']> | null = null
  let click: { x: number; y: number } | null = null
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    let best = 12,
      hit: Hit | null = null
    for (const h of knobs.visible ? shown : []) {
      const p = screenOf(h.x, h.y, h.z)
      const d = p ? Math.hypot(p.x - e.clientX, p.y - e.clientY) : Infinity
      if (d < best) {
        best = d
        hit = h.hit
      }
    }
    // legs are dragged at the height they are taken hold of, everything else on the ground line
    plane.constant = hit?.kind === 'leg' || hit?.kind === 'column' ? -(Y + 2.5) : 0
    const ground = hit && onPlane(e)
    if (hit && ground) {
      e.stopImmediatePropagation()
      e.preventDefault()
      drag = env.begin(hit, ground.x, ground.z)
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        // Synthetic events have no active pointer.
      }
    } else click = { x: e.clientX, y: e.clientY }
  }
  const onMove = (e: PointerEvent) => {
    if (!drag) return
    const p = onPlane(e)
    if (p) drag.move(p.x, p.z)
  }
  const onUp = (e: PointerEvent) => {
    if (drag) {
      drag.end()
      drag = null
      return
    }
    if (!click || Math.hypot(e.clientX - click.x, e.clientY - click.y) > 4) return
    click = null
    aim(e)
    const hit = ray.intersectObjects([lineHolder, stationHolder], true)[0]
    if (!hit) return env.pick(null)
    if (hit.object.parent === stationHolder) return env.pick({ type: 'station' })
    const model = env.model()
    const extra = hit.point.y > -2.9 && trackNear(model, hit.point.x + o.x, hit.point.z + o.z, 1.2)
    if (extra && (extra.kind === 'track' || extra.kind === 'link')) return env.pick({ type: extra.kind, id: extra.id })
    // below the girder it is the pillar that was clicked
    const pillar = hit.point.y < -2.9 && pillarAt(model, hit.point.x + o.x, hit.point.z + o.z, 3)
    env.pick(pillar ? { type: 'pillar', i: pillar.i, k: pillar.k } : { type: 'span', i: spanAt(model, hit.point.x + o.x, hit.point.z + o.z) })
  }
  canvas.addEventListener('pointerdown', onDown, true)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', onUp)

  night.uStationBox.value[0].makeTranslation(1e6, 0, 0)
  night.uStationBox.value[1].makeTranslation(1e6, 0, 0)

  return {
    rebuild,
    setGhost,
    placeTrain,
    trackLength: () => track.at(-1)!.at,
    setTrainVisible(on: boolean) {
      train.group.visible = on
    },
    /** Where each car's middle stands, on the map. */
    cars: () =>
      train.cars.map((car, i) => {
        const p = new T.Vector3(0, 0, i * 20 + 10).applyMatrix4(car.matrix)
        return { x: p.x + o.x, z: p.z + o.z }
      }),
    screenOf,
    setRoadVisible(on: boolean) {
      road.visible = on
    },
    setHandlesVisible(on: boolean) {
      knobs.visible = on
    },
    update(seconds: number) {
      drawKnobs()
      train.updateLod(stage.camera)
      station.setTime(seconds)
      station.setNight(stage.getDayState().lamps)
    },
    stats() {
      const l = line!.stats.levels[0]
      return {
        triangles: Math.round(l.triangles + stationStats.triangles),
        drawCalls: l.meshes + stationStats.meshes,
        viaduct: { triangles: Math.round(l.triangles), drawCalls: l.meshes },
        station: { ...stationStats },
        ms,
        warnings: line!.warnings,
        stationLength: seated.length,
        standins: standins.children.length,
      }
    },
    /** The supports the built viaduct drew. */
    supports: () => line!.supports.map((s) => ({ s: s.s, kind: s.plan.type })),
    /** The gap between the bent station and the swept viaduct at both deck joins, in metres. */
    joins() {
      const c = derive(env.model()).curve
      return [seated.centre - seated.half, seated.centre + seated.half].map((s) => {
        const a = bend!.frame(s),
          b = frameAt(c, s)
        return Math.max(...[-5, 0, 5].map((u) => Math.hypot(a.x - a.dz * u - b.x + b.dz * u, a.z + a.dx * u - b.z - b.dx * u)))
      })
    },
    /** For each frame line of the built station, where across it columns reach the street. */
    columns() {
      const c = derive(env.model()).curve
      const lines: number[][] = Array.from({ length: 25 }, () => [])
      const bay = seated.length / 24
      for (const mesh of stationHolder.children as T.Mesh[]) {
        if (!mesh.name.startsWith('structure:')) continue
        const p = mesh.geometry.attributes.position
        for (let i = 0; i < p.count; i++) {
          if (p.getY(i) > Y + 0.4) continue
          const n = nearest(c, p.getX(i) + o.x, p.getZ(i) + o.z)
          const k = Math.round((n.s - (seated.centre - seated.half)) / bay)
          if (k >= 0 && k <= 24) lines[k].push(n.side * n.d)
        }
      }
      return lines.map((us) => {
        const found: number[] = []
        us.sort((a, b) => a - b).forEach((u, i) => {
          if (i === 0 || u - us[i - 1] > 2.5) found.push(Math.round(u * 10) / 10)
        })
        return found.map((u) => Math.round(u))
      })
    },
    dispose() {
      canvas.removeEventListener('pointerdown', onDown, true)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onUp)
      empty(lineHolder)
      line?.dispose()
      empty(stationHolder)
      empty(standins)
      empty(road)
      empty(ghost)
      knobs.clear()
      train.dispose()
      steel.dispose()
      glazing.dispose()
      root.removeFromParent()
      ball.dispose()
      stem.dispose()
      for (const m of [...flat.values(), ...knobLooks.values(), ghostSolid, ghostLine, edgeLine]) m.dispose()
      atlas.texture.dispose()
      station.dispose()
      viaduct.dispose()
    },
  }
}
