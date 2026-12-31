// The World Map beside (or under) a live 3D view of the same map data: 2D, Split or 3D, a divider to
// drag, the camera shown on the map, and the pointer, the selection and what is being dragged shown in
// 3D, where roads, footbridges, buildings, trees, areas, walls and the viaduct are edited too (scene-handles.ts). The world is built
// when it is first asked for and kept while the World Map is open. Everything on the map follows every edit but
// the landmarks and the old streets, which are not edited here: should they change, the world is offered again.
import * as T from 'three'
import { decodeCorridor, type Corridor, type Feature } from '../../../src/corridor.ts'
import { footbridgeSites, type FootbridgeSite } from '../../../src/footbridges.data'
import { landmarkSites, type LandmarkSite } from '../../../src/landmarks.data'
import { GROUND } from '../../../src/placement.ts'
import type { RoadNetwork } from '../../../src/roads/types.ts'
import { line6 } from '../../../src/route.ts'
import { housesOf } from '../../../src/streetlights'
import { metroPlanData } from '../../../src/metro/pillars.data'
import type { MetroPlanInput } from '../../../src/metro/plan-input.ts'
import { wallSites, type WallSite } from '../../../src/walls.data'
import { nearestChainage } from '../../../src/worldmap/goto.ts'
import { createHouses, type Houses } from '../../../src/worldmap/houses.ts'
import { createLand, noChange, type Land } from '../../../src/worldmap/land.ts'
import { holdLayout } from '../../../src/worldmap/layout.ts'
import { footbridgeSite, landmarkSite, packCorridor } from '../../../src/worldmap/pack.ts'
import { lineOf } from '../../../src/worldmap/roadedit.ts'
import { siteOver, type Site } from '../../../src/worldmap/site.ts'
import { zoneLots } from '../../../src/worldmap/zones.ts'
import { boxOf, footbridgeSpan, key, shapesOf, type Target } from '../../../src/worldmap/spatial.ts'
import { createWallSites, type WallSites } from '../../../src/worldmap/wallsites.ts'
import type { Area, Building, Footbridge, LayerName, Tree, Wall } from '../../../src/worldmap/types.ts'
import type { StudioStage } from '../adapters/types'
import { leaseKit } from '../world3d/kit'
import { createLiveRoads, type LiveRoads } from '../world3d/live-roads'
import { MountAborted, createWorld3d, type World3d } from '../world3d/world'
import { createAreaHandles } from './area-handles'
import { createBridgeHandles } from './bridge-handles'
import { createBuildingHandles } from './building-handles'
import { createRoadHandles } from './road-handles'
import { createSceneHandles, fatLine, fatLines } from './scene-handles'
import type { SelectTool } from './select-tool'
import { createTreeHandles } from './tree-handles'
import { createMetroHandles } from './metro-handles'
import { createStationHandles } from './station-handles'
import { createMetroGhost } from './metro-ghost'
import { createMetroLineHandles } from './metro-line-handles'
import { linkLines } from './link-tool'
import { createLinkHandles } from './link-handles'
import { metroOutlines, metroData, planInput, yardOf } from './metro-edit'
import { createTrackHandles } from './track-handles'
import { createWallHandles } from './wall-handles'
import type { MapStore } from './store'
import type { Camera, MapLayer, WorldMapView } from './view'

export type SplitMode = '2d' | 'split' | '3d'
export type SplitSettings = { mode: SplitMode; share: number; follow: boolean }

const MODES: { id: SplitMode; label: string; title: string }[] = [
  { id: '2d', label: '2D', title: 'The map alone' },
  { id: 'split', label: 'Split', title: 'The map and the live 3D view side by side (G)' },
  { id: '3d', label: '3D', title: 'The live 3D view alone' },
]
/** What the world was built from and does not follow by itself. */
const CITY: ReadonlySet<LayerName> = new Set<LayerName>(['landmarks', 'streets'])
/** Milliseconds between 3D frames while the pointer is on the map: the map comes first there, unless the 3D view still has much to put up. */
const PACE = 60
/** Metres beyond which the place looked at is not taken further out. */
const LOOK = 250

export function createSplitView(env: {
  stage: StudioStage
  /** The whole viewport; the map lives in `pane`, a part of it. */
  viewport: HTMLElement
  pane: HTMLElement
  view: WorldMapView
  store: MapStore
  settings: SplitSettings
  network(): RoadNetwork
  /** The same with the widths that are being tried out. */
  shownNetwork(): RoadNetwork
  /** Resolves when the finished roads of the map data were worked out for the first time, or could not be. */
  roadsReady(): Promise<void>
  /** The finished roads: being worked out, or why they cannot be. */
  roadState(): { busy: boolean; error: string }
  select: SelectTool
  /** Whether a layer can be picked: shown and not locked. */
  pickable(layer: LayerName): boolean
  /** Whether a layer is in the group that is edited. */
  editing(layer: LayerName): boolean
  /** The select tool is the active one. */
  selecting(): boolean
  /** Another of 2D, Split and 3D was chosen. */
  onMode(mode: SplitMode): void
  onSettings(): void
  /** The world was built (again). */
  onWorld(world: World3d): void
  say(text: string, bad?: boolean): void
}) {
  const { stage, viewport, pane, view, store, settings } = env
  const canvas = stage.renderer.domElement
  const selection = (): readonly Target[] => env.select.selection
  let disposed = false

  // --- The switch, the divider and the note over the 3D view ---

  const bar = document.createElement('div')
  bar.className = 'wm-split-bar'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', 'Views')
  const buttons = MODES.map(({ id, label, title }) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.title = title
    b.dataset.mode = id
    b.addEventListener('click', () => {
      setMode(id)
      b.blur()
    })
    bar.append(b)
    return b
  })
  const followBtn = document.createElement('button')
  followBtn.type = 'button'
  followBtn.className = 'wm-split-follow'
  followBtn.textContent = 'Follow'
  followBtn.title = 'The 3D view moves along when the map is moved, and goes to what is selected'
  followBtn.addEventListener('click', () => {
    settings.follow = !settings.follow
    env.onSettings()
    show()
    followBtn.blur()
  })
  bar.append(followBtn)
  const divider = document.createElement('div')
  divider.className = 'wm-split-divider'
  divider.title = 'Drag to resize; double-click for halves'
  const note = document.createElement('div')
  note.className = 'wm-split-note'
  note.setAttribute('role', 'status')
  const noteText = document.createElement('span')
  const noteBtn = document.createElement('button')
  noteBtn.type = 'button'
  noteBtn.addEventListener('click', () => {
    noteBtn.blur()
    void build()
  })
  note.append(noteText, noteBtn)
  note.hidden = true
  const hint = document.createElement('div')
  hint.className = 'wm-split-hint'
  hint.hidden = true
  viewport.append(bar, divider, note, hint)

  const shareNow = () => (settings.mode === '2d' ? 1 : settings.mode === '3d' ? 0 : settings.share)
  function show() {
    const share = shareNow()
    pane.style.width = `${share * 100}%`
    // The Studio's title bar keeps to the map's part (style.css).
    viewport.style.setProperty('--map-share', `${(settings.mode === 'split' ? share : 1) * 100}%`)
    pane.hidden = share === 0
    hint.classList.toggle('is-alone', share === 0)
    divider.hidden = settings.mode !== 'split'
    divider.style.left = note.style.left = hint.style.left = `${share * 100}%`
    stage.setViewLeft(settings.mode === 'split' ? share : 0)
    for (const b of buttons) b.classList.toggle('is-active', b.dataset.mode === settings.mode)
    followBtn.hidden = settings.mode !== 'split'
    followBtn.classList.toggle('is-active', settings.follow)
    if (settings.mode === '2d') {
      stage.setRenderPaused(true)
      hint.hidden = true
    }
    refreshNote()
    view.redraw()
  }
  function setMode(mode: SplitMode) {
    if (settings.mode === mode) return
    settings.mode = mode
    env.onSettings()
    env.onMode(mode)
    show()
    if (mode === '2d') return
    if (!world && !loading) void build()
    else catchUp()
  }

  let resizing = false
  divider.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    resizing = true
    divider.setPointerCapture(e.pointerId)
  })
  divider.addEventListener('pointermove', (e) => {
    if (!resizing) return
    const box = viewport.getBoundingClientRect()
    settings.share = Math.min(0.8, Math.max(0.2, (e.clientX - box.left) / box.width))
    show()
  })
  const resized = () => {
    if (!resizing) return
    resizing = false
    env.onSettings()
  }
  divider.addEventListener('pointerup', resized)
  divider.addEventListener('pointercancel', resized)
  divider.addEventListener('dblclick', () => {
    settings.share = 0.5
    env.onSettings()
    show()
  })

  // --- While the 3D view is hidden ---

  /** Nothing is worked out for a 3D view that cannot be seen; what is due then is done when it is opened again. */
  let roadsDue = false,
    bridgesDue = false
  /** How often other roads were handed to the 3D view (for the checks). */
  let roadsSent = 0
  function sendRoads() {
    if (!roads) return
    // Due: sent once the view is there, and follows the line.
    roadsDue = settings.mode === '2d' || lineMoved()
    if (roadsDue) return
    roadsSent++
    roads.set(env.network(), marks())
  }
  function sendFootbridges() {
    bridgesDue = settings.mode === '2d' || lineMoved()
    if (bridgesDue) return
    fillFootbridges()
    world?.refreshFootbridges()
  }
  function catchUp() {
    followLine()
    if (roadsDue) sendRoads()
    if (bridgesDue) sendFootbridges()
  }
  /** Other widths of roads are on trial, and not in 3D yet. */
  let tryDue = false
  /** In 3D the next one waits until the last one stands: it takes a moment, and what is seen should be whole. */
  function tryRoads() {
    if (!tryDue || !roads || !world || roads.busy || world.left) return
    tryDue = false
    roadsSent++
    roads.set(env.shownNetwork(), marks(), true)
  }

  // --- The world ---

  let world: World3d | null = null
  let corridor: Corridor | null = null
  let roads: LiveRoads | null = null
  let loading = 0,
    runs = 0
  let progress = '',
    error = ''
  /** Landmarks or streets changed since the world was built. */
  let cityStale = false
  let shownNote = ''
  /** The metro line the world is built along. Edits of it are followed; only where that failed is Update 3D offered. */
  let builtLine = '',
    lineFailed = ''
  const lineMoved = () => !!world && builtLine !== line6.sign()
  const unfollowed = () => lineMoved() && lineFailed === line6.sign()
  /** Puts the edited line into the world: the viaduct and stations where it changed, at once. */
  function followLine() {
    if (!world || !lineMoved() || settings.mode === '2d' || lineFailed === line6.sign() || store.previewCount) return
    const began = performance.now()
    try {
      world.followLine(planInput(store))
      builtLine = line6.sign()
      viaductRev = store.previewRev
      viaductDue = false
      drawnStale = true
      sendFootbridges()
      console.info(`[line] followed in ${Math.round(performance.now() - began)} ms, rebuilding`)
    } catch (e) {
      console.error('[line]', e)
      lineFailed = line6.sign()
    }
    refreshNote()
  }

  function refreshNote() {
    const solving = env.roadState()
    const text =
      settings.mode === '2d'
        ? ''
        : loading
          ? progress
          : error
            ? `The 3D view could not be built: ${error}`
            : unfollowed()
              ? 'The metro line or a station changed and could not be followed here.'
              : cityStale
              ? 'Landmarks or streets changed since this was built.'
              : roads?.busy || solving.busy
                ? 'Updating the roads…'
                : solving.error
                  ? `The roads here are not up to date: ${solving.error}`
                  : ''
    const button = loading || settings.mode === '2d' ? '' : error ? 'Try again' : cityStale || unfollowed() ? 'Update 3D' : ''
    if (text + button === shownNote) return
    shownNote = text + button
    noteText.textContent = text
    noteBtn.textContent = button
    noteBtn.hidden = !button
    note.hidden = !text
  }

  /** The pillars and spans as the planner takes them. */
  const marks = (): MetroPlanInput => planInput(store)
  const fill = <V>(list: V[], next: unknown[]) => list.splice(0, list.length, ...(next as V[]))
  /** As shown: one that is being dragged where it is now. */
  const fillFootbridges = () => fill<FootbridgeSite>(footbridgeSites, store.state.footbridges.features.map((f) => footbridgeSite((store.previewOf('footbridges', f.id) as Footbridge | undefined) ?? f)))
  let bridgesRev = -1,
    bridgesMoving = false
  /** Footbridges follow a drag themselves, on the map and in 3D. */
  function moveFootbridges() {
    if (bridgesRev === store.previewRev) return
    bridgesRev = store.previewRev
    const moving = [...store.previews.values()].some((p) => p.target.layer === 'footbridges')
    if (!moving && !bridgesMoving) return
    bridgesMoving = moving
    fillFootbridges()
    world?.refreshFootbridges()
  }

  // --- The viaduct ---

  /** How long the pointer rests before 3D follows a dragged pillar, ms. */
  const REST = 150
  let viaductRev = -1,
    viaductNext = 0,
    viaductDue = false,
    viaductHeld = false
  /** The supports follow every edit, and a dragged pillar when the pointer rests; the pillar islands come with the roads, after it. */
  function moveViaduct() {
    if (!world) return
    if (viaductRev !== store.previewRev) {
      viaductRev = store.previewRev
      // A dragged station waits: its box in 3D is as it was until the edit is made and 3D built again.
      const held = [...store.previews.values()]
      const now = held.some((p) => p.target.layer === 'metroPillars') && !held.some((p) => p.target.layer === 'metroStations')
      viaductDue ||= now || viaductHeld
      viaductHeld = now
      viaductNext = performance.now() + REST
    }
    if (!viaductDue || tracksHeld() || (viaductHeld && performance.now() < viaductNext)) return
    viaductDue = false
    world.markViaduct(planInput(store, true))
  }

  /** A track or line that is being dragged: what is built from it waits until it is let go. */
  const tracksHeld = () => [...store.previews.values()].some((p) => p.target.layer === 'metroTracks' || p.target.layer === 'metroPoints' || p.target.layer === 'metroLinks')
  /** The drawn tracks follow every edit: `yardOf` is the same object until a track changes. While one is
   *  dragged its control line is what moves; building it again would hold up the drag. */
  function moveYard() {
    if (tracksHeld() || !world) return
    const { metroTracks, metroPoints, metroSpans, metroLinks, metroStations } = store.state
    world.setYard(yardOf(store), { features: metroTracks.features, points: metroPoints.features, spans: metroSpans.features, links: metroLinks.features, stations: metroStations.features })
  }

  // --- Boundary walls ---

  let walls: WallSites | null = null
  /** Walls that were changed, by id, and those that are drawn as a drag has them. */
  const wallsDue = new Set<string>()
  let wallsHeld = new Set<string>()
  let wallsRev = -1
  function newWalls(): WallSites {
    const made = createWallSites()
    for (const w of store.state.walls.features) made.set(w.id, w)
    wallsDue.clear()
    wallsHeld = new Set()
    wallsRev = -1
    return made
  }
  /** Walls follow every edit and every drag, on the map and in 3D: the dragged ones by themselves, the rest without them meanwhile. */
  function moveWalls() {
    if (!walls || !world) return
    const moved = wallsRev !== store.previewRev
    if (!moved && !wallsDue.size) return
    wallsRev = store.previewRev
    for (const id of wallsDue) walls.set(id, (store.get('walls', id) ?? null) as unknown as Wall | null)
    const held = [...store.previews.values()].flatMap((p) => (p.target.layer === 'walls' ? [p.feature as unknown as Wall] : []))
    const ids = new Set(held.map((w) => w.id))
    const others = ids.size !== wallsHeld.size || [...ids].some((id) => !wallsHeld.has(id))
    if (others || wallsDue.size) world.refreshWalls(ids.size ? walls.without(ids) : walls.sites())
    if (held.length || wallsHeld.size) world.holdWalls(walls.held(held))
    wallsHeld = ids
    wallsDue.clear()
  }

  // --- Land and trees ---

  let land: Land | null = null
  /** Areas and trees that are to be looked at again, by key. */
  const landDue = new Map<string, Target>()
  /** Those shown as a drag has them. */
  let landHeld = new Map<string, Target>()
  let landRev = -1,
    landSite = -1
  /** The next moment they may be worked on: a large wood or lake takes a while, and a drag must not stand still. */
  let landNext = 0,
    shoreNext = 0,
    shoreDue = false
  /** The corridor of the live world: the packed streets, with the buildings, land and trees as they are now. */
  function liveCorridor(streets: Corridor, houses: Houses, land: Land): Corridor {
    const kept: Feature[][] = []
    return { ...streets, features: (j) => houses.features(j).concat((kept[j] ??= streets.features(j)), land.features(j)) }
  }

  // --- Buildings ---

  let houses: Houses | null = null
  /** Buildings to be looked at again, by id, and those shown as a drag has them. */
  const housesDue = new Set<string>()
  let housesHeld = new Set<string>()
  let housesRev = -1,
    housesNext = 0
  /** The zones are to be filled again. */
  let zonesDue = false
  /** The chunks where something was dragged: what stands beside the buildings follows once it is let go. */
  let housesLoose = new Set<number>()
  /** The map's site with the buildings of the zones on it, as the bake has it for the trees of areas. */
  let filled: { rev: number; site: Site; lots: Map<string, ReturnType<typeof zoneLots>> } | null = null
  function filledSite() {
    if (filled && filled.rev === store.siteRev) return filled
    const zones = store.state.zones.features
    const site = zones.length ? siteOver(store.siteCache()) : store.siteCache()
    return (filled = { rev: store.siteRev, site, lots: new Map(zones.map((z) => [z.id, zoneLots(z, site)])) })
  }
  const siteNow = () => filledSite().site
  function newHouses(): Houses {
    const made = createHouses()
    const change = new Set<number>()
    for (const b of store.state.buildings.features) made.set(b.id, b, change)
    made.setLots(filledSite().lots, change)
    housesDue.clear()
    housesHeld.clear()
    housesLoose.clear()
    housesRev = store.previewRev
    zonesDue = false
    return made
  }
  /** Buildings follow every edit and every drag, on the map and in 3D; the zones when nothing is dragged. */
  function moveHouses() {
    if (!houses || !world) return
    if (housesRev !== store.previewRev) {
      housesRev = store.previewRev
      const now = new Set([...store.previews.values()].flatMap((p) => (p.target.layer === 'buildings' ? [p.target.id] : [])))
      for (const id of [...housesHeld, ...now]) housesDue.add(id)
      housesHeld = now
    }
    const time = performance.now()
    const dragging = store.previewCount > 0
    if (filled && filled.rev !== store.siteRev && store.state.zones.features.length) zonesDue = true
    const zones = zonesDue && !dragging
    if ((!housesDue.size && !zones && (dragging || !housesLoose.size)) || (dragging && time < housesNext)) return
    const change = new Set<number>()
    for (const id of housesDue) houses.set(id, (store.previewOf('buildings', id) ?? store.get('buildings', id) ?? null) as unknown as Building | null, change)
    housesDue.clear()
    if (zones) {
      zonesDue = false
      filled = null
      houses.setLots(filledSite().lots, change)
      // The trees of areas keep clear of them.
      landSite = -1
    }
    if (dragging) for (const j of change) housesLoose.add(j)
    else {
      for (const j of housesLoose) change.add(j)
      housesLoose = new Set()
    }
    if (!change.size) return
    world.refreshBuildings(change, dragging)
    if (!dragging) roads?.setHouses(housesOf(corridor!))
    housesNext = time + 2 * (performance.now() - time)
  }
  function newLand(): Land {
    const made = createLand()
    const change = noChange()
    for (const a of store.state.areas.features) made.setArea(a.id, a, siteNow, change)
    for (const t of store.state.trees.features) made.setTree(t.id, t, change)
    landDue.clear()
    landHeld.clear()
    landRev = store.previewRev
    landSite = store.siteRev
    shoreDue = false
    return made
  }
  /** Land and trees follow every edit and every drag, on the map and in 3D. */
  function moveLand() {
    if (!land || !world) return
    if (landRev !== store.previewRev) {
      landRev = store.previewRev
      const now = new Map([...store.previews].filter(([, p]) => p.target.layer === 'areas' || p.target.layer === 'trees').map(([k, p]) => [k, p.target]))
      for (const [k, t] of [...landHeld, ...now]) landDue.set(k, t)
      landHeld = now
    }
    const time = performance.now()
    const dragging = store.previewCount > 0
    const spread = landSite !== store.siteRev
    if ((!landDue.size && !spread && !(shoreDue && (!dragging || time > shoreNext))) || (dragging && time < landNext)) return
    const change = noChange()
    for (const t of landDue.values()) {
      const f = store.previewOf(t.layer, t.id) ?? store.get(t.layer, t.id) ?? null
      if (t.layer === 'areas') land.setArea(t.id, f as Area | null, siteNow, change)
      else land.setTree(t.id, f as Tree | null, change)
    }
    landDue.clear()
    if (spread) {
      landSite = store.siteRev
      land.respread(siteNow, change)
    }
    shoreDue ||= change.water
    const shore = shoreDue && (!dragging || time > shoreNext)
    if (!change.areas.size && !change.trees.size && !shore) return
    world.refreshLand({ areas: change.areas, trees: change.trees, shore })
    const took = performance.now() - time
    if (shore) {
      shoreDue = false
      shoreNext = time + 3 * took
    } else landNext = time + 2 * took
  }

  async function build() {
    const mine = ++runs
    const current = () => !disposed && mine === runs
    const again = !!world
    loading = mine
    error = ''
    progress = 'Building the 3D view…'
    refreshNote()
    // The pose survives a rebuild; the first time it is above the map.
    if (!again) lookAt(view.cam.x, view.cam.z, viewport.clientHeight / view.cam.scale)
    close()
    try {
      // Let the note be painted: packing the city takes a moment.
      await new Promise((r) => setTimeout(r, 30))
      if (!current()) return
      // The models do not wait for the roads; the world does, or it would be built for roads that are replaced at once.
      leaseKit(stage).then((lease) => lease.close()).catch(() => undefined)
      await env.roadsReady()
      if (!current()) return
      cityStale = false
      builtLine = line6.sign()
      lineFailed = ''
      holdLayout(true)
      const { buildings, streets, areas, trees } = store.state
      const packed = packCorridor({ streets, buildings: { ...buildings, features: [] }, areas: { ...areas, features: [] }, trees: { ...trees, features: [] } })
      filled = null
      houses = newHouses()
      land = newLand()
      corridor = liveCorridor(decodeCorridor(packed.raw.buffer as ArrayBuffer), houses, land)
      fillFootbridges()
      fill<LandmarkSite>(landmarkSites, store.state.landmarks.features.map(landmarkSite))
      delete metroPlanData.tracks
      Object.assign(metroPlanData, marks())
      walls = newWalls()
      fill<WallSite>(wallSites, walls.sites())
      const live = (roads = createLiveRoads({ network: env.network(), marks: marks(), houses: housesOf(corridor) }, (message) => env.say(`3D roads: ${message}`, true)))
      const eye = stage.getPose().eye
      const next = await createWorld3d(
        stage,
        nearestChainage(eye[0], eye[2]),
        (text) => {
          if (!current()) return
          progress = text
          refreshNote()
        },
        current,
        { corridor, roads: live },
      )
      if (!current()) return next.dispose()
      world = next
      // What was changed while it was built.
      viaductDue = true
      world.overlays.add(drawn)
      drawnStale = true
      env.onWorld(world)
    } catch (e) {
      if (!(e instanceof MountAborted) && current()) {
        console.error('[live 3D]', e)
        error = e instanceof Error ? e.message : String(e)
        roads?.dispose()
        roads = null
      }
    } finally {
      if (loading === mine) loading = 0
      refreshNote()
    }
  }
  function close() {
    drawn.removeFromParent()
    world?.dispose()
    world = null
    roads?.dispose()
    roads = null
    land = null
    houses = null
    walls = null
    corridor = null
    holdLayout(false)
  }

  const unsubscribe = store.subscribe((c) => {
    drawnStale = true
    if (!roads) return
    if (c.reset && land) {
      const { areas, trees } = land.ids()
      for (const [layer, was] of [['areas', areas], ['trees', trees]] as const)
        for (const id of [...was, ...store.state[layer].features.map((f) => f.id)]) landDue.set(key(layer, id), { layer, id })
    }
    for (const t of c.touched) if (t.layer === 'areas' || t.layer === 'trees') landDue.set(key(t.layer, t.id), { layer: t.layer, id: t.id })
    if (c.reset && houses) for (const id of [...houses.ids(), ...store.state.buildings.features.map((f) => f.id)]) housesDue.add(id)
    for (const t of c.touched) if (t.layer === 'buildings') housesDue.add(t.id)
    if (c.reset && walls) for (const id of [...walls.ids(), ...store.state.walls.features.map((f) => f.id)]) wallsDue.add(id)
    for (const t of c.touched) if (t.layer === 'walls') wallsDue.add(t.id)
    if (c.reset || c.touched.some((t) => t.layer === 'zones')) zonesDue = true
    const touched = (layer: LayerName) => c.reset || c.touched.some((t) => t.layer === layer)
    // A drawn track may leave the line: the viaduct carries it off.
    const viaductTouched = touched('metroPillars') || touched('metroSpans') || touched('metroTracks') || touched('metroLinks')
    if (viaductTouched) viaductDue = true
    if (store.previewCount) return
    if (touched('footbridges')) sendFootbridges()
    if (viaductTouched) sendRoads()
    if (c.reset || c.touched.some((t) => CITY.has(t.layer))) {
      cityStale = true
      refreshNote()
    }
  })

  // --- What the map shows in 3D: the pointer, the selection and what is being dragged ---

  const drawn = new T.Group()
  drawn.name = 'Map marks'
  const selected = fatLine(0x00e5ff, 3),
    dragged = fatLine(0xffffff, 2.5),
    pointer = new T.LineBasicMaterial({ color: 0xffc247, depthTest: false, transparent: true, toneMapped: false, fog: false })
  pointer.userData.shared = true
  const lines = new T.Group()
  const ring = new T.LineLoop(
    new T.BufferGeometry().setFromPoints(Array.from({ length: 32 }, (_, i) => new T.Vector3(Math.cos((i / 16) * Math.PI) * 1.5, 0, Math.sin((i / 16) * Math.PI) * 1.5))),
    pointer,
  )
  const post = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3(0, 6, 0)]), pointer)
  const mark = new T.Group().add(ring, post)
  for (const o of [ring, post]) {
    o.geometry.userData.shared = true
    o.renderOrder = 1000
    o.frustumCulled = false
  }
  const handles = createSceneHandles({
    stage,
    store,
    select: env.select,
    editors: [
      createRoadHandles({ store, select: env.select, network: env.network, solving: () => env.roadState().busy || !!roads?.busy || !!world?.left }),
      createBridgeHandles({ store, select: env.select, world: () => world }),
      createTreeHandles({ store, select: env.select, world: () => world }),
      createWallHandles({ store, select: env.select, world: () => world }),
      createBuildingHandles({ store, select: env.select, world: () => world }),
      // Before the pillars and spans: the points and control line are taken first.
      createMetroLineHandles({ store, select: env.select, world: () => world, camera: stage.camera, editing: () => settings.mode !== '2d' && env.selecting() && env.editing('metroPoints') && env.pickable('metroPoints') }),
      createMetroHandles({ store, select: env.select, world: () => world }),
      createStationHandles({ store, select: env.select, world: () => world }),
      createTrackHandles({ store, select: env.select }),
      createLinkHandles({ store, select: env.select, world: () => world }),
      createAreaHandles({ store, select: env.select, layer: 'zones' }),
      createAreaHandles({ store, select: env.select, layer: 'areas' }),
    ],
    world: () => world,
    active: () => settings.mode !== '2d' && env.selecting(),
    pickable: env.pickable,
    editing: env.editing,
    onPicked(p) {
      // Out of sight on the map: the map goes there.
      const w = pane.clientWidth / 2 / view.cam.scale,
        h = pane.clientHeight / 2 / view.cam.scale
      if (!settings.follow || settings.mode !== 'split' || (Math.abs(p.x - view.cam.x) < w && Math.abs(p.z - view.cam.z) < h)) return
      view.centreOn(p.x, p.z)
      known = { ...view.cam }
    },
    say: env.say,
  })
  const ghost = createMetroGhost(store)
  drawn.add(lines, mark, handles.group, ghost.group)
  let drawnStale = true
  let drawnRev = -1
  const HEIGHT = GROUND + 0.08

  /** The outlines of a feature on the ground, as x, z pairs. */
  function outlinesOf(layer: LayerName, f: any): { line: ArrayLike<number>; closed: boolean }[] {
    if (layer === 'roads') {
      const line = lineOf(store.net, f)
      return line ? [{ line, closed: false }] : []
    }
    if (layer === 'roadNodes') return [{ line: [f.x - 2, f.z - 2, f.x + 2, f.z - 2, f.x + 2, f.z + 2, f.x - 2, f.z + 2], closed: true }]
    if (layer === 'footbridges' && f.kind !== 'junction') return [{ line: footbridgeSpan(f).flat(), closed: false }]
    if (layer === 'metroLinks') return linkLines(store, f.id, true).map((line) => ({ line, closed: false }))
    if (layer === 'metroStations') return metroOutlines(metroData(store, true), { layer, id: f.id }, f)
    if (layer === 'metroPillars' || layer === 'metroSpans') {
      const d = metroData(store, true)
      return metroOutlines({ ...d, pillars: d.pillars.map((p) => (p.id === f.id ? f : p)) }, { layer, id: f.id })
    }
    const { rings, closed } = shapesOf(layer, f)
    if (rings.length) return rings.map((line) => ({ line, closed }))
    const box = boxOf(layer, f, store.nodes, store.net)
    return box ? [{ line: [box.x0, box.z0, box.x1, box.z0, box.x1, box.z1, box.x0, box.z1], closed: true }] : []
  }
  function redrawLines() {
    drawnStale = false
    drawnRev = store.previewRev
    for (const o of [...lines.children]) (o as T.Mesh).geometry.dispose()
    lines.clear()
    const list = selection()
    // Dragged roads, and a single road, round point, footbridge, section or shape, are drawn with their handles; so are trees.
    const others = (layer: LayerName, dragging: boolean) =>
      layer === 'roads' || layer === 'roadNodes' ? !dragging && list.length > 1 : ['footbridges', 'areas', 'buildings', 'zones', 'metroPillars', 'metroSpans', 'walls', 'metroStations', 'metroTracks', 'metroLinks'].includes(layer) ? list.length > 1 : layer !== 'trees' || !list.every((t) => t.layer === 'trees')
    // A selected entrance has its own outline (station-handles.ts), not that of its station.
    const add = (layer: LayerName, f: unknown, look: typeof selected) => {
      const outlines = outlinesOf(layer, f).map(({ line, closed }) => (closed ? [...Array.from(line), line[0], line[1]] : line))
      const o = fatLines(outlines, look, lines.position.x, lines.position.z)
      if (o) lines.add(o)
    }
    lines.position.set(Math.round(view.cam.x), HEIGHT, Math.round(view.cam.z))
    if (store.previewCount)
      for (const p of store.previews.values()) {
        if (others(p.target.layer, true)) add(p.target.layer, p.feature, dragged)
      }
    else
      for (const t of list.slice(0, 200)) {
        const f = store.get(t.layer, t.id)
        if (f && !(t.layer === 'metroStations' && t.arm) && others(t.layer, false)) add(t.layer, f, selected)
      }
  }

  // --- The camera on the map ---

  const forward = new T.Vector3()
  /** The place on the ground in the middle of the 3D view, not further than LOOK away. */
  function look() {
    const { eye, target } = stage.getPose()
    forward.set(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]).normalize()
    const flat = Math.hypot(forward.x, forward.z)
    const down = forward.y < -0.01 ? (GROUND - eye[1]) / forward.y : Infinity
    const reach = Math.max(0, Math.min(down * flat, LOOK))
    const k = flat > 1e-4 ? reach / flat : 0
    return { x: eye[0] + forward.x * k, z: eye[2] + forward.z * k, eye }
  }
  /** From the south and above, so that what is up on the map is away in 3D; `span` is how much to see, in metres. */
  function lookAt(x: number, z: number, span: number) {
    const back = Math.min(260, Math.max(48, span * 0.8))
    stage.setPose([x, GROUND + back * 0.9, z + back], [x, GROUND, z], 60)
  }
  function shift(dx: number, dz: number) {
    const { eye, target, fov } = stage.getPose()
    stage.setPose([eye[0] + dx, eye[1], eye[2] + dz], [target[0] + dx, target[1], target[2] + dz], fov)
  }

  /** The pointer over the 3D view, on the ground. */
  let over3d: { x: number; z: number } | null = null
  let inside3d = false
  const ray = new T.Raycaster(),
    at = new T.Vector2(),
    hit = new T.Vector3(),
    plane = new T.Plane(new T.Vector3(0, 1, 0), -GROUND)
  const onMove = (e: PointerEvent) => {
    inside3d = true
    const box = canvas.getBoundingClientRect()
    at.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2)
    ray.setFromCamera(at, stage.camera)
    const o = world?.origin
    const p = o && ray.ray.intersectPlane(plane, hit)
    over3d = p && p.distanceTo(stage.camera.position) < 1500 ? { x: p.x + o.x, z: p.z + o.z } : null
    view.redraw()
  }
  const onLeave = () => {
    inside3d = false
    over3d = null
    view.redraw()
  }
  const onDouble = () => {
    if (settings.mode !== 'split' || !over3d) return
    view.centreOn(over3d.x, over3d.z)
    known = { ...view.cam }
  }
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('dblclick', onDouble)

  const layer: MapLayer = {
    id: 'camera',
    draw({ ctx, px }) {
      if (settings.mode !== 'split') return
      const { x, z, eye } = look()
      const heading = Math.atan2(z - eye[2], x - eye[0])
      const half = Math.atan(Math.tan(T.MathUtils.degToRad(stage.camera.fov) / 2) * stage.camera.aspect)
      const reach = Math.max(60 * px, Math.hypot(x - eye[0], z - eye[2]) * 1.25)
      ctx.beginPath()
      ctx.moveTo(eye[0], eye[2])
      ctx.arc(eye[0], eye[2], reach, heading - half, heading + half)
      ctx.closePath()
      ctx.fillStyle = 'rgba(255,194,71,0.12)'
      ctx.fill()
      ctx.lineWidth = 1.5 * px
      ctx.strokeStyle = 'rgba(255,194,71,0.85)'
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(eye[0], eye[2], 5 * px, 0, Math.PI * 2)
      ctx.fillStyle = '#ffc247'
      ctx.fill()
      if (over3d) {
        ctx.beginPath()
        ctx.arc(over3d.x, over3d.z, 6 * px, 0, Math.PI * 2)
        ctx.moveTo(over3d.x - 11 * px, over3d.z)
        ctx.lineTo(over3d.x + 11 * px, over3d.z)
        ctx.moveTo(over3d.x, over3d.z - 11 * px)
        ctx.lineTo(over3d.x, over3d.z + 11 * px)
        ctx.stroke()
      }
    },
  }

  /** The map's camera as it was when the 3D view last followed it. */
  let known: Camera = { ...view.cam }
  let pose = ''
  function follow() {
    if (settings.mode !== 'split') {
      known = { ...view.cam }
      return
    }
    const dx = view.cam.x - known.x,
      dz = view.cam.z - known.z
    known = { ...view.cam }
    if (settings.follow && (dx || dz) && !stage.isNavigating()) shift(dx, dz)
    const next = stage.getPose().eye.concat(stage.getPose().target).map((v) => v.toFixed(2)).join()
    if (next === pose) return
    pose = next
    view.redraw()
    // Flown out of the map: the map comes along.
    if (!settings.follow || !stage.isNavigating()) return
    const p = look()
    const w = pane.clientWidth / 2 / view.cam.scale,
      h = pane.clientHeight / 2 / view.cam.scale
    if (Math.abs(p.x - view.cam.x) > w || Math.abs(p.z - view.cam.z) > h) {
      view.centreOn(p.x, p.z)
      known = { ...view.cam }
    }
  }

  let lastFrame = 0
  show()
  if (settings.mode !== '2d') void build()

  return {
    layer,
    get mode() {
      return settings.mode
    },
    get world() {
      return world
    },
    get roadsSent() {
      return roadsSent
    },
    /** The 3D view shows the roads as the map does (for the checks). */
    get upToDate() {
      return !!world && !!roads && !roads.busy && !world.left && !tryDue && !roadsDue
    },
    /** A road is held in the 3D view. */
    get dragging() {
      return handles.dragging
    },
    setMode,
    /** The camera above a map point; opens the 3D view beside the map when there is none. */
    goTo(x: number, z: number, span = 0) {
      if (settings.mode === '2d') setMode('split')
      lookAt(x, z, span)
      // A jump of the map in the same moment is not to be followed on top of it.
      known = { ...view.cam }
    },
    /** The selection changed: the 3D view goes there when it is out of sight. */
    selected() {
      drawnStale = true
      if (settings.mode !== 'split' || !settings.follow || !world || handles.picking) return
      const t = selection()[0],
        f = t && store.get(t.layer, t.id),
        box = f && boxOf(t.layer, f, store.nodes, store.net)
      if (!box) return
      // Where it was clicked rather than its middle: a road may be a kilometre long.
      const c = view.cursor ?? { x: (box.x0 + box.x1) / 2, z: (box.z0 + box.z1) / 2 }
      const o = world.origin
      const p = new T.Vector3(c.x - o.x, GROUND, c.z - o.z)
      const far = p.distanceTo(stage.camera.position)
      p.project(stage.camera)
      if (p.z > 1 || Math.abs(p.x) > 0.9 || Math.abs(p.y) > 0.9 || far > 350) {
        const l = look()
        shift(c.x - l.x, c.z - l.z)
      }
    },
    /** The finished roads were worked out again. */
    networkChanged() {
      tryDue = false
      sendRoads()
      refreshNote()
    },
    /** Roads have other widths on trial, until the finished ones come. */
    networkTried() {
      tryDue = true
    },
    update(dt: number) {
      follow()
      if (settings.mode === '2d') return
      const now = performance.now()
      const calm = settings.mode === 'split' && !inside3d && !stage.isNavigating()
      const draw = !calm || (!!world?.left && !view.dragging) || now - lastFrame >= PACE
      stage.setRenderPaused(!draw)
      if (!draw) return
      const step = Math.min(0.1, calm ? (now - lastFrame) / 1000 : dt)
      lastFrame = now
      refreshNote()
      const text = world ? handles.hint() : ''
      if (hint.textContent !== text) hint.textContent = text
      hint.hidden = !text
      if (!world) return
      const c = view.cursor
      mark.visible = settings.mode === 'split' && !!c
      if (c) mark.position.set(c.x, HEIGHT, c.z)
      // The line is followed here, not in the task of the edit; what goes with it comes in later frames.
      if (lineMoved()) followLine()
      else {
        if (roadsDue) sendRoads()
        if (bridgesDue) sendFootbridges()
        tryRoads()
        moveFootbridges()
        moveViaduct()
        moveYard()
        moveWalls()
        moveHouses()
        moveLand()
      }
      if (drawnStale || drawnRev !== store.previewRev) redrawLines()
      ghost.update()
      world.update(step)
      // The camera has moved: the handles keep their size and place on the screen.
      handles.update()
    },
    setLight: () => world?.setLight(),
    stats() {
      if (!world || settings.mode === '2d') return ''
      return world.left ? `3D: ${world.left} left to load` : 'live 3D'
    },
    dispose() {
      disposed = true
      unsubscribe()
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('dblclick', onDouble)
      handles.dispose()
      ghost.dispose()
      close()
      for (const o of lines.children) (o as T.Mesh).geometry.dispose()
      for (const o of [ring, post]) o.geometry.dispose()
      for (const m of [selected, dragged, pointer]) m.dispose()
      stage.setViewLeft(0)
      viewport.style.removeProperty('--map-share')
      bar.remove()
      divider.remove()
      note.remove()
      hint.remove()
    },
  }
}
export type SplitView = ReturnType<typeof createSplitView>
