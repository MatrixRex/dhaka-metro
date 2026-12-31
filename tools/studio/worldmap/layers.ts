// Outlines of the game's map data over the satellite imagery. The features come from the map
// store; their paths are built per 512 m cell and cached as Path2D, so panning only strokes what
// is on screen, and a change throws away only the cells it touched.
import { barrierSpots } from '../../../src/roads/props.ts'
import { medianEnds, medianOutline, type MedianEnds } from '../../../src/roads/median-ends.ts'
import type { Circle, RoadNetwork } from '../../../src/roads/types.ts'
import { widthsAlong } from '../../../src/roads/types.ts'
import { line6 } from '../../../src/route'
import { cornerLine, roundRing } from '../../../src/worldmap/corner.ts'
import { CHUNK, chunkLayout } from '../../../src/worldmap/layout.ts'
import type { Retouched } from '../../../src/worldmap/trial.ts'
import { extent, simplify } from '../../../src/worldmap/outline.ts'
import { boxOf, key, ringsOf } from '../../../src/worldmap/spatial.ts'
import type { Box } from '../../../src/worldmap/spatial.ts'
import type { LayerName, Road, RoadNode } from '../../../src/worldmap/types.ts'
import { openRuns, pointAt } from '../../../src/worldmap/walls.ts'
import type { DrawContext, MapLayer, WorldMapView } from './view'
import type { Change, MapStore } from './store'
import { deckCorners, junctionShapes, stairMarks } from './footbridge-geom'
import { PALETTE, RANK_COLOUR } from './palette'
import { drain } from '../../../src/steps.ts'
import { createMetroLayers } from './metro-draw'

export const OUTLINE_IDS = [
  'green',
  'water',
  'buildings',
  'zones',
  'zoneLots',
  'scatter',
  'trees',
  'footbridges',
  'walls',
  'landmarks',
  'corners',
  'islands',
  'roadFill',
  'roadEdges',
  'roads',
  'roadLines',
  'issues',
  'band',
  'chunks',
  'track',
  'stations',
  'metroDeck',
  'metroTracks',
  'metroStations',
  'metroEntrances',
  'metroPillars',
  'metroMasts',
  'metroCurve',
  'metroControl',
] as const
export type OutlineId = (typeof OUTLINE_IDS)[number]
export type OutlineSettings = Record<OutlineId, boolean>
export const OUTLINE_LABELS: Record<OutlineId, string> = {
  green: 'Land cover',
  water: 'Water',
  buildings: 'Buildings',
  zones: 'Building zones',
  zoneLots: 'Zone lots (preview)',
  scatter: 'Scattered trees (preview)',
  trees: 'Trees (dots)',
  footbridges: 'Footbridges',
  walls: 'Walls',
  landmarks: 'Landmarks',
  corners: 'Corners (by hand)',
  islands: 'Traffic islands',
  roadFill: 'Finished roads (filled)',
  roadEdges: 'Finished roads (kerb lines)',
  roads: 'Streets (frozen, old)',
  roadLines: 'Road centrelines (map data)',
  issues: 'Issue markers',
  band: '300 m corridor band',
  chunks: 'Chunk boundaries',
  track: 'Track centreline',
  stations: 'Stations',
  metroDeck: 'Metro: deck, tracks and platforms',
  metroTracks: 'Metro: drawn tracks (depot, sidings)',
  metroMasts: 'Metro: catenary masts',
  metroStations: 'Metro: station outlines',
  metroEntrances: 'Metro: entrances',
  metroPillars: 'Metro: pillars',
  metroCurve: 'Metro: viaduct centre',
  metroControl: 'Metro: control line',
}
/** A plain-English line for each layer toggle (its tooltip). */
export const OUTLINE_HINTS: Record<OutlineId, string> = {
  green: 'Grass, bare ground, scrub and concrete areas of the map data, coloured by kind.',
  water: 'Ponds, canals and rivers of the map data.',
  buildings: 'Building footprints of the map data; the bake turns them into buildings.',
  zones: 'Dashed areas the bake fills with generated buildings (lots).',
  zoneLots: 'Dashed lots the bake will make inside each building zone.',
  scatter: 'Trees the bake will scatter over areas that have trees per hectare. Shown from 0.3 px/m.',
  trees: 'One dot per tree planted by hand (the tree and line tools). Shown from 0.3 px/m.',
  footbridges: 'Pedestrian bridges over roads: the deck with stair marks.',
  walls: 'Boundary walls of the map data, drawn at their thickness, with gaps at gates. Draw them with Line (L) when New is Wall.',
  landmarks: 'Boxes of the landmark buildings (read-only).',
  corners: 'Crossing kerbs set by hand with the corner tool (C). Red: it reaches no crossing.',
  islands: 'Raised kerbed islands in the road, drawn with the island tool (I).',
  roadFill: 'The roads as the game will have them: carriageway, median, footpaths and junction corners. Worked out again after every edit.',
  roadEdges: 'The kerb lines of the finished roads, coloured by road class. Worked out again after every edit.',
  roads: 'Old street pieces. They are no longer the road source but still give facades their direction and are drawn in the map view.',
  roadLines: 'The editable road graph (centre lines and junction nodes) the road solver builds roads from.',
  issues: 'Red circles: errors that stop the bake. Amber circles: warnings.',
  band: 'The 300 m either side of the track that the game builds.',
  chunks: 'Where the game streams the world in pieces, labelled with the chainage in metres.',
  track: 'The metro line centre line.',
  stations: 'The sixteen stations.',
  metroDeck: 'The viaduct deck at its true width with its two tracks and span ends, and the station platforms (the 126 m public part brighter).',
  metroTracks: 'The hand-drawn tracks beside the line: bed and rails. An amber dot marks a tight curve, a steep slope or tracks too close. Draw with the Track tool.',
  metroMasts: 'The catenary masts where the 3D viaduct has them: a dot for each pole, a line for its cantilever arm or portal beam. Shown from 0.6 px/m.',
  metroStations: 'The station boxes on the metro line. Click one to edit it, drag it along the line, drag an end for its length.',
  metroEntrances: 'The street entrances: stairs, lifts and escalators with their footbridges. Click one to edit it, drag it along the station, out from it or across to the other side.',
  metroPillars: 'Every pillar of the viaduct with its type. Click one to edit it, drag it along the line.',
  metroCurve: 'The viaduct centre: the curve of the metro control points. Click the deck beside it for the span.',
  metroControl: 'The control points of the metro line and the straight line through them. Drag a point, drag the line to cut it, Ctrl-click a point to remove it.',
}
export const DEFAULT_OUTLINES: OutlineSettings = {
  green: true,
  water: true,
  buildings: true,
  zones: true,
  zoneLots: true,
  scatter: true,
  trees: false,
  footbridges: true,
  walls: true,
  landmarks: true,
  corners: true,
  islands: true,
  roadFill: true,
  roadEdges: true,
  roads: false,
  roadLines: true,
  issues: true,
  band: true,
  chunks: true,
  track: true,
  stations: true,
  metroDeck: true,
  metroTracks: true,
  metroMasts: true,
  metroStations: true,
  metroEntrances: true,
  metroPillars: true,
  metroCurve: true,
  metroControl: true,
}

/** The layer of the map data an outline shows: it is drawn fainter while another group is edited. The rest always stays as it is. */
const SHOWS: Record<string, LayerName | undefined> = {
  green: 'areas',
  water: 'areas',
  scatter: 'areas',
  trees: 'trees',
  buildings: 'buildings',
  zones: 'zones',
  zoneLots: 'zones',
  walls: 'walls',
  // Read-only, but they are buildings to the eye.
  landmarks: 'buildings',
  footbridges: 'footbridges',
  metroDeck: 'metroSpans',
  metroTracks: 'metroTracks',
  metroMasts: 'metroSpans',
  metroEntrances: 'metroStations',
  metroPillars: 'metroPillars',
  metroCurve: 'metroSpans',
  metroControl: 'metroPoints',
  roads: 'roads',
  roadLines: 'roads',
  corners: 'corners',
  islands: 'islands',
}
const FAINT = 0.4
/** The layer, fainter while `faded` says so of what it shows. The view restores the context after each layer. */
export function fading(layer: MapLayer, faded: (layer: LayerName) => boolean): MapLayer {
  const shows = SHOWS[layer.id]
  if (!shows) return layer
  return {
    id: layer.id,
    draw(g) {
      if (faded(shows)) g.ctx.globalAlpha = FAINT
      layer.draw(g)
    },
  }
}

const REACH = 300
const CELL = 512

/** 0 full detail, 1 and 2 drop small rings and thin the rest as the view zooms out. */
const level = (scale: number) => (scale >= 0.5 ? 0 : scale >= 0.1 ? 1 : 2)
const TOLERANCE = [0, 1.5, 6]
const MIN_RING = [0, 4, 15]

function ringPath(path: Path2D, ring: ArrayLike<number>, closed: boolean) {
  for (let i = 0; i < ring.length; i += 2) {
    if (i) path.lineTo(ring[i], ring[i + 1])
    else path.moveTo(ring[i], ring[i + 1])
  }
  if (closed) path.closePath()
}

type Feature = { id: string } & Record<string, any>
type Cell = { box: Box; ids: Set<string>; paths: Map<string, Path2D> }

/** The features of one layer in 512 m cells, each in the cell of its box's centre. A cell's box grows to hold what it has. */
class Grid {
  readonly cells = new Map<string, Cell>()
  private where = new Map<string, string>()
  readonly layer: LayerName
  private store: MapStore

  constructor(store: MapStore, layer: LayerName) {
    this.store = store
    this.layer = layer
    this.fill()
  }

  fill() {
    this.cells.clear()
    this.where.clear()
    for (const f of this.store.state[this.layer].features as Feature[]) this.add(f)
  }

  private add(f: Feature) {
    const box = boxOf(this.layer, f, this.store.nodes, this.store.net)
    if (!box) return
    const ck = `${Math.floor((box.x0 + box.x1) / 2 / CELL)},${Math.floor((box.z0 + box.z1) / 2 / CELL)}`
    let cell = this.cells.get(ck)
    if (!cell) this.cells.set(ck, (cell = { box: { ...box }, ids: new Set(), paths: new Map() }))
    cell.box.x0 = Math.min(cell.box.x0, box.x0)
    cell.box.z0 = Math.min(cell.box.z0, box.z0)
    cell.box.x1 = Math.max(cell.box.x1, box.x1)
    cell.box.z1 = Math.max(cell.box.z1, box.z1)
    cell.ids.add(f.id)
    cell.paths.clear()
    this.where.set(f.id, ck)
  }

  private remove(id: string) {
    const ck = this.where.get(id)
    if (ck === undefined) return
    const cell = this.cells.get(ck)
    cell?.ids.delete(id)
    cell?.paths.clear()
    this.where.delete(id)
  }

  /** Re-files the features a change touched, which clears the paths of the cells they were in and are in. */
  update(change: Change) {
    if (change.reset) return this.fill()
    for (const t of change.touched) {
      if (t.layer !== this.layer) continue
      this.remove(t.id)
      const f = this.store.get(t.layer, t.id) as Feature | undefined
      if (f) this.add(f)
    }
  }

  visible(g: DrawContext, margin = 4): Cell[] {
    const out: Cell[] = []
    for (const c of this.cells.values())
      if (c.box.x1 + margin >= g.lo.x && c.box.x0 - margin <= g.hi.x && c.box.z1 + margin >= g.lo.z && c.box.z0 - margin <= g.hi.z) out.push(c)
    return out
  }

  /** The cell's cached path for a kind of drawing, built by `build` from the cell's features. */
  path(cell: Cell, name: string, build: (path: Path2D, f: Feature) => void): Path2D {
    let path = cell.paths.get(name)
    if (!path) {
      path = new Path2D()
      for (const id of cell.ids) {
        const f = this.store.get(this.layer, id) as Feature | undefined
        if (f && !this.store.hidden.has(key(this.layer, id))) build(path, f)
      }
      cell.paths.set(name, path)
    }
    return path
  }
}

export function createOutlines(view: WorldMapView, store: MapStore, initial: RoadNetwork, settings: OutlineSettings, faded: (layer: LayerName) => boolean, solo: () => boolean) {
  let network = initial
  /** Corners the solver found no crossing for. */
  let ignored: ReadonlySet<string> = new Set()

  const grids = {
    buildings: new Grid(store, 'buildings'),
    areas: new Grid(store, 'areas'),
    trees: new Grid(store, 'trees'),
    streets: new Grid(store, 'streets'),
    roads: new Grid(store, 'roads'),
    roadNodes: new Grid(store, 'roadNodes'),
    zones: new Grid(store, 'zones'),
    footbridges: new Grid(store, 'footbridges'),
    walls: new Grid(store, 'walls'),
    landmarks: new Grid(store, 'landmarks'),
  }
  const metro = createMetroLayers(store, (id) => settings[id], () => view.redraw())
  const unsubscribe = store.subscribe((change) => {
    dataRev++
    if (change.reset) metro.reset()
    if (change.touched.length || change.reset) for (const grid of Object.values(grids)) grid.update(change)
    view.redraw()
  })

  type Style = { name: string; fill: string; stroke: string; accept: (f: Feature) => boolean; dash?: number }
  function ringsLayer(id: OutlineId, grid: Grid, styles: Style[]): MapLayer {
    return {
      id,
      draw(g) {
        if (!settings[id]) return
        const { ctx } = g
        const lvl = level(g.cam.scale)
        ctx.lineWidth = g.px
        for (const style of styles) {
          ctx.fillStyle = style.fill
          ctx.strokeStyle = style.stroke
          ctx.setLineDash(style.dash ? [style.dash * g.px, style.dash * 0.6 * g.px] : [])
          for (const cell of grid.visible(g)) {
            const p = grid.path(cell, `${id}:${style.name}:${lvl}`, (path, f) => {
              if (!style.accept(f)) return
              for (const ring of ringsOf(grid.layer, f)) {
                if (lvl && extent(ring) < MIN_RING[lvl]) continue
                ringPath(path, lvl ? simplify(ring, TOLERANCE[lvl]) : ring, true)
              }
            })
            ctx.fill(p)
            ctx.stroke(p)
          }
        }
        ctx.setLineDash([])
      },
    }
  }

  /** Oriented boxes: footbridge spans and landmark footprints. */
  function boxesLayer(id: OutlineId, grid: Grid, corners: (f: Feature) => number[], fill: string, stroke: string, labelOf?: (f: Feature) => string, marks?: (f: Feature) => number[], accept: (f: Feature) => boolean = () => true): MapLayer {
    return {
      id,
      draw(g) {
        if (!settings[id]) return
        const { ctx } = g
        ctx.fillStyle = fill
        ctx.strokeStyle = stroke
        ctx.lineWidth = 1.5 * g.px
        for (const cell of grid.visible(g, 12)) {
          const p = grid.path(cell, `${id}:box`, (path, f) => {
            if (!accept(f)) return
            ringPath(path, corners(f), true)
            if (marks) {
              const m = marks(f)
              for (let i = 0; i < m.length; i += 4) {
                path.moveTo(m[i], m[i + 1])
                path.lineTo(m[i + 2], m[i + 3])
              }
            }
          })
          ctx.fill(p)
          ctx.stroke(p)
        }
        if (labelOf && g.cam.scale >= 0.3)
          for (const cell of grid.visible(g, 12))
            for (const fid of cell.ids) {
              const f = store.get(grid.layer, fid) as Feature | undefined
              if (f && accept(f) && !store.hidden.has(key(grid.layer, fid)) && f.x >= g.lo.x && f.x <= g.hi.x && f.z >= g.lo.z && f.z <= g.hi.z) g.label(labelOf(f), f.x, f.z, { size: 10, fill: stroke })
            }
      },
    }
  }
  const bridgeCorners = (f: Feature) => deckCorners(f as any)
  const isJunction = (f: Feature) => f.kind === 'junction'

  /** Junction footbridges: a deck per arm, a landing square at its end, and the stairs that run down from it. */
  const junctionBridges: MapLayer = {
    id: 'footbridges',
    draw(g) {
      if (!settings.footbridges) return
      const { ctx } = g
      ctx.fillStyle = PALETTE.footbridge.fill
      ctx.strokeStyle = PALETTE.footbridge.stroke
      ctx.lineWidth = 1.5 * g.px
      for (const cell of grids.footbridges.visible(g, 90)) {
        const shape = (name: string, take: (s: ReturnType<typeof junctionShapes>, path: Path2D) => void) =>
          grids.footbridges.path(cell, name, (path, f) => {
            if (isJunction(f)) take(junctionShapes(f as any), path)
          })
        const decks = shape('fj:deck', (s, path) => s.rings.forEach((r) => ringPath(path, r, true)))
        ctx.fill(decks)
        ctx.stroke(decks)
        const marks = shape('fj:stairs', (s, path) => {
          for (let i = 0; i < s.stairs.length; i += 4) {
            path.moveTo(s.stairs[i], s.stairs[i + 1])
            path.lineTo(s.stairs[i + 2], s.stairs[i + 3])
          }
        })
        ctx.lineWidth = g.px
        ctx.stroke(marks)
        ctx.lineWidth = 1.5 * g.px
      }
    },
  }
  /** Walls: each run between gates stroked at the wall's thickness (at least 1.5 px), one path per thickness. */
  const walls: MapLayer = {
    id: 'walls',
    draw(g) {
      if (!settings.walls) return
      const { ctx } = g
      ctx.lineJoin = 'miter'
      ctx.miterLimit = 4
      ctx.lineCap = 'butt'
      for (const cell of grids.walls.visible(g, 4)) {
        const widths = new Set<number>()
        for (const id of cell.ids) {
          const f = store.get('walls', id) as Feature | undefined
          if (f) widths.add(f.t)
        }
        for (const t of widths) {
          const path = grids.walls.path(cell, `w:${t}`, (p, f) => {
            if (f.t !== t || !(f.line?.length >= 4)) return
            for (const [a, b] of openRuns(f.line, f.gates)) {
              const first = pointAt(f.line, a)
              p.moveTo(first.x, first.z)
              let s0 = 0
              for (let i = 2; i < f.line.length; i += 2) {
                s0 += Math.hypot(f.line[i] - f.line[i - 2], f.line[i + 1] - f.line[i - 1])
                if (s0 > a && s0 < b) p.lineTo(f.line[i], f.line[i + 1])
              }
              const last = pointAt(f.line, b)
              p.lineTo(last.x, last.z)
            }
          })
          ctx.strokeStyle = 'rgba(10,12,15,0.8)'
          ctx.lineWidth = Math.max(1.5 * g.px, t) + 2 * g.px
          ctx.stroke(path)
          ctx.strokeStyle = PALETTE.wall.stroke
          ctx.lineWidth = Math.max(1.5 * g.px, t)
          ctx.stroke(path)
        }
      }
    },
  }
  const bridgeStairs = (f: Feature) => stairMarks(f as any)
  const landmarkCorners = (f: Feature) => {
    // The landmark group turns about y by yaw: its local x runs to (cos, -sin), its local z to (sin, cos).
    const c = Math.cos(f.yaw),
      s = Math.sin(f.yaw)
    const out: number[] = []
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const lx = (u * f.w) / 2,
        lz = (v * f.d) / 2
      out.push(f.x + lx * c + lz * s, f.z - lx * s + lz * c)
    }
    return out
  }

  const trees: MapLayer = {
    id: 'trees',
    draw(g) {
      if (!settings.trees || g.cam.scale < 0.3) return
      g.ctx.fillStyle = PALETTE.tree
      for (const cell of grids.trees.visible(g))
        g.ctx.fill(
          grids.trees.path(cell, 't', (path, f) => {
            path.rect(f.x - 0.8, f.z - 0.8, 1.6, 1.6)
          }),
        )
    },
  }

  /** Corridor streets by rank: the frozen pieces of the map data, which the roads data does not replace. */
  const streets: MapLayer = {
    id: 'roads',
    draw(g) {
      if (!settings.roads) return
      const { ctx } = g
      const lvl = level(g.cam.scale)
      const maxRank = g.cam.scale < 0.1 ? 1 : g.cam.scale < 0.3 ? 3 : 4
      ctx.lineWidth = 1.5 * g.px
      const visible = grids.streets.visible(g)
      for (let rank = maxRank; rank >= 0; rank--) {
        ctx.strokeStyle = RANK_COLOUR[rank]
        for (const cell of visible)
          ctx.stroke(
            grids.streets.path(cell, `s:${lvl}:${rank}`, (path, f) => {
              if (f.rank !== rank) return
              ringPath(path, lvl ? simplify(f.line, TOLERANCE[lvl]) : f.line, false)
            }),
          )
      }
    },
  }

  const isInternal = (f: Feature) => !!f.internal

  /** The centre lines of the roads data, with their junction nodes. */
  const roadLines: MapLayer = {
    id: 'roadLines',
    draw(g) {
      if (!settings.roadLines) return
      const { ctx } = g
      const lvl = level(g.cam.scale)
      ctx.strokeStyle = PALETTE.roadLine
      ctx.lineWidth = 1.6 * g.px
      for (const cell of grids.roads.visible(g))
        ctx.stroke(
          grids.roads.path(cell, `r:${lvl}`, (path, f) => {
            if (isInternal(f)) return
            const line = store.line(f as unknown as Road)
            if (line) ringPath(path, lvl ? simplify(line, TOLERANCE[lvl]) : line, false)
          }),
        )
      ctx.save()
      ctx.strokeStyle = PALETTE.internal.line
      ctx.lineWidth = 2 * g.px
      ctx.setLineDash([7 * g.px, 5 * g.px])
      for (const cell of grids.roads.visible(g))
        ctx.stroke(
          grids.roads.path(cell, `i:${lvl}`, (path, f) => {
            const line = isInternal(f) && store.line(f as unknown as Road)
            if (line) ringPath(path, lvl ? simplify(line, TOLERANCE[lvl]) : line, false)
          }),
        )
      ctx.restore()
      if (g.cam.scale >= 0.3) {
        ctx.fillStyle = PALETTE.roadNodeFill
        ctx.strokeStyle = PALETTE.roadLine
        ctx.lineWidth = 1.2 * g.px
        const r = 3 * g.px
        ctx.beginPath()
        for (const cell of grids.roadNodes.visible(g))
          for (const id of cell.ids) {
            const n = store.get('roadNodes', id) as Feature | undefined
            if (!n || store.hidden.has(key('roadNodes', id)) || n.x < g.lo.x || n.x > g.hi.x || n.z < g.lo.z || n.z > g.hi.z) continue
            ctx.moveTo(n.x + r, n.z)
            ctx.arc(n.x, n.z, r, 0, Math.PI * 2)
          }
        ctx.fill()
        ctx.stroke()
      }
    },
  }

  // --- Finished roads, filled: by piece, so that a new network costs little until it is drawn ---

  type Paths = { road: Path2D; foot: Path2D; median: Path2D; concrete?: Path2D }
  type Piece = { of?: unknown; box: [number, number, number, number]; build: () => Paths; paths?: Paths }
  let pieces: Piece[] | null = null
  /** Roads whose widths are being changed, as they will be between the crossings, until the solver has them. */
  let retouched: Retouched = { gone: new Set(), edges: [], islands: [] }
  let retouchedPieces: Piece[] = []
  /** The roads in hand, drawn over that: made anew at every step of a drag. */
  let inHand: RoadNetwork = { edges: [], junctions: [], islands: [] }
  let handPieces: Piece[] = []
  let handKerbs: Map<string, EdgeCell> = new Map()
  /** Asks for them before the roads are drawn, when something changed. */
  let standIn: ((network: RoadNetwork) => { base: Retouched; live: RoadNetwork }) | null = null
  let dataRev = 0,
    standRev = ''
  /** Which medians run on at the ends of the edges: of the whole network. */
  let ends: MedianEnds | null = null
  let gates: { x: number; z: number }[] | null = null
  const boxOfPoints = (p: ArrayLike<number>, pad: number): Piece['box'] => {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < p.length; i += 2) {
      x0 = Math.min(x0, p[i])
      x1 = Math.max(x1, p[i])
      z0 = Math.min(z0, p[i + 1])
      z1 = Math.max(z1, p[i + 1])
    }
    return [x0 - pad, z0 - pad, x1 + pad, z1 + pad]
  }
  const addRing = (path: Path2D, ring: ArrayLike<number>) => {
    for (let i = 0; i < ring.length; i += 2) i ? path.lineTo(ring[i], ring[i + 1]) : path.moveTo(ring[i], ring[i + 1])
    path.closePath()
  }
  function buildPieces({ edges, islands = [], junctions }: RoadNetwork, joints: () => MedianEnds): Piece[] {
    const out: Piece[] = []
    for (const e of edges) {
      if (e.points.length < 4) continue
      out.push({
        of: e,
        box: boxOfPoints(e.points, 25),
        build() {
          const p = e.points,
            n = p.length / 2,
            w = widthsAlong(e)
          const paths: Paths = { road: new Path2D(), foot: new Path2D(), median: new Path2D() }
          /** The band between two offsets, positive to the left of the point order. */
          const band = (path: Path2D, left: (i: number) => number, right: (i: number) => number) => {
            const near: number[] = [],
              far: number[][] = []
            for (let i = 0; i < n; i++) {
              const a = Math.max(0, i - 1),
                b = Math.min(n - 1, i + 1)
              const tx = p[b * 2] - p[a * 2],
                tz = p[b * 2 + 1] - p[a * 2 + 1],
                len = Math.hypot(tx, tz) || 1
              const at = (d: number) => [p[i * 2] + (tz / len) * d, p[i * 2 + 1] - (tx / len) * d]
              near.push(...at(left(i)))
              far.push(at(right(i)))
            }
            addRing(path, [...near, ...far.reverse().flat()])
          }
          const l = (i: number) => w[i].median / 2 + w[i].left,
            r = (i: number) => w[i].median / 2 + w[i].right
          band(e.profile.surface === 'concrete' ? (paths.concrete = new Path2D()) : paths.road, l, (i) => -r(i))
          if (e.footLeft.some((v) => v > 0)) band(paths.foot, (i) => l(i) + e.footLeft[i], l)
          if (e.footRight.some((v) => v > 0)) band(paths.foot, (i) => -r(i), (i) => -r(i) - e.footRight[i])
          const median = medianOutline(e, joints())
          if (median) addRing(paths.median, median.ring)
          return paths
        },
      })
    }
    for (const island of islands)
      out.push({
        of: island,
        box: boxOfPoints(island.ring, 2),
        build() {
          const paths = { road: new Path2D(), foot: new Path2D(), median: new Path2D() }
          const { circle } = island
          if (circle?.foot) {
            addRing(paths.foot, island.ring)
            const bed = Math.max(0.5, circle.r - circle.foot)
            paths.median.moveTo(circle.x + bed, circle.z)
            paths.median.arc(circle.x, circle.z, bed, 0, Math.PI * 2)
          } else addRing(paths.median, island.ring)
          return paths
        },
      })
    for (const j of junctions)
      out.push({
        of: j,
        box: boxOfPoints(j.outline, 10),
        build() {
          const paths = { road: new Path2D(), foot: new Path2D(), median: new Path2D() }
          addRing(paths.road, j.outline)
          for (const c of j.corners) addRing(paths.foot, c.ring)
          return paths
        },
      })
    return out
  }
  let roundabouts: { rev: string; list: RoadNode[] } | undefined
  /** Roundabouts that were changed and are not in the finished roads yet, with the one that stands there. */
  function unbuilt(g: DrawContext) {
    const out: (Circle & { old?: Circle })[] = []
    let built: Circle[] | null = null
    const same = (a: number, b: number) => Math.abs(a - b) < 0.06
    // Asked three times a frame: the roundabouts are looked for once after each change.
    const rev = `${store.previewRev}:${dataRev}`
    if (roundabouts?.rev !== rev) roundabouts = { rev, list: store.state.roadNodes.features.flatMap(({ id }) => (store.shownNode(id)?.roundabout ? [store.shownNode(id)!] : [])) }
    for (const n of roundabouts.list) {
      if (!n.roundabout) continue
      const now: Circle = { x: n.x, z: n.z, ...n.roundabout }
      // Room for the one that is there, which may be larger.
      const reach = now.r + now.ring + 80
      if (n.x + reach < g.lo.x || n.x - reach > g.hi.x || n.z + reach < g.lo.z || n.z - reach > g.hi.z) continue
      built ??= (network.islands ?? []).flatMap((i) => i.circle ?? [])
      if (built.some((c) => (['x', 'z', 'r', 'ring', 'foot'] as const).every((k) => same(c[k], now[k])))) continue
      out.push({ ...now, old: built.find((c) => Math.hypot(c.x - n.x, c.z - n.z) < c.r + c.ring) })
    }
    return out
  }
  /** Keeps the finished roads out of the places of those roundabouts. */
  function cutUnbuilt(g: DrawContext) {
    for (const { old, ...now } of unbuilt(g))
      for (const c of old ? [now, old] : [now]) {
        const rest = new Path2D()
        rest.rect(g.lo.x, g.lo.z, g.hi.x - g.lo.x, g.hi.z - g.lo.z)
        rest.moveTo(c.x + c.r + c.ring, c.z)
        rest.arc(c.x, c.z, c.r + c.ring, 0, Math.PI * 2)
        g.ctx.clip(rest, 'evenodd')
      }
  }
  const roadFill: MapLayer = {
    id: 'roadFill',
    draw(g) {
      sync()
      if (!settings.roadFill || g.cam.scale < 0.4) return
      const { ctx } = g
      cutUnbuilt(g)
      const inSight = ({ box }: Piece) => box[2] >= g.lo.x && box[0] <= g.hi.x && box[3] >= g.lo.z && box[1] <= g.hi.z
      const { gone } = retouched
      const shown = (pieces ??= buildPieces(network, () => (ends ??= medianEnds(network)))).filter((p) => inSight(p) && !gone.has(p.of as never)).concat(retouchedPieces.filter(inSight), handPieces.filter(inSight))
      for (const kind of ['foot', 'road', 'concrete', 'median'] as const) {
        ctx.fillStyle = PALETTE.finished[kind]
        for (const piece of shown) {
          const path = (piece.paths ??= piece.build())[kind]
          if (path) ctx.fill(path)
        }
      }
      // A no-entry sign where the 3D road has its barrier.
      if (g.cam.scale < 1) return
      gates ??= barrierSpots(network).map((e) => e.at)
      const r = 8 * g.px
      for (const p of gates) {
        if (p.x < g.lo.x - r || p.x > g.hi.x + r || p.z < g.lo.z - r || p.z > g.hi.z + r) continue
        ctx.beginPath()
        ctx.arc(p.x, p.z, r, 0, Math.PI * 2)
        ctx.fillStyle = PALETTE.internal.sign
        ctx.fill()
        ctx.lineWidth = 1.5 * g.px
        ctx.strokeStyle = '#ffffff'
        ctx.stroke()
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(p.x - r * 0.6, p.z - r * 0.18, r * 1.2, r * 0.36)
      }
    },
  }

  // --- Kerb lines of the finished roads, in 512 m cells ---

  type EdgeCell = { x0: number; z0: number; ranks: Path2D[] }
  let edgeCells: Map<string, EdgeCell> | null = null
  /** Those of a new network being worked out; the ones of the last are drawn until then. */
  let edgeJob = 0

  const emptyCell = (cx: number, cz: number): EdgeCell => ({ x0: cx * CELL, z0: cz * CELL, ranks: Array.from({ length: 5 }, () => new Path2D()) })
  const edgeCellKeys = new WeakMap<Float32Array, string[]>()
  /** The cells the kerbs of an edge may be in. */
  function cellsOf(p: Float32Array) {
    const known = edgeCellKeys.get(p)
    if (known) return known
    const [x0, z0, x1, z1] = boxOfPoints(p, 25).map((v) => Math.floor(v / CELL))
    const out: string[] = []
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) out.push(`${i},${j}`)
    edgeCellKeys.set(p, out)
    return out
  }
  /** All of them, or `only` some again, without the roads that are being changed. */
  const buildEdgeCells = (only?: Map<string, EdgeCell>, list?: RoadNetwork) => drain(edgeCellSteps(only, list))
  function* edgeCellSteps(only?: Map<string, EdgeCell>, list?: RoadNetwork): Generator<void, Map<string, EdgeCell>> {
    const map = only ?? new Map<string, EdgeCell>()
    let elsewhere: EdgeCell | undefined
    const cellOf = (x: number, z: number) => {
      const cx = Math.floor(x / CELL),
        cz = Math.floor(z / CELL)
      const key = `${cx},${cz}`
      let c = map.get(key)
      if (!c && only) return (elsewhere ??= emptyCell(cx, cz))
      if (!c) map.set(key, (c = emptyCell(cx, cz)))
      return c
    }
    const { gone } = retouched
    let all = list?.edges ?? (gone.size ? [...network.edges.filter((e) => !gone.has(e)), ...retouched.edges] : network.edges)
    if (only && !list) all = all.filter((e) => cellsOf(e.points).some((k) => only.has(k)))
    // Only what is drawn again needs to know which of its medians run on.
    const joints = list ? medianEnds(list) : only ? medianEnds({ edges: all, islands: network.islands }) : gone.size ? medianEnds({ edges: all, islands: [...network.islands.filter((i) => !gone.has(i)), ...retouched.islands] }) : (ends ??= medianEnds(network))
    let done = 0
    for (const e of all) {
      if (++done % 50 === 0) yield
      const p = e.points
      const n = p.length / 2
      if (n < 2) continue
      const w = widthsAlong(e)
      const half = (i: number) => w[i].median / 2
      const lines: number[][] = []
      const offsets: ((i: number) => number)[] =
        e.rank >= 4 ? [() => 0] : [(i) => half(i) + w[i].left, (i) => -(half(i) + w[i].right)]
      for (const offset of offsets) {
        const line: number[] = []
        for (let i = 0; i < n; i++) {
          const a = Math.max(0, i - 1),
            b = Math.min(n - 1, i + 1)
          const tx = p[b * 2] - p[a * 2],
            tz = p[b * 2 + 1] - p[a * 2 + 1]
          const len = Math.hypot(tx, tz) || 1
          const d = offset(i)
          // Left of the point order is (tz, -tx).
          line.push(p[i * 2] + (tz / len) * d, p[i * 2 + 1] - (tx / len) * d)
        }
        lines.push(line)
      }
      const median = e.rank < 4 ? medianOutline(e, joints) : null
      if (median) lines.push(median.left, median.right, ...median.caps)
      for (const line of lines) {
        let cell: EdgeCell | null = null
        for (let i = 2; i < line.length; i += 2) {
          const next = cellOf(line[i], line[i + 1])
          const path = next.ranks[Math.min(4, Math.max(0, e.rank))]
          if (next !== cell) path.moveTo(line[i - 2], line[i - 1])
          path.lineTo(line[i], line[i + 1])
          cell = next
        }
      }
    }
    return map
  }

  function cellsAgain() {
    const next = network,
      work = edgeCellSteps()
    window.clearTimeout(edgeJob)
    const slice = () => {
      const began = performance.now()
      let step = work.next()
      while (!step.done && performance.now() - began < 8) step = work.next()
      if (!step.done) return void (edgeJob = window.setTimeout(slice))
      edgeJob = 0
      if (next !== network) return
      edgeCells = step.value
      // Roads taken in hand since it began.
      patchCells([retouched])
      view.redraw()
    }
    edgeJob = window.setTimeout(slice)
  }

  const roadEdges: MapLayer = {
    id: 'roadEdges',
    draw(g) {
      sync()
      if (!settings.roadEdges) return
      cutUnbuilt(g)
      const all = (edgeCells ??= buildEdgeCells())
      const { ctx } = g
      const maxRank = g.cam.scale < 0.1 ? 1 : g.cam.scale < 0.3 ? 3 : 4
      const margin = 60
      const visible: EdgeCell[] = []
      for (const cells of [all, handKerbs])
        for (const c of cells.values())
          if (c.x0 + CELL + margin >= g.lo.x && c.x0 - margin <= g.hi.x && c.z0 + CELL + margin >= g.lo.z && c.z0 - margin <= g.hi.z) visible.push(c)
      for (let rank = maxRank; rank >= 0; rank--) {
        ctx.strokeStyle = RANK_COLOUR[rank]
        ctx.lineWidth = (rank < 2 ? 1.4 : 1) * g.px
        ctx.globalAlpha = rank >= 3 ? 0.7 : 1
        for (const c of visible) ctx.stroke(c.ranks[rank])
      }
      if (g.cam.scale < 0.4) return
      ctx.globalAlpha = 1
      ctx.lineWidth = g.px
      ctx.strokeStyle = PALETTE.finished.median
      const rings = new Path2D()
      for (const island of network.islands ?? []) if (!retouched.gone.has(island)) addRing(rings, island.ring)
      for (const island of retouched.islands) addRing(rings, island.ring)
      for (const island of inHand.islands) addRing(rings, island.ring)
      ctx.stroke(rings)
    },
  }

  // --- The stand-in for roads in hand and roads the solver does not have yet ---

  /** Takes the finished roads it replaces out; only these, and the kerbs in their cells, are drawn anew. */
  function setRetouched(next: Retouched) {
    if (next === retouched || (!next.gone.size && !retouched.gone.size)) return
    const before = retouched
    retouched = next
    retouchedPieces = buildPieces({ edges: next.edges, islands: next.islands, junctions: [] }, () => medianEnds(next))
    patchCells([before, next])
  }
  /** Draws again the cells that any of these has a road in. */
  function patchCells(changes: Retouched[]) {
    if (!edgeCells) return
    const touched = new Set<string>()
    for (const r of changes) for (const e of [...r.gone, ...r.edges]) if ('points' in e) for (const k of cellsOf(e.points)) touched.add(k)
    if (!touched.size) return
    const again = new Map([...touched].map((k) => [k, emptyCell(...(k.split(',').map(Number) as [number, number]))]))
    for (const [k, cell] of buildEdgeCells(again)) edgeCells.set(k, cell)
  }
  function setInHand(next: RoadNetwork) {
    inHand = next
    const around = { edges: [...next.edges, ...retouched.edges], junctions: [], islands: next.islands }
    let joints: MedianEnds | null = null
    handPieces = buildPieces(next, () => (joints ??= medianEnds(around)))
    handKerbs = next.edges.length ? buildEdgeCells(undefined, { ...next, edges: next.edges }) : new Map()
  }
  function sync() {
    if (!standIn) return
    const rev = `${store.previewRev}:${dataRev}`
    if (rev === standRev) return
    standRev = rev
    const { base, live } = standIn(network)
    setRetouched(base)
    if (live.edges.length || live.junctions.length || live.islands.length || handPieces.length) setInHand(live)
  }

  // --- Corners and islands set by hand (few, so drawn straight from the data) ---

  const inView = (g: DrawContext, layer: 'corners' | 'islands', f: Feature) => {
    const b = boxOf(layer, f)
    return !!b && !store.hidden.has(key(layer, f.id)) && b.x1 >= g.lo.x && b.x0 <= g.hi.x && b.z1 >= g.lo.z && b.z0 <= g.hi.z
  }
  const islandsLayer: MapLayer = {
    id: 'islands',
    draw(g) {
      if (!settings.islands) return
      const { ctx } = g
      const path = new Path2D()
      for (const f of store.state.islands.features) if (inView(g, 'islands', f)) ringPath(path, roundRing(f.ring, f.r), true)
      ctx.fillStyle = PALETTE.island.fill
      ctx.fill(path)
      ctx.lineWidth = 1.5 * g.px
      ctx.strokeStyle = PALETTE.island.stroke
      ctx.stroke(path)
      // As they will be, in the colours of the finished roads; those leave the place free (see cutUnbuilt).
      // Not with those hidden.
      for (const { x, z, r, ring, foot } of settings.roadFill ? unbuilt(g) : []) {
        const band = (outer: number, inner: number, fill: string) => {
          ctx.beginPath()
          ctx.arc(x, z, outer, 0, Math.PI * 2)
          if (inner) ctx.arc(x, z, inner, 0, Math.PI * 2, true)
          ctx.fillStyle = fill
          ctx.fill()
        }
        const bed = foot ? Math.max(0.5, r - foot) : r
        band(r + ring, r, PALETTE.finished.road)
        if (foot) band(r, bed, PALETTE.finished.foot)
        band(bed, 0, PALETTE.finished.median)
        ctx.beginPath()
        ctx.arc(x, z, r, 0, Math.PI * 2)
        ctx.stroke()
      }
    },
  }
  const cornersLayer: MapLayer = {
    id: 'corners',
    draw(g) {
      if (!settings.corners) return
      const { ctx } = g
      const fine = new Path2D(),
        lost = new Path2D()
      for (const f of store.state.corners.features) if (inView(g, 'corners', f)) ringPath(ignored.has(f.id) ? lost : fine, cornerLine(f), false)
      ctx.lineWidth = 1.2 * g.px
      ctx.strokeStyle = PALETTE.corner
      ctx.stroke(fine)
      ctx.lineWidth = 2.5 * g.px
      ctx.strokeStyle = PALETTE.issueError.stroke
      ctx.stroke(lost)
    },
  }

  // --- Issue markers ---

  const issues: MapLayer = {
    id: 'issues',
    draw(g) {
      if (!settings.issues) return
      const { ctx } = g
      const near = g.cam.scale >= 0.15
      // With solo on, only the notes on what is edited.
      const listed = solo() ? store.issues.filter((i) => !faded(i.layer as LayerName)) : store.issues
      for (const warning of [true, false]) {
        if (warning && !near) continue
        ctx.beginPath()
        for (const i of listed) {
          if (i.rings || (i.level === 'warning') !== warning || !Number.isFinite(i.x) || !Number.isFinite(i.z)) continue
          if (i.x < g.lo.x || i.x > g.hi.x || i.z < g.lo.z || i.z > g.hi.z) continue
          const r = (warning ? 5 : 8) * g.px
          ctx.moveTo(i.x + r, i.z)
          ctx.arc(i.x, i.z, r, 0, Math.PI * 2)
        }
        ctx.lineWidth = (warning ? 1.5 : 2.5) * g.px
        const c = warning ? PALETTE.issueWarning : PALETTE.issueError
        ctx.strokeStyle = c.stroke
        ctx.fillStyle = c.fill
        ctx.fill()
        ctx.stroke()
      }
      // A pillar on the road: its footprint, with a ring round it that is seen from further off.
      ctx.beginPath()
      for (const i of listed) {
        for (const ring of i.rings ?? []) {
          const x = (ring[0] + ring[4]) / 2,
            z = (ring[1] + ring[5]) / 2
          if (x < g.lo.x || x > g.hi.x || z < g.lo.z || z > g.hi.z) continue
          ringPath(ctx as unknown as Path2D, ring, true)
          // A station has a hundred piers: only a pillar of the line gets a circle round it.
          if (i.rings!.length > 1) continue
          const r = Math.max(2.5, 7 * g.px)
          ctx.moveTo(x + r, z)
          ctx.arc(x, z, r, 0, Math.PI * 2)
        }
      }
      ctx.lineWidth = 2.5 * g.px
      ctx.strokeStyle = PALETTE.issuePillar.stroke
      ctx.fillStyle = PALETTE.issuePillar.fill
      ctx.fill()
      ctx.stroke()
    },
  }

  // --- The line ---

  /** The track and the band along it, made again when the line is another. */
  let made: { sign: string; track: Path2D; bandLeft: Path2D; bandRight: Path2D } | undefined
  function alongLine() {
    if (made?.sign === line6.sign()) return made
    const track = new Path2D()
    for (let s = line6.start; s <= line6.length; s += line6.step) {
      const f = line6.frame(s)
      if (s === line6.start) track.moveTo(f.x, f.z)
      else track.lineTo(f.x, f.z)
    }
    const bandLeft = new Path2D(),
      bandRight = new Path2D()
    for (let s = line6.start; s <= line6.length; s += 20) {
      const f = line6.frame(s)
      // Right of travel is (-dirZ, dirX).
      const rx = -f.dirZ * REACH,
        rz = f.dirX * REACH
      const first = s === line6.start
      if (first) {
        bandRight.moveTo(f.x + rx, f.z + rz)
        bandLeft.moveTo(f.x - rx, f.z - rz)
      } else {
        bandRight.lineTo(f.x + rx, f.z + rz)
        bandLeft.lineTo(f.x - rx, f.z - rz)
      }
    }
    return (made = { sign: line6.sign(), track, bandLeft, bandRight })
  }

  // Chunk boundaries as the bake lays them out (src/worldmap/layout.ts).
  const chunkLine = (j: number) => {
    const f = line6.frame(chunkLayout().start + j * CHUNK)
    return { f, rx: -f.dirZ * REACH, rz: f.dirX * REACH }
  }

  const layers: MapLayer[] = [
    ringsLayer('green', grids.areas, [
      { name: 'green', ...PALETTE.cover.green, accept: (f) => f.kind === 'green' },
      { name: 'bare', ...PALETTE.cover.bare, accept: (f) => f.kind === 'bare' },
      { name: 'scrub', ...PALETTE.cover.scrub, accept: (f) => f.kind === 'scrub' },
      { name: 'concrete', ...PALETTE.cover.paved, accept: (f) => f.kind === 'paved' },
    ]),
    ringsLayer('water', grids.areas, [{ name: 'water', ...PALETTE.water, accept: (f) => f.kind === 'water' }]),
    roadFill,
    ringsLayer('buildings', grids.buildings, [{ name: 'b', ...PALETTE.building, accept: () => true }]),
    ringsLayer('zones', grids.zones, [{ name: 'z', ...PALETTE.zone, accept: () => true, dash: 8 }]),
    trees,
    boxesLayer('footbridges', grids.footbridges, bridgeCorners, PALETTE.footbridge.fill, PALETTE.footbridge.stroke, undefined, bridgeStairs, (f) => !isJunction(f)),
    junctionBridges,
    walls,
    boxesLayer('landmarks', grids.landmarks, landmarkCorners, PALETTE.landmark.fill, PALETTE.landmark.stroke, (f) => f.kind),
    roadEdges,
    streets,
    roadLines,
    islandsLayer,
    cornersLayer,
    issues,
    {
      id: 'band',
      draw(g) {
        if (!settings.band) return
        g.ctx.strokeStyle = PALETTE.band
        g.ctx.lineWidth = g.px
        g.ctx.setLineDash([8 * g.px, 6 * g.px])
        g.ctx.stroke(alongLine().bandLeft)
        g.ctx.stroke(alongLine().bandRight)
      },
    },
    {
      id: 'chunks',
      draw(g) {
        if (!settings.chunks) return
        const { ctx } = g
        ctx.strokeStyle = PALETTE.chunk.line
        ctx.lineWidth = g.px
        const every = CHUNK * g.cam.scale > 40 ? 1 : Math.max(1, Math.round(1000 / CHUNK))
        const labelEvery = CHUNK * g.cam.scale > 60 ? 1 : every
        for (let j = 0, n = chunkLayout().count; j < n; j += every) {
          const { f, rx, rz } = chunkLine(j)
          const x0 = Math.min(f.x - rx, f.x + rx),
            x1 = Math.max(f.x - rx, f.x + rx),
            z0 = Math.min(f.z - rz, f.z + rz),
            z1 = Math.max(f.z - rz, f.z + rz)
          if (x1 < g.lo.x || x0 > g.hi.x || z1 < g.lo.z || z0 > g.hi.z) continue
          ctx.beginPath()
          ctx.moveTo(f.x - rx, f.z - rz)
          ctx.lineTo(f.x + rx, f.z + rz)
          ctx.stroke()
          if (j % labelEvery === 0 && g.cam.scale > 0.03) g.label(`${Math.round(chunkLayout().start + j * CHUNK)} m`, f.x + rx, f.z + rz, { fill: PALETTE.chunk.label, size: 10 })
        }
      },
    },
    {
      id: 'track',
      draw(g) {
        if (!settings.track) return
        g.ctx.strokeStyle = PALETTE.track
        g.ctx.lineWidth = 2.5 * g.px
        g.ctx.stroke(alongLine().track)
      },
    },
    {
      id: 'stations',
      draw(g) {
        if (!settings.stations) return
        const { ctx } = g
        for (const station of line6.stations) {
          const f = line6.frame(station.at)
          ctx.beginPath()
          ctx.arc(f.x, f.z, 5 * g.px, 0, Math.PI * 2)
          ctx.fillStyle = PALETTE.station.fill
          ctx.fill()
          ctx.lineWidth = 1.5 * g.px
          ctx.strokeStyle = PALETTE.station.stroke
          ctx.stroke()
          if (g.cam.scale > 0.04) g.label(station.en, f.x, f.z, { dy: -14, fill: PALETTE.station.label, size: 12 })
        }
      },
    },
    ...metro.layers,
  ]

  return {
    layers: layers.map((layer) => fading(layer, faded)),
    stats: () => `${chunkLayout().count} chunks`,
    /** Shows a freshly solved or baked road network. */
    setNetwork(next: RoadNetwork) {
      network = next
      retouched = { gone: new Set(), edges: [], islands: [] }
      retouchedPieces = []
      inHand = { edges: [], junctions: [], islands: [] }
      handPieces = []
      handKerbs = new Map()
      standRev = ''
      ends = null
      if (edgeCells) cellsAgain()
      pieces = null
      gates = null
      view.redraw()
    },
    /** Where the stand-in for roads that are not as the network has them comes from. */
    follow(from: NonNullable<typeof standIn>) {
      standIn = from
    },
    /** Marks the corners that found no crossing. */
    setIgnored(ids: readonly string[]) {
      ignored = new Set(ids)
      view.redraw()
    },
    dispose() {
      window.clearTimeout(edgeJob)
      unsubscribe()
    },
  }
}
