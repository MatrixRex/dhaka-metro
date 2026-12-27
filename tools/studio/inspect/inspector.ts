// Studio-wide mesh inspector: click an asset to see its UV seams, hard edges, open borders and UVs.
// Off, it listens to nothing, draws nothing and holds no GPU objects.
import * as T from 'three'
import type { FolderApi } from 'tweakpane'
import type { StudioStage } from '../adapters/types'
import { classifyEdges, connectedPart, weld, type EdgeSets } from './edges'
import { createOverlay, EDGE_STYLE } from './overlay'
import { createUvView } from './uv-view'

/** A click that moved farther than this (pixels) was a camera drag. */
const CLICK_SLOP = 4

interface Mesh {
  positions: Float32Array
  uvs: Float32Array | null
  normals: Float32Array | null
  welded: Uint32Array
  corners: Uint32Array
  /** For each triangle of `corners`: its face index in the geometry, and its material slot. */
  faces: Uint32Array
  slots: Uint16Array
}

interface Selection {
  object: T.Mesh
  instance: number | null
  /** Face index of the clicked triangle. */
  face: number
  signature: string
  data: Mesh
  tris: number[]
  edges: EdgeSets
}

function read(attribute: T.BufferAttribute | T.InterleavedBufferAttribute | undefined, size: number): Float32Array | null {
  if (!attribute) return null
  const out = new Float32Array(attribute.count * size)
  for (let i = 0; i < attribute.count; i++) {
    out[i * size] = attribute.getX(i)
    out[i * size + 1] = attribute.getY(i)
    if (size > 2) out[i * size + 2] = attribute.getZ(i)
  }
  return out
}

/** Some adapters free a geometry's arrays once the GPU has them: there is nothing to read then. */
const readable = (g: T.BufferGeometry) => {
  const p = g.getAttribute('position') as (T.BufferAttribute & { data?: { array: ArrayLike<number> } }) | undefined
  return !!p && p.count > 0 && (p.data?.array ?? p.array).length > 0 && (!g.index || g.index.array.length > 0)
}

const versionOf = (a: T.BufferAttribute | T.InterleavedBufferAttribute | null | undefined) =>
  !a ? '-' : `${a.count}.${'data' in a ? a.data.version : a.version}`

/** Changes when anything the analysis is made from does. */
function signatureOf(mesh: T.Mesh, material: T.Material | T.Material[]) {
  const g = mesh.geometry
  return [
    g.uuid,
    versionOf(g.getAttribute('position')),
    versionOf(g.getAttribute('normal')),
    versionOf(g.getAttribute('uv')),
    versionOf(g.index),
    g.drawRange.start,
    g.drawRange.count,
    Array.isArray(material) ? g.groups.map((r) => `${r.start}:${r.count}:${r.materialIndex}:${material[r.materialIndex ?? 0]?.visible}`).join(',') : '',
  ].join('|')
}

/** The triangles the mesh draws, over its own or implied indices. */
function trianglesOf(geometry: T.BufferGeometry, material: T.Material | T.Material[]) {
  const index = geometry.index
  const count = index ? index.count : geometry.getAttribute('position').count
  const from = Math.max(0, geometry.drawRange.start)
  const to = Math.min(count, from + geometry.drawRange.count)
  const ranges = Array.isArray(material)
    ? geometry.groups.filter((r) => material[r.materialIndex ?? 0]?.visible)
    : [{ start: from, count: to - from, materialIndex: 0 }]
  const corners: number[] = []
  const faces: number[] = []
  const slots: number[] = []
  for (const r of ranges) {
    const end = Math.min(r.start + r.count, to)
    for (let i = Math.max(r.start, from); i + 2 < end; i += 3) {
      for (let k = 0; k < 3; k++) corners.push(index ? index.getX(i + k) : i + k)
      faces.push(Math.floor(i / 3))
      slots.push(r.materialIndex ?? 0)
    }
  }
  return { corners: Uint32Array.from(corners), faces: Uint32Array.from(faces), slots: Uint16Array.from(slots) }
}

export function createMeshInspector(stage: StudioStage, folder: FolderApi) {
  const state = {
    on: false,
    scope: 'part' as 'part' | 'mesh',
    seams: true,
    hard: true,
    borders: false,
    uv: false,
    info: '',
  }
  const canvas = stage.renderer.domElement
  const raycaster = new T.Raycaster()
  const matrix = new T.Matrix4()
  let overlay: ReturnType<typeof createOverlay> | null = null
  let uvView: ReturnType<typeof createUvView> | null = null
  let selection: Selection | null = null
  let cache: { signature: string; flat: boolean; data: Mesh } | null = null
  let press: { id: number; x: number; y: number; moved: boolean } | null = null
  let offFrame: (() => void) | null = null
  let hidden = false

  const enable = folder.addBinding(state, 'on', { label: 'Inspector' })
  const panel = folder.addFolder({ title: 'Mesh inspector', expanded: true })
  panel.hidden = true
  panel.addBinding(state, 'scope', { label: 'Scope', options: { Part: 'part', Mesh: 'mesh' } }).on('change', () => {
    if (selection) select(selection.object, selection.instance, selection.face)
  })
  for (const [key, label] of [['seams', 'UV seams'], ['hard', 'Hard edges'], ['borders', 'Open borders']] as const) {
    const binding = panel.addBinding(state, key, { label })
    binding.element.classList.add('inspect-swatch')
    binding.element.style.setProperty('--swatch', `#${EDGE_STYLE[key].colour.toString(16).padStart(6, '0')}`)
  }
  panel.addBinding(state, 'uv', { label: 'UV view' }).on('change', () => uvView?.show(state.uv))
  const info = panel.addBinding(state, 'info', { label: 'Selection', readonly: true, multiline: true, rows: 6, interval: 0 })

  function say(text: string) {
    state.info = text
    info.refresh()
  }

  function clear(why = 'Click an object in the view.') {
    selection = null
    hidden = false
    cache = null
    overlay?.clear()
    uvView?.set(null)
    if (state.on) say(why)
  }

  const inScene = (o: T.Object3D) => {
    for (let p: T.Object3D | null = o; p; p = p.parent) if (p === stage.adapterRoot) return true
    return false
  }
  const shown = (o: T.Object3D) => {
    for (let p: T.Object3D | null = o; p; p = p.parent) if (!p.visible) return false
    return true
  }

  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect()
    stage.camera.updateMatrixWorld()
    raycaster.setFromCamera(new T.Vector2(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2), stage.camera)
    raycaster.layers.mask = stage.camera.layers.mask
    const meshes: T.Mesh[] = []
    stage.adapterRoot.traverseVisible((o) => {
      if (!(o instanceof T.Mesh) || o.userData.wireOverlay || !readable(o.geometry)) return
      for (let p: T.Object3D | null = o; p; p = p.parent) if (p.name === 'scale-person') return
      meshes.push(o)
    })
    const hit = raycaster.intersectObjects(meshes, false).find((h) => {
      const material = (h.object as T.Mesh).material
      const m = Array.isArray(material) ? material[h.face?.materialIndex ?? 0] : material
      // faint overlay discs, such as blob shadows, are not things to inspect
      return !!m?.visible && !(m.transparent && m.opacity < 0.3 && !m.depthWrite)
    })
    if (!hit || hit.faceIndex == null) clear('Nothing there. Click an object in the view.')
    else select(hit.object as T.Mesh, hit.instanceId ?? null, hit.faceIndex)
  }

  function select(object: T.Mesh, instance: number | null, face: number) {
    const material = stage.originalMaterial(object)
    const geometry = object.geometry
    if (!readable(geometry)) return clear('This geometry was freed after upload: nothing to read.')
    const signature = signatureOf(object, material)
    const first = Array.isArray(material) ? material[0] : material
    const flat = !!(first as T.MeshStandardMaterial | undefined)?.flatShading
    if (cache?.signature !== signature || cache.flat !== flat) {
      const positions = read(geometry.getAttribute('position'), 3)!
      cache = {
        signature,
        flat,
        data: {
          positions,
          uvs: read(geometry.getAttribute('uv'), 2),
          normals: flat ? null : read(geometry.getAttribute('normal'), 3),
          welded: weld(positions),
          ...trianglesOf(geometry, material),
        },
      }
    }
    const data = cache.data
    const seed = data.faces.indexOf(face)
    if (seed < 0) return clear('The clicked triangle is no longer drawn.')
    const tris = state.scope === 'mesh' ? Array.from(data.faces.keys()) : connectedPart(data.corners, data.welded, seed)
    const edges = classifyEdges({ ...data, tris })
    selection = { object, instance, face, signature, data, tris, edges }
    hidden = false
    overlay!.setSelection(geometry, data.positions, data.corners, tris, edges)

    const slot = data.slots[seed]
    const own = (Array.isArray(material) ? material[slot] : material) as T.MeshStandardMaterial | undefined
    const materials = new Set(tris.map((t) => data.slots[t])).size
    uvView!.set({
      uvs: data.uvs,
      corners: data.corners,
      tris,
      seams: edges.seams,
      texture: own?.map ?? null,
      note: materials > 1 ? `${materials} materials; texture of the clicked one` : '',
    })

    const vertices = new Set<number>()
    const points = new Set<number>()
    for (const t of tris)
      for (let k = 0; k < 3; k++) {
        const v = data.corners[t * 3 + k]
        vertices.add(v)
        points.add(data.welded[v])
      }
    say(
      [
        `${object.name || object.parent?.name || object.type}${instance === null ? '' : ` #${instance}`}`,
        `${state.scope === 'mesh' ? 'whole mesh' : 'connected part'}`,
        `${tris.length.toLocaleString()} triangles`,
        `${vertices.size.toLocaleString()} vertices (${points.size.toLocaleString()} points)`,
        data.uvs ? `${edges.seams.length.toLocaleString()} UV seam edges` : 'no UVs',
        `${edges.hard.length.toLocaleString()} hard · ${edges.borders.length.toLocaleString()} open`,
      ].join('\n'),
    )
  }

  /** Every frame, after the view is drawn: follow the object, notice rebuilds and LOD changes, draw. */
  function frame() {
    const s = selection
    if (!s || !overlay) return
    const { object } = s
    if (!inScene(object)) return clear('The selected object was removed.')
    const signature = signatureOf(object, stage.originalMaterial(object))
    if (signature !== s.signature) {
      // rebuilt in place: the same face of the same geometry still stands for the selection
      if (signature.split('|')[0] !== s.signature.split('|')[0]) return clear('The selected object was rebuilt.')
      return select(object, s.instance, s.face)
    }
    if (s.instance !== null && s.instance >= (object as T.InstancedMesh).count) return clear('The selected instance is gone.')
    const visible = shown(object)
    if (visible === hidden) {
      hidden = !visible
      if (hidden) say('The selection is hidden (another LOD or layer). It comes back when shown.')
      else select(object, s.instance, s.face)
    }
    overlay.group.visible = visible
    if (!visible) return
    object.updateWorldMatrix(true, false)
    overlay.group.matrix.copy(object.matrixWorld)
    if (s.instance !== null) {
      ;(object as T.InstancedMesh).getMatrixAt(s.instance, matrix)
      overlay.group.matrix.multiply(matrix)
    }
    overlay.group.matrixWorldNeedsUpdate = true
    overlay.render(stage.renderer, stage.camera, state)
  }

  const onDown = (e: PointerEvent) => {
    press = e.button === 0 && !e.shiftKey && !press ? { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false } : null
  }
  const onMove = (e: PointerEvent) => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_SLOP) press.moved = true
  }
  const onUp = (e: PointerEvent) => {
    const p = press
    if (!p || e.pointerId !== p.id || e.button !== 0) return
    press = null
    if (!p.moved) pick(e.clientX, e.clientY)
  }

  function setOn(on: boolean) {
    panel.hidden = !on
    if (on) {
      overlay = createOverlay()
      uvView = createUvView(canvas.parentElement!, EDGE_STYLE.seams.colour)
      uvView.show(state.uv)
      offFrame = stage.onFrame(frame)
      canvas.addEventListener('pointerdown', onDown)
      canvas.addEventListener('pointermove', onMove)
      canvas.addEventListener('pointerup', onUp)
      clear()
    } else {
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      press = null
      offFrame?.()
      offFrame = null
      clear()
      overlay?.dispose()
      overlay = null
      uvView?.dispose()
      uvView = null
    }
  }
  enable.on('change', (ev: { value: boolean }) => setOn(ev.value))

  return {
    /** Drops the selection, e.g. when the adapter is switched. */
    clear: () => clear(),
  }
}
