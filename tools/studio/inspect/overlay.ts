// What the mesh inspector draws over the 3D view: the selection's fill and its edge lines, in a pass of its
// own after post-processing, so the colours are exact. Only the selected object hides them.
import * as T from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { Edge, EdgeSets } from './edges'

export type EdgeKind = keyof EdgeSets

export const EDGE_STYLE: Record<EdgeKind, { colour: number; width: number; order: number }> = {
  // hard is widest and underneath, so that an edge which is also a seam shows both
  hard: { colour: 0x19e3ff, width: 4.5, order: 2 },
  borders: { colour: 0xffe114, width: 3, order: 3 },
  seams: { colour: 0xff2bd6, width: 1.8, order: 4 },
}

export function createOverlay() {
  const scene = new T.Scene()
  const group = new T.Group()
  group.matrixAutoUpdate = false
  group.visible = false
  scene.add(group)

  // The object's own depth, a little farther than it is, so lines lying on it are not cut into by it.
  const depthMaterial = new T.MeshBasicMaterial({ colorWrite: false, side: T.DoubleSide })
  depthMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\ngl_Position = projectionMatrix * vec4(mvPosition.xyz * 1.0015, 1.0);',
    )
  }
  const depth = new T.Mesh(new T.BufferGeometry(), depthMaterial)
  depth.frustumCulled = false
  const fill = new T.Mesh(
    new T.BufferGeometry(),
    new T.MeshBasicMaterial({ color: 0x3d7bff, transparent: true, opacity: 0.25, depthWrite: false, side: T.DoubleSide, toneMapped: false }),
  )
  fill.frustumCulled = false
  fill.renderOrder = 1
  const placeholder = depth.geometry
  group.add(depth, fill)

  const lines = Object.fromEntries(
    (Object.keys(EDGE_STYLE) as EdgeKind[]).map((kind) => {
      const { colour, width, order } = EDGE_STYLE[kind]
      const material = new LineMaterial({ color: colour, linewidth: width, depthWrite: false, toneMapped: false })
      const line = new LineSegments2(new LineSegmentsGeometry(), material)
      line.frustumCulled = false
      line.renderOrder = order
      line.visible = false
      group.add(line)
      return [kind, line]
    }),
  ) as Record<EdgeKind, LineSegments2>
  const filled: Record<EdgeKind, boolean> = { seams: false, hard: false, borders: false }

  function setSelection(source: T.BufferGeometry, positions: Float32Array, corners: ArrayLike<number>, tris: number[], edges: EdgeSets) {
    const points = new Float32Array(tris.length * 9)
    tris.forEach((t, i) => {
      for (let k = 0; k < 3; k++) points.set(positions.subarray(corners[t * 3 + k] * 3, corners[t * 3 + k] * 3 + 3), i * 9 + k * 3)
    })
    depth.geometry = source
    fill.geometry.dispose()
    fill.geometry = new T.BufferGeometry()
    fill.geometry.setAttribute('position', new T.BufferAttribute(points, 3))
    for (const kind of Object.keys(lines) as EdgeKind[]) {
      const list: Edge[] = edges[kind]
      const segments = new Float32Array(list.length * 6)
      list.forEach(({ sides }, i) => {
        const [a, b] = sides[0]
        segments.set(positions.subarray(a * 3, a * 3 + 3), i * 6)
        segments.set(positions.subarray(b * 3, b * 3 + 3), i * 6 + 3)
      })
      lines[kind].geometry.dispose()
      lines[kind].geometry = new LineSegmentsGeometry()
      filled[kind] = list.length > 0
      if (filled[kind]) lines[kind].geometry.setPositions(segments)
    }
  }

  function clear() {
    group.visible = false
    depth.geometry = placeholder
    fill.geometry.dispose()
    fill.geometry = new T.BufferGeometry()
    for (const kind of Object.keys(lines) as EdgeKind[]) {
      lines[kind].geometry.dispose()
      lines[kind].geometry = new LineSegmentsGeometry()
      filled[kind] = false
      lines[kind].visible = false
    }
  }

  return {
    group,
    setSelection,
    clear,
    render(renderer: T.WebGLRenderer, camera: T.Camera, show: Record<EdgeKind, boolean>) {
      if (!group.visible) return
      for (const kind of Object.keys(lines) as EdgeKind[]) lines[kind].visible = show[kind] && filled[kind]
      const autoClear = renderer.autoClear
      const { calls, triangles } = renderer.info.render
      renderer.setRenderTarget(null)
      renderer.autoClear = false
      renderer.clearDepth()
      renderer.render(scene, camera)
      renderer.autoClear = autoClear
      // the status line counts the scene, not this
      Object.assign(renderer.info.render, { calls, triangles })
    },
    dispose() {
      clear()
      fill.geometry.dispose()
      ;(fill.material as T.Material).dispose()
      placeholder.dispose()
      depthMaterial.dispose()
      for (const line of Object.values(lines)) {
        line.geometry.dispose()
        line.material.dispose()
      }
    },
  }
}
