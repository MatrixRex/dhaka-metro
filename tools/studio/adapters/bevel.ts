// Studio Workbench adapter for the bevel sub shader (src/bevel). Each test shape is shown twice
// on the same architecture master material: left without the bevel, right with it, so the
// difference is only the rounded normals on the hard edges. Convex edges: box, stairs, column
// rims. Concave edges: the inside corner of the L section and the stair risers.
import * as T from 'three'
import { createArchitectureMaterial } from '../../../src/architecture/material'
import { bakeBevel, type BevelBakeStats } from '../../../src/bevel/bake'
import { bevelUniforms } from '../../../src/bevel/shader'
import { buildConfigFolder } from '../../../src/editor/panel'
import type { CameraPreset, StudioAdapter } from './types'

const PAIR_GAP = 1.9 // metres between the unbevelled and bevelled copy of a shape
const SHAPE_GAP = 6.2

interface Shape {
  name: string
  make: () => T.BufferGeometry
}

const SHAPES: Shape[] = [
  { name: 'Box', make: () => new T.BoxGeometry(1.4, 1.4, 1.4).translate(0, 0.7, 0) },
  {
    name: 'L section',
    make: () => {
      const s = new T.Shape()
      s.moveTo(0, 0).lineTo(1.8, 0).lineTo(1.8, 0.6).lineTo(0.6, 0.6).lineTo(0.6, 1.8).lineTo(0, 1.8).lineTo(0, 0)
      return new T.ExtrudeGeometry(s, { depth: 1.5, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(-0.9, 0, 0.9)
    },
  },
  {
    name: 'Stairs',
    make: () => {
      const s = new T.Shape()
      s.moveTo(0, 0).lineTo(1.6, 0).lineTo(1.6, 1.2).lineTo(1.2, 1.2).lineTo(1.2, 0.9).lineTo(0.8, 0.9)
      s.lineTo(0.8, 0.6).lineTo(0.4, 0.6).lineTo(0.4, 0.3).lineTo(0, 0.3).lineTo(0, 0)
      return new T.ExtrudeGeometry(s, { depth: 1.4, bevelEnabled: false }).translate(-0.8, 0, -0.7)
    },
  },
  { name: 'Column', make: () => new T.CylinderGeometry(0.5, 0.5, 1.6, 48).translate(0, 0.8, 0) },
]

const SPAN = SHAPES.length * SHAPE_GAP - (SHAPE_GAP - PAIR_GAP)
const x0 = (i: number) => -SPAN / 2 + i * SHAPE_GAP

const PRESETS: CameraPreset[] = [
  { label: 'Overview', eye: [0, 3.2, 15], target: [0, 0.8, 0], fov: 40 },
  { label: 'Box Edge Macro', eye: [x0(0) + PAIR_GAP / 2 + 0.2, 1.9, 2.4], target: [x0(0) + PAIR_GAP / 2, 1.3, 0.7], fov: 38 },
  { label: 'L Inside Corner', eye: [x0(1) + PAIR_GAP / 2 + 0.6, 1.6, 3.2], target: [x0(1) + PAIR_GAP / 2, 0.4, 0.5], fov: 38 },
  { label: 'Stairs', eye: [x0(2) + PAIR_GAP / 2 + 1.5, 2.2, 4.4], target: [x0(2) + PAIR_GAP / 2, 0.7, 0], fov: 40 },
  { label: 'Street 15 m', eye: [-4, 3, 15], target: [0, 0.8, 0], fov: 46 },
  { label: 'Far 60 m', eye: [0, 8, 60], target: [0, 0.8, 0], fov: 40 },
]

export const adapter: StudioAdapter = {
  id: 'bevel',
  label: 'Bevel',
  group: 'Shaders',
  summary: 'Fake bevel sub shader on hard edges, convex and concave',
  cameraMode: 'orbit',

  async mount(stage, panel) {
    const state = { view: 'both' as 'both' | 'on' | 'off', debug: false }

    const off = createArchitectureMaterial({ surface: 'concrete', weatherScale: 0.35 })
    const on = createArchitectureMaterial({ surface: 'concrete', weatherScale: 0.35, bevel: true })
    await Promise.all([off.userData.ready, on.userData.ready])

    const root = new T.Group()
    root.name = 'bevel-test-shapes'
    stage.adapterRoot.add(root)

    const offGroup = new T.Group()
    const onGroup = new T.Group()
    root.add(offGroup, onGroup)

    const total: BevelBakeStats = {
      triangles: 0, bevelTriangles: 0, hardEdges: 0, convexEdges: 0, concaveEdges: 0,
      nonManifoldEdges: 0, verticesBefore: 0, verticesAfter: 0,
    }
    SHAPES.forEach((shape, i) => {
      const plain = shape.make()
      const { geometry, stats } = bakeBevel(shape.make())
      for (const k of Object.keys(total) as (keyof BevelBakeStats)[]) total[k] += stats[k]
      const a = new T.Mesh(plain, off)
      const b = new T.Mesh(geometry, on)
      a.position.x = x0(i)
      b.position.x = x0(i) + PAIR_GAP
      a.name = `${shape.name}-plain`
      b.name = `${shape.name}-bevel`
      for (const m of [a, b]) {
        m.castShadow = true
        m.receiveShadow = true
      }
      offGroup.add(a)
      onGroup.add(b)
    })
    stage.setShadowRange(SPAN * 0.7)
    stage.sun.shadow.needsUpdate = true

    const applyView = () => {
      offGroup.visible = state.view !== 'on'
      onGroup.visible = state.view !== 'off'
      stage.sun.shadow.needsUpdate = true
    }
    panel
      .addBinding(state, 'view', { label: 'Show', options: { 'Both (left plain, right bevel)': 'both', 'Bevel only': 'on', 'Plain only': 'off' } })
      .on('change', applyView)
    panel
      .addBinding(state, 'debug', { label: 'Show bevel band' })
      .on('change', () => (bevelUniforms.uBevelDebug.value = state.debug ? 1 : 0))
    const configFolder = buildConfigFolder(panel, 'bevel', { expanded: true })
    stage.applyPreset(PRESETS[0])

    return {
      presets: PRESETS,
      stats: () =>
        `${SHAPES.length} shapes ×2 · ${total.hardEdges} hard edges (${total.convexEdges} convex, ${total.concaveEdges} concave)` +
        ` · ${total.verticesBefore} → ${total.verticesAfter} verts`,
      dispose() {
        bevelUniforms.uBevelDebug.value = 0
        configFolder.dispose()
        root.traverse((o) => (o as T.Mesh).isMesh && (o as T.Mesh).geometry.dispose())
        root.removeFromParent()
        off.dispose()
        on.dispose()
      },
    }
  },
}
