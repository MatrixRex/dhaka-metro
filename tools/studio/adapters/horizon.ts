// Studio Workbench prototype adapter: meshless ray-cast Dhaka buildings & 3D tree canopy
// driven by a World Map RGBA mask, with a live distance slider and no real building meshes.
import * as T from 'three'
import { buildConfigFolder } from '../../../src/editor/panel'
import { getConfig, subscribe, updateConfig } from '../../../src/editor/store'
import {
  loadCachedHorizonMask,
  loadWorldMapMaskInput,
  rasterizeWorldMapMask,
  saveHorizonMaskToDisk,
  worldToMaskUV,
} from '../../../src/horizon/mask'
import { HorizonPass } from '../../../src/horizon/shader'
import type { HorizonMaskResult } from '../../../src/horizon/types'
import { line6 } from '../../../src/route'
import type { CameraPreset, StudioAdapter } from './types'

function stationPreset(label: string, stationName: string, eyeHeight: number, lookAheadM: number, sideOffsetM = 0): CameraPreset {
  const st = line6.stations.find((s) => s.en === stationName) ?? line6.stations[12]
  const f = line6.frame(st.at)
  const rx = -f.dirZ
  const rz = f.dirX
  const ex = f.x + rx * sideOffsetM
  const ez = f.z + rz * sideOffsetM
  const tx = ex + f.dirX * lookAheadM + rx * (sideOffsetM === 0 ? 45 : -sideOffsetM * 0.6)
  const tz = ez + f.dirZ * lookAheadM + rz * (sideOffsetM === 0 ? 45 : -sideOffsetM * 0.6)
  return {
    label,
    eye: [ex, eyeHeight, ez],
    target: [tx, Math.max(4, eyeHeight - 6), tz],
    fov: 52,
  }
}

const PRESETS: CameraPreset[] = [
  stationPreset('Shahbagh (Trees + City)', 'Shahbagh', 15, 220, 0),
  stationPreset('Farmgate (Dense Mix)', 'Farmgate', 15, 240, 0),
  stationPreset('Mirpur 10 (Urban)', 'Mirpur 10', 15, 260, 0),
  stationPreset('High Overview', 'Shahbagh', 115, 340, -140),
  stationPreset('Uttara (Water + Outskirts)', 'Uttara South', 42, 260, 40),
]

/** Builds a lightweight concrete viaduct ribbon along Line 6 for viaduct-height scale & depth occlusion testing. */
function buildViaductRibbon(): T.Mesh {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const deckY = 10.2
  const halfW = 4.6
  const step = 20
  let v = 0

  for (let s = line6.start; s <= line6.length; s += step) {
    const f = line6.frame(s)
    const rx = -f.dirZ
    const rz = f.dirX
    positions.push(
      f.x - rx * halfW,
      deckY,
      f.z - rz * halfW,
      f.x + rx * halfW,
      deckY,
      f.z + rz * halfW,
    )
    normals.push(0, 1, 0, 0, 1, 0)
    if (v > 0) {
      const a = v - 2
      const b = v - 1
      const c = v
      const d = v + 1
      indices.push(a, c, b, b, c, d)
    }
    v += 2
  }

  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  geo.setIndex(indices)
  geo.computeBoundingSphere()

  const mat = new T.MeshStandardMaterial({
    color: 0x9b968d,
    roughness: 0.9,
    metalness: 0.05,
    side: T.DoubleSide,
  })
  const mesh = new T.Mesh(geo, mat)
  mesh.name = 'horizon-viaduct-ribbon'
  mesh.receiveShadow = true
  return mesh
}

/** Creates a small corner 2D minimap showing the rasterized World Map mask + live camera dot & view cone. */
function createMaskMinimap(
  viewport: HTMLElement,
  getMask: () => HorizonMaskResult,
  onTeleport: (wx: number, wz: number) => void,
) {
  const wrap = document.createElement('div')
  wrap.style.cssText = [
    'position:absolute',
    'left:14px',
    'bottom:46px',
    'z-index:12',
    'background:rgba(12,15,20,0.86)',
    'border:1px solid rgba(255,255,255,0.16)',
    'border-radius:8px',
    'padding:6px',
    'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
    'backdrop-filter:blur(6px)',
    'user-select:none',
    'font:11px/1.3 Inter,system-ui,sans-serif',
    'color:#d8dee9',
  ].join(';')

  const header = document.createElement('div')
  header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:8px;'
  header.innerHTML =
    '<span style="font-weight:600;color:#eef2f7">World Map Mask</span>' +
    '<span style="font-size:10px;opacity:0.8"><b style="color:#ff6b6b">R</b> Bldg · <b style="color:#51cf66">G</b> Trees · <b style="color:#4dabf7">B</b> Water</span>'
  wrap.appendChild(header)

  const W = 132
  const H = 248
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  cv.style.cssText = `width:${W}px;height:${H}px;display:block;border-radius:4px;cursor:crosshair;background:#0b0e13;`
  cv.title = 'Click anywhere on the World Map mask to teleport camera there'
  wrap.appendChild(cv)

  const baseCv = document.createElement('canvas')
  baseCv.width = W
  baseCv.height = H
  const baseCtx = baseCv.getContext('2d')!
  const ctx = cv.getContext('2d')!

  const rebuildBase = () => {
    const mask = getMask()
    const { width: mw, height: mh } = mask.stats
    const img = baseCtx.createImageData(W, H)
    const dst = img.data
    const src = mask.rgba
    for (let y = 0; y < H; y++) {
      const sy = Math.min(mh - 1, Math.floor((y / H) * mh))
      for (let x = 0; x < W; x++) {
        const sx = Math.min(mw - 1, Math.floor((x / W) * mw))
        const si = (sy * mw + sx) * 4
        const di = (y * W + x) * 4
        const r = src[si]
        const g = src[si + 1]
        const b = src[si + 2]
        const a = src[si + 3]
        // Subtle charcoal base for mapped area, darker outside, bright RGB for features.
        const bg = a > 128 ? 22 : 10
        dst[di] = Math.min(255, bg + Math.round(r * 1.15))
        dst[di + 1] = Math.min(255, bg + Math.round(g * 0.95))
        dst[di + 2] = Math.min(255, bg + Math.round(b * 1.1))
        dst[di + 3] = 255
      }
    }
    baseCtx.putImageData(img, 0, 0)

    // Overlay the Line 6 route path in faint white.
    baseCtx.strokeStyle = 'rgba(255,255,255,0.45)'
    baseCtx.lineWidth = 1.2
    baseCtx.beginPath()
    for (let s = line6.start; s <= line6.length; s += 80) {
      const f = line6.frame(s)
      const [u, v] = worldToMaskUV(f.x, f.z, mask.bounds)
      const px = u * W
      const py = v * H
      if (s === line6.start) baseCtx.moveTo(px, py)
      else baseCtx.lineTo(px, py)
    }
    baseCtx.stroke()
  }

  const onClick = (ev: MouseEvent) => {
    const rect = cv.getBoundingClientRect()
    const u = (ev.clientX - rect.left) / Math.max(1, rect.width)
    const v = (ev.clientY - rect.top) / Math.max(1, rect.height)
    const b = getMask().bounds
    onTeleport(b.minX + u * (b.maxX - b.minX), b.minZ + v * (b.maxZ - b.minZ))
  }
  cv.addEventListener('click', onClick)
  viewport.appendChild(wrap)
  rebuildBase()

  return {
    rebuildBase,
    setVisible(on: boolean) {
      wrap.style.display = on ? '' : 'none'
    },
    drawCamera(wx: number, wz: number, fwdX: number, fwdZ: number, startDist: number) {
      if (wrap.style.display === 'none') return
      const mask = getMask()
      ctx.drawImage(baseCv, 0, 0)
      const [u, v] = worldToMaskUV(wx, wz, mask.bounds)
      const px = u * W
      const py = v * H

      // Start-distance circle on minimap.
      if (startDist > 5) {
        const rx = (startDist / Math.max(1, mask.bounds.maxX - mask.bounds.minX)) * W
        const ry = (startDist / Math.max(1, mask.bounds.maxZ - mask.bounds.minZ)) * H
        ctx.strokeStyle = 'rgba(180,230,255,0.7)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2)
        ctx.stroke()
      }

      // View direction wedge.
      const ang = Math.atan2(fwdZ, fwdX)
      ctx.fillStyle = 'rgba(255,220,100,0.32)'
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.arc(px, py, 20, ang - 0.45, ang + 0.45)
      ctx.closePath()
      ctx.fill()

      // Camera marker dot.
      ctx.fillStyle = '#ffd43b'
      ctx.strokeStyle = '#0b0e13'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(px, py, 3.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    },
    dispose() {
      cv.removeEventListener('click', onClick)
      wrap.remove()
    },
  }
}

export const adapter: StudioAdapter = {
  id: 'horizon',
  label: 'Horizon Raycast',
  group: 'Shaders',
  summary: 'Meshless ray-cast buildings & 3D tree canopy masked from World Map (distance prototype)',
  cameraMode: 'fly',
  hideGround: true,
  async mount(stage, panel) {
    let maskSource: 'disk cache' | 'mapdata' | 'corridor' = 'disk cache'
    let mask: HorizonMaskResult = await stage.runBusy('Loading World Map mask…', async () => {
      const cached = await loadCachedHorizonMask()
      if (cached) {
        maskSource = 'disk cache'
        return cached
      }
      const loaded = await loadWorldMapMaskInput()
      maskSource = loaded.source
      const built = rasterizeWorldMapMask(loaded.input)
      // Persist to public/route/horizon-mask.bin.gz so future reloads load straight from disk.
      void saveHorizonMaskToDisk(built)
      return built
    })

    const pass = new HorizonPass(mask)
    stage.adapterRoot.add(pass.mesh)

    const viaduct = buildViaductRibbon()
    stage.adapterRoot.add(viaduct)

    const initialCfg = getConfig('horizon')
    const ui = {
      distance: initialCfg.startDist,
      renderScale: initialCfg.renderScale,
      dofBlur: initialCfg.dofBlur,
      station: 'Shahbagh',
      viaductRibbon: true,
      guideRing: true,
      minimap: true,
    }

    let syncingUi = false
    const setDistance = (m: number) => {
      ui.distance = m
      syncingUi = true
      updateConfig('horizon', { startDist: m })
      syncingUi = false
      distBinding.refresh()
    }
    const setScale = (s: number) => {
      ui.renderScale = s
      syncingUi = true
      updateConfig('horizon', { renderScale: s })
      syncingUi = false
      scaleBinding.refresh()
    }

    const quickFolder = panel.addFolder({ title: 'Prototype Controls', expanded: true })
    const distBinding = quickFolder
      .addBinding(ui, 'distance', {
        label: 'Start Distance (m)',
        min: 0,
        max: 1500,
        step: 5,
      })
      .on('change', (ev: { value: number }) => {
        if (!syncingUi) updateConfig('horizon', { startDist: ev.value })
      })

    const scaleBinding = quickFolder
      .addBinding(ui, 'renderScale', {
        label: 'Render Scale',
        min: 0.25,
        max: 1.0,
        step: 0.05,
      })
      .on('change', (ev: { value: number }) => {
        if (!syncingUi) updateConfig('horizon', { renderScale: ev.value })
      })

    const dofBinding = quickFolder
      .addBinding(ui, 'dofBlur', {
        label: 'DOF Blur (px)',
        min: 0,
        max: 10,
        step: 0.25,
      })
      .on('change', (ev: { value: number }) => {
        if (!syncingUi) updateConfig('horizon', { dofBlur: ev.value })
      })

    const unsubStore = subscribe('horizon', (cfg) => {
      syncingUi = true
      if (cfg.startDist !== ui.distance) {
        ui.distance = cfg.startDist
        distBinding.refresh()
      }
      if (cfg.renderScale !== ui.renderScale) {
        ui.renderScale = cfg.renderScale
        scaleBinding.refresh()
      }
      if (cfg.dofBlur !== ui.dofBlur) {
        ui.dofBlur = cfg.dofBlur
        dofBinding.refresh()
      }
      syncingUi = false
    })

    const scaleButtons = quickFolder.addFolder({ title: 'Quick Render Scale', expanded: false })
    scaleButtons.addButton({ title: '100% (Full Res)' }).on('click', () => setScale(1.0))
    scaleButtons.addButton({ title: '70% (2× fewer px)' }).on('click', () => setScale(0.7))
    scaleButtons.addButton({ title: '50% (4× fewer px)' }).on('click', () => setScale(0.5))
    scaleButtons.addButton({ title: '35% (8× fewer px)' }).on('click', () => setScale(0.35))

    const distButtons = quickFolder.addFolder({ title: 'Quick Distances', expanded: true })
    distButtons.addButton({ title: '0 m (Inspect Close)' }).on('click', () => setDistance(0))
    distButtons.addButton({ title: '150 m (Tree Range)' }).on('click', () => setDistance(150))
    distButtons.addButton({ title: '350 m (Mid Range)' }).on('click', () => setDistance(350))
    distButtons.addButton({ title: '750 m (Far Skyline)' }).on('click', () => setDistance(750))

    const stationOptions = Object.fromEntries(line6.stations.map((s) => [s.en, s.en]))
    quickFolder
      .addBinding(ui, 'station', { label: 'Jump Station', options: stationOptions })
      .on('change', (ev: { value: string }) => {
        const preset = stationPreset(ev.value, ev.value, 15, 220, 0)
        stage.applyPreset(preset)
      })

    quickFolder
      .addBinding(ui, 'viaductRibbon', { label: 'Viaduct Deck Ref' })
      .on('change', (ev: { value: boolean }) => {
        viaduct.visible = ev.value
      })

    quickFolder
      .addBinding(ui, 'guideRing', { label: 'Distance Guide Ring' })
      .on('change', (ev: { value: boolean }) => {
        pass.setShowRing(ev.value)
      })

    const viewport = stage.renderer.domElement.parentElement ?? document.body
    const minimap = createMaskMinimap(
      viewport,
      () => mask,
      (wx, wz) => {
        const y = Math.max(15, stage.camera.position.y)
        stage.setPose([wx, y, wz], [wx + 120, Math.max(4, y - 8), wz + 120], stage.camera.fov)
      },
    )

    quickFolder
      .addBinding(ui, 'minimap', { label: 'World Map Minimap' })
      .on('change', (ev: { value: boolean }) => {
        minimap.setVisible(ev.value)
      })

    quickFolder.addButton({ title: 'Rebuild & Save Mask from World Map' }).on('click', () => {
      void stage.runBusy('Re-rasterizing & saving World Map mask…', async () => {
        const loaded = await loadWorldMapMaskInput()
        const next = rasterizeWorldMapMask(loaded.input)
        const saved = await saveHorizonMaskToDisk(next)
        maskSource = saved ? 'disk cache' : loaded.source
        const prevTex = mask.texture
        mask = next
        pass.setMask(next)
        prevTex.dispose()
        minimap.rebuildBase()
      })
    })

    const configFolder = buildConfigFolder(panel, 'horizon', { expanded: true })

    // Place camera at Shahbagh viaduct on first mount if no saved pose overrides it.
    stage.applyPreset(PRESETS[0])

    const fwd = new T.Vector3()
    const syncAll = () => {
      pass.prepareFrame(stage.renderer, stage.scene, stage.camera, stage.sun, stage.ambient, stage.fog.density)
    }
    syncAll()

    return {
      presets: PRESETS,
      onHourChange: syncAll,
      update() {
        syncAll()
        fwd.set(0, 0, -1).applyQuaternion(stage.camera.quaternion)
        minimap.drawCamera(
          stage.camera.position.x + stage.atmosphere.uOrigin.value.x,
          stage.camera.position.z + stage.atmosphere.uOrigin.value.z,
          fwd.x,
          fwd.z,
          ui.distance,
        )
      },
      stats() {
        const s = mask.stats
        const r = pass.getRenderInfo()
        const pct = Math.round(r.scale * 100)
        return `2 tris · 1 draw · ray ${r.rayW}×${r.rayH} (${pct}%) · start ${Math.round(ui.distance)} m · mask ${s.width}×${s.height} (${maskSource}, ${s.rasterMs.toFixed(0)} ms)`
      },
      dispose() {
        unsubStore()
        minimap.dispose()
        configFolder.dispose()
        quickFolder.dispose()
        mask.texture.dispose()
        pass.dispose()
      },
    }
  },
}
