import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import type { Plugin, ViteDevServer } from 'vite'
import { formatLayer, parseLayer } from '../../src/worldmap/format.ts'
import { tileRectENU } from '../../src/worldmap/geo.ts'
import { LAYERS, LAYER_NAMES } from '../../src/worldmap/types.ts'
import type { LayerFile, LayerName, Layers } from '../../src/worldmap/types.ts'
import { validateAll } from '../../src/worldmap/validate.ts'
import { line6 } from '../../src/route.ts'

const VIRTUAL_TREE_ID = 'virtual:tree-assets'
const RESOLVED_VIRTUAL_TREE_ID = '\0virtual:tree-assets'

const MAX_CONFIG_BYTES = 256 * 1024
const MAX_TEXTURE_BYTES = 60e6

/** Baked map data in src/: the Studio's World 3D viewer re-reads them without a page reload. */
const BAKED_MODULES = ['src/landmarks.data.ts', 'src/footbridges.data.ts', 'src/metro/pillars.data.ts', 'src/walls.data.ts']

/** The baked metro line: no reload either, but code that was built from it is another code (codeId). */
const LINE_MODULE = 'src/route/line6.data.ts'

/** What is kept between page loads (keep-db.ts), by part: the modules that make it, and the files they read besides. */
const KEPT: Record<string, { from: string[]; files: string[] }> = {
  roads: { from: ['tools/studio/worldmap/road-solve.worker.ts'], files: [] },
  live: { from: ['tools/studio/world3d/live-roads.worker.ts'], files: [] },
  world: {
    from: ['src/kits.ts', 'src/models.worker.ts', 'src/buildings.worker.ts', 'src/roads/material.ts', 'src/viaductgen/game.ts', 'src/wallgen/chunk.worker.ts'],
    files: ['public/trees', 'public/buildings', 'public/materials/road'],
  },
}

/** One text for the code of a part: its modules with all they import, the packages, and the files read. Baked map data is not code. */
function codeId(root: string, { from, files }: (typeof KEPT)[string]): string {
  const hash = createHash('sha1')
  const seen = new Set<string>()
  const walk = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    if (BAKED_MODULES.includes(relative(root, file).replaceAll('\\', '/'))) return
    const text = readFileSync(file, 'utf8')
    hash.update(relative(root, file)).update(text)
    if (file.endsWith('.json')) return
    for (const [, path] of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"?]+)/g)) {
      const base = resolve(dirname(file), path)
      const found = ['', '.ts', '.mjs', '.js', '/index.ts'].map((end) => base + end).find((f) => existsSync(f) && statSync(f).isFile())
      if (found) walk(found)
    }
  }
  for (const file of from) walk(resolve(root, file))
  hash.update(readFileSync(resolve(root, 'package-lock.json')))
  const stamp = (path: string) => {
    const s = statSync(path)
    if (s.isDirectory()) for (const name of readdirSync(path).sort()) stamp(join(path, name))
    else hash.update(`${path}:${s.size}:${s.mtimeMs}`)
  }
  for (const path of files) if (existsSync(resolve(root, path))) stamp(resolve(root, path))
  return hash.digest('hex').slice(0, 16)
}

const CONFIG_FILES: Record<string, string> = {
  glass: 'src/glass/params.json',
  water: 'src/water/params.json',
  terrain: 'src/terrain/params.json',
  architecture: 'src/architecture/params.json',
  bevel: 'src/bevel/params.json',
  env: 'src/env/params.json',
  reflections: 'src/reflections/params.json',
  lodClasses: 'src/lod/classes.json',
  lodQuality: 'src/lod/quality.json',
  traffic: 'src/traffic/params.json',
  wallgen: 'src/wallgen/params.json',
  shopgen: 'src/shopgen/params.json',
  // Free-form, edited by the Traffic adapter rather than by a config schema.
  trafficMap: 'src/traffic/map.json',
}

const TREE_FILE_NAMES = {
  foliage: 'foliage-atlas.webp',
  barkBroad: 'bark-broadleaf.webp',
  barkBroadNormal: 'bark-broadleaf-normal.webp',
  barkPalm: 'bark-palm.webp',
  barkPalmNormal: 'bark-palm-normal.webp',
  barkKathbadam: 'bark-kathbadam.webp',
  barkKathbadamNormal: 'bark-kathbadam-normal.webp',
  foliageKathbadam: 'foliage-kathbadam.webp',
} as const

interface SlotDef {
  file: string
  key: boolean
  /** packing step instead of process.mjs: a Python script (path from the repo root) */
  pack?: string
}

function getTreeSlots(root: string): Record<string, SlotDef> {
  const baked = resolve(root, 'Docs/Features/trees/textures-baked')
  const raw = resolve(root, 'Docs/Features/trees/textures-raw')
  return {
    mango: { file: join(baked, 'branch-mango.png'), key: true },
    krishnachura: { file: join(baked, 'branch-krishnachura.png'), key: true },
    'krishnachura-green': { file: join(baked, 'branch-krishnachura-green.png'), key: true },
    raintree: { file: join(baked, 'branch-raintree.png'), key: true },
    debdaru: { file: join(baked, 'branch-debdaru.png'), key: true },
    mehegani: { file: join(baked, 'branch-mehegani.png'), key: true },
    bush: { file: join(baked, 'branch-bush.png'), key: true },
    // kathbadam's own leaf texture, cut from one picture of a branch pad (background already removed)
    kathbadam: { file: resolve(root, 'Docs/Features/trees/refs/kathbadam-pad-card.png'), key: false, pack: 'tools/tree-textures/kathbadam-sources.py' },
    'bark-broadleaf': { file: join(raw, 'bark-broadleaf.png'), key: false },
    'bark-palm': { file: join(raw, 'bark-palm.png'), key: false },
    'bark-kathbadam': { file: join(raw, 'bark-kathbadam.png'), key: false },
    coconut: { file: join(raw, 'frond-coconut.png'), key: false }, // process.mjs cleans fronds itself
  }
}

function send(
  res: ServerResponse,
  code: number,
  body: string | Buffer,
  type = 'application/json',
): void {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(body)
}

function sendJson(res: ServerResponse, code: number, payload: unknown): void {
  send(res, code, JSON.stringify(payload), 'application/json')
}

// --- World Map tiles: Esri World Imagery, fetched on demand, cached on disk, dev server only. ---

const TILE_MIN_ZOOM = 15
const TILE_MAX_ZOOM = 19
const TILE_MARGIN = 600
const TILE_UPSTREAM = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile'
const TILE_AGENT = 'dhaka-metro-studio/1.0'

let trackBox: { x0: number; z0: number; x1: number; z1: number } | null = null
function trackBounds() {
  if (trackBox) return trackBox
  const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  for (let s = line6.start; s <= line6.length; s += 50) {
    const f = line6.frame(s)
    box.x0 = Math.min(box.x0, f.x)
    box.x1 = Math.max(box.x1, f.x)
    box.z0 = Math.min(box.z0, f.z)
    box.z1 = Math.max(box.z1, f.z)
  }
  return (trackBox = box)
}

const tileMissing = new Set<string>()
const tileInflight = new Map<string, Promise<Buffer | null>>()
const tileWaiting: (() => void)[] = []
let tileActive = 0

async function tileSlot<T>(run: () => Promise<T>): Promise<T> {
  if (tileActive >= 4) await new Promise<void>((done) => tileWaiting.push(done))
  tileActive++
  try {
    return await run()
  } finally {
    tileActive--
    tileWaiting.shift()?.()
  }
}

/** The tile as JPEG bytes, from the cache or Esri; null when Esri has none. */
function loadTile(root: string, z: number, x: number, y: number): Promise<Buffer | null> {
  const key = `${z}/${x}/${y}`
  const file = resolve(root, '.cache/tiles/esri', String(z), String(x), `${y}.jpg`)
  if (existsSync(file)) return Promise.resolve(readFileSync(file))
  if (tileMissing.has(key)) return Promise.resolve(null)
  let pending = tileInflight.get(key)
  if (!pending) {
    pending = tileSlot(async () => {
      const response = await fetch(`${TILE_UPSTREAM}/${z}/${y}/${x}`, {
        headers: { 'user-agent': TILE_AGENT },
        signal: AbortSignal.timeout(20000),
      })
      if (response.status === 404) {
        tileMissing.add(key)
        return null
      }
      if (!response.ok) throw new Error(`Esri answered ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      mkdirSync(dirname(file), { recursive: true })
      const part = `${file}.${process.pid}.tmp`
      writeFileSync(part, bytes)
      renameSync(part, file)
      return bytes
    }).finally(() => tileInflight.delete(key))
    tileInflight.set(key, pending)
  }
  return pending
}

/** Answers GET /__editor/tiles/esri/:z/:x/:y; false when the path is not a tile request. */
async function serveTile(root: string, pathname: string, res: ServerResponse): Promise<boolean> {
  const match = /^\/__editor\/tiles\/esri\/(\d+)\/(\d+)\/(\d+)$/.exec(pathname)
  if (!match) return false
  const z = Math.max(TILE_MIN_ZOOM, Math.min(TILE_MAX_ZOOM, Number(match[1])))
  const x = Number(match[2]),
    y = Number(match[3])
  const n = 2 ** z
  if (x >= n || y >= n) {
    sendJson(res, 400, { ok: false, error: 'tile out of range' })
    return true
  }
  const t = tileRectENU(z, x, y)
  const box = trackBounds()
  if (t.x1 < box.x0 - TILE_MARGIN || t.x0 > box.x1 + TILE_MARGIN || t.z1 < box.z0 - TILE_MARGIN || t.z0 > box.z1 + TILE_MARGIN) {
    sendJson(res, 403, { ok: false, error: 'outside the line' })
    return true
  }
  try {
    const bytes = await loadTile(root, z, x, y)
    if (!bytes) {
      sendJson(res, 404, { ok: false, error: 'no imagery' })
      return true
    }
    res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' })
    res.end(bytes)
  } catch (err) {
    sendJson(res, 502, { ok: false, error: err instanceof Error ? err.message : String(err) })
  }
  return true
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) return null
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

function writeAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tmpPath = join(dir, `.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`)
  try {
    writeFileSync(tmpPath, content, 'utf8')
    renameSync(tmpPath, filePath)
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      // ignore cleanup errors
    }
    throw err
  }
}

function runProcess(
  cwd: string,
  cmd: string,
  args: string[],
  timeoutMs?: number,
): Promise<{ ok: boolean; out: string }> {
  return new Promise((done) => {
    const proc = spawn(cmd, args, { cwd, shell: false })
    let out = ''
    const timer = timeoutMs
      ? setTimeout(() => {
          out += `\n[timed out after ${timeoutMs / 1000} s]`
          proc.kill()
        }, timeoutMs)
      : undefined
    proc.stdout.on('data', (d: Buffer) => {
      out += d.toString()
    })
    proc.stderr.on('data', (d: Buffer) => {
      out += d.toString()
    })
    proc.on('error', (e) => {
      clearTimeout(timer)
      done({ ok: false, out: String(e) })
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      done({ ok: code === 0, out })
    })
  })
}

// --- World Map data: mapdata/*.json, written whole, layer by layer, all or nothing. ---

const MAX_MAP_BYTES = 32e6
const BAKE_TIMEOUT_MS = 300_000
const MAX_ISSUES = 50

type MapReply = { code: number; payload: unknown }

/** First 16 hex digits of the sha1 of a layer file: what the editor sends back as `base`. */
const mapRev = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const mapFile = (root: string, name: LayerName) => resolve(root, 'mapdata', LAYERS[name].file)
const isLayerName = (name: string): name is LayerName => Object.hasOwn(LAYERS, name)
const lineOf = (line: string) => (line.endsWith(',') ? line.slice(0, -1) : line)

/** The request body; whatever is past the limit is read and dropped so the answer still gets through. */
async function readBodyLimited(req: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total <= maxBytes) chunks.push(buf)
  }
  return total > maxBytes ? null : Buffer.concat(chunks)
}

function readMapDisk(root: string) {
  const text = {} as Record<LayerName, string>
  const state = {} as Layers
  for (const name of LAYER_NAMES) {
    text[name] = readFileSync(mapFile(root, name), 'utf8')
    ;(state as Record<string, unknown>)[name] = parseLayer(text[name], name)
  }
  return { text, state }
}

function mapRevs(root: string) {
  const layers: Record<string, string> = {}
  for (const name of LAYER_NAMES) layers[name] = mapRev(readFileSync(mapFile(root, name), 'utf8'))
  return layers
}

/** Checks a save against the files on disk and writes it. Nothing is written unless every layer passes. */
function saveMapLayers(root: string, body: unknown): MapReply {
  const sent = (body as { layers?: Record<string, { base?: unknown; file?: unknown }> } | null)?.layers
  if (!sent || typeof sent !== 'object' || Array.isArray(sent) || !Object.keys(sent).length)
    return { code: 400, payload: { ok: false, error: 'expected {layers:{name:{base,file}}}' } }
  const names = Object.keys(sent)
  for (const name of names) {
    const entry = sent[name]
    const file = entry?.file as { layer?: unknown; version?: unknown; features?: unknown } | undefined
    if (!isLayerName(name)) return { code: 400, payload: { ok: false, error: `unknown layer ${name}` } }
    if (typeof entry?.base !== 'string') return { code: 400, payload: { ok: false, error: `${name}: base is missing` } }
    if (!file || file.layer !== LAYERS[name].layer || file.version !== 1 || !Array.isArray(file.features))
      return { code: 400, payload: { ok: false, error: `${name}: not a layer file` } }
  }
  const { text: disk, state } = readMapDisk(root)
  const conflicts = (names as LayerName[]).filter((name) => sent[name].base !== mapRev(disk[name]))
  if (conflicts.length)
    return {
      code: 409,
      payload: { ok: false, error: `${conflicts.join(', ')} changed on disk since it was loaded. Reload the map data.`, conflicts },
    }

  const merged: Layers = { ...state }
  const out = {} as Record<LayerName, string>
  const changed = new Set<string>()
  for (const name of names as LayerName[]) {
    try {
      out[name] = formatLayer(sent[name].file as LayerFile<unknown>)
      ;(merged as Record<string, unknown>)[name] = parseLayer(out[name], name)
    } catch (err) {
      return { code: 422, payload: { ok: false, error: `${name}: ${err instanceof Error ? err.message : String(err)}`, issues: [] } }
    }
    // Only features whose line differs from the file on disk get the expensive checks.
    const before = new Set(disk[name].split('\n').map(lineOf))
    for (const line of out[name].split('\n')) {
      const id = /^\{"id":("(?:[^"\\]|\\.)*")/.exec(line)
      if (id && !before.has(lineOf(line))) changed.add(JSON.parse(id[1]))
    }
    // What points at a feature that is gone has to be looked at too.
    if (name === 'roadNodes') {
      const now = new Set(merged.roadNodes.features.map((n) => n.id))
      for (const line of disk[name].split('\n')) {
        const id = /^\{"id":"([^"\\]+)"/.exec(line)?.[1]
        if (id && !now.has(id)) changed.add(id)
      }
    }
  }
  const errors = validateAll(merged, changed).filter((i) => i.level === 'error')
  if (errors.length) {
    const issues = errors.slice(0, MAX_ISSUES).map((i) => ({ ...i, x: Number.isNaN(i.x) ? null : i.x, z: Number.isNaN(i.z) ? null : i.z }))
    const first = errors[0]
    return {
      code: 422,
      payload: {
        ok: false,
        error: `${errors.length} ${errors.length === 1 ? 'error' : 'errors'} in the map data, nothing saved. ${first.layer} ${first.id}: ${first.msg}`,
        issues,
        total: errors.length,
      },
    }
  }
  const revs: Record<string, string> = {}
  for (const name of names as LayerName[]) {
    writeAtomic(mapFile(root, name), out[name])
    revs[name] = mapRev(out[name])
  }
  return { code: 200, payload: { ok: true, revs } }
}

/** Runs scripts/map/bake.mjs and returns its report (the last line of its output). */
async function bakeMapData(root: string): Promise<MapReply> {
  // The line first: the bake reads the track it writes.
  const line = await runProcess(root, process.execPath, ['scripts/map/bake-line.mjs'], BAKE_TIMEOUT_MS)
  if (!line.ok) return { code: 200, payload: { ok: false, stage: 'line', error: line.out.slice(-2000), issues: [] } }
  const run = await runProcess(root, process.execPath, ['scripts/map/bake.mjs', '--json'], BAKE_TIMEOUT_MS)
  const last = run.out.trim().split(/\r?\n/).pop() ?? ''
  try {
    return { code: 200, payload: JSON.parse(last) }
  } catch {
    return { code: 500, payload: { ok: false, error: 'The bake gave no report.', log: run.out.slice(-2000) } }
  }
}

function archiveTexture(historyDir: string, slot: string, file: string): string {
  const dir = join(historyDir, slot)
  mkdirSync(dir, { recursive: true })
  const last = Math.max(
    0,
    ...readdirSync(dir).map((f) => Number(f.match(/-v(\d+)/)?.[1] ?? 0)),
  )
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`
  const name = `${slot}-v${String(last + 1).padStart(3, '0')}-${stamp}.png`
  copyFileSync(file, join(dir, name))
  return name
}

function loadTreeAssetsModule(root: string): string {
  const assetsDir = resolve(root, 'public/trees')
  const atlasPath = resolve(assetsDir, 'atlas.json')
  let atlas: unknown = { cells: {}, width: 0, height: 0 }
  if (existsSync(atlasPath)) {
    atlas = JSON.parse(readFileSync(atlasPath, 'utf8'))
  } else {
    console.warn(`[editor-plugin] Missing ${atlasPath}. Run: node tools/tree-textures/process.mjs`)
  }
  const files: Record<string, string> = {}
  for (const [key, file] of Object.entries(TREE_FILE_NAMES)) {
    const filePath = resolve(assetsDir, file)
    const mtime = existsSync(filePath) ? Math.floor(statSync(filePath).mtimeMs) : 0
    files[key] = `/trees/${file}?t=${mtime}`
  }
  return `export const atlas = ${JSON.stringify(atlas)};\nexport const files = ${JSON.stringify(files)};\n`
}

export function editorPlugin(): Plugin {
  let root = process.cwd()
  let busy = false
  let mapBusy = false

  return {
    name: 'dhaka-metro-editor',
    apply: 'serve',

    config() {
      return {
        server: {
          watch: {
            ignored: [
              '**/Docs/**',
              '**/mapdata/**',
              '**/__pycache__/**',
              '**/*.py',
              '**/*.log',
              '**/*.test.ts',
              '**/tools/*-preview*/**',
              '**/tools/road-textures/**',
              '**/tools/architecture-textures/**',
              '**/tools/train/**',
              '**/tools/tree-textures/**',
              '**/tools/viaduct-textures/**',
              '**/* Preview.html',
              '**/Dhaka Metro.html',
            ],
          },
        },
      }
    },

    configResolved(config) {
      root = config.root
    },

    resolveId(id) {
      if (id === VIRTUAL_TREE_ID) return RESOLVED_VIRTUAL_TREE_ID
      return null
    },

    load(id) {
      if (id !== RESOLVED_VIRTUAL_TREE_ID) return null
      return loadTreeAssetsModule(root)
    },

    // Give every Studio adapter its own HMR accept boundary so editing one generator
    // (or any module it imports) never bubbles up to tools/studio/main.ts and reloads
    // the entire Studio while you are working on another adapter.
    transform(code, id) {
      const cleanId = id.split('?', 1)[0].replaceAll('\\', '/')
      const match = cleanId.match(/\/tools\/studio\/adapters\/([a-z0-9-]+)\.ts$/)
      if (!match || match[1] === 'types') return null
      if (code.includes('studio:adapter-updated')) return null
      const adapterId = match[1]
      return {
        code: `${code}\nif (import.meta.hot) {\n  import.meta.hot.accept((mod) => {\n    window.dispatchEvent(new CustomEvent('studio:adapter-updated', { detail: { id: ${JSON.stringify(adapterId)}, mod } }));\n  });\n}\n`,
        map: null,
      }
    },

    // Prevent un-imported files (e.g. public/** rebuilds, background scripts, glb/webp outputs)
    // from triggering a blanket full-page reload on Studio.
    handleHotUpdate({ file, modules, server }) {
      const rel = relative(root, file).replaceAll('\\', '/')
      if (rel.startsWith('public/')) {
        server.ws.send('editor:asset-changed', { rel, ts: Date.now() })
        return []
      }
      // A bake rewrites these; the game modules that import them are updated by World 3D itself.
      if (BAKED_MODULES.includes(rel) || rel === LINE_MODULE) {
        server.ws.send('editor:asset-changed', { rel, ts: Date.now() })
        return []
      }
      if (modules.length === 0 && !rel.endsWith('.html')) {
        return []
      }
      return undefined
    },

    configureServer(server: ViteDevServer) {
      const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
      const keyPy = resolve(root, 'Docs/Features/trees/texture-prompt/key.py')
      const promptMd = resolve(root, 'Docs/Features/trees/texture-prompt/PROMPT.md')
      const historyDir = resolve(root, 'Docs/Features/trees/textures-history')
      const slots = getTreeSlots(root)

      server.ws.on('editor:patch', (msg) => {
        server.ws.send('editor:patch', msg)
      })

      async function applyTexture(slot: string, bytes: Buffer) {
        const slotDef = slots[slot]
        const tmpDir = mkdtempSync(join(tmpdir(), 'tree-drop-'))
        const tmpIn = join(tmpDir, 'in.img')
        const dest = join(tmpDir, 'out.png')
        try {
          writeFileSync(tmpIn, bytes)
          if (slotDef.key) {
            const r = await runProcess(root, py, [keyPy, tmpIn, dest, '1024'])
            if (!r.ok) return { ok: false, step: 'defringe', log: r.out }
          } else {
            const r = await runProcess(root, py, [
              '-I',
              '-c',
              'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGBA").save(sys.argv[2])',
              tmpIn,
              dest,
            ])
            if (!r.ok) return { ok: false, step: 'convert', log: r.out }
          }
          const saved = existsSync(slotDef.file)
            ? archiveTexture(historyDir, slot, slotDef.file)
            : null
          mkdirSync(dirname(slotDef.file), { recursive: true })
          copyFileSync(dest, slotDef.file)
          const pack = slotDef.pack
            ? await runProcess(root, py, [slotDef.pack])
            : await runProcess(root, process.execPath, ['tools/tree-textures/process.mjs'])
          if (!pack.ok) return { ok: false, step: 'pack', log: pack.out }
          return { ok: true, saved }
        } finally {
          try {
            rmSync(tmpDir, { recursive: true, force: true })
          } catch {
            // ignore cleanup errors
          }
        }
      }

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '/'
        if (!rawUrl.startsWith('/__editor/')) {
          next()
          return
        }

        const url = new URL(rawUrl, 'http://localhost')
        const pathname = url.pathname

        try {
          if (req.method === 'GET' && (await serveTile(root, pathname, res))) return

          if (req.method === 'GET' && pathname === '/__editor/code-id') {
            const part = KEPT[url.searchParams.get('of') ?? '']
            if (!part) sendJson(res, 404, { ok: false, error: 'unknown part' })
            else sendJson(res, 200, { ok: true, id: codeId(root, part) })
            return
          }

          if (pathname === '/__editor/mapdata' || pathname.startsWith('/__editor/mapdata/')) {
            const sub = pathname.slice('/__editor/mapdata'.length)
            if (req.method === 'GET' && sub === '') {
              sendJson(res, 200, { ok: true, layers: mapRevs(root) })
              return
            }
            if (req.method === 'GET') {
              const name = sub.slice(1)
              if (!isLayerName(name)) {
                sendJson(res, 404, { ok: false, error: 'unknown layer' })
                return
              }
              const text = readFileSync(mapFile(root, name), 'utf8')
              res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-map-rev': mapRev(text) })
              res.end(text)
              return
            }
            if (req.method === 'POST' && (sub === '' || sub === '/bake')) {
              if (mapBusy) {
                sendJson(res, 409, { ok: false, error: 'busy: a map save or bake is still running' })
                return
              }
              mapBusy = true
              try {
                let reply: MapReply
                if (sub === '/bake') {
                  reply = await bakeMapData(root)
                  for (const rel of [...BAKED_MODULES, LINE_MODULE])
                    for (const mod of server.moduleGraph.getModulesByFile(resolve(root, rel)) ?? [])
                      server.moduleGraph.invalidateModule(mod)
                } else {
                  const raw = await readBodyLimited(req, MAX_MAP_BYTES)
                  if (raw === null) {
                    sendJson(res, 413, { ok: false, error: 'payload too large' })
                    return
                  }
                  let parsed: unknown
                  try {
                    parsed = JSON.parse(raw.toString('utf8'))
                  } catch {
                    sendJson(res, 400, { ok: false, error: 'invalid JSON' })
                    return
                  }
                  reply = saveMapLayers(root, parsed)
                }
                sendJson(res, reply.code, reply.payload)
              } finally {
                mapBusy = false
              }
              return
            }
            sendJson(res, 405, { ok: false, error: 'method not allowed' })
            return
          }

          if (req.method === 'GET' && pathname === '/__editor/configs') {
            const configs: Record<string, unknown> = {}
            for (const [name, relPath] of Object.entries(CONFIG_FILES)) {
              const fullPath = resolve(root, relPath)
              configs[name] = JSON.parse(readFileSync(fullPath, 'utf8'))
            }
            sendJson(res, 200, { ok: true, configs })
            return
          }

          if (pathname.startsWith('/__editor/configs/')) {
            const name = pathname.slice('/__editor/configs/'.length)
            if (!Object.hasOwn(CONFIG_FILES, name)) {
              sendJson(res, 404, { ok: false, error: 'unknown config' })
              return
            }
            const relPath = CONFIG_FILES[name]
            const fullPath = resolve(root, relPath)

            if (req.method === 'GET') {
              if (!existsSync(fullPath)) {
                sendJson(res, 404, { ok: false, error: 'config file missing' })
                return
              }
              send(res, 200, readFileSync(fullPath, 'utf8'), 'application/json')
              return
            }

            if (req.method === 'POST') {
              const raw = await readBody(req, MAX_CONFIG_BYTES)
              if (raw === null) {
                sendJson(res, 413, { ok: false, error: 'payload too large' })
                return
              }
              let parsed: unknown
              try {
                parsed = JSON.parse(raw.toString('utf8'))
              } catch {
                sendJson(res, 400, { ok: false, error: 'invalid JSON' })
                return
              }
              if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
                sendJson(res, 400, { ok: false, error: 'config must be a JSON object' })
                return
              }
              writeAtomic(fullPath, `${JSON.stringify(parsed, null, 2)}\n`)
              sendJson(res, 200, { ok: true, file: relPath })
              server.ws.send('editor:patch', {
                type: 'saved',
                config: name,
                data: parsed,
                originId: 'server',
                ts: Date.now(),
              })
              return
            }

            sendJson(res, 405, { ok: false, error: 'method not allowed' })
            return
          }

          if (req.method === 'GET' && pathname === '/__editor/tree-prompt') {
            const md = readFileSync(promptMd, 'utf8')
            const m = md.match(/```text\r?\n([\s\S]*?)```/)
            const top = md.match(/```topview\r?\n([\s\S]*?)```/)
            const frond = md.match(/```frond\r?\n([\s\S]*?)```/)
            sendJson(res, 200, {
              template: m ? m[1].trim() : '',
              topview: top ? top[1].trim() : '',
              frond: frond ? frond[1].trim() : '',
            })
            return
          }

          if (pathname.startsWith('/__editor/tree-tex/')) {
            const slot = pathname.slice('/__editor/tree-tex/'.length)
            if (req.method === 'GET') {
              if (!Object.hasOwn(slots, slot) || !existsSync(slots[slot].file)) {
                sendJson(res, 404, {})
                return
              }
              send(res, 200, readFileSync(slots[slot].file), 'image/png')
              return
            }

            if (req.method === 'POST') {
              if (!Object.hasOwn(slots, slot)) {
                sendJson(res, 400, { ok: false, log: 'unknown slot' })
                return
              }
              if (busy) {
                sendJson(res, 409, { ok: false, log: 'another drop is still processing' })
                return
              }
              busy = true
              try {
                const raw = await readBody(req, MAX_TEXTURE_BYTES)
                if (raw === null) {
                  sendJson(res, 413, {})
                  return
                }
                const result = await applyTexture(slot, raw)
                if (result.ok) {
                  const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_TREE_ID)
                  if (mod) server.moduleGraph.invalidateModule(mod)
                  server.ws.send('editor:tree-textures-updated', {
                    slot,
                    saved: result.saved,
                    ts: Date.now(),
                  })
                }
                sendJson(res, 200, result)
              } finally {
                busy = false
              }
              return
            }

            sendJson(res, 405, { ok: false, error: 'method not allowed' })
            return
          }

          sendJson(res, 404, {})
        } catch (err) {
          sendJson(res, 500, { ok: false, log: String(err) })
        }
      })
    },
  }
}
