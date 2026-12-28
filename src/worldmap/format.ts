// Canonical text of a layer file: a fixed header line, then one feature per line with a fixed key
// order and fixed decimals, so that a changed feature is a changed line in git.
import { LAYERS } from './types.ts'
import type { LayerFile, LayerName, Layers } from './types.ts'

/** v rounded to dp places in its shortest form; no negative zero; null when not finite. */
export function num(v: number, dp: number): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'null'
  const k = 10 ** dp
  const r = Math.round(v * k) / k
  return String(r === 0 ? 0 : r)
}
const raw = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : JSON.stringify(v ?? null))
const str = (v: unknown) => JSON.stringify(v ?? null)
const list = (v: number[], dp: number) => '[' + v.map((x) => num(x, dp)).join(',') + ']'
const rings = (v: number[][], dp: number) => '[' + v.map((r) => list(r, dp)).join(',') + ']'

type Writer = (f: any) => string
function road(f: any): string {
  let t = `{"id":${str(f.id)},"a":${str(f.a)},"b":${str(f.b)},"type":${str(f.type)}`
  for (const k of ['link', 'metro', 'oneway'] as const) if (f[k]) t += `,"${k}":true`
  if (f.name) t += ',"name":' + str(f.name)
  if (f.surface) t += ',"surface":' + str(f.surface)
  if (f.internal) t += ',"internal":true'
  if (f.barrier) t += ',"barrier":true'
  if (f.median !== undefined) t += ',"median":' + num(f.median, 1)
  if (f.fence) t += ',"fence":true'
  if (f.inset) t += ',"inset":' + list(f.inset, 1)
  const ends = (['a', 'b'] as const).flatMap((k) => {
    const e = f.ends?.[k]
    if (!e) return []
    const parts = ([['left', 2], ['right', 2], ['foot', 1], ['at', 1]] as const).flatMap(([key, dp]) => (e[key] === undefined ? [] : [`"${key}":${num(e[key], dp)}`]))
    return parts.length ? [`"${k}":{${parts.join(',')}}`] : []
  })
  if (ends.length) t += `,"ends":{${ends.join(',')}}`
  if (f.hand) t += ',"hand":true'
  return t + '}'
}
function metroSpan(f: any): string {
  let t = `{"id":${str(f.id)},"a":${str(f.a)},"b":${str(f.b)}`
  if (f.pier !== undefined) t += ',"pier":' + str(f.pier)
  if (f.pierStyle !== undefined) t += ',"pierStyle":' + str(f.pierStyle)
  if (f.spacing !== undefined) t += ',"spacing":' + num(f.spacing, 2)
  if (f.ohe !== undefined) t += ',"ohe":' + str(f.ohe)
  if (f.oheSpacing !== undefined) t += ',"oheSpacing":' + num(f.oheSpacing, 2)
  if (f.limit !== undefined) t += ',"limit":' + num(f.limit, 0)
  return t + '}'
}
function metroPillar(f: any): string {
  let t = `{"id":${str(f.id)},"span":${str(f.span)},"along":${num(f.along, 2)},"type":${str(f.type)}`
  for (const k of ['x', 'width', 'left', 'right'] as const) if (f[k] !== undefined) t += `,"${k}":${num(f[k], 2)}`
  if (f.mid !== undefined) t += ',"mid":' + list(f.mid, 2)
  if (f.side !== undefined) t += ',"side":' + raw(f.side)
  if (f.dist !== undefined) t += ',"dist":' + num(f.dist, 2)
  return t + '}'
}
const approaches = (list: any[] | undefined) =>
  '[' +
  (list ?? [])
    .map((p) => `{"type":${str(p.type)},"length":${num(p.length, 1)}}`)
    .join(',') +
  ']'
const split = (v?: Record<string, { length: number; apart: number } | undefined>) => {
  if (!v) return ''
  const sides = (['north', 'south'] as const).flatMap((k) => (v[k] ? [`"${k}":{"length":${num(v[k].length, 1)},"apart":${num(v[k].apart, 1)}}`] : []))
  return `,"split":{${sides.join(',')}}`
}
const join = (j: { to: 0 | 1 | string; dir: number; side?: number }) => `{"to":${JSON.stringify(j.to)},"dir":${raw(j.dir)}${j.side === undefined ? '' : `,"side":${raw(j.side)}`}}`
const writers: Record<string, Writer> = {
  buildings: (f) =>
    `{"id":${str(f.id)},"h":${num(f.h, 1)},"style":${raw(f.style)},"tint":${raw(f.tint)}${f.family === undefined ? '' : ',"family":' + str(f.family)}${f.look === undefined ? '' : ',"look":' + raw(f.look)},"rings":${rings(f.rings, 1)}}`,
  areas: (f) =>
    `{"id":${str(f.id)},"kind":${str(f.kind)}${f.trees === undefined ? '' : ',"trees":' + raw(f.trees)}${f.species === undefined ? '' : ',"species":' + str(f.species)}${f.seed === undefined ? '' : ',"seed":' + raw(f.seed)},"rings":${rings(f.rings, 1)}}`,
  trees: (f) =>
    `{"id":${str(f.id)},"x":${num(f.x, 1)},"z":${num(f.z, 1)},"park":${f.park === true}${f.species === undefined ? '' : ',"species":' + str(f.species)}${f.look === undefined ? '' : ',"look":' + raw(f.look)}}`,
  streets: (f) =>
    `{"id":${str(f.id)},"rank":${raw(f.rank)},"width":${num(f.width, 1)},"line":${list(f.line, 1)}}`,
  'road-nodes': (f) => `{"id":${str(f.id)},"x":${num(f.x, 3)},"z":${num(f.z, 3)}${f.r === undefined ? '' : `,"r":${num(f.r, 1)}`}${f.gap === undefined ? '' : `,"gap":${num(f.gap, 1)}`}${f.roundabout ? `,"roundabout":{"r":${num(f.roundabout.r, 1)},"ring":${num(f.roundabout.ring, 1)},"foot":${num(f.roundabout.foot, 1)}}` : ''}${f.cap === undefined ? '' : `,"cap":${str(f.cap)}`}}`,
  roads: road,
  corners: (f) =>
    `{"id":${str(f.id)},"ax":${num(f.ax, 2)},"az":${num(f.az, 2)},"adir":${num(f.adir, 4)},"bx":${num(f.bx, 2)},"bz":${num(f.bz, 2)},"bdir":${num(f.bdir, 4)},"r":${num(f.r, 1)}}`,
  islands: (f) => `{"id":${str(f.id)},"r":${num(f.r, 1)},"ring":${list(f.ring, 2)}}`,
  landmarks: (f) =>
    `{"id":${str(f.id)},"kind":${str(f.kind)},"x":${num(f.x, 1)},"z":${num(f.z, 1)},"yaw":${num(f.yaw, 3)},"w":${num(f.w, 1)},"d":${num(f.d, 1)},"h":${num(f.h, 1)}}`,
  zones: (f) =>
    `{"id":${str(f.id)},"kind":${str(f.kind)},"floors":${list(f.floors ?? [], 0)},"density":${num(f.density, 2)},"lot":${list(f.lot ?? [], 1)},"gap":${num(f.gap, 1)},"styles":${list(f.styles ?? [], 0)},"seed":${raw(f.seed)},"ring":${list(f.ring, 1)}}`,
  footbridges: (f) =>
    f.kind === 'junction'
      ? `{"id":${str(f.id)},"kind":"junction","x":${num(f.x, 1)},"z":${num(f.z, 1)},"dir":${num(f.dir, 3)},"width":${num(f.width, 1)},"roof":${f.roof === true},"footpath":${num(f.footpath, 1)},"island":${num(f.island, 1)},"seed":${raw(f.seed)},"arms":[${(f.arms ?? []).map((a: any) => `{"angle":${num(a.angle, 3)},"length":${num(a.length, 1)},"stairs":${list(a.stairs ?? [], 3)}}`).join(',')}]}`
      : `{"id":${str(f.id)},"x":${num(f.x, 1)},"z":${num(f.z, 1)},"dir":${num(f.dir, 3)},"left":${num(f.left, 1)},"right":${num(f.right, 1)},"median":${num(f.median, 1)},"footLeft":${num(f.footLeft, 1)},"footRight":${num(f.footRight, 1)},"width":${num(f.width, 1)},"stairsLeft":${str(f.stairsLeft)},"stairsRight":${str(f.stairsRight)},"roof":${f.roof === true}${f.road === undefined ? '' : ',"road":' + str(f.road)}}`,
  'metro-points': (f) => `{"id":${str(f.id)},"x":${num(f.x, 2)},"z":${num(f.z, 2)}${f.h === undefined ? '' : `,"h":${num(f.h, 2)}`}}`,
  'metro-spans': metroSpan,
  'metro-pillars': metroPillar,
  'metro-tracks': (f) =>
    `{"id":${str(f.id)},"line":${list(f.line, 2)}${f.h === undefined ? '' : ',"h":[' + f.h.map((v: number | null) => (v === null ? 'null' : num(v, 1))).join(',') + ']'}${f.start ? ',"start":' + join(f.start) : ''}${f.end ? ',"end":' + join(f.end) : ''}}`,
  'metro-links': (f) =>
    `{"id":${str(f.id)},"kind":${str(f.kind)},"from":${JSON.stringify(f.from)},"to":${JSON.stringify(f.to)},"x":${num(f.x, 2)},"z":${num(f.z, 2)},"dir":${raw(f.dir)}${f.length === undefined ? '' : `,"length":${num(f.length, 2)}`}}`,
  'metro-stations': (f) =>
    `{"id":${str(f.id)},"en":${str(f.en)},"bn":${str(f.bn)},"x":${num(f.x, 2)},"z":${num(f.z, 2)},"length":${num(f.length, 1)},"kind":${str(f.kind)}${f.model === undefined ? '' : `,"model":${str(f.model)}`}${split(f.split)},"roof":${str(f.roof)},"edge":${str(f.edge)},"lifts":${raw(f.lifts)},"north":${approaches(f.north)},"south":${approaches(f.south)},"entrances":[${(f.entrances ?? [])
      .map((e: any) => `{"id":${str(e.id)},"side":${raw(e.side)},"along":${num(e.along, 2)},"out":${num(e.out, 2)},"dir":${raw(e.dir)},"type":${str(e.type)},"lifts":${raw(e.lifts)}}`)
      .join(',')}]}`,
  walls: (f) =>
    `{"id":${str(f.id)},"type":${str(f.type)},"h":${num(f.h, 1)},"t":${num(f.t, 2)},"seed":${raw(f.seed)},"overlays":${num(f.overlays, 2)}${
      Array.isArray(f.gates) && f.gates.length
        ? ',"gates":[' + f.gates.map((g: any) => `{"at":${num(g.at, 1)},"width":${num(g.width, 1)},"kind":${str(g.kind)}}`).join(',') + ']'
        : ''
    }${f.gen === true ? ',"gen":true' : ''},"line":${list(f.line, 1)}}`,
}

/** The canonical text of a layer file, ending in a newline. */
export function formatLayer(file: LayerFile<any>): string {
  const write = writers[file.layer]
  if (!write) throw new Error('Unknown layer ' + file.layer)
  const head = `{"layer":${str(file.layer)},"version":1,"nextId":${raw(file.nextId)},"features":[`
  const lines = file.features.map((f, i) => write(f) + (i < file.features.length - 1 ? ',' : ''))
  return [head, ...lines, ']}', ''].join('\n')
}

/** Parse a layer file and check that it is the layer asked for. Throws on anything else. */
export function parseLayer<N extends LayerName>(text: string, name: N): Layers[N] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (e) {
    throw new Error(`${LAYERS[name].file}: not valid JSON (${(e as Error).message})`)
  }
  const file = data as LayerFile<unknown>
  if (!file || typeof file !== 'object' || Array.isArray(file)) throw new Error(`${LAYERS[name].file}: not an object`)
  if (file.layer !== LAYERS[name].layer) throw new Error(`${LAYERS[name].file}: layer is ${JSON.stringify(file.layer)}`)
  if (file.version !== 1) throw new Error(`${LAYERS[name].file}: version ${JSON.stringify(file.version)} is not 1`)
  if (!Array.isArray(file.features)) throw new Error(`${LAYERS[name].file}: features is not a list`)
  return file as Layers[N]
}
