// Editing in the live 3D view: the pointer, the round handles and the clicks, for whatever can be edited
// there. A click selects; a drag on what is selected edits it, any other drag turns the camera. What the
// handles are and what a click finds is each editor's (road-handles.ts, bridge-handles.ts, tree-handles.ts,
// building-handles.ts, metro-handles.ts, area-handles.ts); the edit itself is the select tool's (select-tool.ts), so that the map and 3D do the same.
import * as T from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { GROUND } from '../../../src/placement.ts'
import type { Screen } from '../../../src/worldmap/band.ts'
import type { Target } from '../../../src/worldmap/spatial.ts'
import type { LayerName } from '../../../src/worldmap/types.ts'
import type { StudioStage } from '../adapters/types'
import type { World3d } from '../world3d/world'
import type { SelectTool } from './select-tool'
import type { MapStore } from './store'
import type { Point } from './view'

/** The height roads and the outlines on the ground are pointed at and drawn on. */
export const ON_ROAD = GROUND + 0.08
/** How near the pointer must be to a round handle, in pixels. */
const DOT_PX = 12
/** Pointer travel that makes a press an orbit instead of a click, pixels. */
const CLICK_PX = 4
/** A place further from the camera than this is not dragged to: near the horizon a pixel is many metres. */
const FAR = 700

const WHITE = [1, 1, 1],
  CYAN = [0, 0.78, 1],
  AMBER = [1, 0.55, 0.06]

/** Wide lines on the ground, seen through everything. */
export function fatLine(color: number, width: number, opacity = 1): LineMaterial {
  const m = new LineMaterial({ color, linewidth: width, depthTest: false, depthWrite: false, transparent: true, opacity, toneMapped: false, fog: false })
  m.userData.shared = true
  return m
}
/** The lines through these x, z pairs, as one object; positions are relative to (ox, oz). */
export function fatLines(lines: readonly ArrayLike<number>[], look: LineMaterial, ox: number, oz: number, y = 0): LineSegments2 | null {
  const at: number[] = []
  for (const l of lines) for (let i = 2; i < l.length; i += 2) at.push(l[i - 2] - ox, y, l[i - 1] - oz, l[i] - ox, y, l[i + 1] - oz)
  if (!at.length) return null
  return overlay(new LineSegments2(new LineSegmentsGeometry().setPositions(at), look), 1000)
}
/** Drawn over the world and left alone by the Studio's wireframe and solid views. */
export function overlay<O extends T.Object3D>(o: O, order: number): O {
  o.renderOrder = order
  o.frustumCulled = false
  o.userData.wireOverlay = true
  return o
}

/** What the pointer points at. Places are in surveyed metres. */
export type Aim = {
  /** In render space, which starts at the world's origin. */
  rays: T.Raycaster
  /** In pixels of the view. */
  x: number
  y: number
  /** The place under the pointer at a height; null above the horizon or far away. */
  at(y?: number): Point | null
  /** Points of a line in pixels of the view, at a height; null behind the camera. */
  onScreen(pts: ArrayLike<number>, y?: number): Screen[]
  /** Metres from the camera to a place on the ground. */
  reach(p: Point): number
}
/** What is drawn of the ground now. */
export type Sight = {
  onScreen: Aim['onScreen']
  /** Pixels to a metre at a place. */
  scale(p: Point): number
}
/** Something that can be taken hold of. */
export type Hold = {
  /** The place held: moves are counted from here, not from where the pointer met the ground. */
  at: Point
  /** The height it is moved on. */
  y: number
  /** The dot that lights up, or none. */
  dot?: string
  /** An orange dot at the place held, for a line. */
  mark?: boolean
  /** It is dragged up and down, not over the ground. */
  rise?: boolean
  /** Hands the press to the select tool. */
  press(e: PointerEvent): void
  /** It takes a press with Shift too; other presses with Shift are the camera's. */
  shift?: boolean
  double?(): void
}
export type Dot = {
  key: string
  x: number
  z: number
  /** Its height as it is drawn; on the ground without one. */
  y?: number
  /** Its size in pixels, 17 without one. */
  px?: number
  white?: boolean
  /** A colour of its own, r, g, b. */
  tint?: number[]
  /** Drawn as if the pointer were on it. */
  lit?: boolean
  hold: Omit<Hold, 'at' | 'y' | 'dot'>
}

/** One kind of thing that is edited in 3D. */
export interface SceneEditor {
  group: T.Object3D
  /** What it is called in a message. */
  name: string
  layer: LayerName
  /** It lies under everything else: a click on a building in front of it does not mean it. */
  backdrop?: boolean
  /** The round handles of what is selected; none when that is not its own. */
  dots(sight: Sight): Dot[]
  /** Small white dots, as x, z pairs, that only show. */
  points?(aim: Pick<Aim, 'onScreen'>): number[]
  /** What else of the selection can be held there. */
  holdAt(aim: Aim): Hold | null
  /** Where the orange dot is while the held thing is dragged to `to`. */
  follow?(to: Point): Point | null
  /** What a click there means, and how far it is from the camera; left out where a click finds none. */
  pickAt?(aim: Aim): { target: Target; distance: number } | null
  /** What can be done with the selection; '' when it is not its own. */
  hint(): string
  /** What is odd about the selection as it is now; '' when nothing is. */
  note?(): string
  /** Call before every 3D frame. */
  update(): void
  dispose(): void
}

export function createSceneHandles(env: {
  stage: StudioStage
  store: MapStore
  select: SelectTool
  editors: SceneEditor[]
  world(): World3d | null
  /** Whether things are edited here now: the select tool is active and 3D is shown. */
  active(): boolean
  /** Whether a layer can be picked: shown and not locked. */
  pickable(layer: LayerName): boolean
  /** Whether a layer is in the group that is edited: a click goes through the others. */
  editing(layer: LayerName): boolean
  /** Something was selected in the 3D view, there. */
  onPicked(at: Point): void
  say(text: string, bad?: boolean): void
}) {
  const { stage, store, select, editors } = env
  const canvas = stage.renderer.domElement

  // --- Where the pointer is ---

  const rays = new T.Raycaster(),
    ndc = new T.Vector2(),
    met = new T.Vector3(),
    v = new T.Vector3(),
    plane = new T.Plane(new T.Vector3(0, 1, 0), 0)
  function onScreen(pts: ArrayLike<number>, y = ON_ROAD): Screen[] {
    const o = env.world()?.origin
    if (!o) return []
    const { camera } = stage
    camera.updateMatrixWorld()
    const w = canvas.clientWidth / 2,
      h = canvas.clientHeight / 2
    const out: Screen[] = []
    for (let i = 0; i < pts.length; i += 2) {
      v.set(pts[i] - o.x, y, pts[i + 1] - o.z).applyMatrix4(camera.matrixWorldInverse)
      if (v.z > -camera.near) {
        out.push(null)
        continue
      }
      v.applyMatrix4(camera.projectionMatrix)
      out.push({ x: (v.x + 1) * w, y: (1 - v.y) * h })
    }
    return out
  }
  const sight: Sight = {
    onScreen,
    scale(p) {
      const [o, a, b] = onScreen([p.x, p.z, p.x + 1, p.z, p.x, p.z + 1])
      return o && a && b ? Math.max(1, Math.hypot(a.x - o.x, a.y - o.y), Math.hypot(b.x - o.x, b.y - o.y)) : 1
    },
  }
  function aim(e: { clientX: number; clientY: number }): Aim {
    const box = canvas.getBoundingClientRect()
    ndc.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2)
    stage.camera.updateMatrixWorld()
    rays.setFromCamera(ndc, stage.camera)
    return {
      rays,
      x: e.clientX - box.left,
      y: e.clientY - box.top,
      at(y = ON_ROAD) {
        const o = env.world()?.origin
        plane.constant = -y
        const p = o && rays.ray.intersectPlane(plane, met)
        return p && p.distanceTo(stage.camera.position) < FAR ? { x: p.x + o.x, z: p.z + o.z } : null
      },
      onScreen,
      reach(p) {
        const o = env.world()!.origin
        return v.set(p.x - o.x, ON_ROAD, p.z - o.z).distanceTo(stage.camera.position)
      },
    }
  }

  /** The handle under the pointer: a round one wins. */
  function holdAt(a: Aim): Hold | null {
    let best = DOT_PX,
      hold: Hold | null = null
    for (const ed of editors) {
      if (!env.pickable(ed.layer)) continue
      const dots = ed.dots(sight)
      dots.forEach((d) => {
        const [p] = onScreen([d.x, d.z], d.y)
        const far = p ? Math.hypot(p.x - a.x, p.y - a.y) : Infinity
        if (far > best) return
        best = far
        hold = { ...d.hold, at: { x: d.x, z: d.z }, y: d.y ?? ON_ROAD, dot: d.key }
      })
    }
    if (hold) return hold
    for (const ed of editors) {
      const h = env.pickable(ed.layer) ? ed.holdAt(a) : null
      if (h) return h
    }
    return null
  }

  // --- The round handles, of a fixed size on the screen ---

  const group = new T.Group()
  group.name = 'Handles'
  const look = new T.ShaderMaterial({
    uniforms: { uRatio: { value: 1 } },
    vertexShader: 'attribute float size; attribute vec3 tint; varying vec3 vTint; varying float vSize; uniform float uRatio; void main() { vTint = tint; vSize = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * uRatio; }',
    fragmentShader:
      'varying vec3 vTint; varying float vSize; void main() { float r = length(gl_PointCoord - 0.5) * vSize; if (r > vSize * 0.5) discard; gl_FragColor = vec4(r > vSize * 0.5 - 1.8 ? vec3(0.01, 0.02, 0.03) : vTint, 1.0); }',
    depthTest: false,
    depthWrite: false,
    transparent: true,
    toneMapped: false,
  })
  look.userData.shared = true
  const ROOM = 1024
  const geometry = new T.BufferGeometry()
  geometry.userData.shared = true
  const place = new T.BufferAttribute(new Float32Array(ROOM * 3), 3),
    size = new T.BufferAttribute(new Float32Array(ROOM), 1),
    tint = new T.BufferAttribute(new Float32Array(ROOM * 3), 3)
  geometry.setAttribute('position', place)
  geometry.setAttribute('size', size)
  geometry.setAttribute('tint', tint)
  const points = overlay(new T.Points(geometry, look), 1002)
  points.raycast = () => {}
  group.add(points, ...editors.map((ed) => ed.group))

  function drawDots() {
    let n = 0
    const o = env.world()?.origin
    const put = (x: number, z: number, px: number, color: number[], y = ON_ROAD) => {
      if (n >= ROOM) return
      place.setXYZ(n, x - points.position.x, y - ON_ROAD, z - points.position.z)
      size.setX(n, px)
      tint.setXYZ(n, color[0], color[1], color[2])
      n++
    }
    if (o && env.active()) {
      points.position.set(Math.round(stage.camera.position.x + o.x), ON_ROAD, Math.round(stage.camera.position.z + o.z))
      const lit = pressed ? pressed.hold : hover
      for (const ed of editors) {
        if (!env.pickable(ed.layer)) continue
        const small = ed.points?.({ onScreen }) ?? []
        for (let i = 0; i < small.length && n < ROOM - 16; i += 2) put(small[i], small[i + 1], 8, WHITE)
        for (const d of ed.dots(sight)) put(d.x, d.z, d.px ?? 17, d.lit || lit?.dot === d.key ? AMBER : (d.tint ?? (d.white ? WHITE : CYAN)), d.y)
      }
      if (lit?.mark) {
        let p: Point | null = lit.at
        if (pressed && select.dragged) for (const ed of editors) p = ed.follow?.(pressed.last) ?? p
        put(p.x, p.z, 14, AMBER, lit.y)
      }
    }
    geometry.setDrawRange(0, n)
    points.visible = n > 0
    place.needsUpdate = size.needsUpdate = tint.needsUpdate = true
    look.uniforms.uRatio.value = stage.renderer.getPixelRatio()
  }

  /** The height at which the pointer passes a place; null when it looks straight up or down there. */
  function heightAt(e: { clientX: number; clientY: number }, p: Point): number | null {
    const o = env.world()?.origin
    if (!o) return null
    const { origin, direction } = aim(e).rays.ray
    const flat = direction.x ** 2 + direction.z ** 2
    if (flat < 0.003) return null
    // Where the pointer's line, seen from above, is nearest to the place.
    const k = ((p.x - o.x - origin.x) * direction.x + (p.z - o.z - origin.z) * direction.z) / flat
    return k > 0 ? origin.y + direction.y * k : null
  }

  // --- The pointer ---

  let hover: Hold | null = null
  /** Where the pointer last moved without a button; looked at once a frame. */
  let moved: { clientX: number; clientY: number } | null = null
  /** A handle is held. */
  let pressed: { id: number; hold: Hold; off: Point; last: Point; from: number } | null = null
  /** The left button went down beside the handles: a click, unless it turns out to be an orbit. */
  let press: { id: number; x: number; y: number } | null = null
  let ownCursor = false
  const setCursor = (c: string) => {
    if (!c && !ownCursor) return
    ownCursor = !!c
    canvas.style.cursor = c
  }

  const onDown = (e: PointerEvent) => {
    press = null
    if (e.button !== 0 || pressed || !env.active() || !env.world() || stage.isNavigating()) return
    // A value typed in the panel but not entered is set now, before a drag takes a copy of the feature.
    ;(document.activeElement as HTMLElement | null)?.blur()
    const a = aim(e)
    const hold = holdAt(a)
    if (e.shiftKey && !hold?.shift) return
    const from = hold && (hold.rise ? hold.at : a.at(hold.y))
    const height = hold?.rise ? heightAt(e, hold.at) : 0
    if (!hold || !from || height === null) {
      press = { id: e.pointerId, x: e.clientX, y: e.clientY }
      return
    }
    // The camera stays where it is.
    e.stopImmediatePropagation()
    e.preventDefault()
    picking(() => hold.press(e))
    // Ctrl takes a point out: nothing is held then.
    if (!select.holding) return
    pressed = { id: e.pointerId, hold, off: { x: hold.at.x - from.x, z: hold.at.z - from.z }, last: hold.at, from: height }
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic events have no active pointer.
    }
    setCursor(hold.rise ? 'ns-resize' : 'grabbing')
  }
  const onMove = (e: PointerEvent) => {
    if (pressed) {
      if (e.pointerId !== pressed.id) return
      if (pressed.hold.rise) {
        const y = heightAt(e, pressed.hold.at)
        if (y !== null) select.raise(y - pressed.from, e)
        return
      }
      const p = aim(e).at(pressed.hold.y)
      if (!p) return
      pressed.last = { x: p.x + pressed.off.x, z: p.z + pressed.off.z }
      select.tool.pointerMove!(pressed.last, e)
      return
    }
    if (stage.isNavigating() || e.buttons) moved = hover = null
    else moved = { clientX: e.clientX, clientY: e.clientY }
  }
  const onUp = (e: PointerEvent) => {
    if (pressed?.id === e.pointerId) {
      const { last } = pressed
      pressed = hover = null
      picking(() => select.tool.pointerUp!(last, e))
      setCursor('')
      return
    }
    const p = press
    press = null
    if (!p || p.id !== e.pointerId || Math.hypot(e.clientX - p.x, e.clientY - p.y) > CLICK_PX) return
    click(e)
  }
  const onCancel = (e: PointerEvent) => {
    press = null
    if (pressed?.id !== e.pointerId) return
    pressed = null
    select.cancel()
    setCursor('')
  }
  const onLeave = () => {
    if (!pressed) moved = hover = null
  }
  const onDouble = (e: MouseEvent) => {
    const hold = env.active() && env.world() ? holdAt(aim(e)) : null
    if (!hold?.double) return
    e.stopImmediatePropagation()
    picking(hold.double)
  }

  let inHand = false
  /** What is selected meanwhile was selected in the 3D view, which then need not go there. */
  function picking(act: () => void) {
    inHand = true
    try {
      act()
    } finally {
      inHand = false
    }
  }
  function click(e: PointerEvent) {
    const world = env.world()
    if (!world) return
    const a = aim(e)
    let best: { target: Target; distance: number } | null = null
    let editor: SceneEditor | null = null
    /** A building that may not be changed is a wall and nothing more, unless there is nothing else. */
    let shut: LayerName | null = null
    for (const ed of editors) {
      const hit = ed.pickAt?.(a)
      if (hit && !env.editing(hit.target.layer)) {
        if (!ed.backdrop) shut ??= hit.target.layer
        continue
      }
      if (!hit || (best && hit.distance >= best.distance) || (ed.backdrop && !env.pickable(ed.layer))) continue
      if (ed.layer === 'buildings' && !env.pickable(hit.target.layer)) {
        shut = hit.target.layer
        continue
      }
      best = hit
      editor = ed
    }
    if (best && editor) {
      // The world answers with its buildings only: what is behind one was not meant.
      const wall = world.pickWall(rays)
      if (wall && wall.distance < best.distance - (editor.backdrop ? 1.5 : 0.5)) {
        if (!editor.backdrop) return env.say(`A building stands in front of that ${editor.name}: look from another side, or hide the buildings in 3D layers.`)
        best = null
      } else if (!env.pickable(best.target.layer)) return env.say(select.refusal([best.target.layer]), true)
    }
    if (!best && shut) return env.say(select.refusal([shut]), true)
    const target = best?.target ?? null
    picking(() => select.select(target))
    const p = target && a.at()
    if (p) env.onPicked(p)
  }

  // Before the stage's own, which would orbit.
  canvas.addEventListener('pointerdown', onDown, true)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', onCancel)
  canvas.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('dblclick', onDouble, true)

  const unselect = select.onSelect(() => (hover = null))

  return {
    group,
    get dragging() {
      return !!pressed
    },
    /** Something is being selected by a click in the 3D view. */
    get picking() {
      return inHand
    },
    /** What can be done here now, or how far the drag is. */
    hint(): string {
      const drag = pressed && select.dragged
      const odd = editors.map((ed) => (env.pickable(ed.layer) && ed.note?.()) || '').find(Boolean)
      if (drag) return `${drag.target.id}: ${[drag.text, odd].filter(Boolean).join(', ')}`
      if (!env.active()) return ''
      for (const ed of editors) {
        const text = env.pickable(ed.layer) ? ed.hint() : ''
        if (text) return odd ? `${odd[0].toUpperCase()}${odd.slice(1)}. ${text}` : text
      }
      const names = editors.filter((ed) => ed.pickAt && env.pickable(ed.layer)).map((ed) => ed.name)
      return names.length ? `Click a ${[names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' or ')} to edit it` : ''
    },
    /** Call before every 3D frame. */
    update() {
      for (const ed of editors) ed.update()
      if (moved && !pressed) {
        hover = env.active() && env.world() && !stage.isNavigating() ? holdAt(aim(moved)) : null
        setCursor(hover ? (hover.rise ? 'ns-resize' : 'grab') : '')
        moved = null
      }
      drawDots()
    },
    dispose() {
      unselect()
      canvas.removeEventListener('pointerdown', onDown, true)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onCancel)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('dblclick', onDouble, true)
      setCursor('')
      if (pressed) select.cancel()
      for (const ed of editors) ed.dispose()
      geometry.dispose()
      look.dispose()
    },
  }
}
export type SceneHandles = ReturnType<typeof createSceneHandles>

/** The features of a layer as shown: the previews of a drag in place of what they were. */
export const shownOf = <F>(store: MapStore, layer: LayerName, id: string) => (store.previewOf(layer, id) ?? store.get(layer, id)) as F | undefined
