// Offline diagnostic: prints skeleton stats + ASCII projections of branch structure & leaf anchors.
// Build: npx esbuild tools/tree-preview/analyze.ts --bundle --platform=node --format=esm --outfile=tools/tree-preview/.analyze.mjs
// Run:   node tools/tree-preview/.analyze.mjs [species] [seed ...]
import { readFileSync } from 'node:fs'
import { makeSkeletonBundle, buildLod } from '../../src/treegen/build'
import { PRESETS } from '../../src/treegen/species'
import { SPECIES_IDS, type AtlasMeta, type SpeciesId } from '../../src/treegen/types'

const atlas = JSON.parse(readFileSync('public/trees/atlas.json', 'utf8')) as AtlasMeta
const argSp = process.argv[2] as SpeciesId | undefined
const seeds = process.argv.slice(3).map(Number)
const speciesList: SpeciesId[] = argSp ? [argSp] : SPECIES_IDS
const seedList = seeds.length ? seeds : [7, 101, 202, 303, 404]

function plot(title: string, pts: { x: number; y: number; ch: string }[], W = 78, H = 30) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y) }
  const grid: string[][] = Array.from({ length: H }, () => Array(W).fill(' '))
  const cw = 2.0, chh = 1.0
  for (const p of pts) {
    const cx = Math.round(((p.x - minX) / Math.max(1e-6, maxX - minX)) * (W * cw - 1))
    const cy = Math.round(((p.y - minY) / Math.max(1e-6, maxY - minY)) * (H * chh - 1))
    const gx = Math.floor(cx / cw), gy = Math.floor(cy / chh)
    if (gy >= 0 && gy < H && gx >= 0 && gx < W) {
      const cur = grid[H - 1 - gy][gx]
      if (cur === ' ' || p.ch === '#' || (p.ch === 'o' && cur === '.')) grid[H - 1 - gy][gx] = p.ch
    }
  }
  console.log(title)
  for (const row of grid) console.log(row.join('').replace(/\s+$/, ''))
}

for (const sp of speciesList) {
  for (const seed of seedList) {
    const preset = PRESETS[sp]
    const t0 = performance.now()
    const bundle = makeSkeletonBundle(sp, seed)
    const near = buildLod(preset, bundle, atlas, 'near')
    const mid = buildLod(preset, bundle, atlas, 'mid')
    const sk = bundle.skel
    const lv: Record<number, number> = {}
    for (const b of sk.branches) lv[b.level] = (lv[b.level] ?? 0) + 1
    console.log(`\n=== ${sp} seed ${seed} (${(performance.now() - t0).toFixed(0)}ms) ===`)
    console.log(`height ${sk.height.toFixed(1)} crown c=(${sk.crown.cx.toFixed(1)},${sk.crown.cy.toFixed(1)},${sk.crown.cz.toFixed(1)}) r=(${sk.crown.rx.toFixed(1)},${sk.crown.ry.toFixed(1)},${sk.crown.rz.toFixed(1)}) anchors ${sk.anchors.length} branches ${JSON.stringify(lv)} fronds ${sk.fronds.length}`)
    console.log(`near ${near.trisFoliage + near.trisBark} tris (fol ${near.trisFoliage}, bark ${near.trisBark}, cards ${near.cards}) mid ${mid.trisFoliage + mid.trisBark} (fol ${mid.trisFoliage}, bark ${mid.trisBark}, cards ${mid.cards})`)
    if (sk.kind === 'broadleaf') {
      const bpts: { x: number; y: number; ch: string }[] = []
      for (const b of sk.branches) {
        if (b.level > 2) continue
        for (const nd of b.nodes) bpts.push({ x: nd.p.x, y: nd.p.y, ch: b.level === 0 ? 'T' : b.level === 1 ? '#' : '+' })
      }
      const apts = sk.anchors.map((a) => ({ x: a.p.x, y: a.p.y, ch: 'o' }))
      plot(`front (x,y) seed ${seed}  [T trunk, # limb, + branch3, o leaf]`, [...bpts.map((p) => ({ ...p, ch: p.ch === 'o' ? '.' : p.ch })), ...apts])
      // height / width extents
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxZ = -Infinity, minZ = Infinity
      for (const a of sk.anchors) { minX = Math.min(minX, a.p.x); maxX = Math.max(maxX, a.p.x); minY = Math.min(minY, a.p.y); maxY = Math.max(maxY, a.p.y); minZ = Math.min(minZ, a.p.z); maxZ = Math.max(maxZ, a.p.z) }
      console.log(`anchor bbox x[${minX.toFixed(1)},${maxX.toFixed(1)}] y[${minY.toFixed(1)},${maxY.toFixed(1)}] z[${minZ.toFixed(1)},${maxZ.toFixed(1)}]  widthX ${(maxX - minX).toFixed(1)} depthZ ${(maxZ - minZ).toFixed(1)}`)
      // top view (x,z): branch skeleton only
      const topPts: { x: number; y: number; ch: string }[] = []
      for (const b of sk.branches) {
        if (b.level > 2) continue
        for (const nd of b.nodes) topPts.push({ x: nd.p.x, y: nd.p.z, ch: b.level === 0 ? 'T' : b.level === 1 ? '#' : '+' })
      }
      plot(`top (x,z) seed ${seed}`, topPts, 44, 20)
      const bad = sk.anchors.filter((a) => !Number.isFinite(a.p.x + a.p.y + a.p.z))
      if (bad.length) {
        console.log(`NON-FINITE anchors: ${bad.length}`, JSON.stringify(bad[0].p))
        const badB = sk.branches.filter((b) => b.nodes.some((n) => !Number.isFinite(n.p.x + n.p.y + n.p.z + n.r + n.s)))
        console.log('branches with non-finite nodes:', badB.map((b) => ({ lv: b.level, n: b.nodes.length, len: b.length, first: b.nodes[0].p.toArray() })).slice(0, 3))
      }
    } else {
      const pts: { x: number; y: number; ch: string }[] = []
      for (const f of sk.fronds) for (let k = 0; k <= 8; k++) {
        const t = k / 8
        const horiz = Math.cos(f.el) * f.length * t * (1 - 0.06 * t)
        const y = Math.sin(f.el) * f.length * t - f.droop * t * t * f.length
        pts.push({ x: f.base.x + Math.cos(f.az) * horiz, y: f.base.y + y, ch: 'o' })
      }
      for (let i = 0; i <= 32; i++) { const t = i / 32; pts.push({ x: preset.palm!.leanX * Math.pow(t, 1.7), y: preset.palm!.trunkH * t, ch: '#' }) }
      plot(`palm (x,y) seed ${seed}`, pts, 60, 24)
    }
  }
}
