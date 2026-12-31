// The texture layers of the roadside props (./props.ts, ./props-material.ts). Plain data, so that
// Node can read it too (tools/road-textures/process-props.mjs, tools/road-preview-3d/export-props.mjs).
//
// Tiling layers sit in one texture array, 512 px a side, made by process-props.mjs from the Gemini
// raws. They are detail maps: every channel's linear mean is DETAIL_MEAN, so that the vertex colour
// stays the prop's colour and the texture adds grain, wear and dirt. UVs are in tiles, not metres:
// the kit (./props-kit.ts) divides by `metres`, and rounds the repeats round a tube or box to a whole
// number so that the wrap has no seam.
//
// Printed faces (guard rail banners, advert boards, bills on poles) are not tiled: they are cells of
// one 2048 px atlas, prints.webp, drawn with real fonts by the same script. UVs there are atlas UVs.
// UV convention everywhere: v runs down the image (row 0 at v = 0), as in glTF.

export type PropLayer = {
  name: string
  /** Raw image in Docs/Features/roads/textures/raw/, without extension. */
  raw?: string
  /** Metres covered by one repeat of the texture. */
  metres: number
}

export const PROP_LAYERS: readonly PropLayer[] = [
  { name: 'plain', metres: 1 },
  { name: 'steel', raw: 'prop-steel', metres: 0.5 },
  { name: 'yellow-paint', raw: 'prop-yellow-paint', metres: 0.5 },
  { name: 'pole-concrete', raw: 'prop-pole-concrete', metres: 1 },
  { name: 'cast-iron', raw: 'prop-cast-iron', metres: 0.5 },
  { name: 'bamboo', raw: 'prop-bamboo', metres: 0.5 },
  { name: 'foliage', raw: 'prop-foliage', metres: 0.8 },
  { name: 'board', raw: 'prop-board', metres: 1 },
  { name: 'print', metres: 1 },
]

/** Layer indices, as stored per vertex. `print` is the atlas; the others are array layers. */
export const LAYER = {
  plain: 0,
  steel: 1,
  yellow: 2,
  concrete: 3,
  iron: 4,
  bamboo: 5,
  foliage: 6,
  board: 7,
  print: 8,
} as const

/** Number of layers in the texture array (all but the print atlas). */
export const ARRAY_LAYERS = LAYER.print

/** Linear mean of every channel of a detail layer. The shader multiplies by 1 / DETAIL_MEAN. */
export const DETAIL_MEAN = 0.6

// ---------------------------------------------------------------------------- print atlas

export type PrintKind = 'banner' | 'board' | 'bill' | 'poster' | 'strip' | 'sticker'

/** Atlas layout in pixels (y down). Each cell has `pad` pixels of bleed round its content. */
export const PRINT = {
  size: 2048,
  pad: 6,
  /** Guard rail banners, 2.24 x 0.62 m: two columns of five. */
  banner: { count: 10, w: 1024, h: 284, x: 0, y: 0, columns: 2 },
  /** Advert board faces, 1.16 x 1.56 m. */
  board: { count: 6, w: 340, h: 460, x: 0, y: 1420, columns: 6 },
  /** Bills pasted on poles, 0.36 x 0.45 m. */
  bill: { count: 8, w: 136, h: 168, x: 0, y: 1880, columns: 8 },
  /** Wide posters pasted round poles, 0.56 x 0.42 m. */
  poster: { count: 2, w: 216, h: 168, x: 1088, y: 1880, columns: 2 },
  /** Vertical strip banners tied on poles, 0.16 x 0.7 m. */
  strip: { count: 5, w: 48, h: 168, x: 1520, y: 1880, columns: 5 },
  /** Small stickers, 0.08 x 0.1 m: two rows of four. */
  sticker: { count: 8, w: 72, h: 84, x: 1760, y: 1880, columns: 4 },
} as const

/** Pixel rectangle [x, y, w, h] of a cell's content (inside the bleed). */
export function printPixels(kind: PrintKind, index: number): [number, number, number, number] {
  const k = PRINT[kind]
  const i = ((index % k.count) + k.count) % k.count
  const x = k.x + (i % k.columns) * k.w,
    y = k.y + Math.floor(i / k.columns) * k.h
  return [x + PRINT.pad, y + PRINT.pad, k.w - PRINT.pad * 2, k.h - PRINT.pad * 2]
}

/** Atlas UVs [u0, v0, u1, v1] of a cell's content: (u0, v0) its top left. */
export function printRect(kind: PrintKind, index: number): [number, number, number, number] {
  const [x, y, w, h] = printPixels(kind, index)
  const s = PRINT.size
  return [x / s, y / s, (x + w) / s, (y + h) / s]
}
