// The legend of the World Map: a Tweakpane folder that says in plain words what every line and
// fill on the map is. Swatches are drawn from PALETTE, the colours the map itself is drawn with.
import type { FolderApi } from 'tweakpane'
import { PALETTE, RANK_COLOUR } from './palette'
import type { FillStroke } from './palette'

const KEY = 'dhaka-studio.worldmap-legend.v1'

type Mark = string
const poly = (c: FillStroke, dash = false): Mark =>
  `<rect x="2" y="2" width="22" height="12" rx="1" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5"${dash ? ' stroke-dasharray="4 3"' : ''}/>`
const line = (colour: string, w = 2, dash = false): Mark =>
  `<line x1="1" y1="8" x2="25" y2="8" stroke="${colour}" stroke-width="${w}" stroke-linecap="round"${dash ? ' stroke-dasharray="4 3"' : ''}/>`
const dots = (colour: string): Mark => [5, 13, 21].map((x, i) => `<rect x="${x - 1.5}" y="${i === 1 ? 9 : 4}" width="3" height="3" fill="${colour}"/>`).join('')
const circle = (c: FillStroke, r = 5): Mark => `<circle cx="13" cy="8" r="${r}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="2"/>`

const ranks: Mark = RANK_COLOUR.slice(0, 4)
  .map((c, i) => `<line x1="1" y1="${3 + i * 3.5}" x2="25" y2="${3 + i * 3.5}" stroke="${c}" stroke-width="1.5"/>`)
  .join('')

type Entry = { mark: Mark; name: string; text: string }
const GROUPS: { title: string; entries: Entry[] }[] = [
  {
    title: 'Map data you edit',
    entries: [
      { mark: poly(PALETTE.building), name: 'Buildings', text: 'footprints the bake turns into buildings' },
      { mark: poly(PALETTE.cover.green), name: 'Green land', text: 'grass and parks' },
      { mark: poly(PALETTE.cover.bare), name: 'Bare ground', text: 'dirt and sand' },
      { mark: poly(PALETTE.cover.scrub), name: 'Scrub', text: 'rough bushy ground' },
      { mark: poly(PALETTE.cover.paved), name: 'Concrete ground', text: 'plazas, yards, car parks' },
      { mark: poly(PALETTE.water), name: 'Water', text: 'ponds, canals and rivers' },
      { mark: dots(PALETTE.tree), name: 'Trees (dots)', text: 'one dot per planted tree (zoom in)' },
      { mark: poly(PALETTE.zone, true), name: 'Building zones', text: 'a dashed area the bake fills with buildings' },
      { mark: poly(PALETTE.zoneLot, true), name: 'Zone lots (preview)', text: 'the lots the bake will make inside a zone' },
      { mark: dots(PALETTE.scatteredTree), name: 'Scattered trees (preview)', text: 'trees the bake will scatter over an area with trees per hectare' },
      { mark: poly(PALETTE.footbridge), name: 'Footbridges', text: 'deck with stair marks across a road' },
      { mark: line(PALETTE.wall.stroke, 3), name: 'Walls', text: 'boundary walls at their thickness, a gap at each gate' },
      {
        mark: `<g fill="${PALETTE.footbridge.fill}" stroke="${PALETTE.footbridge.stroke}" stroke-width="1.5"><path d="M5 3 L21 13 M21 3 L5 13" fill="none" stroke-width="3"/><rect x="2" y="1" width="5" height="5"/><rect x="19" y="1" width="5" height="5"/><rect x="2" y="10" width="5" height="5"/><rect x="19" y="10" width="5" height="5"/></g>`,
        name: 'Junction footbridges',
        text: 'an X (or Y, T) over a roundabout: a deck per arm, a square landing at its end with stairs; drag a landing to move its arm',
      },
      { mark: line(PALETTE.corner, 1.5), name: 'Corners (by hand)', text: 'the kerb round one corner of a crossing; red when it reaches no crossing' },
      { mark: poly(PALETTE.island), name: 'Traffic islands', text: 'raised kerbed islands in the road' },
      { mark: poly(PALETTE.landmark), name: 'Landmarks', text: 'read-only boxes of the landmark buildings' },
    ],
  },
  {
    title: 'Roads',
    entries: [
      { mark: line(PALETTE.roadLine, 2), name: 'Road centrelines', text: 'the editable road graph the solver builds roads from' },
      { mark: poly({ fill: PALETTE.finished.road, stroke: PALETTE.finished.foot }), name: 'Finished roads', text: 'carriageway, median and footpaths as the game will have them, worked out again after every edit' },
      { mark: `<rect x="1" y="3" width="24" height="10" fill="${PALETTE.finished.concrete}"/>`, name: 'Concrete roads', text: 'roads whose surface is set to concrete; the others are asphalt' },
      { mark: `<rect x="1" y="3" width="24" height="10" fill="${PALETTE.finished.road}"/>` + line(PALETTE.internal.line, 2, true), name: 'Internal roads', text: 'private roads inside a compound: no traffic; a no-entry sign marks each barrier, if it has them' },
      { mark: circle({ fill: PALETTE.finished.median, stroke: PALETTE.selection.accent }), name: 'Roundabout', text: 'shown when its point is selected: the full circle is the kerb of the island, the dashed one the outer kerb of the road round it' },
      { mark: ranks, name: 'Kerb lines', text: 'the edges of the finished roads, coloured by road class' },
      { mark: line(RANK_COLOUR[2], 1.5), name: 'Streets (frozen, old)', text: 'old street pieces, still used for facade direction and the map view' },
    ],
  },
  {
    title: 'The line',
    entries: [
      { mark: line(PALETTE.track, 3), name: 'Track centreline', text: 'the metro line' },
      { mark: circle({ fill: PALETTE.station.fill, stroke: PALETTE.station.stroke }), name: 'Stations', text: 'a blue dot per station' },
      { mark: line(PALETTE.metro.curve, 1.5), name: 'Viaduct centre', text: 'the curve of the metro line in the map data; while a point is dragged the old stretch is dashed white' },
      { mark: poly({ fill: PALETTE.metro.deck.fill, stroke: PALETTE.metro.deck.edge }), name: 'Viaduct deck', text: 'at its true width, with a line across it at each end of a span' },
      { mark: poly({ fill: PALETTE.metro.ramp, stroke: PALETTE.metro.deck.edge }), name: 'Ramp', text: 'the line is under 7 m high: a solid ramp, without pillars' },
      { mark: poly({ fill: PALETTE.metro.ground, stroke: PALETTE.metro.deck.edge }), name: 'On the ground', text: 'the track lies on the ground (under 1.5 m); a point with a height of its own is labelled with it' },
      { mark: line(PALETTE.metro.track, 1.5), name: 'Tracks', text: 'the two tracks on the deck' },
      { mark: poly(PALETTE.metro.platform), name: 'Platforms', text: 'at their true width; brighter over the public 126 m, fainter where the floor runs on to the ends of the box' },
      { mark: line(PALETTE.metro.mast, 1.6) + `<circle cx="4" cy="8" r="3" fill="${PALETTE.metro.mast}"/>`, name: 'Catenary masts', text: 'a dot for each pole, a line for its cantilever arm or portal beam' },
      { mark: line(PALETTE.metro.ground, 6) + line(PALETTE.metro.track, 1.5), name: 'Drawn track', text: 'a hand-drawn track on its bed; an amber dot is a warning' },
      { mark: line(PALETTE.metro.link, 1.8), name: 'Crossover', text: 'a crossover or scissors between two tracks, drawn with the Crossover and Scissors tools' },
      { mark: line(PALETTE.metro.control, 1.5, true), name: 'Metro control line', text: 'the control points that shape the curve: drag one, or drag the line to add one' },
      { mark: poly(PALETTE.metro.station), name: 'Station outlines', text: 'the station boxes, bent along the line' },
      { mark: poly({ fill: PALETTE.metro.entrance.fill, stroke: PALETTE.metro.entrance.stroke }), name: 'Entrances', text: 'stairs (treads), escalators (chevrons) and lifts (blue) with the footbridge to the station and the exit letter; a blue dot is a lift beside a stair' },
      { mark: circle({ fill: PALETTE.metro.pillar.pier, stroke: PALETTE.metro.pillar.pier }, 4), name: 'Pillar: pier', text: 'a single pier' },
      { mark: circle({ fill: PALETTE.metro.pillar.portal, stroke: PALETTE.metro.pillar.portal }, 4), name: 'Pillar: portal', text: 'a frame, its legs and crossbeam' },
      { mark: circle({ fill: PALETTE.metro.pillar.heavy, stroke: PALETTE.metro.pillar.heavy }, 4), name: 'Pillar: heavy', text: 'a heavy block or heavy frame' },
      { mark: circle({ fill: PALETTE.metro.pillar.L, stroke: PALETTE.metro.pillar.L }, 4), name: 'Pillar: L', text: 'one column at a side with an arm under the deck' },
      { mark: line(PALETTE.band, 1.5, true), name: '300 m corridor band', text: 'how far from the track the game builds the world' },
      { mark: line(PALETTE.chunk.line, 1.5), name: 'Chunk boundaries', text: 'where the game streams the world in pieces, labelled with the chainage in metres' },
    ],
  },
  {
    title: 'Checks and editing',
    entries: [
      { mark: line('#ffffff', 1.5, true), name: 'Where a road was', text: 'shown while a road or point is dragged' },
      { mark: circle({ fill: '#ffd23f', stroke: '#0a0c0f' }, 4), name: 'New crossing', text: 'where the road being drawn will meet another' },
      { mark: circle(PALETTE.issueError, 6), name: 'Error marker', text: 'a problem that stops the bake' },
      { mark: circle(PALETTE.issueWarning, 4), name: 'Warning marker', text: 'worth a look, does not stop the bake' },
      { mark: circle(PALETTE.issuePillar, 6), name: 'Pillar on the road', text: 'a viaduct or station pillar stands on a carriageway: a warning, does not stop the bake' },
      { mark: `<rect x="2" y="2" width="22" height="12" fill="${PALETTE.selection.fill}" stroke="${PALETTE.selection.accent}" stroke-width="2"/>`, name: 'Selection', text: 'the selected feature, outlined in cyan' },
      { mark: `<rect x="9" y="5" width="8" height="8" fill="${PALETTE.handle.vertex}" stroke="${PALETTE.handle.outline}"/>`, name: 'Corner handle', text: 'drag to move a corner' },
      { mark: `<path d="M13 3 L19 9 L13 15 L7 9 Z" fill="${PALETTE.handle.edge}" stroke="${PALETTE.handle.outline}"/>`, name: 'Edge handle', text: 'drag to add a corner in the middle of an edge' },
      {
        mark: `<circle cx="6" cy="8" r="3" fill="${PALETTE.snap.vertex}"/><circle cx="13" cy="8" r="3" fill="${PALETTE.snap.edge}"/><circle cx="20" cy="8" r="3" fill="${PALETTE.snap.ortho}"/>`,
        name: 'Snap markers',
        text: 'yellow: a corner, cyan: an edge, green: a right angle',
      },
      { mark: `<rect x="1" y="1" width="24" height="14" rx="2" fill="#5b6b52"/><rect x="1" y="9" width="24" height="6" fill="#7f7a6a" opacity="0.8"/>`, name: 'Imagery', text: 'Esri satellite photo, only for tracing; it is never baked' },
    ],
  },
]

/** Adds the legend folder to the panel: open by default the first time, then as the user left it. */
export function createLegend(panel: { addFolder(opts: { title: string; expanded?: boolean }): FolderApi }): FolderApi {
  let expanded = true
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (saved && typeof saved.expanded === 'boolean') expanded = saved.expanded
  } catch {
    // Keep the default.
  }
  const folder = panel.addFolder({ title: 'Legend: what the lines mean', expanded })
  folder.on('fold', (ev: { expanded: boolean }) => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ expanded: ev.expanded }))
    } catch {
      // Not essential.
    }
  })
  const box = document.createElement('div')
  box.className = 'wm-legend'
  for (const group of GROUPS) {
    const h = document.createElement('h4')
    h.textContent = group.title
    box.appendChild(h)
    for (const e of group.entries) {
      const row = document.createElement('div')
      row.className = 'wm-lg'
      row.innerHTML = `<svg viewBox="0 0 26 16" aria-hidden="true">${e.mark}</svg><span><b></b>: <span></span></span>`
      row.querySelector('b')!.textContent = e.name
      row.querySelector('span span')!.textContent = e.text
      box.appendChild(row)
    }
  }
  ;(folder.element.querySelector('.tp-fldv_c') ?? folder.element).appendChild(box)
  return folder
}
