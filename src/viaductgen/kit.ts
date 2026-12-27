// Palette and dimensions of the viaduct kit. Heights are game metres: rail top y = 0 (on the
// path's grade), ground y = -14 (src/guideway.ts, scenery `base`).
import { style } from '../stationgen/geom'
import { VDETAIL, VPART } from './materials'

/**
 * Styles: a part of the viaduct shader (materials.ts VPART) and an sRGB tint over its texture
 * layer. The generated textures carry the colour, so the concrete tints stay near white.
 */
export const V = {
  /** precast girder concrete: light, slightly warm (common-water-viaduct, transition-river-train) */
  girder: style('#ffffff', VPART.girder),
  /** girder segment joint lines and the shadowed segment gaps */
  joint: style('#7e7a73', VPART.girder),
  /** precast parapet and edge beam faces */
  parapet: style('#ffffff', VPART.parapet),
  /** cast-in-place piers and frames (common-street-pillars) */
  pier: style('#ffffff', VPART.pier),
  pierDark: style('#d9d5cc', VPART.pier),
  /** bearing pads (elastomeric) and plinth blocks */
  pad: style('#2b2c2d', VPART.rubber),
  plinth: style('#f2efe8', VPART.pier),
  /** trackway */
  trackPlinth: style('#f4f2ec', VPART.deck),
  deckTop: style('#e6e3dc', VPART.deck),
  walkway: style('#ffffff', VPART.deck),
  troughLid: style('#f0eee8', VPART.deck),
  railSteel: style('#ffffff', VPART.rail),
  /** a track on the ground (yard-build.ts) */
  ballast: style('#ffffff', VPART.ballast),
  sleeper: style('#e2ddd2', VPART.sleeper),
  clip: style('#3a2f28', VPART.paint),
  /** worn running surface of the rail head: bright steel */
  railHead: style('#8d9091', VPART.galv),
  baseplate: style('#202326', VPART.rubber),
  /** overhead line */
  galv: style('#ffffff', VPART.galv),
  galvDark: style('#bcc0c1', VPART.galv),
  wire: style('#3a3631', VPART.rubber),
  wireCu: style('#5b4a3a', VPART.copper),
  insulator: style('#6b4b3b', VPART.paint),
  /** cantilever root insulators: dark grey polymer (switch-crossover-tejgaon) */
  insulatorDark: style('#45484a', VPART.paint),
  /** registration assemblies, steady arms, hanger rods: blackened steel (switch-crossover-tejgaon) */
  steelDark: style('#55595c', VPART.steel),
  /** fittings: bolts and nuts on the galvanised masts and on the dark assemblies */
  bolt: style('#d4d7d7', VPART.galv + VDETAIL),
  boltDark: style('#4a4d50', VPART.steel + VDETAIL),
  insulatorFine: style('#6b4b3b', VPART.paint + VDETAIL),
  insulatorDarkFine: style('#45484a', VPART.paint + VDETAIL),
  /** mast markings and cabling */
  band: style('#1f58c4', VPART.paint),
  conduit: style('#7c8282', VPART.paint),
  conduitRed: style('#b03a2e', VPART.paint),
  earth: style('#8a6a3c', VPART.copper),
  /** drain pipes */
  pipe: style('#8a8f8f', VPART.paint),
  pipeDark: style('#5d6262', VPART.paint),
  /** crossover lineside equipment (switch-crossover-tejgaon) */
  pointMachine: style('#7d8580', VPART.paint),
  cabinet: style('#b9bdb4', VPART.paint),
  signal: style('#1c1e1f', VPART.paint),
  lensGreen: style('#39ff7a', VPART.paint),
  lensDark: style('#3a2a26', VPART.paint),
  lensRed: style('#ff2a1c', VPART.paint),
  boardYellow: style('#f2c21b', VPART.paint),
  boardBlack: style('#151617', VPART.paint),
  boardWhite: style('#f2f2ee', VPART.paint),
}

/** Dimensions; see Docs/Features/viaduct/NOTES.md for the source of each. */
export const DIM = {
  /** rail top (game) */
  rail: 0,
  /** ground under the line (game scenery `base`) */
  ground: -14,
  /** track centres either side of the line centre on the double-track deck (game: 0 and 4.3) */
  track: 2.15,
  /** island-station track offset (Agargaon, stationgen layout.ts: 5.5 + 1.59) */
  islandTrack: 7.09,
  /** top of the structural deck (game guideway: -0.54) */
  deckTop: -0.54,
  /**
   * parapet: outer face and top. Faces as the game (centre 4.92 ±0.165); the top is raised from
   * the game's 0.55 to 1.0 above rail: every photo shows it reaching about the car body's sill.
   */
  parapetOuter: 5.085,
  parapetInner: 4.755,
  parapetTop: 1.0,
  /** depth of the common box girder below the deck top (photo estimate, ≈ span / 13.6) */
  commonDepth: 2.2,
  /** bottom slab half width and web top half width (common) */
  bottomHalf: 2.6,
  webTop: 3.6,
  /** standard span (game piers every 30 m) */
  span: 30,
  /** precast segment length (photo estimate: about 10 segments a span) */
  segment: 3.0,
  /** girder joint gap at the simply supported span ends */
  jointGap: 0.05,
  /** bridge-like unit: depth at the heavy piers and at mid-span (photo estimate) */
  bridgeDepthPier: 5.2,
  bridgeDepthMid: 2.4,
  /** single-track girder (split section) */
  single: { edge: 2.85, bottomHalf: 1.25, webTop: 1.9, depth: 2.0, parapet: 0.33 },
  /** bearing pedestal + pad (gap between pier head and girder soffit) */
  bearing: 0.45,
  /** overhead line (game guideway: contact wire 5.25, messenger 5.87; station roof.ts the same) */
  contact: 5.25,
  messenger: 5.87,
  /** boom/crossbar centre line height on the masts */
  boom: 6.55,
  /** contact wire stagger either side of the track centre */
  stagger: 0.2,
  /** OHE mast pole from its track centre (≥ 2.2 keeps it outside the train's swept envelope) */
  mastOffset: 2.3,
}
