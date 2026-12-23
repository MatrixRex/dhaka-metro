// Turns a skeleton into GPU geometry: bark tubes, cut-out leaf cards and palm fronds.
// Two LODs are built from the same skeleton: 'near' (full) and 'mid' (fewer/larger cards, low-poly wood).
import { BufferGeometry, Euler, Float32BufferAttribute, IcosahedronGeometry, Quaternion, Vector3 } from 'three'
import type { AtlasCell, AtlasMeta, SpeciesId } from './types'
import type { Branch, BranchNode, Crown, FrondSpec, LeafAnchor, Skeleton } from './skeleton'
import { crownFromPoints, frondCurve, growBroadleaf, growPalm, palmTrunk, sampleBranch } from './skeleton'
import { PRESETS, type SpeciesPreset } from './species'
import { Rng, hashSeed } from './rng'

export interface BuiltLod {
  foliage: BufferGeometry
  bark: BufferGeometry
  trisFoliage: number
  trisBark: number
  cards: number
}

export interface TreeSkeletonBundle {
  species: SpeciesId
  seed: number
  skel: Skeleton
  /** per-anchor card decision shared between near and mid LODs: cell name, or null for skipped */
  anchorCell: (string | null)[]
  /** branch indices of the hanging limbs */
  weepers?: number[]
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

class MeshBuf {
  pos: number[] = []
  nrm: number[] = []
  uv: number[] = []
  col: number[] = []
  wind: number[] = []
  ao: number[] = []
  /** leaf age: -1 old .. 0 mature .. 1 young (foliage only) */
  age: number[] = []
  /** image height (0 = stem end) on mirrored cards, 1 elsewhere: the shader cuts the drawn stem near 0 */
  stem: number[] = []
  idx: number[] = []

  vert(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number, cr: number, cg: number, cb: number, w0: number, w1: number, w2: number, w3: number): number {
    const i = this.pos.length / 3
    this.pos.push(px, py, pz)
    this.nrm.push(nx, ny, nz)
    this.uv.push(u, v)
    this.col.push(cr, cg, cb)
    this.wind.push(w0, w1, w2, w3)
    this.ao.push(1)
    this.age.push(0)
    this.stem.push(1)
    return i
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3))
    g.setAttribute('aWind', new Float32BufferAttribute(this.wind, 4))
    g.setAttribute('aAo', new Float32BufferAttribute(this.ao, 1))
    g.setAttribute('aAge', new Float32BufferAttribute(this.age, 1))
    g.setAttribute('aStem', new Float32BufferAttribute(this.stem, 1))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

// ------------------------------------------------------------------ crown shading

interface Shade {
  nx: number
  ny: number
  nz: number
  ex: number
  ey: number
  ez: number
}

function crownShade(x: number, y: number, z: number, c: Crown): Shade {
  const ex = (x - c.cx) / c.rx, ey = (y - c.cy) / c.ry, ez = (z - c.cz) / c.rz
  let nx = ex / c.rx, ny = ey / c.ry + 0.34, nz = ez / c.rz
  const l = Math.hypot(nx, ny, nz) || 1
  return { nx: nx / l, ny: ny / l, nz: nz / l, ex, ey, ez }
}

// ------------------------------------------------------------------ skeleton + anchors

export function makeSkeletonBundle(species: SpeciesId, seed: number): TreeSkeletonBundle {
  const preset = PRESETS[species]
  const rng = new Rng(hashSeed(species, seed, 'skeleton'))
  const skel = preset.palm ? growPalm(preset.palm, rng) : growBroadleaf(preset.broadleaf!, rng)

  // Decide once per anchor what kind of card it carries (shared by near & mid).
  const anchorCell: (string | null)[] = []
  // pad trees take their cards from their own sheet, not from anchors
  for (let i = 0; i < (preset.card.pads ? 0 : skel.anchors.length); i++) {
    const a = skel.anchors[i]
    const r = new Rng(hashSeed(species, seed, 'anchor', i))
    let cellName: string | null = null
    if (preset.flower) {
      const s = crownShade(a.p.x, a.p.y, a.p.z, skel.crown)
      const top = smoothstep(-0.35, 0.85, s.ey)
      const outer = smoothstep(0.35, 1.0, Math.hypot(s.ex, s.ey, s.ez))
      const p = preset.flower.prob * ((1 - preset.flower.topBias) + preset.flower.topBias * (0.25 + 0.75 * top) * (0.55 + 0.45 * outer))
      // flowers only near the top half of the crown
      cellName = r.next() < p && s.ey > -0.25 ? preset.flower.cell : null
    }
    if (!cellName) {
      const cells = preset.card.cells
      let tot = 0
      for (const c of cells) tot += c[1]
      let pick = r.next() * tot
      cellName = cells[0][0]
      for (const c of cells) {
        pick -= c[1]
        if (pick <= 0) {
          cellName = c[0]
          break
        }
      }
    }
    anchorCell.push(cellName)
  }
  const bundle = { species, seed, skel, anchorCell }
  if (preset.card.pads && skel.kind === 'broadleaf') fitPadCrown(preset, bundle)
  if (preset.card.spray && !preset.card.spray.bough && skel.kind === 'broadleaf') growSupports(preset, bundle)
  if (preset.card.spray?.weep && preset.broadleaf?.domeShell) growWeepers(preset, bundle)
  return bundle
}

// ------------------------------------------------------------------ bark tubes

interface TubeOpts {
  sides: number
  texTile: number
  height: number
  isTrunk: boolean
  trunkFlare?: boolean
  flarePhase: number
  tint: number
  /** subset of node indices to use (mid LOD); undefined = all */
  nodeStep: number
}

function addTube(buf: MeshBuf, branch: Branch, atlasDummy: null, o: TubeOpts) {
  void atlasDummy
  // pick nodes
  const nAll = branch.nodes.length
  const src: number[] = []
  if (o.nodeStep <= 1) {
    for (let i = 0; i < nAll; i++) src.push(i)
  } else {
    src.push(0)
    for (let i = o.nodeStep; i < nAll - 1; i += o.nodeStep) src.push(i)
    if (nAll > 1) src.push(nAll - 1)
  }
  const n = src.length
  if (n < 2) return
  const P: Vector3[] = [], R: number[] = [], S: number[] = [], BW: number[] = [], T: Vector3[] = []
  for (let i = 0; i < n; i++) {
    const nd = branch.nodes[src[i]]
    P.push(nd.p)
    R.push(nd.r)
    S.push(nd.s)
    BW.push(branch.bendW[src[i]])
  }
  for (let i = 0; i < n; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)]
    T.push(b.clone().sub(a).normalize())
  }
  const sides = o.sides
  // parallel transport frame
  let u: Vector3
  const ref = Math.abs(T[0].y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  u = new Vector3().crossVectors(T[0], ref).normalize()
  let v = new Vector3().crossVectors(T[0], u).normalize()
  const q = new Quaternion()
  const rMean = R[0] * 0.75 + R[n - 1] * 0.25
  const uTile = Math.max(0.35, (2 * Math.PI * rMean) / o.texTile)
  const vOff = o.isTrunk ? 0 : (Math.abs(Math.sin(branch.parent * 12.9898 + branch.level * 4.1 + R[0] * 91.7)) * 7.0) % 1
  // effective radius factor per ring vertex (root flare on trunk base)
  const lobes = 5
  const effR = (i: number, ang: number): number => {
    let r = R[i]
    if (i === 0 && !o.isTrunk) r *= branch.startT >= 0.99 ? 1.0 : 1.25 // branch collar
    if (o.trunkFlare) {
      const y = Math.max(0, P[i].y)
      const fall = Math.exp(-y / 0.44)
      r *= 1 + 0.66 * fall * (0.6 + 0.4 * Math.cos(lobes * ang + o.flarePhase))
    }
    return r
  }
  const rings: number[][] = []
  const ringR: number[][] = []
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      // transport frame to the new tangent
      q.setFromUnitVectors(T[i - 1], T[i])
      u = u.clone().applyQuaternion(q).normalize()
      v = new Vector3().crossVectors(T[i], u).normalize()
    }
    const rr: number[] = []
    const ids: number[] = []
    const vv = vOff + S[i] / o.texTile
    for (let k = 0; k <= sides; k++) {
      const ang = (k / sides) * Math.PI * 2
      const ca = Math.cos(ang), sa = Math.sin(ang)
      const rx = u.x * ca + v.x * sa, ry = u.y * ca + v.y * sa, rz = u.z * ca + v.z * sa
      const r = effR(i, ang)
      rr.push(r)
      const px = P[i].x + rx * r, py = P[i].y + ry * r, pz = P[i].z + rz * r
      // slope along the branch for normal tilt
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1)
      const ds = Math.max(1e-4, S[i1] - S[i0])
      const dr = (effR(i1, ang) - effR(i0, ang)) / ds
      let nx = rx - T[i].x * dr, ny = ry - T[i].y * dr, nz = rz - T[i].z * dr
      const nl = Math.hypot(nx, ny, nz) || 1
      nx /= nl; ny /= nl; nz /= nl
      // gentle ambient occlusion: darker near the ground on the trunk and inside the crown for branches
      let shade = o.tint
      if (o.isTrunk) shade *= 0.66 + 0.34 * smoothstep(0.0, 1.9, py)
      else shade *= 0.88 + 0.12 * smoothstep(0.0, 1.0, py / o.height)
      const sway = Math.pow(Math.max(0, Math.min(1.2, py / o.height)), 1.5)
      ids.push(buf.vert(px, py, pz, nx, ny, nz, (k / sides) * uTile, vv, shade, shade * 0.985, shade * 0.95, sway, BW[i], 0, 0))
    }
    rings.push(ids)
    ringR.push(rr)
  }
  if (o.isTrunk) {
    // close the top of the trunk
    const end = P[n - 1], t = T[n - 1], h = R[n - 1] * 0.35
    const apex = buf.vert(end.x + t.x * h, end.y + t.y * h, end.z + t.z * h, t.x, t.y, t.z, 0, vOff + (S[n - 1] + h) / o.texTile, o.tint, o.tint * 0.985, o.tint * 0.95, 1, BW[n - 1], 0, 0)
    for (let k = 0; k < sides; k++) buf.idx.push(rings[n - 1][k], rings[n - 1][k + 1], apex)
  }
  for (let i = 0; i < n - 1; i++) {
    const a = rings[i], b = rings[i + 1]
    for (let k = 0; k < sides; k++) {
      buf.idx.push(a[k], a[k + 1], b[k], a[k + 1], b[k + 1], b[k])
    }
  }
  void ringR
}

// ------------------------------------------------------------------ branch clumps
// A clump is two crossed, arched planes carrying one baked branch texture. The texture's stem is at
// v=0, so v always points away from the trunk (outward).

export interface Clump {
  base: Vector3
  /** unit growth direction, outward from the trunk */
  axis: Vector3
  length: number
  cell: string
  roll: number
  bendW: number
  tint: number
  phase: number
  /** spray trees only: left out of the mid LOD */
  nearOnly?: boolean
  /** texture mirrored along the stem, so drooping leaves reach upward instead */
  flip?: boolean
  /** overrides the species' tip curl */
  curl?: number
  /** an arching bough card: `segs` lengthwise strips, shaded from stem to tip */
  bough?: boolean
  segs?: number
  /** a pad card (species with card.pads) */
  pad?: PadInfo
}

interface PadInfo {
  /** card orientation: +z along the card from its stem end, +y its upper face */
  q: Quaternion
  width: number
  grid: [number, number]
  /** the tier's dome: centre and radii */
  domeC: Vector3
  domeR: Vector3
  /** card brightness from the trunk-and-tier darkening */
  shade: number
  /** standing card: faces out from its dome */
  upright?: boolean
  /** card type in the species' card sheet, mirrored or not, and a warm (+) or cool (-) shift */
  kind: string
  mirror: boolean
  warm: number
}

const UP = new Vector3(0, 1, 0)

function isLowRim(preset: SpeciesPreset, p: Vector3): boolean {
  const ds = preset.broadleaf?.domeShell
  if (!preset.card.spray?.weep || !ds) return false
  return p.y < ds.y0 - 0.2 && Math.hypot(p.x, p.z) > ds.r * 0.6
}

/** Limbs that leave the lower crown, arch outward and bend down toward the ground. */
function growWeepers(preset: SpeciesPreset, bundle: TreeSkeletonBundle) {
  const { skel } = bundle
  const { count, drop } = preset.card.spray!.weep!
  const ds = preset.broadleaf!.domeShell!
  const rng = new Rng(hashSeed(bundle.species, bundle.seed, 'weepers'))
  // leave from real limbs only, not from the thin card supports
  const joints: { p: Vector3; r: number; bendW: number; branch: number; node: number }[] = []
  skel.branches.forEach((br, bi) => {
    if (br.level === 0 || br.support || !isBuilt(preset, br, 'mid')) return
    br.nodes.forEach((n, k) => { if (k > 0) joints.push({ p: n.p, r: n.r, bendW: br.bendW[k], branch: bi, node: k }) })
  })
  bundle.weepers = []
  const turn = rng.range(0, Math.PI * 2)
  for (let i = 0; i < count; i++) {
    const az = turn + (i / count) * Math.PI * 2 + rng.range(-0.2, 0.2)
    const out = new Vector3(Math.cos(az), 0, Math.sin(az))
    const from = out.clone().multiplyScalar(ds.r * 0.4).setY(ds.y0 + rng.range(0.3, 1.4))
    let j = joints[0], best = Infinity
    for (const q of joints) { const d = q.p.distanceToSquared(from); if (d < best) { best = d; j = q } }
    const reach = ds.r * rng.range(0.86, 1.04)
    const end = out.clone().multiplyScalar(reach).setY(ds.y0 - rng.range(drop[0], drop[1]))
    const over = out.clone().multiplyScalar(reach * 0.88).setY(Math.max(j.p.y, ds.y0) + rng.range(0.3, 1.0))
    const STEPS = 6
    const pts = Array.from({ length: STEPS + 1 }, (_, k) => {
      const t = k / STEPS
      return j.p.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(over, 2 * t * (1 - t)).addScaledVector(end, t * t)
    })
    let s = 0
    const nodes = pts.map((p, k) => {
      if (k) s += p.distanceTo(pts[k - 1])
      return { p, r: Math.min(j.r * 0.85, 0.07) * (1 - 0.8 * (k / STEPS)), s }
    })
    skel.branches.push({
      level: 2, parent: j.branch, attachNode: j.node, nodes, length: s, startT: 0, support: true,
      tan: pts.map((_, k) => pts[Math.min(STEPS, k + 1)].clone().sub(pts[Math.max(0, k - 1)]).normalize()),
      bendW: pts.map((_, k) => Math.min(1, j.bendW + (0.9 - j.bendW) * (k / STEPS))),
    })
    bundle.weepers.push(skel.branches.length - 1)
  }
}

/** Leaves along each weeping limb: standing on top of the arch, hanging further out. */
function addWeeperCards(out: Clump[], preset: SpeciesPreset, bundle: TreeSkeletonBundle, rng: Rng) {
  const cc = preset.card
  for (const bi of bundle.weepers ?? []) {
    const br = bundle.skel.branches[bi]
    // [node on the limb, sideways splay, vertical aim]
    const spots: [number, number, number][] = [[2, 0, 1.0], [3, 1.0, -0.2], [4, -0.8, -0.5], [5, 0.4, -0.9], [6, -0.2, -1.4]]
    spots.forEach(([k, yaw, pitch], n) => {
      const base = br.nodes[k].p
      const axis = new Vector3(base.x, 0, base.z).normalize().applyAxisAngle(UP, yaw + rng.range(-0.25, 0.25))
      axis.y = pitch + rng.range(-0.25, 0.25)
      axis.normalize()
      out.push({
        base: base.clone(), axis, length: rng.range(cc.size[0], cc.size[1]) * (pitch < -1.2 ? 0.75 : 0.9),
        cell: cc.cells[0][0],
        roll: rng.range(-0.4, 0.4),
        bendW: br.bendW[k],
        tint: 1 + cc.tintVar * rng.range(-1, 1),
        phase: rng.next() * Math.PI * 2,
        // a hanging card carries its stem at the far end, so the picture stays the right way up
        flip: pitch < 0,
        curl: 0,
        nearOnly: n % 3 === 2,
      })
    })
  }
}

/** For layered crowns: 0 at the heart of the crown dome, 1 on its surface; null for other trees. */
function shellDepth(preset: SpeciesPreset, p: Vector3): number | null {
  const ds = preset.broadleaf?.domeShell
  if (!preset.card.spray?.layered || !ds) return null
  // the underside is flatter than the top
  const h = p.y > ds.y0 ? ds.h : ds.h * 0.5
  return Math.hypot(Math.hypot(p.x, p.z) / ds.r, (p.y - ds.y0) / h)
}

/** Anchors that get a card: a shuffled subset at least `spacing` apart. */
function pickAnchors(preset: SpeciesPreset, bundle: TreeSkeletonBundle): { picked: number[]; rng: Rng } {
  const { anchors } = bundle.skel
  const rng = new Rng(hashSeed(bundle.species, bundle.seed, 'clumps', 'near'))
  const order = anchors.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const gap = preset.card.spacing ** 2
  const picked: number[] = []
  const thin = new Rng(hashSeed(bundle.species, bundle.seed, 'shell'))
  for (const i of order) {
    if (picked.some((j) => anchors[j].p.distanceToSquared(anchors[i].p) < gap)) continue
    // the lower rim belongs to the weeping limbs
    if (isLowRim(preset, anchors[i].p)) continue
    // layered crowns: more and more cards toward the outside, very few deep inside
    const u = shellDepth(preset, anchors[i].p)
    if (u !== null && thin.next() > Math.max(0.1, smoothstep(0.45, 0.92, u))) continue
    picked.push(i)
  }
  return { picked, rng }
}

/**
 * Grow branchlets out to every card that has no built wood near it, so no leaves hang in the open.
 * Anchors closest to the tree go first, and later ones may fork off the branchlets already grown.
 */
function growSupports(preset: SpeciesPreset, bundle: TreeSkeletonBundle) {
  const { skel } = bundle
  const REACH = 0.8, SHORT = 0.5, LEVEL = 3, R0 = 0.03
  const rng = new Rng(hashSeed(bundle.species, bundle.seed, 'supports'))
  const joints: { p: Vector3; r: number; bendW: number; branch: number; node: number }[] = []
  const addJoints = (bi: number) => {
    const br = skel.branches[bi]
    for (let k = 1; k < br.nodes.length; k++) joints.push({ p: br.nodes[k].p, r: br.nodes[k].r, bendW: br.bendW[k], branch: bi, node: k })
  }
  skel.branches.forEach((br, bi) => { if (br.level > 0 && isBuilt(preset, br, 'mid')) addJoints(bi) })
  const nearest = (p: Vector3) => {
    let best = joints[0], bd = Infinity
    for (const j of joints) { const d = j.p.distanceToSquared(p); if (d < bd) { bd = d; best = j } }
    return { j: best, d: Math.sqrt(bd) }
  }
  const order = pickAnchors(preset, bundle).picked
    .map((i) => ({ a: skel.anchors[i], d: nearest(skel.anchors[i].p).d }))
    .sort((x, y) => x.d - y.d)
  for (const { a } of order) {
    const { j, d } = nearest(a.p)
    if (d <= REACH) continue
    const along = a.p.clone().sub(j.p)
    const length = d - SHORT
    const end = j.p.clone().addScaledVector(along, length / d)
    // a slight upward bow and kink, so branchlets don't read as straight spokes
    const mid = j.p.clone().lerp(end, 0.5)
    mid.x += rng.range(-0.04, 0.04) * length
    mid.z += rng.range(-0.04, 0.04) * length
    mid.y += rng.range(0.02, 0.07) * length
    // never thicker than the wood it grows from, so chains keep tapering
    const r0 = Math.min(j.r * 0.85, R0)
    const nodes = [j.p.clone(), mid, end].map((p, k) => ({ p, r: r0 * (1 - 0.3 * k), s: (length * k) / 2 }))
    const tipW = Math.min(1, a.bendW + 0.05)
    skel.branches.push({
      level: LEVEL, parent: j.branch, attachNode: j.node, nodes, length, startT: 0, support: true,
      tan: [mid.clone().sub(j.p).normalize(), end.clone().sub(j.p).normalize(), end.clone().sub(mid).normalize()],
      bendW: [j.bendW, (j.bendW + tipW) / 2, tipW],
    })
    addJoints(skel.branches.length - 1)
  }
}

/** Thin the leaf anchors to an even spacing and give each survivor an outward-facing branch clump. */
function makeClumps(preset: SpeciesPreset, bundle: TreeSkeletonBundle, lod: 'near' | 'mid'): Clump[] {
  if (preset.card.pads) return padClumps(preset, bundle, lod)
  const { skel, anchorCell } = bundle
  const cc = preset.card
  const c = skel.crown
  if (lod === 'mid') {
    const all = makeClumps(preset, bundle, 'near')
    // sprays keep two of their three cards, a little longer, stems still on their branch
    if (cc.spray) return all.filter((k) => !k.nearOnly).map((k) => ({ ...k, length: k.length * 1.15, segs: 2 }))
    const kept: Vector3[] = []
    const picked = all.filter((k) => {
      const centre = k.base.clone().addScaledVector(k.axis, k.length * 0.55)
      if (kept.some((q) => q.distanceToSquared(centre) < (cc.spacing * 1.3) ** 2)) return false
      kept.push(centre)
      return true
    })
    const grow = Math.sqrt(all.length / picked.length) * 0.97
    // on supported trees the stem stays on its branch; elsewhere the card grows around its centre
    const slide = cc.spray ? 0 : 0.55
    return picked.map((k) => ({ ...k, base: k.base.clone().addScaledVector(k.axis, -k.length * slide * (grow - 1)), length: k.length * grow }))
  }
  const { picked: chosen, rng } = pickAnchors(preset, bundle)
  const supported = !!cc.spray
  // wood that is actually built; card stems start on it
  const joints: Vector3[] = []
  for (const br of skel.branches) {
    // supported trees attach only to wood that both LODs build
    if (br.level === 0 || !isBuilt(preset, br, supported ? 'mid' : 'near')) continue
    for (let k = 1; k < br.nodes.length; k++) joints.push(br.nodes[k].p)
  }
  const out: Clump[] = []
  if (cc.spray?.bough) addBoughs(out, preset, bundle, rng)
  for (const i of cc.spray?.bough ? [] : chosen) {
    const a = skel.anchors[i]
    const flower = !!preset.flower && anchorCell[i] === preset.flower.cell
    const ey = Math.max(-1, Math.min(1, (a.p.y - c.cy) / c.ry))
    const radial = new Vector3(a.p.x - c.cx, 0, a.p.z - c.cz)
    const rl = radial.length()
    if (rl > 1e-3) radial.divideScalar(rl)
    const axis = radial.clone().multiplyScalar(Math.min(1, rl / Math.max(c.rx, c.rz) + 0.25)).addScaledVector(a.dir, 0.35)
    // crown top grows up, lower skirt hangs
    axis.y += ey > 0 ? ey * ey * 1.1 : ey * cc.droop
    axis.x += rng.range(-0.35, 0.35)
    axis.y += rng.range(-0.25, 0.3)
    axis.z += rng.range(-0.35, 0.35)
    axis.normalize()
    const length = rng.range(cc.size[0], cc.size[1]) * a.size * (flower ? preset.flower!.sizeScale : 1)
    const base = a.p.clone().addScaledVector(axis, -length * 0.55)
    {
      let best: Vector3 | null = null, bd = (length * 0.8) ** 2
      for (const j of joints) {
        const d = j.distanceToSquared(a.p)
        if (d < bd) { bd = d; best = j }
      }
      if (best && (bd > 0.04 || supported)) {
        // start on the real branch and reach toward the anchor, still heading outward
        if (bd > 0.04) axis.addScaledVector(a.p.clone().sub(best).normalize(), 0.9).normalize()
        base.copy(best)
      }
    }
    if (cc.spray) {
      addSpray(out, preset, c, a, base, length, flower, rng)
      continue
    }
    out.push({
      base, axis, length,
      cell: flower ? preset.flower!.cell : cc.cells[0][0],
      roll: rng.range(-1.35, 1.35),
      bendW: Math.min(1, a.bendW + 0.05),
      tint: 1 + cc.tintVar * rng.range(-1, 1),
      phase: rng.next() * Math.PI * 2,
    })
  }
  if (cc.spray?.weep) addWeeperCards(out, preset, bundle, rng)
  if (cc.spray?.apex) addApex(out, preset, bundle, cc.spray.apex, rng)
  return out
}

/** Leaves round the leading shoot: hanging lower down, turning upright at the very tip. */
function addApex(out: Clump[], preset: SpeciesPreset, bundle: TreeSkeletonBundle, apex: { count: number; span: number }, rng: Rng) {
  const cc = preset.card
  const trunk = bundle.skel.branches[0]
  const end = trunk.nodes[trunk.nodes.length - 1].s
  for (let i = 0; i < apex.count; i++) {
    // t: 0 at the tip, 1 at the bottom of the covered stretch
    const t = i / Math.max(1, apex.count - 1)
    const s = end - apex.span * t
    let k = 1
    while (k < trunk.nodes.length - 1 && trunk.nodes[k].s < s) k++
    const a = trunk.nodes[k - 1], b = trunk.nodes[k]
    const f = Math.max(0, Math.min(1, (s - a.s) / Math.max(1e-4, b.s - a.s)))
    const az = i * 2.39996 + rng.range(-0.3, 0.3)
    // a card only covers wood ahead of its stem, so the upper ones must point up to hide the shoot
    const soft = !!cc.spray?.bough
    const pitch = (soft ? 2.6 - 2.4 * t : 2.6 - 3.4 * t) + rng.range(-0.15, 0.15)
    out.push({
      base: a.p.clone().lerp(b.p, f),
      axis: new Vector3(Math.cos(az), pitch, Math.sin(az)).normalize(),
      length: rng.range(cc.size[0], cc.size[1]) * (soft ? 0.5 + 0.45 * t : 0.72 + 0.28 * t),
      bough: soft,
      flip: soft && pitch < 0.35,
      curl: soft ? 0.12 + 0.15 * t : undefined,
      cell: cc.cells[0][0],
      roll: rng.range(-0.5, 0.5),
      bendW: a.p.y / bundle.skel.height,
      tint: 1 + cc.tintVar * rng.range(-1, 1),
      phase: rng.next() * Math.PI * 2,
      nearOnly: i % 3 === 2,
    })
  }
}

/** Boughs along every limb: they arch out over the wood and droop, and no limb tip is left bare. */
function addBoughs(out: Clump[], preset: SpeciesPreset, bundle: TreeSkeletonBundle, rng: Rng) {
  const cc = preset.card
  const floor = cc.spray!.floor ?? 0
  const height = bundle.skel.height
  for (const br of bundle.skel.branches) {
    if (br.level !== 1) continue
    const stations = br.length > 2.1 ? [0.46, 0.8] : br.length > 1.5 ? [0.5, 0.8] : [0.7]
    for (const t of stations) {
      const s = sampleBranch(br, t)
      const heading = new Vector3(s.tan.x, 0, s.tan.z).normalize()
      // the bough carries on along its limb; the lower (heavier) it is, the more its leaves drape
      const heavy = 1 - Math.max(0, Math.min(1, (s.p.y / height - 0.25) / 0.6))
      const rise = s.tan.y / Math.max(0.3, Math.hypot(s.tan.x, s.tan.z))
      for (const [fan, size, sag] of [[0, 1, 0], [1, 0.95, 1], [-1, 0.95, 1]]) {
        const axis = heading.clone().applyAxisAngle(UP, fan * 0.85 + rng.range(-0.1, 0.1))
        axis.y = Math.max(-0.85, rise - sag * (0.4 + 0.3 * heavy)) + rng.range(-0.06, 0.06)
        axis.normalize()
        const outer = fan === 0 && t === stations[stations.length - 1] ? 0.85 : 1
        let length = (cc.size[0] + (cc.size[1] - cc.size[0]) * rng.range(0.3, 0.7)) * size * outer * (br.length < 0.9 ? 0.8 : 1)
        const curl = cc.tipCurl * (0.65 + 0.55 * heavy) * rng.range(0.95, 1.05)
        const base = s.p.clone()
        base.y += 0.06
        // nothing sweeps the ground: a bough that would is made shorter, keeping its drape
        const drop = length * (curl - axis.y)
        if (drop > 0 && base.y - drop < floor) length *= Math.max(0.65, (base.y - floor) / drop)
        out.push({
          base, axis, length, curl, bough: true, segs: 3,
          // the picture's leaves hang toward its stem: turned round unless the bough reaches up
          flip: axis.y < 0.35,
          cell: cc.cells[0][0],
          roll: fan * 0.45 + rng.range(-0.12, 0.12),
          bendW: s.bendW,
          tint: 1 + cc.tintVar * rng.range(-1, 1),
          phase: rng.next() * Math.PI * 2,
          nearOnly: fan !== 0 && (fan > 0) === (t > 0.5),
        })
      }
    }
  }
}

/**
 * A fan on one branch end: a card following the branch and two splayed to the sides, aimed by the
 * species' SprayCfg (flat crowns lift at the apex and droop toward the rim); flowers ride above the green.
 */
function addSpray(out: Clump[], preset: SpeciesPreset, crown: Crown, a: LeafAnchor, base: Vector3, length: number, flower: boolean, rng: Rng) {
  const cc = preset.card
  const sp = cc.spray!
  const rim = Math.min(1, Math.hypot(a.p.x - crown.cx, a.p.z - crown.cz) / Math.max(crown.rx, crown.rz))
  const heading = new Vector3(a.p.x - crown.cx, 0, a.p.z - crown.cz).normalize()
  heading.addScaledVector(new Vector3(a.p.x - base.x, 0, a.p.z - base.z), 0.6)
  if (heading.lengthSq() < 1e-4) heading.set(1, 0, 0)
  heading.normalize()
  const height = Math.max(-1, Math.min(1, (a.p.y - crown.cy) / crown.ry))
  // inner shoots of a layered crown stand up; outer ones sag under their own weight
  const depth = shellDepth(preset, a.p)
  const inner = depth !== null && depth < 0.68
  const pitch = inner ? 1.8 : sp.pitch - sp.rimDrop * rim * rim + (sp.wrap ?? 0) * height
  const flip = rng.next() < 0.5 ? -1 : 1
  for (const [fan, size] of [[0, 1], [flip, 0.85], [-flip, 0.85]]) {
    // flowers go on the centre card and one side; the other side stays green and sits lower
    const bloom = flower && fan !== -flip
    const axis = heading.clone().applyAxisAngle(UP, fan * sp.yaw + rng.range(-0.14, 0.14))
    axis.y = pitch + (bloom ? 0.14 : fan === 0 ? 0 : -0.12) + rng.range(-0.08, 0.08) + (sp.pitchVar ? rng.range(-sp.pitchVar, sp.pitchVar) : 0)
    axis.normalize()
    let len = length * size * (bloom ? preset.flower!.sizeScale : 1)
    if (sp.floor !== undefined) {
      // a sprig that would reach below the floor is first shortened
      if (axis.y < 0) len = Math.max(len * 0.65, Math.min(len, (base.y - sp.floor) / -axis.y))
      // lift a card whose tip (after its curl) would hang below the floor
      const curl = depth === null ? cc.tipCurl : inner ? 0 : cc.tipCurl
      const need = Math.min(0.2, (sp.floor + rng.range(-0.25, 0.25) - base.y) / len + curl)
      if (axis.y < need) {
        const h = Math.hypot(axis.x, axis.z) || 1
        const c = Math.sqrt(1 - need * need) / h
        axis.set(axis.x * c, need, axis.z * c)
      }
    }
    out.push({
      base: base.clone(), axis, length: len,
      cell: bloom ? preset.flower!.cell : cc.cells[0][0],
      roll: fan * sp.roll + rng.range(-0.18, 0.18) + (sp.rollVar ? rng.range(-sp.rollVar, sp.rollVar) : 0),
      bendW: Math.min(1, a.bendW + 0.05),
      tint: 1 + cc.tintVar * rng.range(-1, 1),
      phase: rng.next() * Math.PI * 2,
      nearOnly: fan === -flip,
      flip: inner,
      curl: depth === null ? undefined : inner ? 0 : cc.tipCurl,
    })
  }
}

// ------------------------------------------------------------------ pad cards (tiered crowns)

/**
 * Pad cards along every whorl limb: `perLimb` overlapping cards from the end of the bare inner stretch out to
 * the tip, alternating sides of the limb, the tip card facing on and turned up a little; standing cards on the
 * limbs and a cap round the trunk top. Each card is one of the sheet's card types, some mirrored, each a little
 * warmer or cooler. Same cards for both LODs, the mid one on a coarser grid.
 */
function padClumps(preset: SpeciesPreset, bundle: TreeSkeletonBundle, lod: 'near' | 'mid'): Clump[] {
  const pd = preset.card.pads!
  const cc = preset.card
  const sheet = pd.sheet
  const { skel } = bundle
  const rng = new Rng(hashSeed(bundle.species, bundle.seed, 'pads'))
  const trunk = skel.branches[0]
  const limbs = skel.branches.filter((b) => b.level === 1 && b.tier !== undefined)
  if (!limbs.length) return []
  const tiers = Math.max(...limbs.map((b) => b.tier!)) + 1
  // each tier's reach: its longest limb, measured flat from the trunk
  const reach = new Array<number>(tiers).fill(0)
  for (const b of limbs) {
    const o = b.nodes[0].p, e = b.nodes[b.nodes.length - 1].p
    reach[b.tier!] = Math.max(reach[b.tier!], Math.hypot(e.x - o.x, e.z - o.z))
  }
  const grid = lod === 'near' ? pd.gridNear : pd.gridMid
  const out: Clump[] = []
  const n = pd.perLimb
  const pick = (weights: Record<string, number>) => {
    let tot = 0
    for (const k in weights) tot += weights[k]
    let r = rng.next() * tot
    for (const k in weights) if ((r -= weights[k]) <= 0) return k
    return Object.keys(weights)[0]
  }
  const fullW = sheet.cards.full.sourceW
  const card = (base: Vector3, along: number, bendW: number, q: Quaternion, scale: number, tf: number, domeC: Vector3, domeR: Vector3, kind: string, upright = false) => {
    const sc = sheet.cards[kind]
    // every card type at the same leaf size: its width follows its share of the whole picture
    const width = pd.width * scale * (sc.sourceW / fullW)
    const shade = 1 + (Math.min(1, Math.max(0.35, 0.45 + 0.4 * along + 0.25 * tf)) - 1) * pd.ao
    const warm = rng.range(-1, 1) * pd.hueVar
    out.push({
      base,
      axis: new Vector3(0, 0, 1).applyQuaternion(q),
      length: (width * sc.h) / sc.w,
      cell: kind,
      roll: 0,
      bendW,
      tint: 1 + cc.tintVar * rng.range(-1, 1),
      phase: rng.next() * Math.PI * 2,
      // standing cards have no arch: the mid LOD draws them on the coarsest grid
      pad: { q, width, grid: upright && lod === 'mid' ? [2, 2] : grid, domeC, domeR, shade, upright, kind, mirror: rng.next() < 0.5, warm },
    })
  }
  const domeOf = (origin: Vector3, tier: number) => {
    const tf = tiers === 1 ? 1 : tier / (tiers - 1)
    const domeC = origin.clone()
    domeC.y += pd.dome.lift
    const rr = reach[tier] * 1.15
    return { tf, domeC, domeR: new Vector3(rr, pd.dome.height[0] + (pd.dome.height[1] - pd.dome.height[0]) * tf, rr) }
  }
  limbs.forEach((limb, li) => {
    const origin = sampleBranch(trunk, limb.startT).p
    const { tf, domeC, domeR } = domeOf(origin, limb.tier!)
    const bare = pd.innerBare[0] + (pd.innerBare[1] - pd.innerBare[0]) * tf
    const tip = limb.nodes[limb.nodes.length - 1].p
    const yaw = Math.atan2(tip.x - origin.x, tip.z - origin.z)
    for (let c = 0; c < n; c++) {
      const isTip = c === n - 1
      // a little jitter along the limb, so the card ends do not ring the trunk from above
      const along = isTip ? 0.92 : Math.min(0.88, bare + (0.84 - bare) * (c / Math.max(1, n - 2)) + rng.range(-0.05, 0.05))
      const s = sampleBranch(limb, along)
      const base = s.p.clone()
      base.y += (rng.next() - 0.5) * pd.lift
      const scale = (isTip ? 0.78 + rng.next() * 0.09 : 0.9 + rng.next() * 0.24) * (1 + pd.sizeVar * rng.range(-1, 1))
      // sides mostly alternate, now and then not, so no two limbs repeat
      const flip = ((c + li) % 2 === 0 ? 1 : -1) * (rng.next() < 0.2 ? -1 : 1)
      const turn = isTip ? (rng.next() - 0.5) * 0.16 : flip * (pd.side[0] + rng.next() * (pd.side[1] - pd.side[0]))
      // Euler YXZ, as in the builder: a negative pitch lifts the card's far end
      const pitch = isTip ? -(0.16 + rng.next() * 0.1) : (rng.next() - 0.5) * 2 * pd.pitchVar
      const roll = (rng.next() - 0.5) * 2 * pd.pitchVar
      const q = new Quaternion().setFromEuler(new Euler(pitch, yaw + turn, roll, 'YXZ'))
      card(base, along, Math.min(1, s.bendW + 0.1), q, scale, tf, domeC, domeR, pick(isTip ? pd.kinds.tip : pd.kinds.limb))
    }
    for (const along of pd.crest?.along ?? []) {
      // standing on the limb, picture upright, the top leaning out
      const s = sampleBranch(limb, along)
      const q = new Quaternion().setFromEuler(new Euler(-(Math.PI / 2 - pd.crest!.lean) + (rng.next() - 0.5) * 0.2, yaw + (rng.next() - 0.5) * 1.6, 0, 'YXZ'))
      card(s.p.clone(), along, Math.min(1, s.bendW + 0.1), q, pd.crest!.scale * (0.9 + 0.2 * rng.next()), tf, domeC, domeR, pick(pd.kinds.crest), true)
    }
  })
  if (pd.cap) {
    // round the trunk top, inside the highest tier's dome
    const top = trunk.nodes[trunk.nodes.length - 1]
    const { tf, domeC, domeR } = domeOf(top.p, tiers - 1)
    const turn = rng.next() * Math.PI * 2
    for (let i = 0; i < pd.cap.count; i++) {
      const q = new Quaternion().setFromEuler(new Euler(-pd.cap.pitch + (rng.next() - 0.5) * 0.2, turn + (i / pd.cap.count) * Math.PI * 2 + rng.range(-0.3, 0.3), (rng.next() - 0.5) * 0.18, 'YXZ'))
      const base = top.p.clone()
      base.y += (rng.next() - 0.3) * pd.lift
      card(base, 1, 0.3, q, pd.cap.scale * (0.9 + 0.2 * rng.next()), tf, domeC, domeR, pick(pd.kinds.cap))
    }
  }
  return out
}

/** The crown and height of a pad tree come from its cards, which reach well past the limbs. */
function fitPadCrown(preset: SpeciesPreset, bundle: TreeSkeletonBundle) {
  const pts: { p: Vector3 }[] = []
  for (const k of padClumps(preset, bundle, 'near')) {
    const side = new Vector3(1, 0, 0).applyQuaternion(k.pad!.q).multiplyScalar(k.pad!.width / 2)
    for (const t of [0, 1]) for (const sgn of [-1, 1]) pts.push({ p: k.base.clone().addScaledVector(k.axis, k.length * t).addScaledVector(side, sgn) })
  }
  if (!pts.length) return
  const skel = bundle.skel
  skel.crown = crownFromPoints(pts, 1.0)
  skel.height = Math.max(skel.height, (skel.crown.cy + skel.crown.ry) * 1.02)
}

/**
 * One arched pad card on a grid: the sides sag, the far end curls up, a slight hump along its length. Normals
 * lean toward the tier's dome; colour carries the card's shade. UVs come from the species' own card sheet.
 */
function addPadCard(buf: MeshBuf, preset: SpeciesPreset, k: Clump, height: number) {
  const pd = preset.card.pads!
  const P = k.pad!
  const sc = pd.sheet.cards[P.kind]
  const W = P.width
  const L = k.length
  // where the stem leaves the picture, as a share of its width: the card's pivot on the branch
  const stem = P.mirror ? 1 - sc.stem / sc.w : sc.stem / sc.w
  const [sx, sz] = P.grid
  // standing cards stay flat across
  const arch = P.upright ? 0 : Math.sin((pd.arch * Math.PI) / 180)
  const face = new Vector3(0, 1, 0).applyQuaternion(P.q)
  if (P.upright && face.dot(new Vector3(k.base.x - P.domeC.x, 0, k.base.z - P.domeC.z)) < 0) face.negate()
  const tint = preset.card.tint
  const lit = k.tint * P.shade
  const cr = tint[0] * lit * (1 + P.warm), cg = tint[1] * lit, cb = tint[2] * lit * (1 - P.warm)
  const p = new Vector3(), d = new Vector3(), nrm = new Vector3()
  const first = buf.pos.length / 3
  for (let iz = 0; iz <= sz; iz++) {
    const tz = iz / sz
    for (let ix = 0; ix <= sx; ix++) {
      const tx = ix / sx
      const nx = (tx - 0.5) * 2
      const y = -Math.pow(Math.abs(nx), 1.65) * arch * W * 0.48 * (0.35 + 0.65 * tz)
        + Math.pow(tz, 2.2) * pd.curl * L * 0.45
        + Math.sin(tz * Math.PI) * 0.08 * L
      p.set((tx - stem) * W, y, tz * L).applyQuaternion(P.q).add(k.base)
      d.set((p.x - P.domeC.x) / P.domeR.x ** 2, (p.y - P.domeC.y) / P.domeR.y ** 2, (p.z - P.domeC.z) / P.domeR.z ** 2).normalize()
      nrm.copy(face).multiplyScalar(1 - pd.dome.blend).addScaledVector(d, pd.dome.blend).normalize()
      const u = (sc.x + (P.mirror ? 1 - tx : tx) * sc.w) / pd.sheet.width
      const v = 1 - (sc.y + (1 - tz) * sc.h) / pd.sheet.height
      const sway = Math.pow(Math.max(0, Math.min(1.2, p.y / height)), 1.5)
      const i = buf.vert(p.x, p.y, p.z, nrm.x, nrm.y, nrm.z, u, v, cr, cg, cb, sway, k.bendW, 0.6 * tz, k.phase)
      buf.ao[i] = P.shade
      // a standing card's drawn stem would stand on the limb as a bare stick: the shader cuts it (picture height)
      if (P.upright) buf.stem[i] = tz
    }
  }
  for (let iz = 0; iz < sz; iz++) {
    for (let ix = 0; ix < sx; ix++) {
      const a = first + iz * (sx + 1) + ix, b = a + 1, c = a + sx + 1, e = c + 1
      buf.idx.push(a, c, b, b, c, e)
    }
  }
}

/** One trimmed, V-folded, sagging card: 8 triangles. */
function addClump(buf: MeshBuf, preset: SpeciesPreset, atlas: AtlasMeta, k: Clump, crown: Crown, height: number) {
  if (k.pad) return addPadCard(buf, preset, k, height)
  const cell = atlas.cells[k.cell]
  if (!cell?.strip) return
  const cc = preset.card
  const tint = preset.flower && k.cell === preset.flower.cell ? preset.flower.tint : cc.tint
  const side = new Vector3().crossVectors(k.axis, UP)
  if (side.lengthSq() < 0.01) side.set(1, 0, 0)
  side.normalize()
  side.applyAxisAngle(k.axis, k.roll)
  const face = new Vector3().crossVectors(side, k.axis).normalize()
  if (face.y < 0) face.negate()
  const L = k.length, W = L * cc.aspect
  // young leaves sit high and toward the outside, old ones low and buried, with plenty of chance on top
  const mx = k.base.x + k.axis.x * L * 0.6 - crown.cx, mz = k.base.z + k.axis.z * L * 0.6 - crown.cz
  const up = Math.max(-1, Math.min(1, (k.base.y + k.axis.y * L * 0.6 - crown.cy) / crown.ry))
  const out = Math.min(1, Math.hypot(mx, mz) / Math.max(crown.rx, crown.rz))
  const luck = (k.phase * 7.31) % 1
  const age = Math.max(-1, Math.min(1, (luck - 0.5) * 1.5 + 0.3 * up + 0.5 * (out - 0.6)))
  const c = cell.content
  const p = new Vector3()
  const ids: number[][] = []
  const curl = k.curl ?? cc.tipCurl
  // more strips for a smooth arch, interpolated between the measured ones
  let strip = cell.strip
  const n = k.segs
  if (n && n + 1 !== strip.length) {
    const src = strip
    strip = Array.from({ length: n + 1 }, (_, i) => {
      const f = (i / n) * (src.length - 1), j = Math.min(src.length - 2, Math.floor(f)), w = f - j
      const lerp = (x: number, y: number) => x + (y - x) * w
      return { t: lerp(src[j].t, src[j + 1].t), l: lerp(src[j].l, src[j + 1].l), r: lerp(src[j].r, src[j + 1].r) }
    })
  }
  for (const r of strip) {
    const row: number[] = []
    // where this strip of the image sits along the card
    const at = k.flip ? 1 - r.t : r.t
    for (const x of [r.l, 0.5, r.r]) {
      const centre = x === 0.5
      p.copy(k.base)
        .addScaledVector(k.axis, L * at)
        .addScaledVector(side, (x - 0.5) * W)
        .addScaledVector(face, centre ? cc.bend * W : 0)
      p.y -= curl * L * at * at
      const sh = crownShade(p.x, p.y, p.z, crown)
      // boughs: part of the card's own facing in the normal, and darker toward the stem end
      let { nx, ny, nz } = sh
      let lit = 1
      if (k.bough) {
        nx = nx * 0.65 + face.x * 0.35; ny = ny * 0.65 + face.y * 0.35; nz = nz * 0.65 + face.z * 0.35
        lit = 0.62 + 0.45 * at
      }
      const u = (cell.x + (c.x + x * c.w) * cell.w) / atlas.width
      const v = 1 - (cell.y + (c.y + (1 - r.t) * c.h) * cell.h) / atlas.height
      const sway = Math.pow(Math.max(0, Math.min(1.2, p.y / height)), 1.5)
      row.push(buf.vert(p.x, p.y, p.z, nx, ny, nz, u, v, tint[0] * k.tint * lit, tint[1] * k.tint * lit, tint[2] * k.tint * lit,
        sway, k.bendW, at * (centre ? 0.5 : 1), k.phase))
      buf.age[row[row.length - 1]] = age
      if (k.flip) buf.stem[row[row.length - 1]] = r.t
    }
    ids.push(row)
  }
  for (let r = 0; r < ids.length - 1; r++) {
    for (let q = 0; q < 2; q++) {
      const a0 = ids[r][q], a1 = ids[r][q + 1], b0 = ids[r + 1][q], b1 = ids[r + 1][q + 1]
      buf.idx.push(a0, a1, b1, a0, b1, b0)
    }
  }
}

function isBuilt(preset: SpeciesPreset, br: Branch, lod: 'near' | 'mid'): boolean {
  return !!br.support || br.nodes[0].r >= minRadius(preset, br.level, lod)
}

/** Twigs thinner than this are left out of the mesh: the branch texture already carries them. */
function minRadius(preset: SpeciesPreset, level: number, lod: 'near' | 'mid'): number {
  const r = preset.midMinRadius[Math.min(preset.midMinRadius.length - 1, level)]
  return lod === 'near' ? r : r * 1.15
}

// ------------------------------------------------------------------ baked vertex AO

/** Foliage density voxels; each vertex marches rays toward the sky to see how buried it is. */
function makeOcclusion(points: Vector3[], strength: number): (x: number, y: number, z: number) => number {
  const CELL_M = 0.8
  const grid = new Map<number, number>()
  const key = (x: number, y: number, z: number) => (x + 64) + (y + 64) * 128 + (z + 64) * 16384
  for (const p of points) {
    const gx = p.x / CELL_M - 0.5, gy = p.y / CELL_M - 0.5, gz = p.z / CELL_M - 0.5
    const x0 = Math.floor(gx), y0 = Math.floor(gy), z0 = Math.floor(gz)
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const w = (dx ? gx - x0 : 1 - (gx - x0)) * (dy ? gy - y0 : 1 - (gy - y0)) * (dz ? gz - z0 : 1 - (gz - z0))
      const k = key(x0 + dx, y0 + dy, z0 + dz)
      grid.set(k, (grid.get(k) ?? 0) + w)
    }
  }
  // ray directions: up (weighted most) and a ring at 30 degrees
  const dirs: [number, number, number, number][] = [[0, 1, 0, 2.5]]
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    dirs.push([Math.cos(a) * 0.7, 0.714, Math.sin(a) * 0.7, 1.2])
    dirs.push([Math.cos(a + 0.5), 0.05, Math.sin(a + 0.5), 0.55])
  }
  const total = dirs.reduce((t, d) => t + d[3], 0)
  return (x, y, z) => {
    let vis = 0
    for (const d of dirs) {
      let occ = 0
      for (let i = 1; i <= 9; i++) {
        const r = i * CELL_M * 0.9
        occ += grid.get(key(Math.floor((x + d[0] * r) / CELL_M), Math.floor((y + d[1] * r) / CELL_M), Math.floor((z + d[2] * r) / CELL_M))) ?? 0
      }
      vis += d[3] * Math.exp(-strength * occ)
    }
    return vis / total
  }
}

/** Stretch raw visibility so the tree's most buried foliage is dark and its outer foliage is open. */
function normalizeOcclusion(raw: (x: number, y: number, z: number) => number, samples: Vector3[]) {
  const values = samples.map((p) => raw(p.x, p.y, p.z)).sort((a, b) => a - b)
  const lo = values[Math.floor(values.length * 0.04)], hi = values[Math.floor(values.length * 0.9)]
  return (x: number, y: number, z: number) => 0.3 + 0.7 * smoothstep(0, 1, (raw(x, y, z) - lo) / Math.max(1e-3, hi - lo))
}

function applyOcclusion(buf: MeshBuf, ao: (x: number, y: number, z: number) => number, floor: number) {
  for (let i = 0; i < buf.pos.length / 3; i++) {
    const v = Math.max(floor, ao(buf.pos[i * 3], buf.pos[i * 3 + 1], buf.pos[i * 3 + 2]))
    buf.col[i * 3] *= v
    buf.col[i * 3 + 1] *= v
    buf.col[i * 3 + 2] *= v
    buf.ao[i] = v
  }
}

// ------------------------------------------------------------------ palm fronds

function frondWidthScale(cell: AtlasCell, atlas: AtlasMeta, L: number): number {
  // metres per cell-v unit: content.w spans the frond length L
  return (L * (cell.h * atlas.height) / (cell.w * atlas.width)) / cell.content.w
}

function addFrond(buf: MeshBuf, frond: FrondSpec, atlas: AtlasMeta, cellName: string, crown: Crown, height: number, segs: number, fold: number, tint: [number, number, number], tintVar: number, rng: Rng, width = 1) {
  const cell = atlas.cells[cellName]
  if (!cell || !cell.profile) return
  const prof = cell.profile
  const cols = prof.length - 1
  const sample = (t: number): [number, number] => {
    const f = Math.max(0, Math.min(1, t)) * cols
    const i = Math.min(cols - 1, Math.floor(f)), k = f - i
    return [prof[i][0] + (prof[i + 1][0] - prof[i][0]) * k, prof[i][1] + (prof[i + 1][1] - prof[i][1]) * k]
  }
  const L = frond.length
  const wScale = frondWidthScale(cell, atlas, L) * width * (frond.dead ? 0.6 : 1)
  if (frond.dead) fold = Math.max(fold, 0.85) // withered leaflets fold together
  const sideH = new Vector3(-Math.sin(frond.az), 0, Math.cos(frond.az))
  const rachisV = 0.5
  const AW = atlas.width, AH = atlas.height
  const b = 1 + tintVar * (rng.next() * 2 - 1)
  const tr = tint[0] * b, tg = tint[1] * b, tb = tint[2] * b
  const phase = rng.next() * Math.PI * 2
  const rows: number[][] = []
  const curve = frondCurve(frond, segs)
  for (let i = 0; i <= segs; i++) {
    const t = i / segs
    const { x: cx, y: cy, z: cz } = curve[i].p
    const th = curve[i].th
    const T = new Vector3(Math.cos(frond.az) * Math.cos(th), Math.sin(th), Math.sin(frond.az) * Math.cos(th))
    const side = sideH
    const N = new Vector3().crossVectors(side, T).normalize()
    // roll the frond slightly around its axis
    const cr = Math.cos(frond.roll), sr = Math.sin(frond.roll)
    const sideR = side.clone().multiplyScalar(cr).addScaledVector(N, sr)
    const NR = N.clone().multiplyScalar(cr).addScaledVector(side, -sr)
    const [vBot, vTop] = sample(t)
    // bare stalk first, as on a real frond: it keeps the crown's root and the nuts in view
    const open = 0.04 + 0.96 * smoothstep(0.07, 0.27, t)
    const wTop = Math.max(0.03, (vTop - rachisV)) * wScale * open
    const wBot = Math.max(0.03, (rachisV - vBot)) * wScale * open
    const uCell = cell.content.x + t * cell.content.w
    const u = (cell.x + uCell * cell.w) / AW
    // three vertices: left (image top), center (rachis), right (image bottom)
    const pts: [number, number, number, number, number][] = [
      [-(wTop), -fold * wTop, u, 1 - (cell.y + (1 - vTop) * cell.h) / AH, 1.0], // left edge
      [0, 0, u, 1 - (cell.y + (1 - rachisV) * cell.h) / AH, 0.25], // rachis
      [wBot, -fold * wBot, u, 1 - (cell.y + (1 - vBot) * cell.h) / AH, 1.0], // right edge
    ]
    const ids: number[] = []
    for (const [ox, oz, uu, vv, fl] of pts) {
      const wx = cx + sideR.x * ox + NR.x * oz, wy = cy + sideR.y * ox + NR.y * oz, wz = cz + sideR.z * ox + NR.z * oz
      const sh = crownShade(wx, wy, wz, crown)
      const sway = Math.pow(Math.max(0, Math.min(1.2, wy / height)), 1.5)
      // starts at the trunk top's own bending, so the root stays on the trunk in the wind
      const bendW = 0.1 + 0.72 * t
      ids.push(buf.vert(wx, wy, wz, sh.nx, sh.ny, sh.nz, uu, vv, tr, tg, tb, sway, bendW, 1.2 * Math.pow(t, 1.35) * fl, phase))
      // ageing creeps in from the tip; 2 = fully dried
      buf.age[ids[ids.length - 1]] = frond.dead ? 2 : Math.max(0, frond.age * 1.7 - 0.45 - 1.1 * (1 - t))
      buf.stem[ids[ids.length - 1]] = 2 // marks a frond for the shader
    }
    rows.push(ids)
  }
  for (let i = 0; i < segs; i++) {
    const a = rows[i], c = rows[i + 1]
    // left-center quad
    buf.idx.push(a[1], a[0], c[1], a[0], c[0], c[1])
    // center-right quad
    buf.idx.push(a[2], a[1], c[2], a[1], c[1], c[2])
  }
}

/**
 * The fibrous head that covers the top of the trunk, the stalk of every live frond and the coconuts.
 * All of it moves with the trunk top, so nothing slides apart in the wind.
 */
function addPalmHead(buf: MeshBuf, skel: Skeleton, top: Vector3, near: boolean) {
  const sway = Math.pow(Math.max(0, Math.min(1.2, top.y / skel.height)), 1.5)
  const ball = (c: Vector3, rx: number, ry: number, detail: number, col: [number, number, number], uv: number, spread: number) => {
    const g = new IcosahedronGeometry(1, detail)
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), t = g.getAttribute('uv')
    const start = buf.pos.length / 3
    for (let i = 0; i < p.count; i++) {
      buf.vert(c.x + p.getX(i) * rx, c.y + p.getY(i) * ry, c.z + p.getZ(i) * rx, n.getX(i), n.getY(i), n.getZ(i),
        uv + t.getX(i) * spread, uv + t.getY(i) * spread, col[0], col[1], col[2], sway, 0.1, 0, 0)
      buf.idx.push(start + i)
    }
    g.dispose()
  }
  ball(new Vector3(top.x, top.y + 0.05, top.z), 0.27, 0.55, near ? 1 : 0, [1.15, 0.95, 0.62], 0, 0.6)
  // far enough out, every other nut reads as the same bunch
  for (const nut of (skel.nuts ?? []).filter((_, i) => near || i % 2 === 0)) ball(nut, 0.17, 0.21, near ? 1 : 0, [1.5, 2.2, 0.55], 0.06, 0)
  // stalks: tapered three-sided, following the first part of each frond
  for (const f of near ? skel.fronds : []) {
    const reach = 0.2
    const curve = frondCurve({ ...f, length: f.length * reach, bend: f.bend * Math.pow(reach, 1.35) }, 2)
    const side = new Vector3(-Math.sin(f.az), 0, Math.cos(f.az))
    const col: [number, number, number] = f.dead ? [1.25, 0.95, 0.6] : [1.5, 2.0, 0.65]
    const rings = curve.map((c, i) => {
      const t = (i / 2) * reach
      const T = new Vector3(Math.cos(f.az) * Math.cos(c.th), Math.sin(c.th), Math.sin(f.az) * Math.cos(c.th))
      const N = new Vector3().crossVectors(side, T).normalize()
      const r = 0.1 - 0.036 * i
      return [0, 1, 2].map((k) => {
        const a = (k / 3) * Math.PI * 2
        const d = side.clone().multiplyScalar(Math.sin(a)).addScaledVector(N, Math.cos(a))
        const sw = Math.pow(Math.max(0, Math.min(1.2, c.p.y / skel.height)), 1.5)
        return buf.vert(c.p.x + d.x * r * 1.5, c.p.y + d.y * r, c.p.z + d.z * r * 1.5, d.x, d.y, d.z,
          0.06, 0.06, col[0], col[1], col[2], sw, 0.1 + 0.72 * t, 0, 0)
      })
    })
    for (let i = 0; i < 2; i++) {
      for (let k = 0; k < 3; k++) {
        const a = rings[i][k], b = rings[i][(k + 1) % 3], c = rings[i + 1][k], d = rings[i + 1][(k + 1) % 3]
        buf.idx.push(a, b, c, b, d, c)
      }
    }
  }
}

// ------------------------------------------------------------------ main LOD builder

export function buildLod(preset: SpeciesPreset, bundle: TreeSkeletonBundle, atlas: AtlasMeta, lod: 'near' | 'mid'): BuiltLod {
  const fol = new MeshBuf()
  const bark = new MeshBuf()
  const { skel } = bundle
  const near = lod === 'near'
  const tweak = (arr: number[], level: number) => arr[Math.min(arr.length - 1, level)]

  let count = 0
  const bump = (n: number) => { count += n }
  if (skel.kind === 'broadleaf') {
    const pc = preset.broadleaf!
    // ---- bark
    const rngB = new Rng(hashSeed(bundle.species, bundle.seed, 'bark', lod))
    for (const branch of skel.branches) {
      if (!isBuilt(preset, branch, lod)) continue
      const sides = tweak(near ? preset.barkSidesNear : preset.barkSidesMid, branch.level)
      if (sides < 3) continue
      const isTrunk = branch.level === 0
      addTube(bark, branch, null, {
        sides,
        texTile: preset.barkTile,
        height: skel.height,
        isTrunk,
        trunkFlare: isTrunk,
        flarePhase: rngB.next() * Math.PI * 2,
        tint: isTrunk ? 0.95 : 0.86 + 0.12 * rngB.next(),
        nodeStep: near && isTrunk ? 1 : near ? 1 : 2,
      })
    }
    // ---- foliage
    const clumps = makeClumps(preset, bundle, lod)
    for (const k of clumps) addClump(fol, preset, atlas, k, skel.crown, skel.height)
    bump(clumps.length)
  } else {
    // ---- palm trunk
    const pc = preset.palm!
    const steps = near ? pc.trunkStepsNear : pc.trunkStepsMid
    const nodesRaw = palmTrunk(pc, steps)
    const nodes: BranchNode[] = nodesRaw.map((nd) => ({ p: nd.p, r: nd.r, s: nd.s }))
    const tan: Vector3[] = nodes.map((_, i) => {
      const a = nodes[Math.max(0, i - 1)].p, b = nodes[Math.min(nodes.length - 1, i + 1)].p
      return b.clone().sub(a).normalize()
    })
    const bendW = nodes.map((_, i) => 0.1 * (i / (nodes.length - 1)))
    const trunk: Branch = { level: 0, parent: 0, attachNode: -1, nodes, tan, bendW, length: nodes[nodes.length - 1].s, startT: 0 }
    addTube(bark, trunk, null, {
      sides: near ? pc.trunkSidesNear : pc.trunkSidesMid,
      texTile: preset.barkTile,
      height: skel.height,
      isTrunk: true,
      trunkFlare: false,
      flarePhase: 0,
      tint: 1.0,
      nodeStep: 1,
    })
    // ---- crown head, frond stalks and coconuts
    addPalmHead(bark, skel, nodes[nodes.length - 1].p, near)
    // ---- fronds
    const rngF = new Rng(hashSeed(bundle.species, bundle.seed, 'fronds', lod))
    const total = skel.fronds.length
    const frondCount = near ? total : Math.min(total, pc.frondsMid)
    const step = total / frondCount
    const fold = near ? preset.frond!.foldNear : preset.frond!.foldMid
    for (let k = 0; k < frondCount; k++) {
      const f = skel.fronds[Math.floor((k + 0.5) * step * 0.999) % total]
      addFrond(fol, f, atlas, preset.frond!.cell, skel.crown, skel.height, near ? pc.frondStepsNear : pc.frondStepsMid, fold, preset.frond!.tint, preset.frond!.tintVar, rngF, preset.frond!.width ?? 1)
      bump(1)
    }
  }

  // occlusion always comes from the near-LOD foliage so both LODs shade alike
  const mass: Vector3[] = skel.kind === 'broadleaf'
    ? makeClumps(preset, bundle, 'near').map((k) => k.base.clone().addScaledVector(k.axis, k.length * 0.6))
    : skel.fronds.map((f) => f.base.clone())
  // several points per clump, so the density reflects the cards' real extent
  const filled = skel.kind === 'broadleaf'
    ? makeClumps(preset, bundle, 'near').flatMap((k) => [0.3, 0.6, 0.9].map((t) => k.base.clone().addScaledVector(k.axis, k.length * t)))
    : mass
  const ao = normalizeOcclusion(makeOcclusion(filled, preset.aoStrength), filled)
  // pad cards carry their own darkening (trunk side and lower tiers)
  if (!preset.card.pads) applyOcclusion(fol, ao, 0.3)
  applyOcclusion(bark, ao, 0.45)

  return {
    foliage: fol.geometry(),
    bark: bark.geometry(),
    trisFoliage: fol.idx.length / 3,
    trisBark: bark.idx.length / 3,
    cards: count,
  }
}

/** count triangles of a built geometry */
export function triCount(lod: { trisFoliage: number; trisBark: number }): number {
  return lod.trisFoliage + lod.trisBark
}
