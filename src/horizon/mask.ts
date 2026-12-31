// Rasterizes the World Map (mapdata/*.json or baked corridor) into a 4-channel RGBA mask texture:
//   R = building height / presence (0 = none, 24..255 = 4..64 m)
//   G = tree canopy mask (areas.json green/scrub + trees.json points)
//   B = water mask (areas.json water)
//   A = mapped corridor coverage (255 inside mapped data, 0 outside for optional outer fill)
import * as T from 'three'
import { BUILDING, GREEN, TREE, WATER, loadCorridor } from '../corridor.ts'
import { line6 } from '../route.ts'
import { parseLayer } from '../worldmap/format.ts'
import type { Area, Building, LayerFile, Ring, Street, Tree, Zone } from '../worldmap/types.ts'
import type { HorizonMaskResult, HorizonMaskStats, MaskBounds, WorldMapMaskInput } from './types.ts'

export const MASK_WIDTH = 1024
export const MASK_HEIGHT = 2048
export const MAX_ENCODED_HEIGHT_M = 64

/** Encodes a building height in metres into 0..255 for the R channel (0 means no building). */
export function encodeBuildingHeight(heightM: number): number {
  if (!Number.isFinite(heightM) || heightM <= 0.5) return 0
  const norm = Math.max(0.1, Math.min(1, heightM / MAX_ENCODED_HEIGHT_M))
  return Math.max(24, Math.min(255, Math.round(norm * 255)))
}

/** Decodes a building height byte (0..255) back to metres. */
export function decodeBuildingHeight(byte: number): number {
  if (byte <= 12) return 0
  return (byte / 255) * MAX_ENCODED_HEIGHT_M
}

/** Computes padded world bounds covering the track and all supplied map features. */
export function computeMaskBounds(input: WorldMapMaskInput, marginM = 450): MaskBounds {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  const pushXZ = (x: number, z: number) => {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const pushRing = (ring: Ring) => {
    for (let i = 0; i < ring.length; i += 2) pushXZ(ring[i], ring[i + 1])
  }

  for (let s = line6.start; s <= line6.length; s += 100) {
    const f = line6.frame(s)
    pushXZ(f.x, f.z)
  }
  for (const b of input.buildings) {
    if (b.rings[0]) pushRing(b.rings[0])
  }
  for (const a of input.areas) {
    if (a.rings[0]) pushRing(a.rings[0])
  }
  for (const t of input.trees) pushXZ(t.x, t.z)
  for (const z of input.zones) pushRing(z.ring)

  if (!Number.isFinite(minX)) {
    return { minX: -3500, maxX: 5000, minZ: -11000, maxZ: 7000 }
  }
  return {
    minX: Math.floor((minX - marginM) / 100) * 100,
    maxX: Math.ceil((maxX + marginM) / 100) * 100,
    minZ: Math.floor((minZ - marginM) / 100) * 100,
    maxZ: Math.ceil((maxZ + marginM) / 100) * 100,
  }
}

/** Converts world (x, z) to mask UV [0..1] for the given bounds. */
export function worldToMaskUV(x: number, z: number, bounds: MaskBounds): [number, number] {
  return [
    (x - bounds.minX) / Math.max(1, bounds.maxX - bounds.minX),
    (z - bounds.minZ) / Math.max(1, bounds.maxZ - bounds.minZ),
  ]
}

async function fetchMapLayer<TFeature>(name: string): Promise<TFeature[]> {
  const res = await fetch(`/__editor/mapdata/${name}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status} loading mapdata/${name}`)
  const text = await res.text()
  const parsed = parseLayer(text, name as any) as LayerFile<TFeature>
  return parsed.features
}

/**
 * Loads raw World Map data from the Studio dev server (`/__editor/mapdata/*`),
 * falling back to the baked corridor (`/route/corridor.bin.gz`) when outside Vite dev.
 */
export async function loadWorldMapMaskInput(): Promise<{ input: WorldMapMaskInput; source: 'mapdata' | 'corridor' }> {
  try {
    const [buildings, areas, trees, zones, streets] = await Promise.all([
      fetchMapLayer<Building>('buildings'),
      fetchMapLayer<Area>('areas'),
      fetchMapLayer<Tree>('trees'),
      fetchMapLayer<Zone>('zones'),
      fetchMapLayer<Street>('streets'),
    ])
    return { input: { buildings, areas, trees, zones, streets }, source: 'mapdata' }
  } catch {
    const corridor = await loadCorridor('/route/corridor.bin.gz')
    const buildings: Building[] = []
    const areas: Area[] = []
    const trees: Tree[] = []
    let bi = 0
    let ai = 0
    let ti = 0
    for (let j = 0; j < corridor.count; j++) {
      for (const f of corridor.features(j)) {
        if (f.kind === BUILDING) {
          buildings.push({
            id: `cb${bi++}`,
            h: f.height,
            style: f.param & 7,
            tint: (f.param >> 3) & 15,
            rings: f.rings.map((r) => Array.from(r)),
          })
        } else if (f.kind === WATER) {
          areas.push({ id: `cw${ai++}`, kind: 'water', rings: f.rings.map((r) => Array.from(r)) })
        } else if (f.kind === GREEN) {
          const kind = f.param === 1 ? 'bare' : f.param === 2 ? 'scrub' : f.param === 3 ? 'paved' : 'green'
          areas.push({ id: `cg${ai++}`, kind, rings: f.rings.map((r) => Array.from(r)) })
        } else if (f.kind === TREE && f.rings[0] && f.rings[0].length >= 2) {
          trees.push({ id: `ct${ti++}`, x: f.rings[0][0], z: f.rings[0][1], park: (f.param & 1) === 1 })
        }
      }
    }
    return { input: { buildings, areas, trees, zones: [], streets: [] }, source: 'corridor' }
  }
}

function traceRings(
  ctx: CanvasRenderingContext2D,
  rings: Ring[],
  toX: (wx: number) => number,
  toY: (wz: number) => number,
): void {
  ctx.beginPath()
  for (const ring of rings) {
    if (ring.length < 6) continue
    ctx.moveTo(toX(ring[0]), toY(ring[1]))
    for (let i = 2; i < ring.length; i += 2) {
      ctx.lineTo(toX(ring[i]), toY(ring[i + 1]))
    }
    ctx.closePath()
  }
}

/**
 * Rasterizes the World Map features into a 4-channel RGBA DataTexture.
 * Uses Canvas2D passes on a single reusable scratch canvas and writes straight into
 * a non-premultiplied Uint8Array so all 4 channels stay completely independent.
 */
export function rasterizeWorldMapMask(
  input: WorldMapMaskInput,
  width = MASK_WIDTH,
  height = MASK_HEIGHT,
): HorizonMaskResult {
  const t0 = performance.now()
  const bounds = computeMaskBounds(input)
  const spanX = Math.max(1, bounds.maxX - bounds.minX)
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ)
  const sx = width / spanX
  const sz = height / spanZ
  const toX = (wx: number) => (wx - bounds.minX) * sx
  const toY = (wz: number) => (wz - bounds.minZ) * sz

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Could not acquire 2D canvas context for horizon mask')

  const rgba = new Uint8Array(width * height * 4)
  const pixelCount = width * height

  const clear = () => {
    ctx.globalCompositeOperation = 'source-over'
    ctx.filter = 'none'
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, width, height)
  }

  // --- Pass 1: Buildings (R channel) ---
  // Combine buildings.json and any hand-drawn building zones, sorted short -> tall so tallest wins.
  clear()
  const zoneShapes: Array<{ h: number; rings: Ring[] }> = []
  for (const zone of input.zones) {
    if (zone.ring.length < 6) continue
    const avgFloors = 0.5 * (zone.floors[0] + zone.floors[1])
    zoneShapes.push({ h: avgFloors * 3.2 + 0.8, rings: [zone.ring] })
  }
  const allBuildings: Array<{ h: number; rings: Ring[] }> = [
    ...input.buildings.map((b) => ({ h: b.h, rings: b.rings })),
    ...zoneShapes,
  ]
  allBuildings.sort((a, b) => a.h - b.h)

  // Slight 1 px stroke ensures narrow Dhaka buildings never vanish between ~8.5 m texels.
  ctx.lineWidth = 1.15
  ctx.lineJoin = 'round'
  for (const b of allBuildings) {
    const v = encodeBuildingHeight(b.h)
    if (v <= 0) continue
    const col = `rgb(${v},${v},${v})`
    ctx.fillStyle = col
    ctx.strokeStyle = col
    traceRings(ctx, b.rings, toX, toY)
    ctx.fill('evenodd')
    ctx.stroke()
  }
  const bData = ctx.getImageData(0, 0, width, height).data
  for (let i = 0; i < pixelCount; i++) {
    rgba[i * 4] = bData[i * 4]
  }

  // --- Pass 2: Tree canopy (G channel) ---
  // Green & scrub areas from areas.json + individual trees from trees.json.
  clear()
  let greenAreas = 0
  let waterAreas = 0
  for (const a of input.areas) {
    if (a.kind === 'water') {
      waterAreas++
      continue
    }
    if (a.kind !== 'green' && a.kind !== 'scrub') continue
    greenAreas++
    const densityBoost = a.trees ? Math.min(1, a.trees / 150) : 0.78
    const val = a.kind === 'green' ? Math.round(170 + 85 * densityBoost) : Math.round(115 + 60 * densityBoost)
    ctx.fillStyle = `rgb(${val},${val},${val})`
    traceRings(ctx, a.rings, toX, toY)
    ctx.fill('evenodd')
  }

  // Splat individual tree points as soft circular crowns (~11 m radius).
  const treePxR = Math.max(1.4, 11 * 0.5 * (sx + sz))
  ctx.globalCompositeOperation = 'lighter'
  for (const t of input.trees) {
    const cx = toX(t.x)
    const cy = toY(t.z)
    const v = t.park ? 145 : 115
    ctx.fillStyle = `rgb(${v},${v},${v})`
    ctx.beginPath()
    ctx.arc(cx, cy, treePxR, 0, Math.PI * 2)
    ctx.fill()
  }
  const gData = ctx.getImageData(0, 0, width, height).data
  for (let i = 0; i < pixelCount; i++) {
    rgba[i * 4 + 1] = gData[i * 4]
  }

  // --- Pass 3: Water (B channel) & major street cutout ---
  clear()
  ctx.fillStyle = '#ff0000'
  for (const a of input.areas) {
    if (a.kind !== 'water') continue
    traceRings(ctx, a.rings, toX, toY)
    ctx.fill('evenodd')
  }
  // Draw wide arterial streets into the green channel of this scratch buffer so trees/buildings stay off big avenues.
  ctx.strokeStyle = '#00ff00'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const s of input.streets) {
    if (s.width < 10 || s.line.length < 4) continue
    ctx.lineWidth = Math.max(1.2, s.width * 0.5 * (sx + sz) * 0.85)
    ctx.beginPath()
    ctx.moveTo(toX(s.line[0]), toY(s.line[1]))
    for (let i = 2; i < s.line.length; i += 2) ctx.lineTo(toX(s.line[i]), toY(s.line[i + 1]))
    ctx.stroke()
  }
  const wData = ctx.getImageData(0, 0, width, height).data
  for (let i = 0; i < pixelCount; i++) {
    const water = wData[i * 4]
    const road = wData[i * 4 + 1]
    rgba[i * 4 + 2] = water
    // Hard cutout: water suppresses both buildings and trees; major avenues suppress stray canopy overlap.
    if (water > 128) {
      rgba[i * 4] = 0
      rgba[i * 4 + 1] = 0
    } else if (road > 160 && rgba[i * 4] === 0) {
      rgba[i * 4 + 1] = Math.round(rgba[i * 4 + 1] * 0.3)
    }
  }

  // --- Pass 4: Mapped corridor coverage (A channel) ---
  // Marks the mapped corridor region so `outerFill` can optionally extend Dhaka procedurally beyond the map.
  clear()
  ctx.strokeStyle = '#ffffff'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = Math.max(16, 1100 * 0.5 * (sx + sz))
  ctx.beginPath()
  for (let s = line6.start; s <= line6.length; s += 50) {
    const f = line6.frame(s)
    if (s === line6.start) ctx.moveTo(toX(f.x), toY(f.z))
    else ctx.lineTo(toX(f.x), toY(f.z))
  }
  ctx.stroke()

  const aData = ctx.getImageData(0, 0, width, height).data
  for (let i = 0; i < pixelCount; i++) {
    // Also mark any pixel with real mapped buildings/trees/water as inside mapped coverage.
    const hasFeature = rgba[i * 4] > 0 || rgba[i * 4 + 1] > 0 || rgba[i * 4 + 2] > 0 ? 255 : 0
    rgba[i * 4 + 3] = Math.max(aData[i * 4], hasFeature)
  }

  const texture = makeMaskTexture(rgba, width, height)

  const rasterMs = performance.now() - t0
  return {
    texture,
    bounds,
    rgba,
    stats: {
      width,
      height,
      metersPerPixelX: spanX / width,
      metersPerPixelZ: spanZ / height,
      buildings: allBuildings.length,
      greenAreas,
      waterAreas,
      trees: input.trees.length,
      zones: input.zones.length,
      rasterMs,
    },
  }
}

function makeMaskTexture(rgba: Uint8Array, width: number, height: number): T.DataTexture {
  const texture = new T.DataTexture(rgba, width, height, T.RGBAFormat, T.UnsignedByteType)
  texture.premultiplyAlpha = false
  texture.flipY = false
  texture.wrapS = T.ClampToEdgeWrapping
  texture.wrapT = T.ClampToEdgeWrapping
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return texture
}

export interface HorizonMaskHeader {
  version: 1
  width: number
  height: number
  bounds: MaskBounds
  stats: HorizonMaskStats
}

/** Packs a rasterized mask (JSON header + raw RGBA bytes) into a binary buffer for gzip disk caching. */
export function encodeHorizonMaskBinary(mask: Pick<HorizonMaskResult, 'bounds' | 'rgba' | 'stats'>): Uint8Array {
  const header: HorizonMaskHeader = {
    version: 1,
    width: mask.stats.width,
    height: mask.stats.height,
    bounds: mask.bounds,
    stats: mask.stats,
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify(header))
  const out = new Uint8Array(4 + headerBytes.byteLength + mask.rgba.byteLength)
  new DataView(out.buffer).setUint32(0, headerBytes.byteLength, true)
  out.set(headerBytes, 4)
  out.set(mask.rgba, 4 + headerBytes.byteLength)
  return out
}

/** Unpacks a binary horizon mask buffer back into header metadata + raw RGBA bytes. */
export function decodeHorizonMaskBinary(bytes: ArrayBufferLike): { header: HorizonMaskHeader; rgba: Uint8Array } {
  if (bytes.byteLength < 8) throw new Error('Horizon mask binary is truncated')
  const headerLen = new DataView(bytes).getUint32(0, true)
  if (4 + headerLen > bytes.byteLength) throw new Error('Horizon mask header length out of bounds')
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, headerLen))) as HorizonMaskHeader
  const expected = header.width * header.height * 4
  const rgba = new Uint8Array(bytes, 4 + headerLen)
  if (header.version !== 1 || rgba.byteLength !== expected) {
    throw new Error(`Horizon mask payload mismatch (got ${rgba.byteLength} bytes, expected ${expected})`)
  }
  return { header, rgba: new Uint8Array(rgba) }
}

/** Loads the pre-saved mask from `/route/horizon-mask.bin.gz`, or returns null if not cached on disk yet. */
export async function loadCachedHorizonMask(url = '/route/horizon-mask.bin.gz'): Promise<HorizonMaskResult | null> {
  try {
    const t0 = performance.now()
    const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return null
    const contentType = res.headers.get('content-type') ?? ''
    if (contentType.includes('text/html')) return null
    let bytes = await res.arrayBuffer()
    const magic = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength))
    if (magic.length >= 2 && magic[0] === 0x1f && magic[1] === 0x8b) {
      bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    }
    const { header, rgba } = decodeHorizonMaskBinary(bytes)
    const loadMs = performance.now() - t0
    return {
      texture: makeMaskTexture(rgba, header.width, header.height),
      bounds: header.bounds,
      rgba,
      stats: { ...header.stats, rasterMs: loadMs },
    }
  } catch {
    return null
  }
}

/** Saves a rasterized mask to `public/route/horizon-mask.bin.gz` via the Studio dev server. */
export async function saveHorizonMaskToDisk(mask: HorizonMaskResult): Promise<boolean> {
  try {
    const raw = encodeHorizonMaskBinary(mask)
    const res = await fetch('/__editor/horizon-mask', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
    })
    return res.ok
  } catch {
    return false
  }
}
