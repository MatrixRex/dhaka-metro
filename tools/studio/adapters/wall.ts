// Studio Workbench adapter for the wall generator (src/wallgen): a set of sample walls (a straight
// wall with a gate, an L corner, a curve, a gentle bend with a wall abutting it, a sharp corner),
// joined with planJoints exactly as the bake joins map walls.
import * as T from 'three'
import { registerLiveHandler } from '../../../src/editor/live'
import { buildConfigFolder } from '../../../src/editor/panel'
import { getConfig } from '../../../src/editor/store'
import { LodController } from '../../../src/lod/index.ts'
import { makeWallGroup, type WallgenParams, type WallSpec, type WallGroupPiece } from '../../../src/wallgen/index'
import { createWallMaterial, setOverlayDebug } from '../../../src/wallgen/material'
import { getOverlayAtlas } from '../../../src/wallgen/overlay-atlas'
import { WALL_TYPES, type WallType } from '../../../src/worldmap/types'
import { planJoints, type WallLine } from '../../../src/worldmap/walls'
import type { CameraPreset, StudioAdapter } from './types'
import { sampleLines } from './wall-samples'

type LodMode = 'auto' | 0 | 1 | 2

const PRESETS: CameraPreset[] = [
  { label: 'Street eye', eye: [4.5, 1.6, 7.5], target: [-1, 1.3, 0], fov: 50 },
  { label: 'Corner close-up', eye: [-25.2, 1.9, -9.6], target: [-28, 1.4, -6], fov: 50 },
  { label: 'Overview 40 m', eye: [-8, 26, 38], target: [-4, 0, 6], fov: 50 },
  { label: 'Far 250 m', eye: [150, 90, 190], target: [-4, 0, 6], fov: 40 },
]

export const adapter: StudioAdapter = {
  id: 'wall',
  label: 'Walls',
  group: 'World & Infra',
  summary: 'Plastered boundary walls with posts, posters and paint',
  cameraMode: 'orbit',
  async mount(stage, panel) {
    stage.setShadowRange(60)
    const { texture: atlas } = await getOverlayAtlas()
    const material = createWallMaterial({ baseY: 0, atlas })
    await (material.userData.ready as Promise<unknown>)

    const state = {
      type: 'plastered-concrete' as WallType,
      h: 2.4,
      t: 0.25,
      seed: 7,
      overlays: 0.55,
      lod: 'auto' as LodMode,
      rects: false,
      lodDebug: false,
    }

    const root = new T.Group()
    root.name = 'walls'
    stage.adapterRoot.add(root)
    const person = stage.makePerson(1.7)
    person.position.set(2.2, 0, 2.4)
    stage.adapterRoot.add(person)

    const controller = new LodController()
    let pieces: WallGroupPiece[] = []
    let unregister: (() => void)[] = []
    let summary = { tris: [0, 0, 0], pieces: 0, posts: 0, items: 0 }

    const clear = () => {
      for (const u of unregister) u()
      unregister = []
      root.traverse((o) => (o as T.Mesh).isMesh && (o as T.Mesh).geometry.dispose())
      root.clear()
      pieces = []
    }

    const rebuild = (params: WallgenParams) => {
      clear()
      const lines = sampleLines(state.t)
      const walls: WallLine[] = lines.map((l) => ({ id: l.id, h: l.h ?? state.h, t: state.t, line: l.line }))
      const joints = planJoints(walls)
      summary = { tris: [0, 0, 0], pieces: 0, posts: 0, items: 0 }
      lines.forEach((l, i) => {
        const spec: WallSpec = {
          id: l.id,
          type: state.type,
          h: l.h ?? state.h,
          t: state.t,
          seed: state.seed * 31 + i,
          overlays: state.overlays,
          line: l.line,
          gates: l.gates ?? [],
          ends: joints.get(l.id)!,
        }
        const made = makeWallGroup(spec, material, params, { baseY: 0 })
        root.add(made.group)
        made.pieces.forEach((piece, k) => {
          pieces.push(piece)
          summary.tris = summary.tris.map((v, j) => v + piece.tris[j])
          unregister.push(
            controller.register({
              id: `${l.id}-${k}`,
              lodClass: 'medium',
              levels: piece.levels,
              bounds: piece.bounds,
              manageShadows: true,
              triangles: piece.tris,
            }),
          )
        })
        summary.pieces += made.pieces.length
        summary.posts += made.built.plan.posts.length
        summary.items += made.built.items
      })
      controller.forceLod = state.lod === 'auto' ? null : state.lod
      controller.snapAll()
      stage.invalidateShadows()
    }

    let pending = false
    const requestRebuild = () => {
      if (pending) return
      pending = true
      void stage.runBusy('Rebuilding walls…', () => {
        pending = false
        rebuild(getConfig('wallgen'))
      })
    }

    const folder = panel.addFolder({ title: 'Walls', expanded: true })
    folder.addBinding(state, 'type', { label: 'Type', options: Object.fromEntries(WALL_TYPES.map((t) => [t, t])) })
    folder.addBinding(state, 'h', { label: 'Height (m)', min: 1, max: 5, step: 0.1 })
    folder.addBinding(state, 't', { label: 'Thickness (m)', min: 0.1, max: 0.6, step: 0.01 })
    folder.addBinding(state, 'seed', { label: 'Seed', min: 0, max: 9999, step: 1 })
    folder.addBinding(state, 'overlays', { label: 'Overlays', min: 0, max: 1, step: 0.05 })
    folder.on('change', requestRebuild)
    const view = panel.addFolder({ title: 'View', expanded: true })
    view
      .addBinding(state, 'lod', { label: 'LOD', options: { Auto: 'auto', LOD0: 0, LOD1: 1, LOD2: 2 } })
      .on('change', () => {
        controller.forceLod = state.lod === 'auto' ? null : state.lod
        controller.snapAll()
        stage.invalidateShadows()
      })
    view.addBinding(state, 'rects', { label: 'Overlay rects' }).on('change', () => setOverlayDebug(material, state.rects))
    view.addBinding(state, 'lodDebug', { label: 'LOD colours' }).on('change', () => controller.setDebug(state.lodDebug))
    const wallFolder = buildConfigFolder(panel, 'wallgen', { expanded: false })
    const archFolder = buildConfigFolder(panel, 'architecture', { expanded: false })

    // Shape and overlay values rebuild; the shader values are applied live by the material itself.
    let last = JSON.stringify({ ...getConfig('wallgen'), shader: null, overlays: { ...getConfig('wallgen').overlays, fadeMin: 0, fadeMax: 0, tear: 0 } })
    rebuild(getConfig('wallgen'))
    const unlive = registerLiveHandler('wallgen', (p) => {
      const key = JSON.stringify({ ...p, shader: null, overlays: { ...p.overlays, fadeMin: 0, fadeMax: 0, tear: 0 } })
      if (key === last) return
      last = key
      requestRebuild()
    })
    stage.applyPreset(PRESETS[0])

    return {
      presets: PRESETS,
      update(dt) {
        controller.update(stage.camera, undefined, dt)
      },
      stats() {
        const s = controller.stats()
        const [a, b, c] = summary.tris
        return `LOD0 ${a.toLocaleString()} · LOD1 ${b.toLocaleString()} · LOD2 ${c.toLocaleString()} tris · ${summary.pieces} pieces (1 draw each) · shown ${s.byLevel.join('/')} · ${summary.posts} posts · ${summary.items} overlays`
      },
      dispose() {
        unlive()
        wallFolder.dispose()
        archFolder.dispose()
        folder.dispose()
        view.dispose()
        controller.dispose()
        clear()
        root.removeFromParent()
        material.dispose()
      },
    }
  },
}
