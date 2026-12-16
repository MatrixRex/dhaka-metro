// Species presets: skeleton parameters + foliage card settings per tree species.
import type { BroadleafCfg, PalmCfg } from './skeleton'
import type { SpeciesId } from './types'
import { CELL } from './types'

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
  /** texture tint (multiplied with vertex colour and atlas) */
  tint: [number, number, number]
  /** per-clump brightness variation */
  tintVar: number
}

export interface SpeciesPreset {
  id: SpeciesId
  bark: 'broad' | 'palm'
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
  frond?: { cell: string; foldNear: number; foldMid: number; tint: [number, number, number]; tintVar: number }
}

export const PRESETS: Record<SpeciesId, SpeciesPreset> = {
  mango: {
    id: 'mango',
    bark: 'broad',
    barkSidesNear: [9, 6, 4, 3, 3, 3],
    barkSidesMid: [7, 5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0, 0.03, 0.036, 0.04],
    barkTile: 0.95,
    broadleaf: {
      trunk: { length: 2.7, r0: 0.44, steps: 4, bend: 0.2, lean: 0.06 },
      leader: { count: 2, angle: [10, 26], lenAbs: [3.6, 4.6], radiusRatio: [0.5, 0.6] },
      shapes: [
        { steps: 4, bend: 0.1 },
        { steps: 4, up: 0.06, bend: 0.2, slabY: 7.4, slabK: 0.17, out: 0.1, tipLift: 0.14, minDirY: -0.2, maxDirY: 0.82, taper: 0.3 },
        { steps: 3, up: 0.04, bend: 0.2, slabY: 7.1, slabK: 0.22, out: 0.04, tipLift: 0.1, minDirY: -0.3, taper: 0.32 },
        { steps: 3, bend: 0.2, slabY: 6.7, slabK: 0.22, tipLift: 0.06, minDirY: -0.4, taper: 0.34 },
        { steps: 2, bend: 0.2, slabY: 6.4, slabK: 0.22, minDirY: -0.46, taper: 0.36 },
      ],
      spawns: [
        { count: [3, 4], tStart: 0.72, tEnd: 1.0, angle: [48, 74], lenAbs: [3.5, 4.5], radiusRatio: [0.5, 0.62], golden: true, radialBias: 0.22 },
        { count: [3, 4], tStart: 0.26, tEnd: 0.96, angle: [32, 58], lenRatio: [0.5, 0.66], radiusRatio: [0.52, 0.64], lengthTaper: [1.08, 0.82], radialBias: 0.34, minDirY: -0.3 },
        { count: [2, 3], tStart: 0.24, tEnd: 0.95, angle: [32, 60], lenRatio: [0.48, 0.64], radiusRatio: [0.52, 0.64], lengthTaper: [1.06, 0.82], radialBias: 0.24, minDirY: -0.4 },
        { count: [2, 3], tStart: 0.22, tEnd: 0.95, angle: [34, 62], lenRatio: [0.44, 0.6], radiusRatio: [0.52, 0.64], radialBias: 0.12, minDirY: -0.46 },
      ],
      anchorLevel: 4,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.34, yLow: -0.18, yHigh: 0.24 },
      parentTipAnchors: 1,
      shell: { count: 250, rMin: 0.72, rMax: 1.0, yMin: -0.55, yMax: 1.0 },
    },
    card: {
      cells: [[CELL.leafMango, 1]],
      size: [1.7, 2.3],
      aspect: 1.0,
      spacing: 0.6,
      droop: 0.9,
      bend: 0.2,
      tipCurl: 0.2,
      tint: [0.95, 0.95, 0.95],
      tintVar: 0.14,
    },
    aoStrength: 0.085,
    midCell: 1.2,
    midScale: 1.7,
  },

  krishnachura: {
    id: 'krishnachura',
    bark: 'broad',
    barkSidesNear: [9, 6, 4, 3, 3, 3],
    barkSidesMid: [7, 5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0, 0.028, 0.034, 0.04],
    barkTile: 0.95,
    broadleaf: {
      trunk: { length: 2.5, r0: 0.42, steps: 4, bend: 0.12, lean: 0.07 },
      leader: { count: 2, angle: [16, 34], lenAbs: [3.0, 3.9], radiusRatio: [0.46, 0.56] },
      shapes: [
        { steps: 3, bend: 0.035 },
        { steps: 5, bend: 0.12, slabY: 8.3, slabK: 0.2, out: 0.15, tipLift: 0.11, minDirY: -0.2, maxDirY: 0.7, taper: 0.26 },
        { steps: 4, bend: 0.12, slabY: 8.1, slabK: 0.26, out: 0.07, tipLift: 0.04, minDirY: -0.34, maxDirY: 0.42, taper: 0.3 },
        { steps: 3, bend: 0.12, slabY: 7.8, slabK: 0.28, tipLift: 0.03, minDirY: -0.46, maxDirY: 0.38, taper: 0.33 },
        { steps: 2, bend: 0.12, slabY: 7.5, slabK: 0.28, minDirY: -0.5, maxDirY: 0.34, taper: 0.36 },
      ],
      spawns: [
        { count: [3, 4], tStart: 0.74, tEnd: 1.0, angle: [62, 84], lenAbs: [5.2, 6.4], radiusRatio: [0.46, 0.58], golden: true, radialBias: 0.2 },
        { count: [3, 4], tStart: 0.24, tEnd: 0.96, angle: [30, 56], lenRatio: [0.5, 0.66], radiusRatio: [0.5, 0.62], lengthTaper: [1.08, 0.8], radialBias: 0.4, minDirY: -0.36 },
        { count: [2, 3], tStart: 0.24, tEnd: 0.95, angle: [30, 58], lenRatio: [0.46, 0.62], radiusRatio: [0.5, 0.62], lengthTaper: [1.06, 0.82], radialBias: 0.24, minDirY: -0.46 },
        { count: [2, 3], tStart: 0.24, tEnd: 0.95, angle: [32, 60], lenRatio: [0.44, 0.58], radiusRatio: [0.52, 0.64], radialBias: 0.12, minDirY: -0.5 },
      ],
      anchorLevel: 4,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.42, yLow: -0.12, yHigh: 0.14 },
      parentTipAnchors: 1,
      shell: { count: 310, rMin: 0.62, rMax: 1.0, yMin: -0.56, yMax: 0.98 },
    },
    card: {
      cells: [[CELL.leafKrishna, 1]],
      size: [2.0, 2.6],
      aspect: 1.0,
      spacing: 0.7,
      droop: 0.35,
      bend: 0.12,
      tipCurl: 0.08,
      tint: [0.66, 0.74, 0.66],
      tintVar: 0.12,
    },
    aoStrength: 0.08,
    flower: {
      cell: CELL.flowerKrishna,
      prob: 0.3,
      topBias: 0.8,
      sizeScale: 1.0,
      midCell: 1.5,
      midScale: 1.42,
      tint: [0.66, 0.74, 0.66],
    },
    midCell: 1.2,
    midScale: 1.7,
  },

  raintree: {
    id: 'raintree',
    bark: 'broad',
    barkSidesNear: [9, 6, 4, 3, 3, 3],
    barkSidesMid: [8, 5, 4, 3, 3, 3],
    midMinRadius: [0, 0, 0, 0.035, 0.04, 0.045],
    barkTile: 1.3,
    broadleaf: {
      trunk: { length: 3.1, r0: 0.66, steps: 4, bend: 0.14, lean: 0.045 },
      leader: { count: 3, angle: [12, 32], lenAbs: [4.2, 5.2], radiusRatio: [0.42, 0.52] },
      shapes: [
        { steps: 4, bend: 0.03 },
        { steps: 6, bend: 0.14, slabY: 10.0, slabK: 0.2, out: 0.15, tipLift: 0.04, minDirY: -0.2, maxDirY: 0.7, taper: 0.28 },
        { steps: 4, bend: 0.14, slabY: 10.0, slabK: 0.22, out: 0.06, tipLift: 0.04, minDirY: -0.34, taper: 0.32 },
        { steps: 3, bend: 0.14, slabY: 9.8, slabK: 0.22, tipLift: 0.03, minDirY: -0.46, taper: 0.34 },
        { steps: 2, bend: 0.14, slabY: 9.5, slabK: 0.22, minDirY: -0.52, taper: 0.36 },
      ],
      spawns: [
        { count: [4, 5], tStart: 0.74, tEnd: 1.0, angle: [66, 88], lenAbs: [7.0, 8.6], radiusRatio: [0.4, 0.52], golden: true, radialBias: 0.18 },
        { count: [2, 3], tStart: 0.22, tEnd: 0.96, angle: [28, 54], lenRatio: [0.48, 0.64], radiusRatio: [0.5, 0.62], lengthTaper: [1.1, 0.8], radialBias: 0.38, minDirY: -0.36 },
        { count: [2, 3], tStart: 0.22, tEnd: 0.95, angle: [28, 56], lenRatio: [0.44, 0.6], radiusRatio: [0.5, 0.62], lengthTaper: [1.08, 0.82], radialBias: 0.24, minDirY: -0.46 },
        { count: [2, 3], tStart: 0.22, tEnd: 0.95, angle: [30, 58], lenRatio: [0.42, 0.56], radiusRatio: [0.52, 0.64], radialBias: 0.12, minDirY: -0.52 },
      ],
      anchorLevel: 4,
      anchorSpacing: 0,
      tipAnchors: [1, 2],
      tipScatter: { xy: 0.46, yLow: -0.16, yHigh: 0.16 },
      parentTipAnchors: 1,
      shell: { count: 520, rMin: 0.5, rMax: 1.0, yMin: -0.7, yMax: 1.0 },
    },
    card: {
      cells: [[CELL.leafRaintree, 1]],
      size: [2.1, 2.8],
      aspect: 1.0,
      spacing: 0.82,
      droop: 0.45,
      bend: 0.14,
      tipCurl: 0.1,
      tint: [0.72, 0.76, 0.72],
      tintVar: 0.14,
    },
    aoStrength: 0.09,
    midCell: 1.2,
    midScale: 1.75,
  },

  coconut: {
    id: 'coconut',
    bark: 'palm',
    barkSidesNear: [12],
    barkSidesMid: [6],
    midMinRadius: [0],
    barkTile: 1.2,
    palm: {
      trunkH: 11.5,
      leanX: 1.5,
      leanZ: -0.7,
      rBase: 0.25,
      rTop: 0.15,
      baseFlare: 0.62,
      trunkStepsNear: 34,
      trunkStepsMid: 8,
      trunkSidesNear: 12,
      trunkSidesMid: 6,
      fronds: 21,
      frondLen: [4.4, 5.3],
      frondElevation: [2, 84],
      frondDroop: [0.42, 0.72],
      frondStepsNear: 14,
      frondStepsMid: 6,
      frondsMid: 18,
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
    frond: { cell: CELL.frondCoconut, foldNear: 0.36, foldMid: 0.3, tint: [0.94, 1.0, 0.9], tintVar: 0.1 },
    midCell: 2,
    midScale: 1.4,
  },
}
