// Studio Workbench adapter for Dhaka traffic: marks junctions, bus stops, stands and bus routes
// into src/traffic/map.json, and previews the simulated traffic (Docs/Features/traffic/PLAN.md).
import { buildConfigFolder } from '../../../src/editor/panel'
import { getConfig, subscribe } from '../../../src/editor/store'
import { collectPillarFootprints, islandCircles } from '../../../src/roads/game'
import { type Island, pillarIslands } from '../../../src/roads/islands'
import { loadRoads } from '../../../src/roads/network'
import { createRoadSections } from '../../../src/roads/section'
import type { RoadEdge, RoadNetwork } from '../../../src/roads/types'
import { widthsAlong } from '../../../src/roads/types'
import { line6 } from '../../../src/route'
import { planLine6 } from '../../../src/viaductgen/plan'
import { viaductSections } from '../../../src/viaduct.sections.data'
import { buildTrafficGraph } from '../../../src/traffic/graph.ts'
import { findPath, resolveRoutes } from '../../../src/traffic/route.ts'
import type { Junction, StandKind, TrafficGraph } from '../../../src/traffic/types.ts'
import { loadCorridor } from '../../../src/corridor.ts'
import { createSight } from '../../../src/traffic/sight.ts'
import { onRoad } from '../../../src/traffic/graph.ts'
import { armAt, compass, junctionName, createMapStore, emptyMap, hasArm, toggleArm, type ArmToggle } from '../traffic-model'
import { createPreview, INSPECT_COLOURS } from '../traffic-preview'
import { STAND_LABEL, createMapView, type MapScene, type Marker, type Point } from '../traffic-view'
import type { CameraPreset, StudioAdapter } from './types'

type Tool = 'junction' | 'stop' | 'route' | 'closed'

const VIEW_KEY = 'dhaka-studio.traffic-view.v2'
const HINTS: Record<Tool, string> = {
  junction: 'Click a junction (white dot) to mark it. Drag to move, wheel to zoom.',
  stop: 'Click a road on the side where buses should stop (traffic keeps left). Click a stop again to remove it.',
  route: 'Pick or create a route, then click roads in the order the bus drives. The path fills in between.',
  closed: 'Click a road to close it to traffic (a private road, say), and again to open it.',
}

let cachedRoads: RoadNetwork | null = null
/** The kerbed islands round the metro's piers, as in the game. */
let cachedPiers: Island[] | null = null
/** Ids of road edges that no viewpoint on the line can see. */
let cachedUnseen: Set<number> | null = null

export const adapter: StudioAdapter = {
  id: 'traffic',
  label: 'Traffic',
  group: 'World & Infra',
  summary: 'Junction marks, bus stops & routes, stands, live traffic',
  cameraMode: 'orbit',
  async mount(stage, panel) {
    let disposed = false
    const prevGroundY = stage.ground.position.y
    const network = (cachedRoads ??= await loadRoads('/route/roads.bin.gz'))
    let view: ReturnType<typeof createMapView> | null = null
    let card: HTMLDivElement | null = null
    const store = await createMapStore(() => {
      refreshStatus()
      renderCard()
      view?.redraw()
    })

    // The editor's graph carries the automatic guesses: no marks applied.
    let editorGraph!: TrafficGraph
    const automatic = new Map<number, { arm: number; kind: StandKind }[]>()
    await stage.runBusy('Building the junction graph…', () => {
      const config = getConfig('traffic')
      editorGraph = buildTrafficGraph(network, emptyMap(), config)
      for (const s of resolveRoutes(editorGraph, emptyMap(), config, config.seed).stands) {
        if (!automatic.has(s.junction)) automatic.set(s.junction, [])
        automatic.get(s.junction)!.push(s)
      }
    })

    store.setJunctions(editorGraph.junctions)

    await stage.runBusy('Checking what the train can see…', async () => {
      if (cachedUnseen) return
      const sight = createSight(await loadCorridor('/route/corridor.bin.gz'), getConfig('traffic').range)
      const seen = new Set<number>()
      const all = new Set<number>()
      for (const link of editorGraph.links) {
        all.add(link.edge)
        if (!seen.has(link.edge) && sight.ever(link)) seen.add(link.edge)
      }
      cachedUnseen = new Set([...all].filter((id) => !seen.has(id)))
    })
    const unseen = cachedUnseen!

    let tool: Tool = 'junction'
    let selected: Junction | null = null
    let hotArm = -1
    let activeRoute = store.map.routes.length ? 0 : -1
    const pathCache = new Map<string, number[]>()

    const mirpur10At = (line6.stations.find((s) => s.en === 'Mirpur 10') ?? line6.stations[0]).at
    const state = {
      mode: 'preview' as 'map' | 'preview',
      station: mirpur10At,
      chainage: Math.round(mirpur10At),
      hour: Math.round(stage.getHour() * 10) / 10,
      speed: 1,
      paused: false,
      queues: true,
      onlySeen: true,
      overseer: 'Idle',
      status: '',
    }

    // --- Map data ---

    const widthAt = (e: RoadEdge, i: number) => {
      const w = widthsAlong(e)[i]
      return [w.median / 2 + w.left, w.median / 2 + w.right]
    }

    /** The nearest point of a drivable road, with the travel direction on whose left the click fell. */
    function nearestRoad(at: Point) {
      let best: { x: number; z: number; bearing: number; offset: number; distance: number; edge: RoadEdge } | null = null
      for (const e of network.edges) {
        if (e.rank > 3) continue
        const p = e.points
        for (let i = 2; i < p.length; i += 2) {
          const ax = p[i - 2],
            az = p[i - 1]
          const dx = p[i] - ax,
            dz = p[i + 1] - az
          const length = dx * dx + dz * dz
          if (!length) continue
          const u = Math.max(0, Math.min(1, ((at.x - ax) * dx + (at.z - az) * dz) / length))
          const x = ax + dx * u,
            z = az + dz * u
          const distance = Math.hypot(at.x - x, at.z - z)
          if (best && distance >= best.distance) continue
          const left = (at.x - x) * dz - (at.z - z) * dx >= 0
          const bearing = ((Math.atan2(left ? dx : -dx, left ? -dz : dz) * 180) / Math.PI + 360) % 360
          best = { x, z, bearing, offset: 0, distance, edge: e }
          best.offset = widthAt(e, i / 2)[left ? 0 : 1]
        }
      }
      return best
    }

    const stopOffsets = new Map<string, number>()
    function offsetOfStop(x: number, z: number) {
      const key = `${x},${z}`
      let v = stopOffsets.get(key)
      if (v === undefined) stopOffsets.set(key, (v = nearestRoad({ x, z })?.offset ?? 6))
      return v
    }

    function junctionMarkers(j: Junction): Marker[] {
      const mark = store.markOf(j)
      const out: Marker[] = []
      const push = (bearing: number, label: Marker['label'], along: number, auto = false) => {
        const arm = j.arms[armAt(j, bearing)]
        if (!arm) return
        const b = (arm.bearing * Math.PI) / 180
        out.push({
          x: arm.x + Math.sin(b) * along,
          z: arm.z - Math.cos(b) * along,
          // Buses and stands use the kerb of the side leaving the junction.
          bearing: arm.bearing,
          offset: arm.width / 2,
          label,
          auto,
        })
      }
      for (const b of mark?.busStops ?? []) push(b, 'BUS', 15)
      if (mark?.stands) for (const s of mark.stands) push(s.bearing, STAND_LABEL[s.kind], s.kind === 'cng' ? 14 : 6)
      else {
        for (const s of automatic.get(j.id) ?? []) {
          const arm = j.arms[s.arm]
          if (arm) push(arm.bearing, STAND_LABEL[s.kind], s.kind === 'cng' ? 14 : 6, true)
        }
      }
      return out
    }

    function routeLines(points: [number, number][]) {
      const lines: Float32Array[] = []
      const gaps: [Point, Point][] = []
      for (let i = 1; i < points.length; i++) {
        const key = `${points[i - 1]}|${points[i]}`
        let ids = pathCache.get(key)
        if (!ids) pathCache.set(key, (ids = findPath(editorGraph, points[i - 1], points[i])))
        if (!ids.length) {
          gaps.push([
            { x: points[i - 1][0], z: points[i - 1][1] },
            { x: points[i][0], z: points[i][1] },
          ])
        }
        for (const id of ids) {
          const link = editorGraph.links[id]
          const xz = new Float32Array(link.x.length * 2)
          for (let k = 0; k < link.x.length; k++) {
            xz[k * 2] = link.x[k]
            xz[k * 2 + 1] = link.z[k]
          }
          lines.push(xz)
        }
      }
      return { lines, gaps }
    }

    let sceneCache: MapScene | null = null
    function scene(): MapScene {
      if (sceneCache) return sceneCache
      const junctions = editorGraph.junctions.map((junction) => {
        const mark = store.markOf(junction)
        const hidden = junction.arms.every((a) => [a.in, a.out].every((id) => id < 0 || unseen.has(editorGraph.links[id].edge)))
        const roundabout = mark?.roundabout ?? junction.roundabout
        const signal = mark?.signal ?? (roundabout || junction.control === 'police')
        return { junction, marked: !!mark, roundabout, signal, hidden }
      })
      const markers: Marker[] = []
      for (const j of editorGraph.junctions) markers.push(...junctionMarkers(j))
      for (const s of store.map.roadStops) markers.push({ ...s, offset: offsetOfStop(s.x, s.z), label: 'BUS' })
      const mark = selected ? store.markOf(selected) : undefined
      const off = new Map<RoadEdge, 'closed' | 'unseen'>()
      for (const e of network.edges) {
        if (store.map.closed?.some(([x, z]) => onRoad(e, x, z))) off.set(e, 'closed')
        else if (unseen.has(e.id)) off.set(e, 'unseen')
      }
      return (sceneCache = {
        junctions,
        off,
        selected,
        arms: (selected?.arms ?? []).map((a) => ({
          x: a.x,
          z: a.z,
          bearing: a.bearing,
          name: armName(selected!, a.index),
          priority: hasArm(selected!, mark?.priority ?? [], a.index),
          hot: a.index === hotArm,
        })),
        markers,
        paths: store.map.routes.map((r, i) => ({
          ...routeLines(r.points),
          points: r.points,
          active: tool === 'route' && i === activeRoute,
        })),
      })
    }

    function redraw() {
      sceneCache = null
      view?.redraw()
    }

    function armName(j: Junction, index: number) {
      const name = compass(j.arms[index].bearing)
      const same = j.arms.filter((a) => compass(a.bearing) === name)
      return same.length > 1 ? name + (same.findIndex((a) => a.index === index) + 1) : name
    }

    // --- Edits ---

    function toggle(j: Junction, arm: number, what: ArmToggle) {
      store.editMark(j, (m) => {
        if (what === 'priority' || what === 'busStops') {
          m[what] = toggleArm(j, m[what], arm)
          return
        }
        // The first change by hand starts from the automatic stands, so they are not lost.
        const stands = m.stands ?? (automatic.get(j.id) ?? []).map((s) => ({ bearing: +j.arms[s.arm].bearing.toFixed(1), kind: s.kind }))
        const same = (s: (typeof stands)[number]) => s.kind === what && armAt(j, s.bearing) === arm
        m.stands = stands.some(same)
          ? stands.filter((s) => !same(s))
          : [...stands, { bearing: +j.arms[arm].bearing.toFixed(1), kind: what }]
      })
    }

    function click(at: Point, pixel: number) {
      if (tool === 'junction') {
        let best: Junction | null = null
        let near = Infinity
        for (const j of editorGraph.junctions) {
          const d = Math.hypot(j.x - at.x, j.z - at.z)
          if (d < near && d < Math.max(j.radius, 14 * pixel)) {
            near = d
            best = j
          }
        }
        selected = best
        hotArm = -1
        renderCard()
        return
      }
      if (tool === 'stop') {
        const markers = scene().markers.slice(scene().markers.length - store.map.roadStops.length)
        const hit = markers.findIndex((m) => {
          const b = (m.bearing * Math.PI) / 180
          const out = m.offset + 11 * pixel
          return Math.hypot(m.x - Math.cos(b) * out - at.x, m.z - Math.sin(b) * out - at.z) < 13 * pixel
        })
        if (hit >= 0) store.map.roadStops.splice(hit, 1)
        else {
          const road = nearestRoad(at)
          if (!road || road.distance > Math.max(30, 12 * pixel)) return
          store.map.roadStops.push({ x: +road.x.toFixed(2), z: +road.z.toFixed(2), bearing: +road.bearing.toFixed(1) })
        }
        store.changed()
        return
      }
      if (tool === 'closed') {
        const road = nearestRoad(at)
        if (!road || road.distance > Math.max(30, 12 * pixel)) return
        const closed = store.map.closed ?? []
        const open = closed.filter(([x, z]) => !onRoad(road.edge, x, z))
        // By the middle of the road's own points, which no other road shares.
        const p = road.edge.points
        const i = (p.length >> 2) * 2
        if (open.length === closed.length) open.push([+((p[i - 2] + p[i]) / 2).toFixed(2), +((p[i - 1] + p[i + 1]) / 2).toFixed(2)])
        store.map.closed = open
        store.changed()
        return
      }
      const route = store.map.routes[activeRoute]
      const road = nearestRoad(at)
      if (!route || !road || road.distance > Math.max(30, 12 * pixel)) return
      route.points.push([+road.x.toFixed(2), +road.z.toFixed(2)])
      store.changed()
    }

    // --- DOM ---

    const host = stage.renderer.domElement.parentElement!
    view = createMapView(host, network, scene, click)
    card = document.createElement('div')
    card.className = 'traffic-card'
    host.appendChild(card)

    function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
      const node = document.createElement(tag)
      node.textContent = text
      node.className = className
      return node
    }
    function button(label: string, onClick: () => void, on = false, title = '') {
      const b = el('button', label, on ? 'traffic-btn is-on' : 'traffic-btn')
      b.type = 'button'
      b.title = title
      b.addEventListener('click', onClick)
      return b
    }
    function row(...children: Node[]) {
      const d = el('div', '', 'traffic-row')
      d.append(...children)
      return d
    }

    function renderCard() {
      sceneCache = null
      view?.redraw()
      if (!card) return
      card.replaceChildren()
      const tabs = (['junction', 'stop', 'route', 'closed'] as Tool[]).map((t) =>
        button(
          { junction: 'Junctions', stop: 'Road bus stops', route: 'Bus routes', closed: 'Closed roads' }[t],
          () => {
            tool = t
            if (t !== 'junction') selected = null
            renderCard()
          },
          tool === t,
        ),
      )
      card.append(row(...tabs), el('p', HINTS[tool], 'traffic-hint'))

      if (tool === 'junction' && selected) junctionCard(selected)
      if (tool === 'stop') {
        card.append(el('p', `${store.map.roadStops.length} road bus stop(s) marked.`))
      }
      if (tool === 'route') routeCard()
      if (tool === 'closed') card.append(el('p', `${store.map.closed?.length ?? 0} road(s) closed. ${unseen.size} more are never seen from the train (dark).`))

      const save = button(store.dirty() ? 'Save map (unsaved changes)' : 'Map saved', () => void saveMap(), store.dirty())
      save.disabled = !store.dirty()
      card.append(row(save))
    }

    function junctionCard(j: Junction) {
      const mark = store.markOf(j)
      const roundabout = mark?.roundabout ?? j.roundabout
      const autoSignal = roundabout || j.control === 'police'
      const signal = mark?.signal ?? autoSignal
      card!.append(
        el(
          'h3',
          `${junctionName(j)} · ${roundabout ? 'Roundabout' : 'Junction'} · ${j.arms.length} arms · ${signal ? 'signal' : 'free'}`,
        ),
      )
      const pick = el('select')
      for (const [value, label] of [
        ['auto', `Automatic (${j.roundabout ? 'roundabout' : 'crossing'})`],
        ['yes', 'Roundabout'],
        ['no', 'Crossing'],
      ]) {
        const o = el('option', label)
        o.value = value
        pick.appendChild(o)
      }
      pick.value = mark?.roundabout === undefined ? 'auto' : mark.roundabout ? 'yes' : 'no'
      pick.addEventListener('change', () =>
        store.editMark(j, (m) => {
          if (pick.value === 'auto') delete m.roundabout
          else m.roundabout = pick.value === 'yes'
        }),
      )
      card!.append(row(el('span', 'Shape'), pick))

      const sigPick = el('select')
      for (const [value, label] of [
        ['auto', `Automatic (${autoSignal ? 'signal' : 'free'})`],
        ['yes', 'Traffic signal'],
        ['no', 'No signal (free)'],
      ]) {
        const o = el('option', label)
        o.value = value
        sigPick.appendChild(o)
      }
      sigPick.value = mark?.signal === undefined ? 'auto' : mark.signal ? 'yes' : 'no'
      sigPick.addEventListener('change', () =>
        store.editMark(j, (m) => {
          if (sigPick.value === 'auto') delete m.signal
          else m.signal = sigPick.value === 'yes'
        }),
      )
      card!.append(row(el('span', 'Signal'), sigPick))

      const auto = automatic.get(j.id) ?? []
      for (const arm of j.arms) {
        const has = (what: ArmToggle) => {
          if (what === 'priority' || what === 'busStops') return hasArm(j, mark?.[what] ?? [], arm.index)
          if (mark?.stands) return mark.stands.some((s) => s.kind === what && armAt(j, s.bearing) === arm.index)
          return auto.some((s) => s.arm === arm.index && s.kind === what)
        }
        const box = el('div', '', 'traffic-arm')
        const oneWay = arm.in < 0 ? ' · exit only' : arm.out < 0 ? ' · entry only' : ''
        box.append(el('b', `${armName(j, arm.index)} arm`), el('span', ` ${Math.round(arm.width)} m wide${oneWay}`))
        box.append(
          row(
            ...(
              [
                ['priority', 'Priority', 'This direction is held less often and for less time'],
                ['busStops', 'Bus stop', 'Buses stop on the kerb of the side leaving the junction'],
                ['rickshaw', 'Rickshaws', 'Rickshaw stand'],
                ['cng', 'CNGs', 'CNG stand'],
              ] as [ArmToggle, string, string][]
            ).map(([what, label, title]) => {
              const b = button(label, () => toggle(j, arm.index, what), has(what), title)
              // Stops and stands sit on the leaving side, so an entry-only arm has none.
              b.disabled = what !== 'priority' && arm.out < 0
              return b
            }),
          ),
        )
        box.addEventListener('pointerenter', () => {
          hotArm = arm.index
          redraw()
        })
        box.addEventListener('pointerleave', () => {
          hotArm = -1
          redraw()
        })
        card!.append(box)
      }
      card!.append(
        el('p', mark?.stands ? 'Stands: set by hand.' : 'Stands: automatic (faded on the map).', 'traffic-hint'),
        row(
          button('Automatic stands', () => store.editMark(j, (m) => (m.stands = null))),
          button('No stands', () => store.editMark(j, (m) => (m.stands = []))),
          button('Reset junction', () => store.clearJunction(j)),
        ),
      )
    }

    function routeCard() {
      const routes = store.map.routes
      routes.forEach((r, i) => {
        card!.append(
          row(
            button(
              `${r.name} (${r.points.length} points)`,
              () => {
                activeRoute = i
                renderCard()
              },
              i === activeRoute,
            ),
          ),
        )
      })
      const name = el('input')
      name.placeholder = `Route ${routes.length + 1}`
      card!.append(
        row(
          name,
          button('New route', () => {
            routes.push({ name: name.value.trim() || `Route ${routes.length + 1}`, points: [] })
            activeRoute = routes.length - 1
            store.changed()
          }),
        ),
      )
      const route = routes[activeRoute]
      if (!route) return
      card!.append(
        row(
          button('Undo last point', () => {
            route.points.pop()
            store.changed()
          }),
          button('Delete route', () => {
            if (!confirm(`Delete "${route.name}"?`)) return
            routes.splice(activeRoute, 1)
            activeRoute = routes.length - 1
            store.changed()
          }),
        ),
      )
      if (scene().paths[activeRoute]?.gaps.length) {
        card!.append(el('p', 'A dashed red line marks two points with no drivable path. Undo and click again.', 'traffic-hint'))
      }
    }

    async function saveMap() {
      try {
        await store.save()
        state.status = 'Saved to src/traffic/map.json'
      } catch (err) {
        console.error(err)
        state.status = err instanceof Error ? err.message : String(err)
        alert(state.status)
      }
      panel.refresh()
    }

    function refreshStatus() {
      state.status = store.dirty() ? '● Unsaved changes' : 'Saved'
      panel.refresh()
    }

    // --- Preview ---

    let preview: Awaited<ReturnType<typeof createPreview>> | null = null
    let previewLoading: Promise<void> | null = null
    let built = -1
    let builtConfig = ''
    let t = state.hour * 3600
    let lastHour = -1
    const centre = { x: 0, z: 0 }

    const presets: CameraPreset[] = [
      { label: 'Mirpur 10', eye: [6, 102, 34], target: [6, 0, -2], fov: 46 },
      { label: 'Train eye', eye: [0, 16, 60], target: [0, 0, 0], fov: 55 },
      { label: 'Street', eye: [18, 6, 28], target: [0, 1, 0], fov: 50 },
      { label: 'Above', eye: [0, 140, 60], target: [0, 0, 0], fov: 46 },
    ]

    function nearestChainage(x: number, z: number) {
      let best = 0
      let near = Infinity
      for (let s = line6.start; s <= line6.length; s += 10) {
        const f = line6.frame(s)
        const d = (f.x - x) ** 2 + (f.z - z) ** 2
        if (d < near) {
          near = d
          best = s
        }
      }
      return best
    }

    /** The train preset looks along the track at its height, past the view centre. */
    function aimPresets() {
      const s = nearestChainage(centre.x, centre.z)
      const from = line6.frame(s - 55)
      const off = Math.hypot(line6.frame(s).x - centre.x, line6.frame(s).z - centre.z)
      presets[1].eye = off < 200 ? [from.x - centre.x, 16, from.z - centre.z] : [0, 16, 60]
      const to = line6.frame(s + 15)
      presets[1].target = off < 200 ? [to.x - centre.x, 0, to.z - centre.z] : [0, 0, 0]
    }

    async function startPreview(restart = false) {
      centre.x = view!.view.x
      centre.z = view!.view.z
      const moved = !preview || Math.hypot(preview.origin.x - centre.x, preview.origin.z - centre.z) > 50
      const config = getConfig('traffic')
      const key = JSON.stringify(config)
      if (!restart && !moved && built === store.revision && key === builtConfig) return
      await stage.runBusy('Starting traffic…', async () => {
        if (!cachedPiers) {
          const sections = createRoadSections(network)
          cachedPiers = pillarIslands(network, sections, collectPillarFootprints(planLine6(sections, viaductSections).footprints))
        }
        preview ??= await createPreview(stage, network, unseen, cachedPiers)
        if (disposed) return
        const graph = buildTrafficGraph(network, store.map, config, islandCircles(cachedPiers))
        preview.build(graph, store.map, config, centre.x, centre.z)
        preview.showQueues(state.queues)
        preview.showUnseen(!state.onlySeen)
        built = store.revision
        builtConfig = key
        aimPresets()
        stage.setShadowRange(150)
        // Well under the roads, which would otherwise flicker against it from high up.
        stage.setGroundY(-0.25)
        stage.applyPreset(presets[0])
      })
    }

    function setMode(mode: 'map' | 'preview') {
      state.mode = mode
      view!.canvas.hidden = card!.hidden = mode !== 'map'
      view!.redraw()
      panel.refresh()
      if (mode === 'preview') {
        stage.setHour(state.hour, 0)
        previewLoading = (previewLoading ?? Promise.resolve())
          .then(() => startPreview())
          .then(() => {
            if (preview) preview.root.visible = state.mode === 'preview'
          })
          .catch((err) => {
            console.error(err)
            alert(`Preview failed: ${err instanceof Error ? err.message : err}`)
          })
      } else if (preview) preview.root.visible = false
      if (mode !== 'preview') inspectCard.hidden = true
    }

    function jump(s: number) {
      const f = line6.frame(s)
      view!.centreOn(f.x, f.z, Math.max(view!.view.scale, 0.8))
      if (state.mode === 'preview') setMode('preview')
    }

    // --- Vehicle inspector (live view): click a vehicle to see its chosen way and state ---

    const inspectCard = document.createElement('div')
    inspectCard.className = 'traffic-card traffic-inspect'
    inspectCard.hidden = true
    host.appendChild(inspectCard)
    const canvas3d = stage.renderer.domElement
    let downAt: { x: number; y: number } | null = null
    let inspectWait = 0
    const onDown = (e: PointerEvent) => {
      downAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
    }
    const onUp = (e: PointerEvent) => {
      if (!downAt || state.mode !== 'preview' || !preview) return
      const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y)
      downAt = null
      if (moved > 5) return
      const r = canvas3d.getBoundingClientRect()
      preview.select(preview.pick(e.clientX - r.left, e.clientY - r.top, r.width, r.height))
      inspectWait = 0
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && preview && preview.selected >= 0) preview.select(-1)
    }
    canvas3d.addEventListener('pointerdown', onDown)
    canvas3d.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey)

    const swatch = (colour: string) => `<i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${colour};margin-right:4px"></i>`
    const vlink = (id: number) => (id >= 0 ? ` <a href="#" data-v="${id}" style="color:#93c5fd">#${id}</a>` : '')
    const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
    inspectCard.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-v]') as HTMLElement | null
      if (a) {
        e.preventDefault()
        preview?.select(+a.dataset.v!)
        inspectWait = 0
      } else if ((e.target as HTMLElement).closest('[data-close]')) preview?.select(-1)
    })

    const KIND_COLOURS: Record<string, string> = {
      replan: '#ff5ad6',
      route: INSPECT_COLOURS.path,
      mode: '#e5e7eb',
      clear: '#22e05a',
      entry: INSPECT_COLOURS.why,
      held: INSPECT_COLOURS.limit,
    }
    const KIND_LABELS: Record<string, string> = { replan: 'TURN', route: 'route', mode: 'mode', clear: 'clear', entry: 'entry', held: 'held' }
    function history(info: NonNullable<ReturnType<NonNullable<typeof preview>['inspect']>>) {
      if (!info.history.length) return '<p>–</p>'
      return info.history
        .slice()
        .reverse()
        .map((h) => {
          const ago = (info.now - h.t0).toFixed(1)
          const span = h.t1 - h.t0 > 0.15 ? ` · for ${(h.t1 - h.t0).toFixed(1)} s` : ''
          const rep = h.n > 1 ? ` · ×${h.n}` : ''
          const c = KIND_COLOURS[h.kind] ?? '#e5e7eb'
          const label = h.kind === 'replan' ? `<b style="color:${c}">${KIND_LABELS[h.kind]}</b>` : `<span style="color:${c}">${KIND_LABELS[h.kind] ?? h.kind}</span>`
          return `<div><span style="opacity:.6;display:inline-block;min-width:38px">-${ago}</span> ${label} ${esc(h.text)}${vlink(h.by)}<span style="opacity:.6">${span}${rep}</span></div>`
        })
        .join('')
    }

    let shownId = -1
    function renderInspect() {
      const info = state.mode === 'preview' && preview ? preview.inspect() : null
      inspectCard.hidden = !info
      if (!info) return
      // Held still under the mouse, so the links in it stay clickable.
      if (info.id === shownId && inspectCard.matches(':hover')) return
      shownId = info.id
      const sig = info.signal ? `<b style="color:${info.signal === 'go' ? '#22e05a' : info.signal === 'creep' ? '#ffb400' : '#ff2a1f'}">${info.signal}</b>` : '–'
      const turn = info.move ? `arm ${info.move.from} → ${info.move.to}, ${info.move.turn}` : 'no junction ahead'
      const prog = info.move && info.mode === 'crossing' ? ` · ${info.move.q.toFixed(1)} / ${info.move.length.toFixed(0)} m through the box` : info.move ? ` · ${(-info.move.q).toFixed(1)} m to the mouth` : ''
      inspectCard.innerHTML = `
        <div class="traffic-row" style="justify-content:space-between"><b>#${info.id} ${info.type}</b><button class="traffic-btn" data-close>Close (Esc)</button></div>
        <p>${info.mode} · ${info.speed.toFixed(1)} / ${info.desired.toFixed(1)} m/s</p>
        <p>${info.junction >= 0 ? `J${info.junction}` : ''} ${turn}${prog}</p>
        <p>Signal: ${sig} · Cleared: <b>${info.committed ? `yes (order ${info.order})` : 'no'}</b></p>
        <p>Wait ${info.wait.toFixed(1)} s · stuck ${info.stuck.toFixed(1)} s · patience ${info.patience.toFixed(1)} s</p>
        <h3>${swatch(INSPECT_COLOURS.limit)}Held this step by</h3><p>${esc(info.limit || '–')}${vlink(info.limitBy)}</p>
        <h3>${swatch(INSPECT_COLOURS.why)}Junction entry</h3><p>${esc(info.why || '–')}${vlink(info.whyBy)}</p>
        <h3>${swatch(INSPECT_COLOURS.yieldTo)}Waiting on</h3><p>${info.yieldTo >= 0 ? vlink(info.yieldTo) : '–'}</p>
        <h3>History <span class="traffic-hint">(newest first, seconds ago)</span></h3>
        <div style="max-height:220px;overflow-y:auto;font-size:11px;line-height:1.45">${history(info)}</div>
        <p class="traffic-hint">${swatch(INSPECT_COLOURS.path)}chosen way ${swatch(INSPECT_COLOURS.box)}through the junction box ${swatch(INSPECT_COLOURS.me)}this vehicle. Click a #number to jump to it, or another vehicle in the view.</p>`
    }

    // --- Panel ---

    panel.addBinding(state, 'status', { label: 'Map', readonly: true })
    panel.addButton({ title: 'Save map (Ctrl+S)' }).on('click', () => void saveMap())
    panel.addButton({ title: 'Discard unsaved changes' }).on('click', () => {
      if (store.dirty() && confirm('Throw away all unsaved map changes?')) store.revert()
    })
    panel
      .addBinding(state, 'mode', { label: 'View', options: { 'Map editor': 'map', 'Live traffic (3D)': 'preview' } })
      .on('change', () => setMode(state.mode))
    const goto = panel.addFolder({ title: 'Jump to', expanded: true })
    goto
      .addBinding(state, 'station', {
        label: 'Station',
        options: Object.fromEntries(line6.stations.map((s) => [s.en, s.at])),
      })
      .on('change', (ev) => jump(ev.value))
    goto.addBinding(state, 'chainage', { label: 'Chainage m', step: 10, min: 0, max: Math.floor(line6.length) })
    goto.addButton({ title: 'Go to chainage' }).on('click', () => jump(state.chainage))
    goto.addButton({ title: 'Whole network' }).on('click', () => {
      view!.centreOn(line6.frame(line6.length / 2).x, line6.frame(line6.length / 2).z, 0.045)
    })
    const live = panel.addFolder({ title: 'Live traffic', expanded: true })
    live.addBinding(state, 'hour', { label: 'Time of day', min: 0, max: 23.9, step: 0.1 }).on('change', (ev) => {
      t = ev.value * 3600
      lastHour = ev.value
      stage.setHour(ev.value, 0)
    })
    live.addBinding(state, 'speed', { label: 'Time scale', min: 0.25, max: 8, step: 0.25 })
    live.addBinding(state, 'paused', { label: 'Pause' })
    live.addBinding(state, 'queues', { label: 'Overlay & labels' }).on('change', (ev) => preview?.showQueues(ev.value))
    live.addBinding(state, 'onlySeen', { label: 'Only seen roads' }).on('change', () => preview?.showUnseen(!state.onlySeen))
    const overseerBinding = live.addBinding(state, 'overseer', { label: 'Overseer', readonly: true })
    live.addButton({ title: 'Restart traffic here' }).on('click', () => {
      if (state.mode !== 'preview') setMode('preview')
      else void startPreview(true)
    })

    const config = buildConfigFolder(panel, 'traffic', { expanded: false })
    let configTimer = 0
    const unsubscribe = subscribe('traffic', () => {
      clearTimeout(configTimer)
      configTimer = window.setTimeout(() => {
        if (state.mode === 'preview') void startPreview()
      }, 500)
    })

    // --- Start ---
    // Default centre: Mirpur 10 main intersection (J285, nearest major junction to Mirpur 10 station)
    const m10 = line6.frame(mirpur10At)
    let startX = m10.x,
      startZ = m10.z,
      bestD = 120
    for (const j of editorGraph.junctions) {
      if (j.arms.length < 4) continue
      const d = Math.hypot(j.x - m10.x, j.z - m10.z)
      if (d < bestD) {
        bestD = d
        startX = j.x
        startZ = j.z
      }
    }
    let stored: { x: number; z: number; scale: number } | null = null
    try {
      stored = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null')
    } catch {
      // Ignore a broken stored view.
    }
    view.centreOn(stored?.x ?? startX, stored?.z ?? startZ, stored?.scale ?? 0.6)
    refreshStatus()
    if (store.restored) state.status = store.restored
    panel.refresh()
    renderCard()
    // Open the 3D live view on Mirpur 10 by default.
    setMode('preview')

    return {
      presets,
      save: async () => {
        if (!store.dirty()) return false
        await store.save()
        return true
      },
      onHourChange(hour) {
        if (Math.abs(hour - lastHour) < 0.01) return
        lastHour = hour
        state.hour = +hour.toFixed(1)
        t = hour * 3600
        panel.refresh()
      },
      update(dt) {
        view!.frame()
        if (state.mode !== 'preview' || !preview?.root.visible) return
        const step = state.paused ? 0 : dt * state.speed
        t += step
        preview.update(step, t)
        if (--inspectWait <= 0) {
          inspectWait = 6
          renderInspect()
          const nextOv = preview.overseerSummary()
          if (nextOv !== state.overseer) {
            state.overseer = nextOv
            overseerBinding.refresh()
          }
        }
      },
      stats() {
        return state.mode === 'preview'
          ? `${preview?.stats() ?? 'starting…'} · ${String(Math.floor(t / 3600) % 24).padStart(2, '0')}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}`
          : `${editorGraph.junctions.length} junctions · ${store.map.junctions.length} marked · ${store.map.roadStops.length} stops · ${store.map.routes.length} routes`
      },
      dispose() {
        disposed = true
        stage.setGroundY(prevGroundY)
        try {
          localStorage.setItem(VIEW_KEY, JSON.stringify(view!.view))
        } catch {
          // Not essential.
        }
        clearTimeout(configTimer)
        unsubscribe()
        config.dispose()
        preview?.dispose()
        view!.dispose()
        card!.remove()
        inspectCard.remove()
        canvas3d.removeEventListener('pointerdown', onDown)
        canvas3d.removeEventListener('pointerup', onUp)
        window.removeEventListener('keydown', onKey)
      },
    }
  },
}
