// The baked Line 6 world in the Studio: the game's own scenery() on the shared stage, with the few
// things src/world.ts does around it (origin rebasing, station hall boxes, moving things, shadow
// blocks, street lamps). Not here, on purpose: the train, cab, probes, HUD, station spot lights,
// lamp glare sprites and reflection probes. Streaming follows the camera instead of the train.
import '@fontsource/noto-sans-bengali/bengali-700.css'
import * as T from 'three'
import { bend } from '../../../src/guideway'
import { atmosphere } from '../../../src/env/atmosphere'
import { envNoise } from '../../../src/env/noise'
import { type View } from '../../../src/kits'
import { getActiveQuality, logicalProjScale, setActiveQuality } from '../../../src/lod/index.ts'
import { night } from '../../../src/nightlight'
import { line6 } from '../../../src/route'
import { bulbs, scenery } from '../../../src/scenery'
import { createShadowScene } from '../../../src/shadowproxy'
import { stations } from '../../../src/sim'
import { createStreetLights, lampRoadsFromNetwork } from '../../../src/streetlights'
import { roadsOf } from '../../../src/traffic'
import { nearestChainage } from '../../../src/worldmap/goto.ts'
import { footbridgeSites } from '../../../src/footbridges.data'
import { landmarkSites } from '../../../src/landmarks.data'
import { viaductSections } from '../../../src/viaduct.sections.data'
import { wallSites } from '../../../src/walls.data'
import type { StudioStage } from '../adapters/types'
import { leaseKit, markShared } from './kit'
import { createLayerApplier, isLayerShown } from './layers'
import { createTimings } from './timings'

export type Resolution = 'game' | 'low' | 'studio'

/** What the game itself caps its pixel ratio at: 1.65, and 3.1 million pixels. */
const GAME_RATIO = 1.65
const GAME_PIXELS = 3.1e6

/** Raised when the mount stopped being the current one while it was loading. */
export class MountAborted extends Error {
  constructor() {
    super('World 3D was closed while it was loading.')
  }
}

declare global {
  interface Window {
    metroProgress: (percent: number, stage: string, detail?: string) => void
  }
}

// src/loading.ts reports to the game's loading screen; the Studio listens instead.
let progressSink: ((percent: number, label: string, detail?: string) => void) | null = null
function installProgress() {
  window.metroProgress ??= (percent, label, detail) => progressSink?.(percent, label, detail)
}

/**
 * Some of the game's materials (water, with its shore map) keep their uniforms in userData, where
 * the stage does not look: their textures are freed here, but never the shared ones.
 */
function freeUniformTextures(root: T.Object3D) {
  const keep = new Set<unknown>([envNoise(), ...Object.values(atmosphere).map((u) => u.value)])
  const done = new Set<T.Texture>()
  root.traverse((o) => {
    const material = (o as T.Mesh).material as T.Material | T.Material[] | undefined
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      if (m.userData.shared) continue
      const uniforms = m.userData.uniforms as Record<string, { value: unknown }> | undefined
      for (const u of Object.values(uniforms ?? {})) {
        const texture = u.value
        if (texture instanceof T.Texture && !texture.userData.shared && !keep.has(texture) && !done.has(texture)) {
          done.add(texture)
          texture.dispose()
        }
      }
    }
  })
}

const lampBase = new WeakMap<T.MeshBasicMaterial, { base: T.Color; day: number; night: number }>()

/** The baked arrays the game modules already hold, refilled in place from a fresh read of the files. */
async function rereadBaked() {
  const stamp = Date.now()
  const [footbridges, landmarks, sections, walls] = await Promise.all([
    import(/* @vite-ignore */ '/src/footbridges.data.ts?t=' + stamp),
    import(/* @vite-ignore */ '/src/landmarks.data.ts?t=' + stamp),
    import(/* @vite-ignore */ '/src/viaduct.sections.data.ts?t=' + stamp),
    import(/* @vite-ignore */ '/src/walls.data.ts?t=' + stamp),
  ])
  footbridgeSites.splice(0, footbridgeSites.length, ...footbridges.footbridgeSites)
  landmarkSites.splice(0, landmarkSites.length, ...landmarks.landmarkSites)
  viaductSections.splice(0, viaductSections.length, ...sections.viaductSections)
  wallSites.splice(0, wallSites.length, ...walls.wallSites)
}

export async function createWorld3d(
  stage: StudioStage,
  start: number,
  onProgress: (text: string) => void,
  isCurrent: () => boolean = () => true,
) {
  const { renderer, camera } = stage
  const cleanups: (() => void)[] = []
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const undo of cleanups.reverse()) {
      try {
        undo()
      } catch (error) {
        console.error('[world3d] cleanup failed:', error)
      }
    }
  }
  const check = () => {
    if (!isCurrent()) throw new MountAborted()
  }

  try {
    installProgress()
    progressSink = (percent, label, detail) => onProgress(`${label}${detail ? ' · ' + detail : ''} (${Math.round(percent)}%)`)
    cleanups.push(() => (progressSink = null))

    const timings = createTimings()
    onProgress('Building the shared models…')
    const lease = await leaseKit(stage, timings.mark)
    timings.mark('leaseKit: ready')
    cleanups.push(() => lease.close())
    check()

    onProgress('Loading station lettering…')
    await document.fonts.load('bold 24px "Noto Sans Bengali"', stations.map((s) => s.bn).join(''))
    timings.mark('station lettering font')
    check()

    onProgress('Reading the baked map data…')
    await rereadBaked()
    timings.mark('rereadBaked')
    check()

    const quality = getActiveQuality()
    cleanups.push(() => void setActiveQuality(quality))
    setActiveQuality(stage.getQuality())

    // Built detached; attached to the stage once everything is ready.
    const holder = new T.Group()
    holder.name = 'World 3D'
    const worldRoot = new T.Group()
    holder.add(worldRoot)
    const origin = new T.Vector3()
    const clock = {
      get hour() {
        return stage.getHour()
      },
    }
    const {
      updateScene,
      corridor,
      roads,
      viaduct,
      vehicles,
      traffic,
      buildings,
      setStationDebug,
      stationLodCounts,
      linePending,
      trafficDebug,
    } = await scenery(
      holder as unknown as T.Scene,
      worldRoot,
      start,
      Promise.resolve(lease.kit),
      clock,
      undefined,
      undefined,
      timings.mark,
      // The nearest content only: the rest is streamed frame by frame once the world is shown.
      true,
    )
    check()
    cleanups.push(() => {
      lease.kit.fleet.removeFromParent()
      roads?.dispose()
      viaduct?.dispose()
      holder.traverse((o) => (o as T.InstancedMesh).isInstancedMesh && (o as T.InstancedMesh).dispose())
      markShared(lease.kit)
      freeUniformTextures(holder)
      stage.clearAdapter(holder)
    })

    // Debug drawing over the world, in surveyed metres; never picked (worldRoot.raycast).
    const overlays = new T.Group()
    worldRoot.add(overlays)

    const shadowMap = renderer.shadowMap
    const drawShadows = shadowMap.render
    const casters = createShadowScene(renderer, stage.scene, worldRoot, corridor)
    cleanups.push(() => {
      shadowMap.render = drawShadows
      casters.dispose()
    })
    timings.mark('shadow scene')
    // Picking: the buildings' own geometry is freed after upload, so only the shadow blocks answer.
    const blocks = worldRoot.children.find((c) => c.name === 'Shadow casters')
    ;(worldRoot as unknown as { raycast: (r: T.Raycaster, hits: T.Intersection[]) => boolean }).raycast = (raycaster, hits) => {
      if (blocks && isLayerShown('buildings')) raycaster.intersectObject(blocks, true, hits)
      return false
    }

    // Lamps, lit strips and the lenses of street lamps go past white at night.
    const lamps: T.MeshBasicMaterial[] = []
    const lampFor = (material: T.MeshBasicMaterial, day: number, nightLevel: number) => {
      if (!lampBase.has(material)) lampBase.set(material, { base: material.color.clone(), day, night: nightLevel })
      lamps.push(material)
    }
    const applyLamps = () => {
      for (const m of lamps) {
        const { base, day, night: dark } = lampBase.get(m)!
        m.color.copy(base).multiplyScalar(T.MathUtils.lerp(day, dark, night.uLamps.value))
      }
    }
    lampFor(bulbs, 1.5, 4.5)
    cleanups.push(() => {
      const own = lampBase.get(bulbs)
      if (own) bulbs.color.copy(own.base)
    })
    const newNetwork = roads?.mode === 'new' ? roads.network : undefined
    const street = createStreetLights(
      worldRoot,
      corridor,
      newNetwork ? lampRoadsFromNetwork(newNetwork) : roadsOf(corridor),
      lampFor,
      newNetwork ? roads!.sections.groundAt : undefined,
    )
    let lampLevel = NaN
    timings.mark('street lamps')

    // The hall of each of the two nearest stations, for the lamp light.
    const halls = night.uStationBox.value.map((m) => m.clone())
    cleanups.push(() => night.uStationBox.value.forEach((m, i) => m.copy(halls[i])))
    const hall = new T.Matrix4(),
      up = new T.Vector3(0, 1, 0),
      one = new T.Vector3(1, 1, 1),
      centre = new T.Vector3(),
      turned = new T.Quaternion()
    function placeHalls(p: number) {
      const near = [...stations].sort((a, b) => Math.abs(p - a.at + 60) - Math.abs(p - b.at + 60))
      for (let i = 0; i < 2; i++) {
        const f = bend(2.15, 60 - near[i].at)
        centre.set(f.x, 0, f.z).sub(origin)
        hall.compose(centre, turned.setFromAxisAngle(up, f.heading), one)
        night.uStationBox.value[i].copy(hall).invert()
      }
    }

    function rebase(x: number, z: number) {
      origin.set(Math.round(x), 0, Math.round(z))
      stage.setOrigin(origin.x, origin.z)
      worldRoot.position.copy(origin).negate()
      vehicles.setOrigin(origin)
      roads?.setOrigin(origin)
      viaduct?.setOrigin(origin)
    }
    cleanups.push(() => stage.setOrigin(0, 0))
    const first = line6.frame(start)
    rebase(first.x, first.z)

    const host = renderer.domElement.parentElement!
    const seen: View = { eye: new T.Vector3(), frustum: new T.Frustum(), projScale: 1 }
    const clip = new T.Matrix4(),
      shift = new T.Matrix4()
    function present(dt: number) {
      camera.updateMatrixWorld()
      seen.eye.copy(camera.position).add(origin)
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      seen.frustum.setFromProjectionMatrix(clip.multiply(shift.makeTranslation(-origin.x, 0, -origin.z)))
      seen.projScale = logicalProjScale(T.MathUtils.degToRad(camera.fov), host.clientHeight || innerHeight)
      return traffic.present(seen, dt)
    }

    // Resolution: the game's own cap by default.
    const studioRatio = renderer.getPixelRatio()
    let resolution: Resolution = 'game',
      lastArea = 0
    cleanups.push(() => {
      renderer.setPixelRatio(studioRatio)
      stage.resize()
    })
    function applyResolution() {
      const w = host.clientWidth || innerWidth,
        h = host.clientHeight || innerHeight
      lastArea = w * h
      const cap = Math.min(devicePixelRatio, GAME_RATIO, Math.sqrt(GAME_PIXELS / (w * h)))
      const ratio = resolution === 'studio' ? studioRatio : resolution === 'low' ? cap * 0.75 : cap
      renderer.setPixelRatio(ratio)
      stage.resize()
    }
    applyResolution()

    let at = start,
      lastX = Infinity,
      lastZ = Infinity,
      jumping = false,
      qualityNow = stage.getQuality(),
      frameMs = 16.7
    traffic.setQuality(setActiveQuality(qualityNow))
    vehicles.setLight(stage.getDayState())

    onProgress('Putting up the buildings…')
    let pieces = 0
    // The building workers answer nothing once the lease is closed, so the wait must also watch for that.
    let watch: ReturnType<typeof setInterval> | undefined
    await Promise.race([
      buildings.load(start, camera.far, async (left) => {
        pieces = Math.max(pieces, left)
        onProgress(`Putting up the buildings · ${left} blocks left`)
      }),
      new Promise<never>((_, reject) => {
        watch = setInterval(() => isCurrent() || reject(new MountAborted()), 250)
      }),
    ]).finally(() => clearInterval(watch))
    timings.mark(`buildings.load (${pieces} pieces)`)
    check()

    const applyLayers = createLayerApplier({ holder, world: worldRoot, fleet: lease.kit.fleet, viaduct: viaduct?.root })
    cleanups.push(() => (lease.kit.fleet.visible = true))

    function stream(budget: number, dt: number, allCasters = budget === Infinity) {
      const range = stage.getShadowRange()
      placeHalls(at)
      updateScene(at, camera.far, budget)
      viaduct?.updateLod(camera, origin)
      present(dt)
      street.update(at)
      if (casters.update(at, range, allCasters)) stage.invalidateShadows()
      // After everything that streams or shows itself, and before the frame is drawn.
      applyLayers()
    }

    /** Pieces still to be streamed around here. */
    const pendingHere = () =>
      (roads?.pending(at) ?? 0) + (viaduct?.pending(at) ?? 0) + linePending(at) + buildings.pending(at)
    // Zero once everything around the first view is in; later streaming is not reported.
    let left = pendingHere()

    // The first frames compile shaders and upload what was built: the table waits for them.
    let drawn = 0,
      smooth = 0,
      previousFrame = 0,
      attached = 0
    function watchFirstFrames() {
      if (drawn < 0) return
      const now = performance.now()
      if (drawn === 1) timings.mark('first view (first frame: shader compile + GPU upload)')
      if (drawn) smooth = now - previousFrame < 40 ? smooth + 1 : 0
      previousFrame = now
      drawn++
      if (!left && (smooth >= 20 || now - allStreamed > 20000)) {
        timings.mark(`frames until stable (${drawn - 1}, 20 under 40 ms in a row)`)
        timings.log()
        drawn = -1
      }
    }

    let allStreamed = 0
    /** After the stream pass of a frame, until the first view's surroundings are all in. */
    function watchStreaming() {
      if (!left) return
      const now = pendingHere()
      // Viaduct segments and road chunks appear inside their own roots, which the casters do not watch.
      if (now < left) stage.invalidateShadows()
      left = now
      if (!left) {
        allStreamed = performance.now()
        timings.mark('all streamed')
      }
    }

    function update(dt: number) {
      if (disposed) return
      watchFirstFrames()
      frameMs += 0.1 * (dt * 1000 - frameMs)
      if (stage.getQuality() !== qualityNow) {
        qualityNow = stage.getQuality()
        traffic.setQuality(setActiveQuality(qualityNow))
      }
      if (resolution !== 'studio' && (host.clientWidth || 1) * (host.clientHeight || 1) !== lastArea) applyResolution()
      if (lampLevel !== night.uLamps.value) {
        lampLevel = night.uLamps.value
        applyLamps()
      }
      if (jumping) return
      // The first frame only picks what to draw from the camera's pose: nothing is built ahead of it.
      if (drawn === 1) {
        viaduct?.updateLod(camera, origin)
        present(dt)
        applyLayers()
        return
      }
      const sx = camera.position.x + origin.x,
        sz = camera.position.z + origin.z
      if (Math.hypot(sx - lastX, sz - lastZ) > 5) {
        lastX = sx
        lastZ = sz
        const next = nearestChainage(sx, sz)
        if (Math.abs(next - at) > 400) {
          jumping = true
          void stage
            .runBusy('Loading the area…', () => {
              if (disposed) return
              at = next
              if (Math.hypot(camera.position.x, camera.position.z) > 1000) rebase(sx, sz)
              stream(Infinity, 0)
            })
            .finally(() => (jumping = false))
          return
        }
        at = next
      }
      if (Math.hypot(camera.position.x, camera.position.z) > 1000) rebase(sx, sz)
      stream(8, dt)
      watchStreaming()
    }

    stream(0, 0, true)
    left = pendingHere()
    if (!left) allStreamed = performance.now()
    timings.mark(`first stream pass (${left} left to stream)`)
    check()
    stage.adapterRoot.add(holder)
    attached = performance.now()
    cleanups.push(() => holder.removeFromParent())

    return {
      update,
      /** The game's traffic, on the new road network only. */
      traffic: trafficDebug,
      overlays,
      /** Surveyed position of the render origin. */
      get origin() {
        return origin.clone()
      },
      /** Turns a render-space point into surveyed metres, in place. */
      toSurveyed: (v: T.Vector3) => v.add(origin),
      /** Pieces still to be streamed around the first view. */
      get left() {
        return left
      },
      /** The layer choice (layers.ts) changed. */
      applyLayers() {
        applyLayers()
        stage.invalidateShadows()
      },
      /** The clock moved: the vehicles take the sky's light. */
      setLight() {
        vehicles.setLight(stage.getDayState())
        applyLamps()
      },
      setResolution(next: Resolution) {
        resolution = next
        applyResolution()
      },
      get frameMs() {
        return frameMs
      },
      /** Where the camera is along the line, in surveyed metres. */
      get position() {
        return { x: camera.position.x + origin.x, z: camera.position.z + origin.z, chainage: at }
      },
      lod() {
        const city = traffic.lodCounts()
        const road = roads?.stats()
        const via = viaduct?.lodCounts() ?? { near: 0, mid: 0, far: 0 }
        return { buildings: city.buildings, trees: city.trees, vehicles: city.vehicles, roads: road, viaduct: via, stations: stationLodCounts() }
      },
      setDebug(on: boolean) {
        traffic.setDebug(on)
        roads?.setDebug(on)
        viaduct?.setDebug(on)
        setStationDebug(on)
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}

export type World3d = Awaited<ReturnType<typeof createWorld3d>>
