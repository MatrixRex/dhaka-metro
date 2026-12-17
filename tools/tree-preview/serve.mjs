// Tree editor server: serves "Tree Preview.html" and takes texture drops.
//   npm run tree-editor   then open http://localhost:5174
// A dropped image is defringed (Docs/Features/trees/texture-prompt/key.py), saved under the slot's
// fixed name, then the atlas is repacked and the preview rebuilt. Every replaced file is kept in
// Docs/Features/trees/textures-history/<slot>/<slot>-vNNN-YYYYMMDD-HHMM.png (never overwritten).
import http from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdtempSync, mkdirSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const ROOT = process.cwd()
const PORT = Number(process.env.PORT) || 5174
const BAKED = resolve(ROOT, 'Docs/Features/trees/textures-baked')
const RAW = resolve(ROOT, 'Docs/Features/trees/textures-raw')
const HISTORY = resolve(ROOT, 'Docs/Features/trees/textures-history')
const KEY_PY = resolve(ROOT, 'Docs/Features/trees/texture-prompt/key.py')
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')

// slot -> where the final file lives; key=true runs the branch defringe/centre script
const SLOTS = {
  mango: { file: join(BAKED, 'branch-mango.png'), key: true },
  krishnachura: { file: join(BAKED, 'branch-krishnachura.png'), key: true },
  'krishnachura-green': { file: join(BAKED, 'branch-krishnachura-green.png'), key: true },
  raintree: { file: join(BAKED, 'branch-raintree.png'), key: true },
  debdaru: { file: join(BAKED, 'branch-debdaru.png'), key: true },
  'bark-broadleaf': { file: join(RAW, 'bark-broadleaf.png'), key: false },
  'bark-palm': { file: join(RAW, 'bark-palm.png'), key: false },
  coconut: { file: join(RAW, 'frond-coconut.png'), key: false }, // process.mjs cleans fronds itself
}

const run = (cmd, args) => new Promise((res) => {
  const p = spawn(cmd, args, { cwd: ROOT, shell: false })
  let out = ''
  p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d })
  p.on('error', (e) => res({ ok: false, out: String(e) }))
  p.on('close', (code) => res({ ok: code === 0, out }))
})

/** Copy the file about to be replaced into its slot's history under the next version number. */
function archive(slot, file) {
  const dir = join(HISTORY, slot)
  mkdirSync(dir, { recursive: true })
  const last = Math.max(0, ...readdirSync(dir).map((f) => Number(f.match(/-v(\d+)/)?.[1] ?? 0)))
  const d = new Date(), two = (n) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`
  const name = `${slot}-v${String(last + 1).padStart(3, '0')}-${stamp}.png`
  copyFileSync(file, join(dir, name))
  return name
}

let busy = false
async function applyTexture(slot, bytes) {
  const s = SLOTS[slot]
  const tmp = join(mkdtempSync(join(tmpdir(), 'tree-drop-')), 'in.img')
  writeFileSync(tmp, bytes)
  const dest = join(tmp, '..', 'out.png')
  if (s.key) {
    const r = await run(PY, [KEY_PY, tmp, dest, '1024'])
    if (!r.ok) return { ok: false, step: 'defringe', log: r.out }
  } else {
    // convert whatever came in to PNG, nothing else
    const r = await run(PY, ['-I', '-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGBA").save(sys.argv[2])', tmp, dest])
    if (!r.ok) return { ok: false, step: 'convert', log: r.out }
  }
  const saved = existsSync(s.file) ? archive(slot, s.file) : null
  copyFileSync(dest, s.file)
  const a = await run(process.execPath, ['tools/tree-textures/process.mjs'])
  if (!a.ok) return { ok: false, step: 'pack', log: a.out }
  const b = await run(process.execPath, ['tools/tree-preview/build.mjs'])
  if (!b.ok) return { ok: false, step: 'build', log: b.out }
  return { ok: true, saved }
}

const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body) }

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x')
  try {
    if (req.method === 'GET' && u.pathname === '/') return send(res, 200, readFileSync(resolve(ROOT, 'Tree Preview.html')), 'text/html; charset=utf-8')
    if (req.method === 'GET' && u.pathname === '/api/prompt') {
      const md = readFileSync(KEY_PY.replace('key.py', 'PROMPT.md'), 'utf8')
      const m = md.match(/```text\r?\n([\s\S]*?)```/)
      const top = md.match(/```topview\r?\n([\s\S]*?)```/)
      const frond = md.match(/```frond\r?\n([\s\S]*?)```/)
      return send(res, 200, JSON.stringify({ template: m ? m[1].trim() : '', topview: top ? top[1].trim() : '', frond: frond ? frond[1].trim() : '' }))
    }
    if (req.method === 'GET' && u.pathname.startsWith('/tex/')) {
      const s = SLOTS[u.pathname.slice(5)]
      if (!s || !existsSync(s.file)) return send(res, 404, '{}')
      return send(res, 200, readFileSync(s.file), 'image/png')
    }
    if (req.method === 'POST' && u.pathname === '/api/texture') {
      const slot = u.searchParams.get('slot')
      if (!SLOTS[slot]) return send(res, 400, JSON.stringify({ ok: false, log: 'unknown slot' }))
      if (busy) return send(res, 409, JSON.stringify({ ok: false, log: 'another drop is still processing' }))
      const chunks = []; let n = 0
      for await (const c of req) { n += c.length; if (n > 60e6) return send(res, 413, '{}'); chunks.push(c) }
      busy = true
      try { return send(res, 200, JSON.stringify(await applyTexture(slot, Buffer.concat(chunks)))) } finally { busy = false }
    }
    send(res, 404, '{}')
  } catch (e) { send(res, 500, JSON.stringify({ ok: false, log: String(e) })) }
}).listen(PORT, '127.0.0.1', () => console.log(`[tree-editor] http://localhost:${PORT}  (drop textures onto the Textures panel)`))
