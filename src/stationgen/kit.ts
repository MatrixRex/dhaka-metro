// Palette and small shared helpers for the station parts.
import { PART, style, type Style } from './geom'

/** Colours are sRGB tints multiplied over the neutral texture layers (see textures.ts). */
export const C = {
  concrete: style('#f4f1ea', PART.concrete),
  concreteDark: style('#d9d5cc', PART.concrete),
  concreteIn: style('#efece6', PART.concrete, 1),
  brick: style('#f2e6df', PART.brick),
  brickLight: style('#ffd9b8', PART.brick),
  floor: style('#d5d9dc', PART.granite, 1),
  floorConcourse: style('#ebe6de', PART.granite, 1),
  stone: style('#9a9fa3', PART.granite, 1),
  stoneOut: style('#c3c6c8', PART.granite),
  tactile: style('#ffffff', PART.tactile, 1),
  guide: style('#ffffff', PART.guide, 1),
  /** vault sheet: dull sage (roof-type1-aerial.png) */
  roof: style('#86a98e', PART.roof),
  /** solid ridge cap along the vault crown */
  roofCap: style('#a7abaa', PART.roof),
  /** roof type 2 (shells): green and red sheet, shoes and trims, cream diagrid */
  shellGreen: style('#2a9a3e', PART.sheet),
  shellRed: style('#c81f1b', PART.sheet),
  shoeGreen: style('#3f9d50', PART.paint),
  shoeRed: style('#c8352f', PART.paint),
  rib: style('#e4dcc8', PART.paint, 1),
  /** crown vent panel: the cut-out sheet lifted over the hole, off-white from outside
   *  (roof-type2-crown-openings-aerial.png); its kerb round the hole */
  ventPanel: style('#e6e6df', PART.sheet),
  ventKerb: style('#3f9d50', PART.paint),
  /** the shells' glazed triangles: darker, they read as reflecting glass from the street */
  glassShell: style('#3e5a66', PART.paint, 1),
  roofUnder: style('#a9aaa5', PART.deck, 1),
  /** underside of a roof vent seen from below (vault ridge cap, shell crown vents): daylight by day */
  skylight: style('#eef1ee', PART.skylight, 1),
  fascia: style('#a3342c', PART.paint),
  steelWhite: style('#eef0ec', PART.paint, 1),
  steelWhiteOut: style('#eef0ec', PART.paint),
  steelGrey: style('#8d9599', PART.paint, 1),
  stainless: style('#e2e6e8', PART.steel, 1),
  stainlessOut: style('#e2e6e8', PART.steel),
  tile: style('#ffffff', PART.tile, 1),
  plaster: style('#f6f4ee', PART.plaster, 1),
  baffle: style('#c2c4c2', PART.baffle, 1),
  paver: style('#d1ccc3', PART.paver),
  asphalt: style('#9a9a96', PART.asphalt),
  louvre: style('#b2b8b9', PART.louvre),
  rubber: style('#1d2024', PART.rubber, 1),
  grass: style('#ffffff', PART.grass),
  shrub: style('#7a9a58', PART.grass),
  lamp: style('#fffaf0', PART.lamp, 1),
  lampCool: style('#f4f8ff', PART.lamp, 1),
  marking: style('#f1f1ea', PART.marking),
  yellowMark: style('#f2c21b', PART.marking),
  kerbBlack: style('#2a2c2d', PART.paint),
  kerbWhite: style('#eeeeea', PART.paint),
  hazardYellow: style('#e8b81c', PART.paint),
  dark: style('#1a1d20', PART.dark, 1),
  red: style('#b3262a', PART.paint, 1),
  green: style('#127a5f', PART.paint, 1),
  greenOut: style('#3fb487', PART.roof),
  fan: style('#4a2a22', PART.paint, 1),
  black: style('#202326', PART.paint, 1),
  wood: style('#6b5848', PART.paint, 1),
  railSteel: style('#8b8780', PART.steel),
  rust: style('#6d4a3a', PART.paint),
  trackBed: style('#d8d6cf', PART.concrete),
  glass: style('#bcd3d6', PART.paint, 1),
  glassDark: style('#5d7277', PART.paint, 1),
  window: style('#4d6a80', PART.window),
  panelGrey: style('#cfd1ce', PART.paint),
  signWhite: style('#ffffff', PART.paint, 1),
  signRing: style('#0c3b31', PART.paint, 1),
  signPost: style('#18221f', PART.paint, 1),
}

export type S = Style

/** Positions spaced roughly `step` apart strictly inside (a, b), centred. */
export function spread(a: number, b: number, step: number) {
  const n = Math.max(1, Math.round((b - a) / step))
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(a + ((i + 0.5) * (b - a)) / n)
  return out
}
