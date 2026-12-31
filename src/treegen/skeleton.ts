// Branch skeletons (polylines with radii) and leaf anchors for the four species.
// Pure math, no rendering dependencies.
import { Vector3 } from 'three'
import { Rng } from './rng'

export interface BranchNode {
  p: Vector3
  r: number
  /** distance along the branch from its start, metres */
  s: number
}

export interface Branch {
  level: number
  parent: number
  /** node index in the parent branch where this branch attaches (-1 for trunk) */
  attachNode: number
  nodes: BranchNode[]
  /** unit tangents, one per node */
  tan: Vector3[]
  /** wind bend weight per node (0 at trunk base .. 1 at twig tips) */
  bendW: number[]
  length: number
  /** trunk-relative radial direction at attachment, used for card placement */
  startT: number
  /** grown to hold up a leaf card: built however thin it is */
  support?: boolean
  /** whorled spawns only: which whorl (tier) of its parent the branch belongs to, 0 = lowest */
  tier?: number
}

export interface LeafAnchor {
  p: Vector3
  dir: Vector3
  level: number
  /** wind bend weight inherited from the branch */
  bendW: number
  /** relative size multiplier from position in crown / branch order */
  size: number
}

export interface FrondSpec {
  base: Vector3
  az: number
  el: number
  length: number
  /** how far the frond's own weight turns it downward from base to tip, radians */
  bend: number
  /** 0 = young upright, 1 = old drooping; drives colour tint */
  age: number
  roll: number
  /** dried out and hanging against the trunk */
  dead?: boolean
}

/** Points and slope angles along a frond: an arc that keeps its length and bends more towards the tip. */
export function frondCurve(f: FrondSpec, segs: number): { p: Vector3; th: number }[] {
  const dx = Math.cos(f.az), dz = Math.sin(f.az)
  const angle = (t: number) => Math.max(-1.54, f.el - f.bend * Math.pow(t, 1.35))
  const out = [{ p: f.base.clone(), th: angle(0) }]
  const sub = 4
  const p = f.base.clone()
  for (let i = 0; i < segs; i++) {
    for (let k = 0; k < sub; k++) {
      const th = angle((i + (k + 0.5) / sub) / segs), ds = f.length / (segs * sub)
      p.x += dx * Math.cos(th) * ds
      p.z += dz * Math.cos(th) * ds
      p.y += Math.sin(th) * ds
    }
    out.push({ p: p.clone(), th: angle((i + 1) / segs) })
  }
  return out
}

export interface Crown {
  cx: number
  cy: number
  cz: number
  rx: number
  ry: number
  rz: number
}

export interface Skeleton {
  kind: 'broadleaf' | 'palm'
  branches: Branch[]
  anchors: LeafAnchor[]
  fronds: FrondSpec[]
  /** coconut centres */
  nuts?: Vector3[]
  crown: Crown
  height: number
  /** vertical drop of lowest foliage below the anchor height; used for card sizing sanity */
  drop: number
}

// ---------------------------------------------------------------- config types

export interface ShapeCfg {
  steps: number
  /** constant upward steering (dir.y += up * ds) */
  up?: number
  /** random curvature, radians per metre */
  bend: number
  /** vertical spring toward slabY, strength per metre */
  slabY?: number
  slabK?: number
  /** horizontal outward push away from the trunk axis, per metre */
  out?: number
  /** random push to grow horizontally outwards (uses distance from axis, adds sideways wander) */
  sideways?: number
  minDirY?: number
  maxDirY?: number
  /** extra upward steering in the last part of the branch */
  tipLift?: number
  taper?: number
  /** a sagging branch levels off at this height */
  floorY?: number
  /** pull the branch toward a dome: height = y0 + h * sqrt(1 - (distance from axis / r)^2) */
  dome?: { y0: number; h: number; r: number; k: number }
  /** multiply slabY/up by this when branch is long (keeps crown tight) */
}

export interface SpawnCfg {
  count: [number, number]
  tStart: number
  tEnd: number
  /** angle away from the parent tangent, degrees */
  angle: [number, number]
  lenAbs?: [number, number]
  lenRatio?: [number, number]
  radiusRatio: [number, number]
  minDirY?: number
  maxDirY?: number
  /** 0..1 pull of child direction toward radially outward horizontal */
  radialBias?: number
  /** child length multiplier depending on t along parent: [at tStart, at tEnd] */
  lengthTaper?: [number, number]
  /** >1 keeps children long further up before they taper (rounded shoulders) */
  taperPow?: number
  /** extra random child length, 0..1, for a ragged outline */
  lenJitter?: number
  /** angular offset of children azimuth order: golden-angle spiral (true) or random (false) */
  golden?: boolean
  /**
   * limb weight by height: elevation (degrees) and share of the shape's gravity `up` for children at the
   * bottom, middle and top of the spawn range. Heavy low limbs sag, light top ones reach up.
   */
  elevation?: [number, number, number]
  weight?: [number, number, number]
  /** shorten the lowest children: length x `factor` at tStart, full again `span` further up */
  baseShort?: { span: number; factor: number }
  /**
   * tiered (pagoda) crowns: children come in whorls. `count` is then the number of whorls, spread evenly over
   * tStart..tEnd; each holds `per` children evenly round the parent, every whorl turned on from the last.
   * `tJitter` moves a whorl (share of the whorl spacing), `spread` moves each child along the parent (share of
   * the range), `azJitter` turns each child (radians).
   */
  whorl?: { per: [number, number]; tJitter: number; spread: number; azJitter: number }
}

export interface BroadleafCfg {
  trunk: { length: number; r0: number; steps: number; bend: number; lean: number }
  /** extra upright limbs from the trunk tip that fill the centre of the crown */
  leader?: { count: number; angle: [number, number]; lenAbs?: [number, number]; lenRatio?: [number, number]; radiusRatio: [number, number] }
  shapes: ShapeCfg[]
  spawns: SpawnCfg[]
  /** branches at this level and deeper carry leaf anchors */
  anchorLevel: number
  /** minimum arc spacing between anchors along anchor branches (0 = at every node) */
  anchorSpacing: number
  /** extra anchors scattered near the tip of the finest branches (creates dense spray without twig tubes) */
  tipAnchors: [number, number]
  /** scatter box around a twig tip: horizontal radius and vertical range (m) */
  tipScatter?: { xy: number; yLow: number; yHigh: number }
  /** anchors also at the tips of (anchorLevel - 1) branches (count per tip) */
  parentTipAnchors: number
  /** per-seed height multiplier range: the grown branches are stretched vertically by a factor picked from it */
  heightVar?: [number, number]
  /** leaf shell: extra anchors scattered through the outer crown envelope to close gaps */
  shell?: { count: number; rMin: number; rMax: number; yMin: number; yMax: number }
  /** leaf shell laid on a dome instead of an ellipsoid: cards sit up to `thick` m under the surface y0 + h*sqrt(1-(rho/r)^2) */
  domeShell?: { count: number; r: number; rMin: number; y0: number; h: number; thick: number
    /** gather the cards into `n` rounded bunches of radius `r`, leaving gaps between them */
    clumps?: { n: number; r: number } }
}

export interface PalmCfg {
  trunkH: number
  leanX: number
  leanZ: number
  rBase: number
  rTop: number
  baseFlare: number
  trunkStepsNear: number
  trunkStepsMid: number
  trunkSidesNear: number
  trunkSidesMid: number
  fronds: number
  frondLen: [number, number]
  frondElevation: [number, number]
  frondDroop: [number, number]
  frondStepsNear: number
  frondStepsMid: number
  frondsMid: number
}

// ---------------------------------------------------------------- helpers

function randPerp(d: Vector3, rng: Rng): Vector3 {
  // random unit vector perpendicular to d
  const a = rng.next() * Math.PI * 2
  const ref = Math.abs(d.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  const u = new Vector3().crossVectors(d, ref).normalize()
  const v = new Vector3().crossVectors(d, u).normalize()
  return u.multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a))
}

export function sampleBranch(b: Branch, t: number): { p: Vector3; tan: Vector3; r: number; bendW: number } {
  const n = b.nodes.length
  const f = Math.max(0, Math.min(1, t)) * (n - 1)
  const i = Math.min(n - 2, Math.floor(f))
  const k = f - i
  const a = b.nodes[i], c = b.nodes[i + 1]
  return {
    p: a.p.clone().lerp(c.p, k),
    tan: b.tan[i].clone().lerp(b.tan[i + 1], k).normalize(),
    r: a.r + (c.r - a.r) * k,
    bendW: b.bendW[i] + (b.bendW[i + 1] - b.bendW[i]) * k,
  }
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5)) * 2

/** Where along the parent, and at what turn round it, each child of a whorled spawn grows. */
function whorlSlots(sc: SpawnCfg, rng: Rng): { t: number; az: number; tier: number }[] {
  const wh = sc.whorl!
  const n = rng.int(sc.count[0], sc.count[1])
  const out: { t: number; az: number; tier: number }[] = []
  const span = sc.tEnd - sc.tStart
  let turn = rng.next() * Math.PI * 2
  for (let w = 0; w < n; w++) {
    const per = rng.int(wh.per[0], wh.per[1])
    const tw = sc.tStart + ((w + 0.5 + rng.range(-wh.tJitter, wh.tJitter)) / n) * span
    // the next whorl is turned half a gap on, so its limbs fill the gaps of the one below; back and forth, not
    // always the same way, or the tiers, longer below, line up into spiral arms seen from above
    turn += (w % 2 === 0 ? 1 : -1) * (Math.PI / per) * (0.7 + 0.6 * rng.next()) + rng.range(-0.2, 0.2)
    for (let j = 0; j < per; j++) {
      out.push({
        t: Math.max(sc.tStart, Math.min(sc.tEnd, tw + rng.range(-wh.spread, wh.spread) * span)),
        az: turn + (j / per) * Math.PI * 2 + rng.range(-wh.azJitter, wh.azJitter),
        tier: w,
      })
    }
  }
  return out
}

export function crownFromPoints(pts: { p: Vector3; w?: number }[], pad = 1.08): Crown {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (const q of pts) {
    const p = q.p
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.z < minZ) minZ = p.z
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
    if (p.z > maxZ) maxZ = p.z
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2
  return {
    cx, cy, cz,
    rx: Math.max(0.5, ((maxX - minX) / 2) * pad),
    ry: Math.max(0.5, ((maxY - minY) / 2) * pad),
    rz: Math.max(0.5, ((maxZ - minZ) / 2) * pad),
  }
}

// ---------------------------------------------------------------- broadleaf

export function growBroadleaf(cfg: BroadleafCfg, rng: Rng): Skeleton {
  const branches: Branch[] = []
  const H_EST = cfg.trunk.length * 3.2

  function makeBranch(level: number, parent: number, attachNode: number, start: Vector3, dir: Vector3, length: number, r0: number, startT: number, weight = 1): Branch {
    const shape = cfg.shapes[level] ?? cfg.shapes[cfg.shapes.length - 1]
    const steps = Math.max(1, shape.steps)
    const taper = shape.taper ?? 0.32
    const nodes: BranchNode[] = []
    const p = start.clone()
    const d = dir.clone().normalize()
    const ax = new Vector3()
    let s = 0
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      const r = Math.max(0.008, r0 * (1 - (1 - taper) * Math.pow(t, 0.85)))
      nodes.push({ p: p.clone(), r, s })
      if (k === steps) break
      // the trunk gets extra rings near the ground (root flare), everything else is evenly spaced
      const tt = (n: number) => (level === 0 ? Math.pow(n / steps, 1.35) : n / steps)
      const ds = length * (tt(k + 1) - tt(k))
      // random curvature: small rotation around a random perpendicular axis
      if (shape.bend > 0) {
        ax.copy(randPerp(d, rng))
        d.applyAxisAngle(ax, shape.bend * ds * (0.5 + 1.5 * rng.next()) * rng.sign())
      }
      // steering forces
      if (shape.up) d.y += shape.up * weight * ds
      if (shape.slabY !== undefined) d.y += (shape.slabY - p.y) * (shape.slabK ?? 0.2) * ds
      if (shape.dome) {
        const dm = shape.dome
        const rho = Math.min(1, Math.hypot(p.x, p.z) / dm.r)
        d.y += (dm.y0 + dm.h * Math.sqrt(1 - rho * rho) - p.y) * dm.k * ds
      }
      if (shape.out) {
        const hl = Math.hypot(p.x, p.z)
        if (hl > 0.15) {
          d.x += (p.x / hl) * shape.out * ds
          d.z += (p.z / hl) * shape.out * ds
        }
      }
      if (shape.tipLift) {
        const tt = (k + 1) / steps
        if (tt > 0.62) d.y += shape.tipLift * ((tt - 0.62) / 0.38) * ds
      }
      if (shape.minDirY !== undefined && d.y < shape.minDirY) d.y = shape.minDirY
      if (shape.maxDirY !== undefined && d.y > shape.maxDirY) d.y = shape.maxDirY
      if (shape.floorY !== undefined && p.y < shape.floorY && d.y < 0) d.y = 0
      d.normalize()
      p.addScaledVector(d, ds)
      s += ds
    }
    const tan: Vector3[] = []
    for (let k = 0; k < nodes.length; k++) {
      const a = nodes[Math.max(0, k - 1)].p, b = nodes[Math.min(nodes.length - 1, k + 1)].p
      tan.push(b.clone().sub(a).normalize())
    }
    const bendW: number[] = nodes.map((_, k) => {
      const t = k / (nodes.length - 1)
      if (level === 0) return 0.1 * t
      return Math.min(1, 0.18 + 0.15 * (level - 1) + 0.5 * t)
    })
    const b: Branch = { level, parent, attachNode, nodes, tan, bendW, length, startT }
    branches.push(b)
    return b
  }

  // trunk
  const tcfg = cfg.trunk
  const tdir = new Vector3(rng.range(-tcfg.lean, tcfg.lean), 1, rng.range(-tcfg.lean, tcfg.lean)).normalize()
  makeBranch(0, -1, -1, new Vector3(0, 0, 0), tdir, tcfg.length, tcfg.r0, 0)

  // upright limbs continuing from the trunk tip
  if (cfg.leader) {
    const trunk = branches[0]
    const tip = trunk.nodes[trunk.nodes.length - 1]
    const tan = trunk.tan[trunk.nodes.length - 1]
    const ldAz = rng.next() * Math.PI * 2
    for (let i = 0; i < cfg.leader.count; i++) {
      const ang = (rng.range(cfg.leader.angle[0], cfg.leader.angle[1]) * Math.PI) / 180
      const az = ldAz + (i * Math.PI * 2) / cfg.leader.count + rng.range(-0.35, 0.35)
      const ref = Math.abs(tan.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
      const u = new Vector3().crossVectors(tan, ref).normalize()
      const v = new Vector3().crossVectors(tan, u).normalize()
      const axis = u.multiplyScalar(Math.cos(az)).addScaledVector(v, Math.sin(az)).normalize()
      const dir = tan.clone().applyAxisAngle(axis, ang)
      const Lb = cfg.leader.lenAbs ? rng.range(cfg.leader.lenAbs[0], cfg.leader.lenAbs[1]) : tcfg.length * rng.range((cfg.leader.lenRatio ?? [1, 1])[0], (cfg.leader.lenRatio ?? [1, 1])[1])
      const L = Lb * (0.9 + 0.2 * rng.next())
      const r0 = Math.max(0.02, tip.r * rng.range(cfg.leader.radiusRatio[0], cfg.leader.radiusRatio[1]))
      makeBranch(1, 0, 0, tip.p.clone().addScaledVector(tan, -0.06), dir, L, r0, 1)
    }
    // the trunk ends as wide as its limbs, so no open rim shows around them
    const limb = Math.max(...branches.slice(1).map((b) => b.nodes[0].r))
    tip.r = Math.min(tip.r, limb * 0.72)
    const below = trunk.nodes[trunk.nodes.length - 2]
    below.r = Math.min(below.r, (tip.r + trunk.nodes[trunk.nodes.length - 3].r) / 2)
  }

  // breadth-first growth level by level
  const maxLevel = cfg.spawns.length
  for (let parentLevel = 0; parentLevel < maxLevel; parentLevel++) {
    const sc = cfg.spawns[parentLevel]
    const parents = branches.filter((b) => b.level === parentLevel)
    const goldenBase = rng.next() * Math.PI * 2
    for (const parent of parents) {
      const slots = sc.whorl ? whorlSlots(sc, rng) : null
      const count = slots ? slots.length : rng.int(sc.count[0], sc.count[1])
      for (let i = 0; i < count; i++) {
        const t = slots ? slots[i].t : sc.tStart + ((i + rng.range(0.15, 0.85)) / count) * (sc.tEnd - sc.tStart)
        const smp = sampleBranch(parent, t)
        const Lbase = sc.lenAbs ? rng.range(sc.lenAbs[0], sc.lenAbs[1]) : parent.length * rng.range((sc.lenRatio ?? [0.6, 0.6])[0], (sc.lenRatio ?? [0.6, 0.6])[1])
        const tu = sc.taperPow ? Math.pow(Math.max(0, (t - sc.tStart) / (sc.tEnd - sc.tStart)), sc.taperPow) : t
        const lt = sc.lengthTaper ? sc.lengthTaper[0] + (sc.lengthTaper[1] - sc.lengthTaper[0]) * tu : 1
        const bs = sc.baseShort
        const low = bs ? bs.factor + (1 - bs.factor) * Math.min(1, (t - sc.tStart) / bs.span) : 1
        let L = Lbase * lt * low * (0.86 + 0.28 * rng.next())
        if (sc.lenJitter) L *= 1 + sc.lenJitter * rng.range(-1, 1)
        const r0 = Math.max(0.011, smp.r * rng.range(sc.radiusRatio[0], sc.radiusRatio[1]))
        const ang = (rng.range(sc.angle[0], sc.angle[1]) * Math.PI) / 180
        const az = slots ? goldenBase + slots[i].az : sc.golden ? goldenBase + i * GOLDEN + parentLevel * 1.3 + rng.range(-0.25, 0.25) : rng.next() * Math.PI * 2
        // perpendicular axis around the tangent, at azimuth az
        const ref = Math.abs(smp.tan.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
        const u = new Vector3().crossVectors(smp.tan, ref).normalize()
        const v = new Vector3().crossVectors(smp.tan, u).normalize()
        const axis = u.multiplyScalar(Math.cos(az)).addScaledVector(v, Math.sin(az)).normalize()
        const dir = smp.tan.clone().applyAxisAngle(axis, ang)
        if (sc.radialBias) {
          const hl = Math.hypot(smp.p.x, smp.p.z)
          if (hl > 0.25) {
            dir.x += (smp.p.x / hl) * sc.radialBias
            dir.z += (smp.p.z / hl) * sc.radialBias
            dir.normalize()
          }
        }
        if (sc.minDirY !== undefined && dir.y < sc.minDirY) { dir.y = sc.minDirY; dir.normalize() }
        if (sc.maxDirY !== undefined && dir.y > sc.maxDirY) { dir.y = sc.maxDirY; dir.normalize() }
        const at = Math.max(0, Math.min(1, (t - sc.tStart) / (sc.tEnd - sc.tStart)))
        const byHeight = (v: [number, number, number]) => (at < 0.5 ? v[0] + (v[1] - v[0]) * at * 2 : v[1] + (v[2] - v[1]) * (at * 2 - 1))
        if (sc.elevation) {
          const e = ((byHeight(sc.elevation) + rng.range(-3, 3)) * Math.PI) / 180
          const h = Math.hypot(dir.x, dir.z) || 1
          dir.set((dir.x / h) * Math.cos(e), Math.sin(e), (dir.z / h) * Math.cos(e))
        }
        // start slightly inside the parent so the collar overlaps it
        const start = smp.p.clone().addScaledVector(dir, -Math.min(0.08, smp.r * 0.5))
        const child = makeBranch(parentLevel + 1, branches.indexOf(parent), 0, start, dir, L, r0, t, sc.weight ? byHeight(sc.weight) : 1)
        if (slots) child.tier = slots[i].tier
      }
    }
  }

  // per-seed height: stretch every branch vertically (widths and leaf cards keep their size)
  if (cfg.heightVar) {
    const hs = rng.range(cfg.heightVar[0], cfg.heightVar[1])
    for (const b of branches) {
      for (const nd of b.nodes) nd.p.y *= hs
      for (let k = 0; k < b.nodes.length; k++) {
        const a = b.nodes[Math.max(0, k - 1)].p, c = b.nodes[Math.min(b.nodes.length - 1, k + 1)].p
        b.tan[k].copy(c).sub(a).normalize()
      }
      let s = 0
      for (let k = 1; k < b.nodes.length; k++) { s += b.nodes[k].p.distanceTo(b.nodes[k - 1].p); b.nodes[k].s = s }
      b.length = s
    }
  }

  // ---- leaf anchors
  const anchors: LeafAnchor[] = []
  const rng2 = new Rng(Math.floor(rng.next() * 0xffffffff))
  const jitter = new Vector3()
  const tsc = cfg.tipScatter ?? { xy: 0.3, yLow: -0.16, yHigh: 0.24 }
  for (const b of branches) {
    if (b.level < cfg.anchorLevel) continue
    let lastS = -Infinity
    for (let k = 0; k < b.nodes.length; k++) {
      const nd = b.nodes[k]
      if (k === 0 && b.level === cfg.anchorLevel) continue
      if (cfg.anchorSpacing > 0 && k < b.nodes.length - 1 && nd.s - lastS < cfg.anchorSpacing) continue
      lastS = nd.s
      jitter.set(rng2.gauss(), rng2.gauss(), rng2.gauss()).multiplyScalar(0.12 + 0.1 * rng2.next())
      anchors.push({
        p: nd.p.clone().add(jitter),
        dir: b.tan[k].clone(),
        level: b.level,
        bendW: b.bendW[k],
        size: 0.86 + 0.26 * rng2.next(),
      })
    }
    // tip anchors scattered around the branch tip
    const tip = b.nodes[b.nodes.length - 1]
    const nTip = rng2.int(cfg.tipAnchors[0], cfg.tipAnchors[1])
    for (let i = 0; i < nTip; i++) {
      const dir = b.tan[b.nodes.length - 1].clone()
      dir.x += rng2.range(-0.6, 0.6)
      dir.y += rng2.range(-0.2, 0.5)
      dir.z += rng2.range(-0.6, 0.6)
      dir.normalize()
      jitter.set(rng2.range(-tsc.xy, tsc.xy), rng2.range(tsc.yLow, tsc.yHigh), rng2.range(-tsc.xy, tsc.xy))
      anchors.push({
        p: tip.p.clone().add(jitter),
        dir,
        level: b.level,
        bendW: Math.min(1, b.bendW[b.bendW.length - 1] + 0.08),
        size: 0.84 + 0.3 * rng2.next(),
      })
    }
  }
  if (cfg.parentTipAnchors > 0) {
    for (const b of branches) {
      if (b.level !== cfg.anchorLevel - 1) continue
      const tip = b.nodes[b.nodes.length - 1]
      for (let i = 0; i < cfg.parentTipAnchors; i++) {
        const dir = b.tan[b.nodes.length - 1].clone()
        dir.x += rng2.range(-0.6, 0.6)
        dir.y += rng2.range(-0.12, 0.45)
        dir.z += rng2.range(-0.6, 0.6)
        dir.normalize()
        jitter.set(rng2.range(-0.3, 0.3), rng2.range(-0.16, 0.2), rng2.range(-0.3, 0.3))
        anchors.push({
          p: tip.p.clone().add(jitter),
          dir,
          level: b.level,
          bendW: Math.min(1, b.bendW[b.bendW.length - 1] + 0.06),
          size: 0.86 + 0.26 * rng2.next(),
        })
      }
    }
  }

  // crown from branch anchors, then fill the outer envelope with shell anchors. Each shell point is
  // pulled toward the nearest twig/limb node so cards hang off real branches instead of floating.
  const crown0 = crownFromPoints(anchors.map((a) => ({ p: a.p })), 1.0)
  if (cfg.shell) {
    const sh = cfg.shell
    const nodes: { p: Vector3; bendW: number }[] = []
    for (const b of branches) {
      if (b.level < 2) continue
      for (let k = 1; k < b.nodes.length; k++) nodes.push({ p: b.nodes[k].p, bendW: b.bendW[k] })
    }
    for (let i = 0; i < sh.count; i++) {
      const r = new Rng(Math.floor(rng2.next() * 0xffffffff))
      const yy = r.range(sh.yMin, sh.yMax)
      const az = r.range(0, Math.PI * 2)
      const rf = Math.sqrt(r.range(sh.rMin * sh.rMin, sh.rMax * sh.rMax))
      // horizontal extent of the ellipsoid at height yy, widened slightly below centre for an umbrella skirt
      const rho = Math.sqrt(Math.max(0, 1 - yy * yy)) * (1 + 0.1 * Math.max(0, -yy))
      const sx = crown0.cx + Math.cos(az) * rho * rf * crown0.rx
      const sy = crown0.cy + yy * rf * crown0.ry
      const sz = crown0.cz + Math.sin(az) * rho * rf * crown0.rz
      let best = 0, bestD = Infinity
      for (let n = 0; n < nodes.length; n++) {
        const q = nodes[n].p
        const d = (q.x - sx) * (q.x - sx) + (q.y - sy) * (q.y - sy) + (q.z - sz) * (q.z - sz)
        if (d < bestD) { bestD = d; best = n }
      }
      const near = Math.min(1, Math.sqrt(bestD) / 2.2)
      const pull = 0.2 + 0.26 * near // how far from the shell point toward the branch node
      const nn = nodes[best]
      const px = sx + (nn.p.x - sx) * pull
      const py = sy + (nn.p.y - sy) * pull
      const pz = sz + (nn.p.z - sz) * pull
      const nx = (px - crown0.cx) / (crown0.rx * crown0.rx), ny = (py - crown0.cy) / (crown0.ry * crown0.ry) + 0.15, nz = (pz - crown0.cz) / (crown0.rz * crown0.rz)
      // up along the crown surface, projected off the normal inside addLeafCard
      const dir = new Vector3(-nx * ny, nx * nx + nz * nz, -nz * ny)
      if (dir.lengthSq() < 1e-5) dir.set(1, 0, 0)
      dir.normalize()
      anchors.push({
        p: new Vector3(px, py, pz),
        dir,
        level: cfg.anchorLevel,
        bendW: Math.min(1, nn.bendW + 0.08),
        size: 0.9 + 0.24 * r.next(),
      })
    }
  }
  if (cfg.domeShell) {
    const ds = cfg.domeShell
    for (let i = 0; i < ds.count; i++) {
      let az = rng2.range(0, Math.PI * 2)
      let rho = ds.r * Math.sqrt(rng2.range(ds.rMin * ds.rMin, 1))
      let drop = Math.pow(rng2.next(), 1.4)
      let dy = 0
      const cl = ds.clumps
      if (cl) {
        // bunch centres spread evenly over the dome; each card sits somewhere in its bunch's ball
        const k = i % cl.n
        const caz = k * 2.39996, crho = ds.r * 0.93 * Math.sqrt((k + 0.5) / cl.n)
        const ox = rng2.range(-cl.r, cl.r), oz = rng2.range(-cl.r, cl.r)
        const x = Math.cos(caz) * crho + ox, z = Math.sin(caz) * crho + oz
        az = Math.atan2(z, x)
        rho = Math.min(ds.r, Math.hypot(x, z))
        drop = ((k * 7) % 5) / 5 * 0.7
        dy = rng2.range(-cl.r, cl.r) * 0.6
      }
      const q = Math.sqrt(Math.max(1e-4, 1 - (rho / ds.r) ** 2))
      const y = ds.y0 + ds.h * q - ds.thick * (0.3 + 0.7 * q) * drop + dy
      const slope = (-ds.h * rho) / (ds.r * ds.r * q)
      // "up" along the dome surface points toward the apex: inward and rising
      const dir = new Vector3(-Math.cos(az), Math.min(1.2, -slope), -Math.sin(az)).normalize()
      anchors.push({
        p: new Vector3(Math.cos(az) * rho, y, Math.sin(az) * rho),
        dir,
        level: cfg.anchorLevel,
        bendW: 0.75,
        size: 0.9 + 0.24 * rng2.next(),
      })
    }
  }
  const crown = crownFromPoints(anchors.map((a) => ({ p: a.p })), 1.07)
  let topY = 0
  for (const b of branches) for (const nd of b.nodes) if (nd.p.y > topY) topY = nd.p.y
  const height = Math.max(topY, crown.cy + crown.ry) * 1.04
  void H_EST
  return { kind: 'broadleaf', branches, anchors, fronds: [], crown, height, drop: 0 }
}

// ---------------------------------------------------------------- coconut palm

export function palmTrunk(cfg: PalmCfg, steps: number): { p: Vector3; r: number; s: number }[] {
  const out: { p: Vector3; r: number; s: number }[] = []
  let s = 0
  let prev = new Vector3(0, 0, 0)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const y = cfg.trunkH * t
    const bend = 1 - Math.pow(1 - t, 2.1)
    const p = new Vector3(cfg.leanX * bend, y, cfg.leanZ * bend)
    if (i > 0) s += p.distanceTo(prev)
    prev = p
    const flare = 1 + cfg.baseFlare * Math.exp(-y / 0.7)
    // ringed trunk: alternate bulges / waists
    const ring = 1 + (i % 2 === 0 ? 0.045 : -0.035) * Math.min(1, t * 12)
    const r = (cfg.rBase + (cfg.rTop - cfg.rBase) * Math.pow(t, 0.8)) * flare * ring
    out.push({ p, r, s })
  }
  return out
}

export function growPalm(cfg: PalmCfg, rng: Rng): Skeleton {
  const trunkTop = new Vector3(cfg.leanX, cfg.trunkH, cfg.leanZ)
  const fronds: FrondSpec[] = []
  const baseAz = rng.next() * Math.PI * 2
  // Youngest first: each new frond sits one golden angle round and a step lower, which fills a sphere.
  // Old fronds lose strength, so they leave the trunk lower and their own weight turns them further down.
  const rad = Math.PI / 180
  for (let i = 0; i < cfg.fronds; i++) {
    const age = i / (cfg.fronds - 1)
    const az = baseAz + i * 2.39996323 + rng.range(-0.12, 0.12)
    const el = (83 - 100 * Math.pow(age, 0.95) + rng.range(-7, 7)) * rad
    const bend = (48 + 42 * Math.sin(Math.PI * Math.min(1, age * 0.85)) + rng.range(-8, 8)) * rad
    const length = rng.range(cfg.frondLen[0], cfg.frondLen[1]) * (0.68 + 0.32 * Math.min(1, age * 2.2))
    const base = new Vector3(trunkTop.x + Math.cos(az) * 0.07, trunkTop.y + 0.34 - age * 0.34, trunkTop.z + Math.sin(az) * 0.07)
    fronds.push({ base, az, el, length, bend, age, roll: rng.range(-0.25, 0.25) })
  }
  // some palms still carry dried fronds hanging straight down
  const luck = rng.next()
  const deadCount = luck < 0.45 ? 0 : luck < 0.75 ? 1 : luck < 0.92 ? 2 : 3
  for (let i = 0; i < deadCount; i++) {
    const az = baseAz + i * 2.2 + rng.range(-0.6, 0.6)
    const base = new Vector3(trunkTop.x + Math.cos(az) * 0.15, trunkTop.y - 0.08, trunkTop.z + Math.sin(az) * 0.15)
    fronds.push({ base, az, el: rng.range(-62, -48) * rad, length: rng.range(3.4, 4.6), bend: rng.range(25, 40) * rad, age: 1, roll: rng.range(-0.3, 0.3), dead: true })
  }
  // coconuts: how many bunches and how full differs from palm to palm
  const nuts: Vector3[] = []
  const lot = rng.next()
  const bunches = lot < 0.12 ? 0 : lot < 0.32 ? 1 : lot < 0.65 ? 2 : lot < 0.9 ? 3 : 4
  const nutAz = rng.next() * Math.PI * 2
  for (let b = 0; b < bunches; b++) {
    const a = nutAz + b * 2.39996323
    const count = 2 + Math.floor(rng.next() * 5)
    const drop = rng.range(0.34, 0.6)
    for (let n = 0; n < count; n++) {
      const row = Math.floor(n / 2)
      const an = a + (n % 2 ? 0.3 : -0.3) + rng.range(-0.08, 0.08)
      const r = 0.4 + 0.08 * (row % 2) + rng.range(-0.03, 0.03)
      nuts.push(new Vector3(trunkTop.x + Math.cos(an) * r, trunkTop.y - drop - 0.2 * row, trunkTop.z + Math.sin(an) * r))
    }
  }
  // crown from frond sample points
  const pts: { p: Vector3 }[] = []
  for (const f of fronds) pts.push(...frondCurve(f, 6))
  const crown = crownFromPoints(pts, 1.12)
  return { kind: 'palm', branches: [], anchors: [], fronds, nuts, crown, height: Math.max(crown.cy + crown.ry, cfg.trunkH) * 1.02, drop: 0 }
}
