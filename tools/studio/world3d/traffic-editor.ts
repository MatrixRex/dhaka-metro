// The 2D marks editor of World 3D's Traffic folder: a top-down map over the 3D view on which
// junctions, bus stops, stands, bus routes and closed roads are marked into src/traffic/map.json.
// The map store is the Traffic folder's, so the 3D view and Ctrl+S see the same edits.
import { getConfig } from '../../../src/editor/store'
import type { RoadEdge } from '../../../src/roads/types'
import { widthsAlong } from '../../../src/roads/types'
import { line6 } from '../../../src/route'
import { buildTrafficGraph, onRoad } from '../../../src/traffic/graph.ts'
import type { TrafficDebug } from '../../../src/traffic/index.ts'
import { findPath, resolveRoutes } from '../../../src/traffic/route.ts'
import type { Junction, StandKind, TrafficGraph } from '../../../src/traffic/types.ts'
import type { StudioStage } from '../adapters/types'
import { armAt, compass, emptyMap, hasArm, junctionName, toggleArm, type ArmToggle, type MapStore } from '../traffic-model'
import { STAND_LABEL, createMapView, type MapScene, type Marker, type Point } from '../traffic-view'

type Tool = 'junction' | 'stop' | 'route' | 'closed'

const VIEW_KEY = 'dhaka-studio.traffic-view.v2'
const HINTS: Record<Tool, string> = {
  junction: 'Click a junction (white dot) to mark it. Drag to move, wheel to zoom.',
  stop: 'Click a road on the side where buses should stop (traffic keeps left). Click a stop again to remove it.',
  route: 'Pick or create a route, then click roads in the order the bus drives. The path fills in between.',
  closed: 'Click a road to close it to traffic (a private road, say), and again to open it.',
}

/** Ids of road edges that no viewpoint on the line can see. */
let cachedUnseen: Set<number> | null = null

export function createTrafficEditor(
  stage: StudioStage,
  host: HTMLElement,
  debug: TrafficDebug,
  store: MapStore,
  actions: { viewCentre(): { x: number; z: number }; save(): void },
) {
  const network = debug.network
  let view: ReturnType<typeof createMapView> | null = null
  let card: HTMLDivElement | null = null
  let disposed = false,
    shown = false
  // The editor's graph carries the automatic guesses: no marks applied, no pier islands.
  let editorGraph!: TrafficGraph
  const automatic = new Map<number, { arm: number; kind: StandKind }[]>()
  let unseen = new Set<number>()

  function build() {
    const config = getConfig('traffic')
    editorGraph = buildTrafficGraph(network, emptyMap(), config)
    for (const s of resolveRoutes(editorGraph, emptyMap(), config, config.seed).stands) {
      if (!automatic.has(s.junction)) automatic.set(s.junction, [])
      automatic.get(s.junction)!.push(s)
    }
    store.setJunctions(editorGraph.junctions)
    const sight = debug.sight
    if (sight && !cachedUnseen) {
      const seen = new Set<number>()
      const all = new Set<number>()
      for (const link of editorGraph.links) {
        all.add(link.edge)
        if (!seen.has(link.edge) && sight.ever(link)) seen.add(link.edge)
      }
      cachedUnseen = new Set([...all].filter((id) => !seen.has(id)))
    }
    unseen = cachedUnseen ?? unseen

    view = createMapView(host, network, scene, click)
    card = document.createElement('div')
    card.className = 'traffic-card'
    host.appendChild(card)
    let scale = 0.6
    try {
      scale = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null')?.scale || scale
    } catch {
      // Ignore a broken stored view.
    }
    view.view.scale = scale
  }

  let tool: Tool = 'junction'
  let selected: Junction | null = null
  let hotArm = -1
  let activeRoute = store.map.routes.length ? 0 : -1
  const pathCache = new Map<string, number[]>()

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
      if (e.profile.internal || store.map.closed?.some(([x, z]) => onRoad(e, x, z))) off.set(e, 'closed')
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

    const save = button(store.dirty() ? 'Save map (unsaved changes)' : 'Map saved', actions.save, store.dirty())
    save.disabled = !store.dirty()
    card.append(row(save, button('Whole network', wholeNetwork)))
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

  function wholeNetwork() {
    const f = line6.frame(line6.length / 2)
    view!.centreOn(f.x, f.z, 0.045)
  }

  /** Where the 3D view looked when last seen: a jump made there moves the map with it. */
  let last = { x: NaN, z: NaN }
  function follow() {
    const at = actions.viewCentre()
    if (Math.hypot(at.x - last.x, at.z - last.z) < 1) return
    last = at
    view!.centreOn(at.x, at.z)
  }

  let building: Promise<void> | null = null
  return {
    /** The first time, builds the junction graph the map is drawn from. */
    async show(on: boolean) {
      shown = on
      if (on) {
        building ??= stage.runBusy('Building the junction graph…', () => {
          if (!disposed) build()
        })
        await building
      }
      if (disposed || !view) return
      view.canvas.hidden = card!.hidden = !shown
      if (!shown) return
      last = { x: NaN, z: NaN }
      follow()
      renderCard()
    },
    /** The selected junction, else the middle of the map. */
    focus() {
      if (selected) return { x: selected.x, z: selected.z }
      return view ? { x: view.view.x, z: view.view.z } : actions.viewCentre()
    },
    /** Every frame while shown. */
    frame() {
      if (!view) return
      follow()
      view.frame()
    },
    /** The marks changed. */
    changed() {
      if (view) renderCard()
    },
    stats: () =>
      editorGraph
        ? `${editorGraph.junctions.length} junctions · ${store.map.junctions.length} marked · ${store.map.roadStops.length} stops · ${store.map.routes.length} routes`
        : '',
    dispose() {
      disposed = true
      if (!view) return
      try {
        localStorage.setItem(VIEW_KEY, JSON.stringify(view.view))
      } catch {
        // Not essential.
      }
      view.dispose()
      card!.remove()
    },
  }
}
