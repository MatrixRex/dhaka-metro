// Posters, collages, painted slogans, murals, stains and stencilled ads on the wall's panels. They are
// drawn by the wall shader from one atlas (overlay-atlas.ts), not as decal quads: each panel face
// carries up to two items as a local UV per vertex (aOverlayA, aOverlayB), so there is no z-fighting,
// no extra draw call and no LOD pop. Pure; the atlas painter uses the same cell table.
import type { WallPlan } from './plan.ts'
import type { OverlayKind, WallSpec, WallgenParams } from './types.ts'

export const ATLAS_W = 2048,
  ATLAS_H = 1024

export type OverlayCell = {
  kind: OverlayKind
  /** Texture UV of the art (v up): u0, v0, u1, v1. */
  rect: [number, number, number, number]
  /** The same in canvas pixels (y down): x, y, w, h. */
  px: [number, number, number, number]
  /** Width over height of the art. */
  aspect: number
}

function cell(kind: OverlayKind, x: number, y: number, w: number, h: number): OverlayCell {
  return {
    kind,
    rect: [x / ATLAS_W, 1 - (y + h) / ATLAS_H, (x + w) / ATLAS_W, 1 - y / ATLAS_H],
    px: [x, y, w, h],
    aspect: w / h,
  }
}

/**
 * 32 cells on a 2048 x 1024 atlas, every one with at least an 8 px gutter: 8 posters (row 0), 4
 * collages (row 1), 4 slogans, 4 murals two cells wide (row 2), 6 stains and 6 stencilled ads.
 */
export const OVERLAY_CELLS: OverlayCell[] = [
  ...Array.from({ length: 8 }, (_, i) => cell('poster', i * 256 + 36, 8, 184, 240)),
  ...Array.from({ length: 4 }, (_, i) => cell('collage', i * 512 + 76, 264, 360, 240)),
  ...Array.from({ length: 4 }, (_, i) => cell('slogan', i * 512 + 56, 776, 400, 112)),
  ...Array.from({ length: 4 }, (_, i) => cell('mural', i * 512 + 46, 520, 420, 240)),
  ...Array.from({ length: 6 }, (_, i) => cell('stain', i * 170 + 8, 904, 154, 112)),
  ...Array.from({ length: 6 }, (_, i) => cell('stencil', (i + 6) * 170 + 8, 904, 154, 112)),
]

/** How the shader lays each kind over the plaster: 0 pasted paper, 1 paint, 2 stain. */
export const KIND_CODE: Record<OverlayKind, number> = { poster: 0, collage: 0, slogan: 1, mural: 1, stencil: 1, stain: 2 }
export const OVERLAY_KINDS: OverlayKind[] = ['poster', 'collage', 'slogan', 'mural', 'stain', 'stencil']

/** One item on a panel face: rect in that face's wall UV metres (u0, v0, w, h), atlas cell and a seed 0-1. */
export type OverlayItem = { u0: number; v0: number; w: number; h: number; cell: number; seed: number }

export function mulberry(seed: number) {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const hash3 = (a: number, b: number, c: number) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return (h ^ (h >>> 16)) | 0
}

/** Face key of a panel side: side 0 faces +n = (-dirZ, dirX) of the line, side 1 the other way. */
export const faceKey = (panel: number, side: 0 | 1) => panel * 2 + side

const SIZE: Record<OverlayKind, [number, number]> = {
  poster: [0.45, 0.65],
  collage: [1.0, 2.2],
  slogan: [1.4, 2.6],
  mural: [1.8, 2.6],
  stain: [0.4, 1.5],
  stencil: [0.6, 1.0],
}

function pickKind(r: number, w: WallgenParams['overlays']): OverlayKind {
  const total = OVERLAY_KINDS.reduce((sum, k) => sum + Math.max(0, w[k]), 0)
  if (total <= 0) return 'poster'
  let x = r * total
  for (const k of OVERLAY_KINDS) {
    x -= Math.max(0, w[k])
    if (x < 0) return k
  }
  return 'stain'
}

/**
 * Up to two items per panel face, the same for the same wall every time. Item A comes with
 * probability = the wall's overlay density d (times the type's overlayDensity), item B with d * d * second.
 */
export function layoutOverlays(plan: WallPlan, spec: WallSpec, ov: WallgenParams['overlays']): Map<number, OverlayItem[]> {
  const out = new Map<number, OverlayItem[]>()
  const p = plan.p
  const d = Math.max(0, Math.min(1, spec.overlays * (p.overlayDensity ?? 1)))
  if (d <= 0) return out
  // Some wall types take less pasted paper (posters are rarer on brick).
  const paper = p.paperWeight ?? 1
  const weights = paper === 1 ? ov : { ...ov, poster: ov.poster * paper, collage: ov.collage * paper }
  const vLo = p.plinthHeight + 0.1,
    vHi = spec.h - p.copingHeight - 0.1
  if (vHi - vLo < 0.25) return out
  const cellsOf = (k: OverlayKind) => OVERLAY_CELLS.map((c, i) => (c.kind === k ? i : -1)).filter((i) => i >= 0)
  for (const panel of plan.panels) {
    const sLo = panel.s0 + panel.inset0 + 0.05,
      sHi = panel.s1 - panel.inset1 - 0.05
    if (sHi - sLo < 0.3) continue
    for (const side of [0, 1] as const) {
      const rnd = mulberry(hash3(spec.seed, panel.index, side))
      const items: OverlayItem[] = []
      const chances = [d, d * d * ov.second]
      for (let k = 0; k < 2; k++) {
        // Draw every number whether or not the item comes, so item B does not depend on item A.
        const [rHave, rKind, rCell, rSize, rU, rV, rSeed, rH] = [rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd()]
        if (rHave >= chances[k]) continue
        const kind = pickKind(rKind, weights)
        const cells = cellsOf(kind)
        const c = cells[Math.min(cells.length - 1, Math.floor(rCell * cells.length))]
        const [w0, w1] = SIZE[kind]
        let w = w0 + (w1 - w0) * rSize
        let h = kind === 'stain' ? 0.4 + 0.8 * rH : w / OVERLAY_CELLS[c].aspect
        const fit = Math.min(1, (sHi - sLo) / w, (vHi - vLo) / h)
        w *= fit
        h *= fit
        if (w < 0.3 || h < 0.2) continue
        const s0 = sLo + (sHi - sLo - w) * rU
        const slack = vHi - vLo - h
        let v0: number
        if (kind === 'stain') v0 = vLo + Math.min(slack, 0.35) * rV
        else if (kind === 'poster' || kind === 'stencil') v0 = Math.min(vHi - h, Math.max(vLo, 0.95 + 0.6 * rV - h / 2))
        else if (kind === 'slogan') v0 = vLo + slack * (0.35 + 0.65 * rV)
        else v0 = vLo + slack * rV
        v0 = Math.max(vLo, Math.min(vHi - h, v0))
        // Wall UV u runs along s on side 0 and against it on side 1 (so art is never mirrored).
        const u0 = side === 0 ? s0 : -(s0 + w)
        items.push({ u0, v0, w, h, cell: c, seed: rSeed })
      }
      if (items.length) out.set(faceKey(panel.index, side), items)
    }
  }
  return out
}
