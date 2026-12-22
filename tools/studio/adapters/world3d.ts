// Studio Workbench adapter: World 3D. The baked Line 6 world, drawn by the game's own scenery(),
// under the Studio's free-fly camera. Edit and bake in the World Map, then look at the result here.
// Reload re-reads the bake without restarting the Studio.
import { line6 } from '../../../src/route'
import { nearestChainage, viewPose } from '../../../src/worldmap/goto.ts'
import { placeOf } from '../traffic-model'
import { takeHomeView } from '../world3d/home'
import { isLayerShown } from '../world3d/layers'
import { addLayerFolder } from '../world3d/layers-panel'
import { createTrafficPanel, type TrafficPanel } from '../world3d/traffic-panel'
import { MountAborted, createWorld3d, type Resolution, type World3d } from '../world3d/world'
import { activeAdapterId, requestMapView, switchStudioAdapter, takeView } from '../world3d/target'
import type { CameraPose, StudioAdapter } from './types'

/** The latest mount; an earlier one still loading gives up when it sees it is no longer the latest. */
let latest = 0
/** Ends when the previous mount has finished or given up, so that two never build at once. */
let previous: Promise<unknown> = Promise.resolve()

const isPose = (p: CameraPose | undefined): p is CameraPose =>
  !!p && [...p.eye, ...p.target].every((n) => Number.isFinite(n)) && Number.isFinite(p.fov)

export const adapter: StudioAdapter = {
  id: 'world3d',
  label: 'World 3D',
  group: 'World & Infra',
  summary: 'The baked Line 6 world with the game\'s own scenery under a free-fly camera',
  cameraMode: 'fly',
  hideGround: true,
  async mount(stage, panel, _pane, savedPose) {
    const mine = ++latest
    const current = () => mine === latest && (activeAdapterId() ?? 'world3d') === 'world3d'
    const wait = previous
    let release!: () => void
    previous = new Promise<void>((resolve) => (release = resolve))

    const state = {
      status: 'Starting…',
      station: (line6.stations.find((s) => s.en === 'Mirpur 10') ?? line6.stations[0]).at,
      chainage: 6900,
      x: 0,
      z: 0,
      resolution: 'game' as Resolution,
    }
    const folder = panel.addFolder({ title: 'Baked world', expanded: true })
    folder.addBinding(state, 'status', { label: 'Status', readonly: true, multiline: true, rows: 3 })

    let world: World3d | null = null
    let trafficPanel: TrafficPanel | null = null
    let closeLayers: (() => void) | null = null
    let onKey: ((e: KeyboardEvent) => void) | null = null
    const close = () => {
      if (onKey) window.removeEventListener('keydown', onKey)
      onKey = null
      closeLayers?.()
      closeLayers = null
      trafficPanel?.dispose()
      trafficPanel = null
      world?.dispose()
      world = null
    }
    try {
      await wait.catch(() => undefined)
      if (!current()) throw new MountAborted()

      const asked = takeHomeView()
      const view = takeView()
      const home = asked && !view
      const fallback = line6.stations.find((s) => s.en === 'Mirpur 10') ?? line6.stations[0]
      const f0 = line6.frame(fallback.at)
      const pose: CameraPose = view
        ? { ...viewPose(view), mode: 'fly' }
        : isPose(savedPose) && !home
          ? { ...savedPose, mode: 'fly' }
          : { ...viewPose({ x: f0.x, z: f0.z, chainage: fallback.at }), mode: 'fly' }
      const start = view ? view.chainage : nearestChainage(pose.eye[0], pose.eye[2])

      world = await createWorld3d(
        stage,
        start,
        (text) => {
          state.status = text
          folder.refresh()
        },
        current,
      )
      const live = world
      let shown = -1
      const report = () => {
        if (live.left === shown) return
        shown = live.left
        state.status = shown
          ? `Streaming… ${shown} left`
          : 'Ready. Differences from the game: no train, station spot lights, lamp glare or reflection probes; streaming follows the camera; traffic runs.'
        folder.refresh()
      }
      report()

      const jump = (x: number, z: number, chainage: number) => {
        const p = viewPose({ x, z, chainage })
        stage.setPose(p.eye, p.target, p.fov)
      }
      const go = panel.addFolder({ title: 'Jump to', expanded: true })
      go.addBinding(state, 'station', {
        label: 'Station',
        options: Object.fromEntries(line6.stations.map((s) => [s.en, s.at])),
      }).on('change', (ev: { value: number }) => {
        const f = line6.frame(ev.value)
        jump(f.x, f.z, ev.value)
      })
      go.addBinding(state, 'chainage', { label: 'Chainage m', step: 10, min: 0, max: Math.floor(line6.length) })
      go.addButton({ title: 'Go to chainage' }).on('click', () => {
        const f = line6.frame(Math.min(line6.length, Math.max(0, state.chainage)))
        jump(f.x, f.z, state.chainage)
      })
      go.addBinding(state, 'x', { label: 'x m', step: 1 })
      go.addBinding(state, 'z', { label: 'z m', step: 1 })
      go.addButton({ title: 'Go to x, z' }).on('click', () => jump(state.x, state.z, nearestChainage(state.x, state.z)))

      closeLayers = addLayerFolder(panel, () => live.applyLayers())

      const traffic = (trafficPanel = await createTrafficPanel(stage, panel, live))
      if (!current()) throw new MountAborted()

      const options = panel.addFolder({ title: 'View', expanded: true })
      options.addButton({ title: 'Reload baked world' }).on('click', () => void switchStudioAdapter('world3d'))
      const viewOnMap = () => requestMapView(traffic.mapPoint())
      options.addButton({ title: 'View on map (G)' }).on('click', viewOnMap)
      onKey = (e: KeyboardEvent) => {
        const t = e.target as HTMLElement | null
        if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'g') return
        e.preventDefault()
        viewOnMap()
      }
      window.addEventListener('keydown', onKey)
      options
        .addBinding(state, 'resolution', {
          label: 'Resolution',
          options: { 'Game cap (1.65x, 3.1 MP)': 'game', 'Lower (75% of the cap)': 'low', 'Studio default': 'studio' },
        })
        .on('change', (ev: { value: Resolution }) => live.setResolution(ev.value))

      return {
        pose: home && traffic.presets.length ? { ...traffic.presets[0], fov: traffic.presets[0].fov!, mode: 'fly' } : pose,
        presets: traffic.presets,
        save: () => traffic.save(),
        update(dt) {
          // Under the 2D marks editor the world and its traffic stand still.
          if (traffic.editing) return traffic.update(dt)
          live.update(dt)
          live.overlays.visible = isLayerShown('traffic')
          traffic.update(dt)
          report()
        },
        onHourChange() {
          live.setLight()
        },
        stats() {
          if (traffic.editing) return traffic.stats()
          const p = live.position
          const place = placeOf(p.x, p.z)
          const lod = live.lod()
          const n = (c: { near: number; mid: number; far: number }) => `${c.near}/${c.mid}/${c.far}`
          return `${place.km} · ${place.station} ${Math.round(place.away)} m · bld ${n(lod.buildings)} · trees ${n(lod.trees)} · veh ${n(lod.vehicles)} · ${live.frameMs.toFixed(1)} ms · ${traffic.stats()}`
        },
        dispose: close,
      }
    } catch (error) {
      close()
      if (error instanceof MountAborted) return { dispose() {} }
      throw error
    } finally {
      release()
    }
  },
}
