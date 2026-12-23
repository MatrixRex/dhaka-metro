// Species presets: skeleton parameters + foliage card settings per tree species.
import type { BroadleafCfg, PalmCfg } from './skeleton'
import type { SpeciesId } from './types'
import { CELL } from './types'
import KATH_SHEET from './kathbadam-cards.json'

export interface SprayCfg {
  /** vertical aim of the cards at the crown centre (0 = level, negative = hanging) */
  pitch: number
  /** how much lower they aim at the crown rim */
  rimDrop: number
  /** for round crowns: cards aim up near the top and down near the bottom by this much */
  wrap?: number
  /** sideways splay of the two outer cards, radians */
  yaw: number
  /** tilt of the outer cards around their own stem, radians */
  roll: number
  /** the camera angle its texture is drawn from: top for flat cards; side cards must stand stem down */
  /**
   * arching boughs placed along every limb (instead of shuffled anchors): a leading card that drapes past
   * the station and two splayed to the sides; the last station always covers the tip
   */
  bough?: boolean
  /** random spread of each card's pitch and roll, so hanging sprigs don't line up */
  pitchVar?: number
  rollVar?: number
  /** card tips are turned up so they never hang below this height */
  floor?: number
  view: 'top' | 'side' | 'frond'
  /** leaves gather on the outer shell of the crown dome: drooping outside, upright and sparse inside */
  layered?: boolean
  /** limbs round the lower rim that arch out and hang under their own weight, `drop` m below the dome base */
  weep?: { count: number; drop: [number, number] }
  /** cards spiralling round the top `span` metres of the trunk, so a single-stemmed tree has no bare tip */
  apex?: { count: number; span: number }
}

/**
 * Pad cards for tiered crowns: `perLimb` cards overlap along the outer part of every whorl limb, alternating
 * sides, the last one at the tip. Normals lean toward a flattened dome round each tier and the cards darken
 * toward the trunk and on the lower tiers.
 */
/** one picture on a card sheet: pixel rectangle, the stem's x (px from the left) and its scale against the source card */
export interface SheetCard { x: number; y: number; w: number; h: number; stem: number; scale: number; sourceW: number; sourceH: number }
export interface CardSheet { file: string; width: number; height: number; source: string; cards: Record<string, SheetCard> }

export interface PadCfg {
  perLimb: number
  /** bare inner share of each limb before the first card: lowest tier, highest tier */
  innerBare: [number, number]
  /** card width (m) before the per-card scale; the length follows from the picture's aspect */
  width: number
  /** sideways turn of the cards off their limb, radians, alternating sides */
  side: [number, number]
  /** sag of the card's sides, degrees, and upward curl of its far end, share of length */
  arch: number
  curl: number
  /** random height step between neighbouring cards (m), so they do not fight, and their random pitch and roll (rad) */
  lift: number
  pitchVar: number
  /** card grid, [across, along], near and mid */
  gridNear: [number, number]
  gridMid: [number, number]
  /** the card picture sheet (own texture): a full card plus sub-crops cut along gaps between the leaves */
  sheet: CardSheet
  /** card-type weights (sheet card names) for cards along a limb, at its tip, the crest and the cap */
  kinds: { limb: Record<string, number>; tip: Record<string, number>; crest: Record<string, number>; cap: Record<string, number> }
  /** random size spread of the limb cards (share) and warm/cool hue shift per card (share) */
  sizeVar: number
  hueVar: number
  /**
   * normals lean `blend` (0..1) toward a flattened dome round each tier: centred `lift` m over the whorl,
   * 1.15 x the tier's reach wide and `height` m high (lowest tier, highest tier)
   */
  dome: { blend: number; lift: number; height: [number, number] }
  /** darkening toward the trunk and on the lower tiers, 0..1 */
  ao: number
  /**
   * upright cards on each limb, one at each `along`, facing out and leaning `lean` rad outward, `scale` x the pad size:
   * gives the flat tiers their height from the side. Its drawn stem is cut away by the leaf shader.
   */
  crest?: { along: number[]; scale: number; lean: number }
  /** flat cards round the trunk top, turned up `pitch` rad, so the top tier has no bare centre */
  cap?: { count: number; scale: number; pitch: number }
}

export interface CardCfg {
  /** branch cells (atlas names); the first is used */
  cells: [string, number][]
  /** clump length range in metres */
  size: [number, number]
  /** width / length */
  aspect: number
  /** minimum distance between clumps (m) */
  spacing: number
  /** how strongly the lower crown hangs down */
  droop: number
  /** V-fold across the card, fraction of width */
  bend: number
  /** tip sag, fraction of length */
  tipCurl: number
  /** fan of three cards on each branch end, instead of one randomly rolled card */
  spray?: SprayCfg
  /** large arched cards laid along every tier (whorl) limb instead of on anchors; replaces spray */
  pads?: PadCfg
  /** texture tint (multiplied with vertex colour and atlas) */
  tint: [number, number, number]
  /** per-clump brightness variation */
  tintVar: number
}

export interface SpeciesPreset {
  id: SpeciesId
  /** bark texture set: broad is shared by most broadleaf trees */
  bark: 'broad' | 'palm' | 'kathbadam'
  /** leaf texture: the shared atlas (default) or kathbadam's own (the pad cards' UVs are in kathbadam-cards.json) */
  foliage?: 'atlas' | 'kathbadam'
  broadleaf?: BroadleafCfg
  palm?: PalmCfg
  /** tube sides per branch level: near and mid. Index = level (clamped to last). */
  barkSidesNear: number[]
  barkSidesMid: number[]
  /** mid LOD: skip branches at this level+ when their start radius is below this (m). */
  midMinRadius: number[]
  /** bark tiling: metres of bark surface per texture tile */
  barkTile: number
  card: CardCfg
  /** how quickly baked vertex AO darkens inside the foliage */
  aoStrength: number
  /** mid LOD cluster settings */
  midCell: number
  midScale: number
  /** krishnachura: fraction of near anchors switched to flower cards */
  flower?: {
    cell: string
    prob: number
    /** bias toward top of crown: 0 = uniform, 1 = strongly top weighted */
    topBias: number
    sizeScale: number
    midCell: number
    midScale: number
    tint: [number, number, number]
  }
  /** frond (coconut) settings */
  frond?: { cell: string; foldNear: number; /** share of the picture's natural width the frond is built at */
    width?: number
    foldMid: number; tint: [number, number, number]; tintVar: number }
}

export const PRESETS: Record<SpeciesId, SpeciesPreset> = {
  mango: {
    id: 'mango',
    bark: 'broad',
    barkSidesNear: [8, 5, 3, 3, 3, 3],
    barkSidesMid: [6, 4, 3, 3, 3, 3],
    midMinRadius: [0, 0, 0, 0.03, 0.036, 0.04],
    barkTile: 0.95,
    broadleaf: {
      trunk: { length: 4.8, r0: 0.72, steps: 7, bend: 0.07, lean: 0.04 },
      leader: { count: 2, angle: [12, 30], lenAbs: [2.6, 3.4], radiusRatio: [0.7, 0.8] },
      // limbs bend toward a rounded dome, as high as it is half wide
      shapes: [
        { steps: 4, bend: 0.1 },
        { steps: 5, up: 0.04, bend: 0.28, dome: { y0: 4.4, h: 5.0, r: 4.8, k: 0.16 }, out: 0.08, minDirY: -0.2, maxDirY: 0.85, taper: 0.3 },
        { steps: 3, bend: 0.2, dome: { y0: 4.4, h: 5.0, r: 4.8, k: 0.24 }, minDirY: -0.4, taper: 0.32 },
        { steps: 3, bend: 0.2, dome: { y0: 4.4, h: 5.0, r: 4.8, k: 0.3 }, minDirY: -0.5, taper: 0.34 },
        { steps: 2, bend: 0.2, dome: { y0: 4.4, h: 5.0, r: 4.8, k: 0.34 }, minDirY: -0.6, taper: 0.36 },
      ],
      spawns: [
        { count: [4, 5], tStart: 0.6, tEnd: 0.96, angle: [48, 72], lenAbs: [3.0, 3.9], radiusRatio: [0.55, 0.68], golden: true, radialBias: 0.22 },
        { count: [3, 4], tStart: 0.26, tEnd: 0.96, angle: [32, 58], lenRatio: [0.5, 0.66], radiusRatio: [0.52, 0.64], lengthTaper: [1.08, 0.82], radialBias: 0.34, minDirY: -0.3 },
        { count: [2, 3], tStart: 0.24, tEnd: 0.95, angle: [32, 60], lenRatio: [0.48, 0.64], radiusRatio: [0.52, 0.64], lengthTaper: [1.06, 0.82], radialBias: 0.24, minDirY: -0.4 },
        { count: [2, 3], tStart: 0.22, tEnd: 0.95, angle: [34, 62], lenRatio: [0.44, 0.6], radiusRatio: [0.52, 0.64], radialBias: 0.12, minDirY: -0.46 },
      ],
      anchorLevel: 4,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.34, yLow: -0.18, yHigh: 0.24 },
      parentTipAnchors: 1,
      domeShell: { count: 420, r: 4.6, rMin: 0, y0: 4.3, h: 5.0, thick: 0.9, clumps: { n: 34, r: 0.95 } },
    },
    card: {
      cells: [[CELL.leafMango, 1]],
      size: [2.3, 2.9],
      aspect: 1.0,
      spacing: 1.15,
      droop: 0.9,
      bend: 0.2,
      tipCurl: 0.34,
      spray: { pitch: 1.0, rimDrop: 0.5, wrap: 0.15, yaw: 0.9, roll: 0.5, view: 'side', layered: true, weep: { count: 11, drop: [-0.9, -0.1] } },
      tint: [0.6, 0.66, 0.6],
      tintVar: 0.14,
    },
    aoStrength: 0.085,
    midCell: 1.2,
    midScale: 1.7,
  },

  krishnachura: {
    id: 'krishnachura',
    bark: 'broad',
    barkSidesNear: [10, 7, 5, 3, 3, 3],
    barkSidesMid: [8, 5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0, 0.03, 0.036, 0.04],
    barkTile: 1.1,
    // short thick trunk, 4-5 heavy limbs that rise and arch out, forking into a flat dome 1.4x wider than tall
    broadleaf: {
      trunk: { length: 2.6, r0: 0.6, steps: 4, bend: 0.1, lean: 0.05 },
      leader: { count: 5, angle: [26, 46], lenAbs: [6.2, 7.4], radiusRatio: [0.62, 0.72] },
      shapes: [
        { steps: 4, bend: 0.03 },
        { steps: 6, bend: 0.1, dome: { y0: 5.8, h: 5.6, r: 8.6, k: 0.2 }, out: 0.2, minDirY: -0.1, maxDirY: 0.8, taper: 0.3 },
        { steps: 5, bend: 0.14, dome: { y0: 5.8, h: 5.6, r: 8.6, k: 0.3 }, out: 0.1, minDirY: -0.3, maxDirY: 0.6, taper: 0.32 },
        { steps: 4, bend: 0.14, dome: { y0: 5.8, h: 5.6, r: 8.6, k: 0.36 }, minDirY: -0.4, maxDirY: 0.5, taper: 0.34 },
        { steps: 3, bend: 0.14, dome: { y0: 5.8, h: 5.6, r: 8.6, k: 0.4 }, minDirY: -0.5, maxDirY: 0.4, taper: 0.36 },
      ],
      spawns: [
        { count: [2, 3], tStart: 0.7, tEnd: 1.0, angle: [50, 72], lenAbs: [5.4, 6.8], radiusRatio: [0.5, 0.62], golden: true, radialBias: 0.2 },
        { count: [3, 4], tStart: 0.3, tEnd: 0.92, angle: [32, 58], lenRatio: [0.56, 0.74], radiusRatio: [0.5, 0.62], lengthTaper: [1.05, 0.8], radialBias: 0.4, minDirY: -0.3 },
        { count: [3, 4], tStart: 0.26, tEnd: 0.94, angle: [32, 60], lenRatio: [0.46, 0.62], radiusRatio: [0.5, 0.62], lengthTaper: [1.06, 0.82], radialBias: 0.3, minDirY: -0.4 },
        { count: [2, 3], tStart: 0.24, tEnd: 0.95, angle: [34, 62], lenRatio: [0.44, 0.58], radiusRatio: [0.52, 0.64], radialBias: 0.15, minDirY: -0.5 },
      ],
      anchorLevel: 4,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.4, yLow: -0.12, yHigh: 0.2 },
      parentTipAnchors: 1,
      domeShell: { count: 420, r: 8.8, rMin: 0, y0: 5.8, h: 5.6, thick: 2.6 },
    },
    card: {
      cells: [[CELL.leafKrishnaGreen, 1]],
      size: [2.0, 2.6],
      aspect: 1.0,
      spacing: 1.45,
      droop: 0.35,
      bend: 0.2,
      tipCurl: 0.14,
      spray: { pitch: 0.3, rimDrop: 0.65, yaw: 0.8, roll: 0.45, view: 'top' },
      tint: [1.0, 1.0, 0.96],
      tintVar: 0.14,
    },
    aoStrength: 0.08,
    // flowered cards crown the sunlit top and outer edge, plain green cards fill the inside
    flower: { cell: CELL.leafKrishna, prob: 1.0, topBias: 0.9, sizeScale: 1.0, midCell: 1.5, midScale: 1.42, tint: [1.0, 1.0, 0.96] },
    midCell: 1.2,
    midScale: 1.7,
  },

  // Rain tree (Samanea saman): a short, very thick trunk that splits low into a few massive limbs. They rise and
  // fork again and again into one huge umbrella dome about 1.7x wider than tall, packed with leaves from the
  // limb tips to well inside, so it reads as a solid volume with cloud-like bunches rather than a thin shell.
  raintree: {
    id: 'raintree',
    bark: 'broad',
    barkSidesNear: [10, 7, 5, 4, 3, 3],
    barkSidesMid: [8, 5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0.02, 0.04, 0.045, 0.05],
    barkTile: 1.5,
    broadleaf: {
      trunk: { length: 2.8, r0: 1.2, steps: 4, bend: 0.1, lean: 0.03 },
      leader: { count: 4, angle: [24, 38], lenAbs: [5.5, 7.0], radiusRatio: [0.56, 0.66] },
      // every level is pulled toward the same wide dome, so the forks spread out under its surface
      shapes: [
        { steps: 4, bend: 0.03 },
        { steps: 7, bend: 0.1, dome: { y0: 4.8, h: 12.0, r: 13.5, k: 0.14 }, out: 0.2, minDirY: -0.1, maxDirY: 0.8, taper: 0.28 },
        { steps: 5, bend: 0.14, dome: { y0: 4.8, h: 12.0, r: 13.5, k: 0.2 }, out: 0.08, minDirY: -0.3, maxDirY: 0.7, taper: 0.32 },
        { steps: 4, bend: 0.14, dome: { y0: 4.8, h: 12.0, r: 13.5, k: 0.26 }, minDirY: -0.4, taper: 0.34 },
        { steps: 3, bend: 0.14, dome: { y0: 4.8, h: 12.0, r: 13.5, k: 0.3 }, minDirY: -0.5, taper: 0.36 },
      ],
      spawns: [
        // heavy limbs off the top of the trunk, going out wide
        { count: [3, 4], tStart: 0.72, tEnd: 1.0, angle: [52, 74], lenAbs: [7.0, 9.0], radiusRatio: [0.5, 0.6], golden: true, radialBias: 0.25 },
        { count: [3, 4], tStart: 0.22, tEnd: 0.96, angle: [30, 56], lenRatio: [0.5, 0.66], radiusRatio: [0.5, 0.62], lengthTaper: [1.1, 0.8], radialBias: 0.38, minDirY: -0.3 },
        { count: [3, 4], tStart: 0.22, tEnd: 0.95, angle: [30, 58], lenRatio: [0.46, 0.62], radiusRatio: [0.5, 0.62], lengthTaper: [1.08, 0.82], radialBias: 0.26, minDirY: -0.4 },
        { count: [2, 3], tStart: 0.22, tEnd: 0.95, angle: [32, 60], lenRatio: [0.44, 0.58], radiusRatio: [0.52, 0.64], radialBias: 0.14, minDirY: -0.5 },
      ],
      anchorLevel: 4,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.5, yLow: -0.2, yHigh: 0.2 },
      parentTipAnchors: 1,
      // a thick shell of leaf bunches under the dome surface: the volume of the crown
      domeShell: { count: 1500, r: 13.8, rMin: 0, y0: 4.7, h: 12.4, thick: 6.5, clumps: { n: 90, r: 2.0 } },
    },
    card: {
      cells: [[CELL.leafRaintree, 1]],
      size: [2.6, 3.4],
      aspect: 1.0,
      spacing: 1.5,
      droop: 0.45,
      bend: 0.14,
      tipCurl: 0.14,
      spray: { pitch: 0.3, rimDrop: 0.65, wrap: 0.15, yaw: 0.8, roll: 0.45, view: 'top', layered: true },
      tint: [0.66, 0.72, 0.62],
      tintVar: 0.16,
    },
    aoStrength: 0.09,
    midCell: 1.4,
    midScale: 1.75,
  },

  // Mehegani (mahogany, Swietenia mahagoni): a leaning trunk that runs up through the crown and forks into a few
  // steep limbs, giving an upright egg about 1.3x taller than wide: widest low, rounded on top. It is lopsided, with a
  // heavy low limb on one side. Leaves stand outward in bunches round every shoot; its own pinnate leaf card (leaf-mehegani).
  mehegani: {
    id: 'mehegani',
    bark: 'broad',
    barkSidesNear: [10, 7, 5, 4, 3, 3],
    barkSidesMid: [8, 5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0.02, 0.035, 0.04, 0.045],
    barkTile: 1.2,
    broadleaf: {
      trunk: { length: 5.2, r0: 0.78, steps: 6, bend: 0.16, lean: 0.14 },
      leader: { count: 2, angle: [10, 24], lenAbs: [11.0, 13.5], radiusRatio: [0.55, 0.66] },
      shapes: [
        { steps: 6, bend: 0.14 },
        { steps: 7, bend: 0.1, up: 0.06, minDirY: 0.1, maxDirY: 0.95, taper: 0.28 },
        { steps: 5, bend: 0.14, up: 0.04, minDirY: -0.1, taper: 0.32 },
        { steps: 3, bend: 0.14, minDirY: -0.3, taper: 0.34 },
        { steps: 2, bend: 0.14, minDirY: -0.4, taper: 0.36 },
      ],
      spawns: [
        // a heavy low limb or two off the trunk reaching out to one side, and lighter ones above
        { count: [3, 4], tStart: 0.5, tEnd: 1.0, angle: [40, 62], lenAbs: [6.0, 12.0], lengthTaper: [1.6, 0.45], radiusRatio: [0.38, 0.5], golden: true, radialBias: 0.2, minDirY: 0 },
        { count: [5, 6], tStart: 0.2, tEnd: 0.95, angle: [32, 56], lenRatio: [0.46, 0.64], lengthTaper: [1.3, 0.45], radiusRatio: [0.45, 0.58], radialBias: 0.3, minDirY: 0.05 },
        { count: [3, 4], tStart: 0.22, tEnd: 0.95, angle: [32, 58], lenRatio: [0.42, 0.58], lengthTaper: [1.1, 0.6], radiusRatio: [0.5, 0.62], radialBias: 0.2, minDirY: -0.2 },
        { count: [2, 3], tStart: 0.22, tEnd: 0.95, angle: [34, 60], lenRatio: [0.42, 0.56], radiusRatio: [0.52, 0.64], radialBias: 0.1, minDirY: -0.3 },
      ],
      anchorLevel: 3,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.4, yLow: -0.16, yHigh: 0.24 },
      parentTipAnchors: 1,
      // fills the egg between the shoots; widened a little below the middle
      shell: { count: 900, rMin: 0.55, rMax: 1.0, yMin: -0.8, yMax: 1.0 },
    },
    card: {
      cells: [[CELL.leafMehegani, 1]],
      size: [1.8, 2.3],
      aspect: 1.0,
      spacing: 1.2,
      droop: 0.4,
      bend: 0.14,
      tipCurl: 0.14,
      spray: { pitch: 0.3, rimDrop: 0.5, wrap: 0.15, yaw: 0.8, roll: 0.45, view: 'top' },
      tint: [0.74, 0.8, 0.72],
      tintVar: 0.14,
    },
    aoStrength: 0.09,
    midCell: 1.2,
    midScale: 1.7,
  },

  // Bush: a shrub about 2 m tall and wider than it is tall. A stub of a base sends up a fan of thin stems that arch
  // outward under their own weight; long leafy wands come off them and droop at the tips, so the outline is a soft,
  // ragged mound with a few shoots sticking out. Simple toothed leaves in two rows along the shoots (leaf-bush).
  bush: {
    id: 'bush',
    bark: 'broad',
    barkSidesNear: [6, 5, 4, 3, 3],
    barkSidesMid: [5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0.012, 0.016, 0.02],
    barkTile: 0.45,
    broadleaf: {
      trunk: { length: 0.14, r0: 0.08, steps: 3, bend: 0, lean: 0.05 },
      leader: { count: 9, angle: [4, 32], lenAbs: [1.5, 2.1], radiusRatio: [0.42, 0.56] },
      shapes: [
        { steps: 3, bend: 0 },
        // stems: start steep, lean out and arch over
        { steps: 6, bend: 0.35, out: 0.22, up: -0.16, minDirY: -0.2, taper: 0.32 },
        // wands: reach out, then droop
        { steps: 4, bend: 0.45, up: -0.55, minDirY: -0.75, taper: 0.36 },
        { steps: 2, bend: 0.45, up: -0.3, minDirY: -0.6, taper: 0.4 },
      ],
      spawns: [
        // a few low stems off the stub, more splayed than the leaders
        { count: [2, 3], tStart: 0.3, tEnd: 1.0, angle: [34, 58], lenAbs: [0.9, 1.3], radiusRatio: [0.36, 0.5], golden: true, radialBias: 0.3 },
        { count: [6, 8], tStart: 0.25, tEnd: 0.98, angle: [30, 62], lenAbs: [0.45, 0.9], lengthTaper: [1.15, 0.6], radiusRatio: [0.5, 0.65], radialBias: 0.3 },
        { count: [2, 4], tStart: 0.2, tEnd: 0.95, angle: [30, 56], lenRatio: [0.36, 0.56], radiusRatio: [0.55, 0.7], radialBias: 0.15 },
      ],
      anchorLevel: 2,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.12, yLow: -0.1, yHigh: 0.08 },
      parentTipAnchors: 1,
      heightVar: [0.75, 1.2],
      shell: { count: 480, rMin: 0.4, rMax: 1.0, yMin: -0.55, yMax: 1.0 },
    },
    card: {
      cells: [[CELL.leafBush, 1]],
      size: [0.5, 0.68],
      aspect: 1.0,
      spacing: 0.22,
      droop: 0.45,
      bend: 0.14,
      tipCurl: 0.14,
      spray: { pitch: 0.75, rimDrop: 0.5, wrap: 0.2, yaw: 0.9, roll: 0.5, view: 'side' },
      tint: [0.8, 0.86, 0.76],
      tintVar: 0.16,
    },
    aoStrength: 0.09,
    midCell: 1.2,
    midScale: 1.7,
  },

  // Tall bush: the same shrub grown up instead of out, about 3-3.5 m. Longer, steeper stems that only bend over
  // near the top give a vase / tall oval outline with leaves down to the ground. Same leaf card (leaf-bush).
  tallbush: {
    id: 'tallbush',
    bark: 'broad',
    barkSidesNear: [6, 5, 4, 3, 3],
    barkSidesMid: [5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0.012, 0.016, 0.02],
    barkTile: 0.45,
    broadleaf: {
      trunk: { length: 0.14, r0: 0.08, steps: 3, bend: 0, lean: 0.05 },
      leader: { count: 9, angle: [3, 17], lenAbs: [2.7, 3.3], radiusRatio: [0.46, 0.6] },
      shapes: [
        { steps: 3, bend: 0 },
        // stems: start steep, lean out and arch over
        { steps: 7, bend: 0.24, out: 0.04, up: -0.03, minDirY: 0.35, taper: 0.3 },
        // wands: reach out, then droop
        { steps: 4, bend: 0.45, up: -0.4, minDirY: -0.6, taper: 0.36 },
        { steps: 2, bend: 0.45, up: -0.3, minDirY: -0.6, taper: 0.4 },
      ],
      spawns: [
        // a few low stems off the stub, more splayed than the leaders
        { count: [3, 4], tStart: 0.1, tEnd: 1.0, angle: [30, 46], lenAbs: [1.0, 1.4], radiusRatio: [0.34, 0.46], golden: true, radialBias: 0.15 },
        { count: [8, 10], tStart: 0.05, tEnd: 0.98, angle: [28, 50], lenAbs: [0.35, 0.65], lengthTaper: [1.0, 0.65], radiusRatio: [0.5, 0.65], radialBias: 0.1 },
        { count: [2, 4], tStart: 0.2, tEnd: 0.95, angle: [30, 56], lenRatio: [0.36, 0.56], radiusRatio: [0.55, 0.7], radialBias: 0.15 },
      ],
      anchorLevel: 2,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.12, yLow: -0.1, yHigh: 0.08 },
      parentTipAnchors: 1,
      heightVar: [0.85, 1.2],
      shell: { count: 520, rMin: 0.4, rMax: 1.0, yMin: -0.9, yMax: 1.0 },
    },
    card: {
      cells: [[CELL.leafBush, 1]],
      size: [0.5, 0.68],
      aspect: 1.0,
      spacing: 0.22,
      droop: 0.45,
      bend: 0.14,
      tipCurl: 0.14,
      spray: { pitch: 0.75, rimDrop: 0.5, wrap: 0.2, yaw: 0.9, roll: 0.5, view: 'side' },
      tint: [0.8, 0.86, 0.76],
      tintVar: 0.16,
    },
    aoStrength: 0.09,
    midCell: 1.2,
    midScale: 1.7,
  },

  // Tall, narrow, conical tree with a straight trunk and short branches that hang. The same
  // preset serves tall trees and the medium ones planted in road dividers: scale the instance.
  debdaru: {
    id: 'debdaru',
    bark: 'broad',
    barkSidesNear: [10, 3],
    barkSidesMid: [6, 3],
    midMinRadius: [0, 0.008],
    barkTile: 1.0,
    broadleaf: {
      trunk: { length: 11.8, r0: 0.33, steps: 10, bend: 0.015, lean: 0.01 },
      shapes: [
        { steps: 10, bend: 0.012, taper: 0.16 },
        // limbs reach out, then sag under their own weight
        { steps: 3, bend: 0.06, up: -0.36, floorY: 2.9, minDirY: -0.8, maxDirY: 0.95, taper: 0.3 },
      ],
      spawns: [
        // a full cone: limbs stop short of the leaf outline, so no bare wood shows past it
        { count: [38, 40], tStart: 0.31, tEnd: 0.97, angle: [52, 76], elevation: [6, 16, 58], weight: [0.85, 0.45, 0.05], lenAbs: [2.3, 2.6], radiusRatio: [0.24, 0.32], golden: true, baseShort: { span: 0.12, factor: 0.85 }, lengthTaper: [1.12, 0.46], taperPow: 1.4, lenJitter: 0.02 },
      ],
      anchorLevel: 1,
      anchorSpacing: 0.5,
      tipAnchors: [0, 1],
      tipScatter: { xy: 0.2, yLow: -0.2, yHigh: 0.05 },
      parentTipAnchors: 0,
    },
    card: {
      cells: [[CELL.leafDebdaru, 1]],
      size: [1.4, 1.8],
      aspect: 1.0,
      spacing: 0.6,
      droop: 1.5,
      bend: 0.2,
      tipCurl: 0.5,
      spray: { view: 'frond', bough: true, floor: 2.1, pitch: 0, rimDrop: 0, yaw: 0.9, roll: 0.45, apex: { count: 18, span: 3.0 } },
      tint: [0.66, 0.72, 0.7],
      tintVar: 0.18,
    },
    aoStrength: 0.1,
    midCell: 1.3,
    midScale: 1.6,
  },

  // Kathbadam (tropical almond): a slender, slightly leaning trunk that runs up through the crown, carrying
  // whorls of near-flat limbs in 3-4 open tiers (pagoda shape), wide low and small on top. Each limb forks
  // sympodially and every shoot ends in a rosette of large leaves, so the cards sit at the shoot tips.
  kathbadam: {
    id: 'kathbadam',
    bark: 'kathbadam',
    foliage: 'kathbadam',
    barkSidesNear: [10, 6, 4],
    // the mid LOD leaves out the side forks (sides < 3)
    barkSidesMid: [7, 4, 0],
    midMinRadius: [0, 0, 0],
    barkTile: 1.0,
    broadleaf: {
      trunk: { length: 7.0, r0: 0.3, steps: 10, bend: 0.02, lean: 0.12 },
      shapes: [
        { steps: 10, bend: 0.02, taper: 0.3 },
        // tier limbs: almost straight, rising a little, the tips turning up
        { steps: 5, bend: 0.03, tipLift: 0.08, minDirY: -0.05, maxDirY: 0.45, taper: 0.25 },
        // one short side fork per limb
        { steps: 2, bend: 0.05, taper: 0.5 },
      ],
      spawns: [
        // the tiers: 3-4 whorls of 5 limbs from 46 % of the trunk up, wide and flat low down, shorter higher up
        { count: [3, 4], tStart: 0.46, tEnd: 1.0, whorl: { per: [5, 5], tJitter: 0.08, spread: 0.01, azJitter: 0.12 },
          angle: [80, 86], elevation: [5, 10, 16], lenAbs: [5.0, 5.0], lengthTaper: [1.0, 0.7], taperPow: 1,
          radiusRatio: [0.45, 0.55] },
        { count: [1, 1], tStart: 0.52, tEnd: 0.64, angle: [28, 36], elevation: [4, 8, 12], lenRatio: [0.3, 0.38],
          radiusRatio: [0.45, 0.55] },
      ],
      // anchors only outline the crown: the leaves are the pad cards along the limbs
      anchorLevel: 1,
      anchorSpacing: 99,
      tipAnchors: [1, 1],
      parentTipAnchors: 0,
    },
    card: {
      // no atlas cell: the cards read their own texture (foliage-kathbadam.webp, see pads.sheet)
      cells: [],
      size: [1, 1],
      aspect: 1,
      spacing: 1,
      droop: 0,
      bend: 0,
      tipCurl: 0,
      // after the user's own builder: big arched pad cards overlapping along each tier limb
      pads: { perLimb: 5, innerBare: [0.3, 0.16], width: 3.2, side: [0.52, 0.76], arch: 18, curl: 0.14, lift: 0.5, pitchVar: 0.3,
        sheet: KATH_SHEET as CardSheet,
        kinds: { limb: { full: 0.4, left: 0.2, right: 0.2, top: 0.2 }, tip: { full: 0.6, top: 0.4 }, crest: { top: 1 }, cap: { top: 0.6, full: 0.4 } },
        sizeVar: 0.12, hueVar: 0.05,
        gridNear: [4, 3], gridMid: [3, 2], dome: { blend: 0.85, lift: 0.35, height: [1.54, 1.19] }, ao: 0.65,
        crest: { along: [0.38, 0.62, 0.86], scale: 0.75, lean: 0.6 }, cap: { count: 6, scale: 1.1, pitch: 0.3 } },
      // blue held up: the warm sun, the sky and the tone curve turn the leaves yellow-green against the card
      tint: [0.74, 0.88, 1.0],
      tintVar: 0.08,
    },
    aoStrength: 0.08,
    midCell: 1.2,
    midScale: 1.6,
  },

  coconut: {
    id: 'coconut',
    bark: 'palm',
    barkSidesNear: [12],
    barkSidesMid: [6],
    midMinRadius: [0],
    barkTile: 1.2,
    palm: {
      trunkH: 10.2,
      leanX: 1.25,
      leanZ: -0.7,
      rBase: 0.3,
      rTop: 0.15,
      baseFlare: 0.85,
      trunkStepsNear: 34,
      trunkStepsMid: 8,
      trunkSidesNear: 12,
      trunkSidesMid: 6,
      fronds: 24,
      frondLen: [5.6, 6.5],
      frondElevation: [2, 84],
      frondDroop: [0.42, 0.72],
      frondStepsNear: 14,
      frondStepsMid: 6,
      frondsMid: 17,
    },
    card: {
      cells: [],
      size: [1, 1],
      aspect: 1,
      spacing: 1,
      droop: 0,
      bend: 0,
      tipCurl: 0,
      tint: [1, 1, 1],
      tintVar: 0,
    },
    aoStrength: 0.05,
    frond: { cell: CELL.frondCoconut, foldNear: 0.42, foldMid: 0.3, width: 0.72, tint: [0.62, 0.58, 0.8], tintVar: 0.1 },
    midCell: 2,
    midScale: 1.4,
  },
}
