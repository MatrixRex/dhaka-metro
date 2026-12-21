import { spawn } from 'node:child_process'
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

const VIRTUAL_TREE_ID = 'virtual:tree-assets'
const RESOLVED_VIRTUAL_TREE_ID = '\0virtual:tree-assets'

const MAX_CONFIG_BYTES = 256 * 1024
const MAX_TEXTURE_BYTES = 60e6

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
  // Free-form, edited by the Traffic adapter rather than by a config schema.
  trafficMap: 'src/traffic/map.json',
}

const TREE_FILE_NAMES = {
  foliage: 'foliage-atlas.webp',
  barkBroad: 'bark-broadleaf.webp',
  barkBroadNormal: 'bark-broadleaf-normal.webp',
  barkPalm: 'bark-palm.webp',
  barkPalmNormal: 'bark-palm-normal.webp',
} as const

interface SlotDef {
  file: string
  key: boolean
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
    'bark-broadleaf': { file: join(raw, 'bark-broadleaf.png'), key: false },
    'bark-palm': { file: join(raw, 'bark-palm.png'), key: false },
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
): Promise<{ ok: boolean; out: string }> {
  return new Promise((done) => {
    const proc = spawn(cmd, args, { cwd, shell: false })
    let out = ''
    proc.stdout.on('data', (d: Buffer) => {
      out += d.toString()
    })
    proc.stderr.on('data', (d: Buffer) => {
      out += d.toString()
    })
    proc.on('error', (e) => done({ ok: false, out: String(e) }))
    proc.on('close', (code) => done({ ok: code === 0, out }))
  })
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

  return {
    name: 'dhaka-metro-editor',
    apply: 'serve',

    config() {
      return {
        server: {
          watch: {
            ignored: [
              '**/Docs/**',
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
          const pack = await runProcess(root, process.execPath, ['tools/tree-textures/process.mjs'])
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
