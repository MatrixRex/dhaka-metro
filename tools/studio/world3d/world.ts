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
import { metroPlanData } from '../../../src/metro/pillars.data'
import { wallSites, type WallSite } from '../../../src/walls.data'
import type { StudioStage } from '../adapters/types'
import type { Corridor } from '../../../src/corridor'
import { planKey, type Line6ViaductPlan } from '../../../src/viaductgen/plan'
import type { Yard } from '../../../src/metro/yard'
import { yardData, yardLine } from '../../../src/metro/yard.data'
import type { MetroPlanInput } from '../../../src/metro/plan-input.ts'
import { CHUNK as ROAD_CHUNK } from '../../../src/roads/chunks'
import { leaseKit, markShared } from './kit'
import type { LiveRoads } from './live-roads'
import { createViaductBuilder } from './viaduct-build'
import type { YardRaw } from '../../../src/viaductgen/yard'
import { createLayerApplier, isLayerShown } from './layers'
import { createTimings } from './timings'

/** An edited map to show in place of the baked files, whose roads may change while it is shown. */
export type LiveMap = { corridor: Corridor; roads: LiveRoads }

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

/** Every support of a viaduct plan with its type as built, along the line. */
const supportsOf = (plan: Line6ViaductPlan) =>
  plan.segments.flatMap((seg) => seg.plans.map(({ id, s, kind, plan }) => ({ id, s, type: kind === 'heavy' ? kind : plan.type }))).sort((a, b) => a.s - b.s)

const lampBase = new WeakMap<T.MeshBasicMaterial, { base: T.Color; day: number; night: number }>()

/** The baked arrays the game modules already hold, refilled in place from a fresh read of the files. */
async function rereadBaked() {
  const stamp = Date.now()
  const [footbridges, landmarks, metro, walls, yard] = await Promise.all([
    import(/* @vite-ignore */ '/src/footbridges.data.ts?t=' + stamp),
    import(/* @vite-ignore */ '/src/landmarks.data.ts?t=' + stamp),
    import(/* @vite-ignore */ '/src/metro/pillars.data.ts?t=' + stamp),
    import(/* @vite-ignore */ '/src/walls.data.ts?t=' + stamp),
    import(/* @vite-ignore */ '/src/metro/yard.data.ts?t=' + stamp),
  ])
  footbridgeSites.splice(0, footbridgeSites.length, ...footbridges.footbridgeSites)
  landmarkSites.splice(0, landmarkSites.length, ...landmarks.landmarkSites)
  delete metroPlanData.tracks
  delete metroPlanData.links
  Object.assign(metroPlanData, metro.metroPlanData)
  wallSites.splice(0, wallSites.length, ...walls.wallSites)
  yardData.splice(0, yardData.length, ...yard.yardData)
  Object.assign(yardLine, { stations: undefined }, yard.yardLine)
}

/** Two worlds are never built at the same time: scenery() has state of its own. */
let building: Promise<unknown> = Promise.resolve()
export function createWorld3d(...args: Parameters<typeof build>): ReturnType<typeof build> {
  const mine = building.then(() => build(...args))
  building = mine.catch(() => undefined)
  return mine
}

async function build(
  stage: StudioStage,
  start: number,
  onProgress: (text: string) => void,
  isCurrent: () => boolean = () => true,
  /** Instead of the baked files. The lists of footbridges, landmarks and walls, and the metro plan data, are the caller's to fill. */
  live?: LiveMap,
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
    check()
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

    onProgress(live ? 'Laying out the roads…' : 'Reading the baked map data…')
    const first = live ? await live.roads.started : await rereadBaked()
    timings.mark(live ? 'live roads worked out' : 'rereadBaked')
    check()

    const quality = getActiveQuality()
    cleanups.push(() => void setActiveQuality(quality))
    setActiveQuality(stage.getQuality())

    /** Starts on the shaders of materials before anything wears them. */
    const warm = (materials: T.Material[]) => {
      const empty = new T.Group()
      for (const m of materials) empty.add(new T.Mesh(new T.BufferGeometry(), m))
      stage.prepare(empty).catch((error) => console.error('[world3d] shaders:', error))
    }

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
      yard,
      vehicles,
      traffic,
      buildings,
      setStationDebug,
      stationLodCounts,
      linePending,
      relineStations,
      useStationBuilder,
      trafficDebug,
      trees,
      setLand,
      footbridges,
      walls,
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
      live && first
        ? {
            corridor: live.corridor,
            network: first.network,
            sections: first.sections,
            roads: { layout: first.layout, medianBushes: [], request: live.roads.request },
            warm,
          }
        : undefined,
    )
    check()
    cleanups.push(() => {
      lease.kit.fleet.removeFromParent()
      roads?.dispose()
      viaduct?.dispose()
      yard?.dispose()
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
    const lampMaterials: T.MeshBasicMaterial[] = []
    const lampFor = (material: T.MeshBasicMaterial, day: number, nightLevel: number) => {
      if (!lampBase.has(material)) lampBase.set(material, { base: material.color.clone(), day, night: nightLevel })
      lampMaterials.push(material)
    }
    const applyLamps = () => {
      for (const m of lampMaterials) {
        const { base, day, night: dark } = lampBase.get(m)!
        m.color.copy(base).multiplyScalar(T.MathUtils.lerp(day, dark, night.uLamps.value))
      }
    }
    lampFor(bulbs, 1.5, 4.5)
    const lampsBefore = lampMaterials.length
    let lampKey = ''
    cleanups.push(() => {
      const own = lampBase.get(bulbs)
      if (own) bulbs.color.copy(own.base)
    })
    const newNetwork = roads?.mode === 'new' ? roads.network : undefined
    let street = createStreetLights(
      worldRoot,
      corridor,
      newNetwork ? lampRoadsFromNetwork(newNetwork) : roadsOf(corridor),
      lampFor,
      newNetwork ? roads!.sections.groundAt : undefined,
      // A live world gets them a moment later.
      live ? [] : undefined,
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
    const at0 = line6.frame(start)
    rebase(at0.x, at0.z)

    const host = renderer.domElement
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

    let wallsShown = walls.version
    function stream(budget: number, dt: number, allCasters = budget === Infinity) {
      const range = stage.getShadowRange()
      placeHalls(at)
      live?.roads.update()
      updateScene(at, camera.far, budget, { x: camera.position.x + origin.x, z: camera.position.z + origin.z })
      viaduct?.updateLod(camera, origin)
      yard?.updateLod(camera, origin)
      present(dt)
      street.update(at)
      if (casters.update(at, range, allCasters)) stage.invalidateShadows()
      // Wall meshes come from their workers at any time.
      if (walls.version !== wallsShown) {
        wallsShown = walls.version
        stage.invalidateShadows()
      }
      // After everything that streams or shows itself, and before the frame is drawn.
      applyLayers()
    }

    /** Pieces still to be streamed around here. */
    const pendingHere = () =>
      (roads?.pending(at) ?? 0) + (viaduct?.pending(at) ?? 0) + (yard?.pending() ?? 0) + linePending(at) + buildings.pending(at) + walls.pending(at)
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
        yard?.updateLod(camera, origin)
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
        // A live world streams wherever it is taken: the map beside it must not stop.
        if (Math.abs(next - at) > 400 && !live) {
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
    onProgress('Preparing the graphics…')
    await stage.prepare(holder)
    timings.mark('shaders')
    check()
    stage.adapterRoot.add(holder)
    attached = performance.now()
    cleanups.push(() => holder.removeFromParent())

    /** The roads the viaduct was planned over. */
    let under = first?.network
    /** The pillars and spans markViaduct got last: newer than those that come back with the roads. */
    let marked: MetroPlanInput | undefined
    let yardShown: Yard | undefined
    /** The viaduct says anew which parts of the tracks off the line it draws. */
    const planned = () => viaduct && yard?.setPlan(viaduct.plan.segments)
    // What is built after an edit is built in workers, and put up a piece at a time.
    const builder = createViaductBuilder()
    cleanups.push(() => builder.dispose())
    viaduct?.useBuilder(builder.segment)
    yard?.useBuilder(builder.yard)
    useStationBuilder(builder.station)
    viaduct?.onPlanned(() => {
      planned()
      left = Math.max(left, 1)
      stage.invalidateShadows()
    })
    let supports: { of: Line6ViaductPlan; list: ReturnType<typeof supportsOf> } | undefined
    live?.roads.listen({
      network(next) {
        if (disposed) return
        roads?.replace(next)
        if (viaduct) {
          const marks = marked ?? next.marks
          // The same roads: only pillar islands changed.
          if (next.network === under) {
            viaduct.remark(marks)
          } else {
            under = next.network
            // The present viaduct may be what the new roads ask for too.
            const stands = !viaduct.planning && JSON.stringify(marks) === JSON.stringify(next.marks) && next.planKey === planKey(viaduct.plan)
            viaduct.replan(marks, next.sections, stands ? viaduct.plan : undefined)
          }
          planned()
        }
        left = Math.max(left, 1)
      },
      meshes(id, lod, meshes) {
        if (disposed) return
        roads?.supply(id, lod, meshes)
        stage.invalidateShadows()
      },
      extras({ sections, bushes, lamps, changed }) {
        if (disposed) return
        // Road chunks are a quarter of a kilometre of line each; trees and walls are kept by other lengths of it.
        const near = (s: number) => !lampKey || [...changed].some((id) => Math.abs((id + 0.5) * ROAD_CHUNK - s) < ROAD_CHUNK * 1.5)
        trees.setRoads(sections.groundAt, bushes, near)
        walls.setGround(sections.groundAt, near)
        const key = JSON.stringify(lamps)
        if (key !== lampKey) {
          lampKey = key
          // The old lamps stand until the shaders of the new ones are there.
          const parent = new T.Group()
          const glass: T.MeshBasicMaterial[] = []
          const next = createStreetLights(parent, corridor, [], (m, day, dark) => (lampFor(m, day, dark), glass.push(m)), undefined, lamps, true)
          applyLamps()
          next.update(at)
          void stage
            .prepare(parent)
            .catch(() => undefined)
            .then(() => {
              if (!disposed && key === lampKey) {
                street.dispose()
                street = next
                worldRoot.add(...parent.children)
                stage.invalidateShadows()
              } else next.dispose()
              const kept = disposed || key !== lampKey ? null : glass
              for (let i = lampMaterials.length - 1; i >= lampsBefore; i--)
                if (kept ? !kept.includes(lampMaterials[i]) : glass.includes(lampMaterials[i])) lampMaterials.splice(i, 1)
            })
        }
        stage.invalidateShadows()
      },
    })

    return {
      update,
      /** The line or a station is another now: what was built where it changed is built again, the rest stands. */
      followLine(marks: MetroPlanInput) {
        marked = marks
        viaduct?.reline(marks)
        relineStations()
        casters.reline()
        // The chainage under the camera is another.
        lastX = Infinity
        left = Math.max(left, 1)
        stage.invalidateShadows()
      },
      /** The list of footbridges was changed. */
      refreshFootbridges() {
        footbridges.refresh()
        left = Math.max(left, 1)
        stage.invalidateShadows()
      },
      /** The footbridge a ray in render space meets first; none while they are hidden. */
      pickFootbridge: (rays: T.Raycaster) => (isLayerShown('footbridges') ? footbridges.pick(rays) : null),
      /** These are all the boundary walls now; those that changed are shown as they were until they are built. */
      refreshWalls(sites: readonly WallSite[]) {
        walls.refresh(sites)
        left = Math.max(left, 1)
        stage.invalidateShadows()
      },
      /** Boundary walls as a drag has them now, drawn on their own; none once they are put down. */
      holdWalls: (sites: readonly WallSite[]) => walls.hold(sites),
      /** The boundary wall a ray in render space meets first, in surveyed metres; none while they are hidden. */
      pickBoundary(rays: T.Raycaster): { id: string; x: number; y: number; z: number; distance: number } | null {
        const hit = isLayerShown('walls') ? walls.pick(rays, origin) : null
        return hit && { id: hit.id, x: hit.point.x, y: hit.point.y, z: hit.point.z, distance: hit.distance }
      },
      /** The heights a boundary wall stands on and reaches up to. */
      boundaryY: (id: string): { base: number; top: number } => ({ base: walls.baseOf(id), top: walls.topOf(id) }),
      /** The pillars and spans are these now, also while one is dragged: the supports follow at once. */
      markViaduct(marks: MetroPlanInput) {
        if (!viaduct) return
        marked = marks
        viaduct.remark(marks)
        planned()
        stage.invalidateShadows()
      },
      /** The drawn tracks are these now, also while one is dragged: the cells that changed are built again. */
      setYard(next: Yard, raw?: YardRaw) {
        if (!yard || next === yardShown) return
        yardShown = next
        yard.set(next, raw)
        left = Math.max(left, 1)
        stage.invalidateShadows()
      },
      /** The girder, support or track a ray in render space meets first, in surveyed metres, `s` along the line; none while they are hidden. */
      pickViaduct(rays: T.Raycaster): { s: number; x: number; y: number; z: number; distance: number } | null {
        const hit = (['deck', 'piers', 'track'] as const).some(isLayerShown) ? viaduct?.pick(rays) : null
        return hit ? { s: hit.s, x: hit.point.x + origin.x, y: hit.point.y, z: hit.point.z + origin.z, distance: hit.distance } : null
      },
      /** What the planner has to say about a pillar. */
      viaductNotes: (id: string): { s: number; msg: string }[] => (viaduct?.plan.issues ?? []).filter((i) => i.id === id).map(({ s, msg }) => ({ s, msg })),
      /** Every support of the viaduct as built, along the line. */
      viaductSupports(): readonly { id: string; s: number; type: string }[] {
        if (!viaduct) return []
        if (supports?.of !== viaduct.plan) supports = { of: viaduct.plan, list: supportsOf(viaduct.plan) }
        return supports.list
      },
      /** The land or the trees of some corridor chunks were changed; `shore` when the water's edges are to follow too. */
      refreshLand(change: Parameters<typeof setLand>[0]) {
        setLand(change)
        if (change.trees.size) stage.invalidateShadows()
      },
      /**
       * The buildings of some corridor chunks were changed. While `dragging`, what only stands beside them waits:
       * the crowns of the trees there, which take the room they are left.
       */
      refreshBuildings(chunks: ReadonlySet<number>, dragging: boolean) {
        buildings.refresh(chunks, dragging)
        casters.refresh(chunks)
        if (!dragging) trees.setWalls(chunks)
        left = Math.max(left, 1)
        stage.invalidateShadows()
      },
      /** The wall or roof a ray in render space meets first, in surveyed metres (y as it is drawn); none while buildings are hidden. */
      pickWall(rays: T.Raycaster): { x: number; y: number; z: number; distance: number } | null {
        const hit = blocks && isLayerShown('buildings') ? rays.intersectObject(blocks, true)[0] : undefined
        return hit ? { x: hit.point.x + origin.x, y: hit.point.y, z: hit.point.z + origin.z, distance: hit.distance } : null
      },
      /** The tree a ray in render space meets first; none while they are hidden. */
      pickTree: (rays: T.Raycaster) => (isLayerShown('trees') ? trees.pick(rays) : null),
      /** The species and look of the tree planted at a surveyed place, and why none is. */
      treeLook: trees.lookOf,
      whyNoTree: trees.whyNot,
      /** The game's traffic, on the new road network only. */
      traffic: trafficDebug,
      overlays,
      /** Surveyed position of the render origin. */
      get origin() {
        return origin.clone()
      },
      /** Turns a render-space point into surveyed metres, in place. */
      toSurveyed: (v: T.Vector3) => v.add(origin),
      /** Viaduct segments and stations around the camera still to be built (again). */
      get metroLeft() {
        return (viaduct?.pending(at) ?? 0) + linePending(at)
      },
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
        yard?.setDebug(on)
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
