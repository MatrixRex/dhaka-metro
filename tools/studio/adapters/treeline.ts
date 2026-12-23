// Studio Workbench adapter for the baked distant corridor treeline cards (src/treegen/treeline.ts).
import * as T from 'three'
// @ts-expect-error virtual module served by tools/studio/vite-editor-plugin.ts
import { atlas, files } from 'virtual:tree-assets'
import { TreeKit, loadTreeTextures, Rng } from '../../../src/treegen/index'
import {
  bakeTreeline,
  treelineMaterial,
  treelineMesh,
  treelineUniforms,
  type TreelineCard,
} from '../../../src/treegen/treeline'
import { MODELS } from '../../../src/treeplan'
import type { CameraPreset, StudioAdapter } from './types'

const PERIOD = 1120

const FIXES = {
  rows: 'Three depth rows',
  relight: 'Sunlit and shaded sides',
  variety: 'Varied shapes, sizes and gaps',
  emergent: 'Tall trees poking above',
  base: 'Dark base and ground haze',
  rim: 'Back-light on leaf edges',
  haze: 'Bluer rows further out',
  wander: 'Rows curve in and out',
  cut: 'Leaf-shaped overlaps (no seams)',
  across: 'Treelines ahead and behind',
} as const
type Fix = keyof typeof FIXES

const PRESETS: CameraPreset[] = [
  { label: 'Corridor', eye: [-1, 16, -24], target: [-60, 12, 120] },
  { label: 'Elevated', eye: [-140, 82, -180], target: [20, 8, 120] },
  { label: 'Low Track', eye: [-1, 13.5, -18], target: [-4, 14, 160] },
  { label: 'Close Card', eye: [-155, 16, 40], target: [-260, 14, 85] },
]

export const adapter: StudioAdapter = {
  id: 'treeline',
  label: 'Treeline',
  group: 'Nature',
  summary: 'Distant repeating corridor treeline cards',
  cameraMode: 'orbit',
  hideGround: true,
  async mount(stage, panel) {
    const textures = await loadTreeTextures(files, stage.renderer.capabilities.getMaxAnisotropy())
    const kit = new TreeKit(stage.renderer, atlas, textures)
    kit.materials.foliage.alphaToCoverage = true
    kit.materials.foliageKathbadam.alphaToCoverage = true
    const assets = MODELS.map(({ species, seed }) => kit.buildAsset(species, seed))

    const started = performance.now()
    const line = bakeTreeline(stage.renderer, kit, assets)
    const bakeMs = performance.now() - started

    // Mark baked render target textures shared so clearAdapter doesn't prematurely double-dispose them.
    line.colour.texture.userData.shared = true
    line.normal.texture.userData.shared = true

    const uniforms = treelineUniforms()
    const material = treelineMaterial(line, uniforms)
    const clumps = line.cells.flatMap((c, i) => (c.emergent ? [] : [i]))
    const tall = line.cells.flatMap((c, i) => (c.emergent ? [i] : []))

    const ground = new T.Mesh(
      new T.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2),
      new T.MeshLambertMaterial({ color: 0x77705f }),
    )
    ground.position.y = -0.05
    stage.adapterRoot.add(ground)

    const corridor = new T.Group()
    stage.adapterRoot.add(corridor)

    const settings = {
      speed: 20,
      near: 260,
      mid: 400,
      far: 600,
      fade: 230,
      size: 1,
      eye: 16,
      context: true,
    }
    const fixes = Object.fromEntries(Object.keys(FIXES).map((k) => [k, true])) as Record<Fix, boolean>

    // Viaduct deck, low buildings, and real mid-LOD trees for scale and color matching.
    const context = new T.Group()
    {
      const concrete = new T.MeshLambertMaterial({ color: 0xaaa69c })
      for (const [w, h, x, y] of [
        [9, 1.6, 1.5, settings.eye - 4.2],
        [0.3, 1.1, -3, settings.eye - 2.9],
        [0.3, 1.1, 6, settings.eye - 2.9],
      ]) {
        const beam = new T.Mesh(new T.BoxGeometry(w, h, 2400), concrete)
        beam.position.set(x, y, 0)
        context.add(beam)
      }

      const r = new Rng(5)
      const paints = [0xb9a48c, 0x9c8f86, 0xc4bcae, 0xa56f55, 0x8d9aa0].map(
        (color) => new T.MeshLambertMaterial({ color }),
      )
      const unit = new T.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
      const plots: [number, number, number, number, number, number][] = []
      for (let z = 0; z < PERIOD; z += 26) {
        for (const side of [-1, 1]) {
          for (let x = 40; x < 200; x += 30) {
            if (r.next() < 0.6) continue
            plots.push([
              side * (x + r.next() * 8),
              z + r.next() * 8,
              10 + r.next() * 10,
              4 + r.next() ** 3 * 14,
              10 + r.next() * 10,
              Math.floor(r.next() * 5),
            ])
          }
        }
      }
      const m = new T.Matrix4()
      paints.forEach((paint, p) => {
        const mine = plots.filter((q) => q[5] === p)
        const mesh = new T.InstancedMesh(unit, paint, mine.length * 3)
        mine.forEach(([x, z, w, h, d], i) => {
          for (let k = -1; k <= 1; k++) {
            mesh.setMatrixAt(i * 3 + k + 1, m.makeScale(w, h, d).setPosition(x, 0, z + k * PERIOD))
          }
        })
        mesh.frustumCulled = false
        context.add(mesh)
      })

      const rt = new Rng(9)
      const spots = Array.from({ length: 70 }, () => ({
        model: Math.floor(rt.next() * assets.length),
        x: (rt.next() < 0.5 ? -1 : 1) * (25 + rt.next() * 150),
        z: rt.next() * PERIOD,
        scale: 0.55 + rt.next() * 0.25,
      }))
      assets.forEach((asset, model) => {
        const mine = spots.filter((s) => s.model === model)
        if (!mine.length) return
        for (const [geometry, mat] of [
          [asset.mid.foliage, kit.foliageMaterialFor(asset.species)],
          [asset.mid.bark, kit.barkMaterialFor(asset.species)],
        ] as const) {
          const mesh = new T.InstancedMesh(geometry, mat, mine.length * 3)
          mine.forEach((s, i) => {
            for (let k = -1; k <= 1; k++) {
              mesh.setMatrixAt(i * 3 + k + 1, m.makeScale(s.scale, s.scale, s.scale).setPosition(s.x, 0, s.z + k * PERIOD))
            }
          })
          mesh.frustumCulled = false
          context.add(mesh)
        }
      })
    }
    corridor.add(context)

    let cardsMesh: T.InstancedMesh | null = null
    let cardCount = 0

    const wander = (row: number, side: number, z: number) => {
      const t = (z / PERIOD) * Math.PI * 2
      const phase = row * 2.4 + side * 1.3
      return (
        [45, 55, 40][row] *
        (0.7 * Math.sin(t * [3, 2, 2][row] + phase) + 0.3 * Math.sin(t * [7, 5, 4][row] + phase * 2.7))
      )
    }

    const rebuildLayout = () => {
      const cards: TreelineCard[] = []
      const distances = [settings.near, settings.mid, settings.far]
      for (let row = 0; row < 3; row++) {
        const d = fixes.rows ? distances[row] : settings.mid
        const rowIndex = fixes.rows ? row : 1
        for (const side of [-1, 1]) {
          const r = new Rng(100 + row * 10 + side)
          const step = 28
          for (let i = 0; i < PERIOD / step; i++) {
            const cell = clumps[Math.floor(r.next() * clumps.length)]
            const gap = r.next()
            const jx = r.next()
            const jz = r.next()
            const size = r.next()
            const mirror = r.next()
            const tint = r.next()
            const wave = Math.sin((i / (PERIOD / step)) * Math.PI * 2 * (3 + row) + row * 2 + side)
            const tree = r.next()
            const which = Math.floor(r.next() * tall.length)
            const at = r.next()
            const along = i * step + (fixes.variety ? (jz - 0.5) * 16 : 0) + row * 9
            const base = {
              x: side * (d + (fixes.variety ? (jx - 0.5) * 60 : 0) + (fixes.wander ? wander(row, side, along) : 0)),
              z: along,
              row: rowIndex,
            }
            for (let k = -1; k <= 1; k++) {
              const z = base.z + k * PERIOD
              if (!fixes.variety || gap > 0.1) {
                cards.push({
                  ...base,
                  z,
                  cell: fixes.variety ? cell : clumps[0],
                  scale: settings.size * (fixes.variety ? 0.8 + size * 0.3 + wave * 0.22 : 1),
                  mirror: fixes.variety && mirror < 0.5 ? -1 : 1,
                  tint: fixes.variety ? tint - 0.5 : 0,
                })
              }
              if (fixes.emergent && tree < 0.16) {
                cards.push({
                  ...base,
                  x: base.x + side * 6,
                  z: z + (at - 0.5) * step,
                  cell: tall[which],
                  scale: settings.size * (1 + at * 0.35),
                  mirror: mirror < 0.5 ? 1 : -1,
                  tint: tint - 0.5,
                })
              }
            }
          }
        }
      }
      if (fixes.across) {
        const belts = 6
        const step = 28
        const half = 650
        for (let b = 0; b < belts; b++) {
          const r = new Rng(700 + b)
          for (let x = -half; x <= half; x += step) {
            const cell = clumps[Math.floor(r.next() * clumps.length)]
            const gap = r.next()
            const jx = r.next()
            const jz = r.next()
            const size = r.next()
            const mirror = r.next()
            const tint = r.next()
            const tree = r.next()
            const which = Math.floor(r.next() * tall.length)
            const at = r.next()
            const bend = fixes.wander ? 40 * Math.sin(x / 130 + b * 2.1) + 18 * Math.sin(x / 57 + b * 4.3) : 0
            const along = ((b + 0.5) * PERIOD) / belts + bend + (fixes.variety ? (jz - 0.5) * 36 : 0)
            for (let k = -1; k <= 1; k++) {
              const card = {
                x: x + (fixes.variety ? (jx - 0.5) * 16 : 0),
                z: along + k * PERIOD,
                row: 1,
                near: settings.fade,
              }
              if (!fixes.variety || gap > 0.22) {
                cards.push({
                  ...card,
                  cell: fixes.variety ? cell : clumps[0],
                  scale: settings.size * (fixes.variety ? 0.75 + size * 0.45 : 1),
                  mirror: fixes.variety && mirror < 0.5 ? -1 : 1,
                  tint: fixes.variety ? tint - 0.5 : 0,
                })
              }
              if (fixes.emergent && tree < 0.12) {
                cards.push({
                  ...card,
                  z: card.z + 5,
                  cell: tall[which],
                  scale: settings.size * (1 + at * 0.35),
                  mirror: mirror < 0.5 ? 1 : -1,
                  tint: tint - 0.5,
                })
              }
            }
          }
        }
      }

      if (cardsMesh) {
        cardsMesh.geometry.dispose()
        corridor.remove(cardsMesh)
      }
      cardsMesh = treelineMesh(line, material, cards)
      cardCount = cards.length
      corridor.add(cardsMesh)
    }

    const syncSwitches = () => {
      uniforms.uRelight.value = +fixes.relight
      uniforms.uBase.value = +fixes.base
      uniforms.uRim.value = +fixes.rim
      uniforms.uCut.value = +fixes.cut
      uniforms.uRowHaze.value = fixes.haze ? 0.1 : 0
      context.visible = settings.context
    }

    const syncLighting = () => {
      const s = stage.getDayState()
      uniforms.uSunDir.value.copy(s.light)
      uniforms.uSun.value.copy(s.sunColour).multiplyScalar(s.sunPower)
      uniforms.uSky.value.copy(s.sky).multiplyScalar(s.ambient)
      uniforms.uGroundLight.value.copy(s.ground).multiplyScalar(s.ambient)
    }

    const folder = panel.addFolder({ title: 'Treeline', expanded: true })
    const fixesFolder = folder.addFolder({ title: 'Anti-flatness fixes', expanded: true })
    const rebuildBusy = () => void stage.runBusy('Rebuilding treeline…', () => rebuildLayout())
    const setAllFixes = (val: boolean) => {
      for (const key of Object.keys(FIXES) as Fix[]) fixes[key] = val
      fixesFolder.refresh()
      syncSwitches()
      rebuildBusy()
    }
    fixesFolder.addButton({ title: 'All fixes' }).on('click', () => setAllFixes(true))
    fixesFolder.addButton({ title: 'Flat baseline' }).on('click', () => setAllFixes(false))
    for (const [key, label] of Object.entries(FIXES)) {
      fixesFolder.addBinding(fixes, key as Fix, { label }).on('change', () => {
        syncSwitches()
        rebuildBusy()
      })
    }

    const distFolder = folder.addFolder({ title: 'Corridor & Distances', expanded: true })
    const nearBinding = distFolder.addBinding(settings, 'near', { label: 'Near (m)', min: 80, max: 500, step: 5 })
    const midBinding = distFolder.addBinding(settings, 'mid', { label: 'Mid (m)', min: 150, max: 700, step: 5 })
    const farBinding = distFolder.addBinding(settings, 'far', { label: 'Far (m)', min: 250, max: 900, step: 5 })
    const fadeBinding = distFolder.addBinding(settings, 'fade', { label: 'Ahead dissolve (m)', min: 50, max: 500, step: 5 })
    const sizeBinding = distFolder.addBinding(settings, 'size', { label: 'Tree size', min: 0.4, max: 2.0, step: 0.05 })
    const speedBinding = distFolder.addBinding(settings, 'speed', { label: 'Speed (m/s)', min: 0, max: 60, step: 1 })
    const contextBinding = distFolder.addBinding(settings, 'context', { label: 'Buildings, deck & real trees' })

    for (const b of [nearBinding, midBinding, farBinding, fadeBinding, sizeBinding]) {
      b.on('change', () => rebuildBusy())
    }
    contextBinding.on('change', () => syncSwitches())
    speedBinding.on('change', () => {
      // Speed applies smoothly inside update().
    })

    syncLighting()
    syncSwitches()
    rebuildLayout()
    stage.applyPreset(PRESETS[0])

    let travel = 0
    return {
      presets: PRESETS,
      onHourChange: syncLighting,
      stats: () => `${cardCount} cards · 1 draw · baked ${bakeMs.toFixed(0)} ms`,
      update(dt) {
        travel += settings.speed * dt
        corridor.position.z = -(travel % PERIOD)
      },
      dispose() {
        folder.dispose()
        line.colour.dispose()
        line.normal.dispose()
        material.dispose()
        for (const a of assets) {
          a.near.foliage.dispose()
          a.near.bark.dispose()
        }
        kit.dispose()
      },
    }
  },
}
