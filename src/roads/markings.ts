// Procedural road markings (yellow diamond box junctions, zebra crossings with one-sided
// stop lines, directional/U-turn lane arrows) and directional water puddles with splash streaks.
// Emitted as Decal records into the existing GPU decal grid (zero extra samplers or draw calls).
import type { Island } from './islands.ts'
import type { RoadPart } from './mesh.ts'
import { hash01 } from './props-kit.ts'
import { chainOf, distanceToRing, lateral, sampleAt } from './props.ts'
import { roundaboutIn, stripAt, stripAtEnd } from './strips.ts'
import { type RoadEdge, type RoadNetwork, widthsAt } from './types.ts'

/** Procedural shader record types stored in b.z of uDecalRecords (all surface = 0, asphalt). */
export const PROC_DECAL = {
  zebraStop: 32, // Zebra bars + solid white stop line on approaching side (+u points toward junction)
  zebraOnly: 33, // Zebra bars only, NO stop line (exiting carriageway)
  boxJunction: 34, // Yellow diagonal diamond lattice clipped to junction polygon
  arrowStraight: 35,
  arrowLeft: 36, // Turns toward -v (kerb side in LHT)
  arrowRight: 37, // Turns toward +v (median side in LHT)
  arrowStraightLeft: 38,
  arrowStraightRight: 39,
  arrowUturn: 40, // Hairpin U-turn curving toward +v (median side in LHT) and pointing back -u
  puddle: 41, // Standing water pool + downstream splash streaks along +u
} as const

export type ProcDecalType = (typeof PROC_DECAL)[keyof typeof PROC_DECAL]

export interface RawMarking {
  x: number
  z: number
  cos: number
  sin: number
  halfU: number
  halfV: number
  type: ProcDecalType
  surface: 0
}

const LANE = 3.5
const ZEBRA_STOP_HALF_U = 3.6 // 7.2 m total: bars near junction mouth (+0.2..+3.4), stop line at -1.45..-1.05
const ZEBRA_ONLY_HALF_U = 2.0 // 4.0 m total: bars centered (-1.6..+1.6), no stop line
const ARROW_HALF_U = 2.6
const ARROW_HALF_V = 1.05

type ArmLink = {
  edge: number
  end: 0 | 1
  x: number
  z: number
  /** Unit direction pointing AWAY from the junction into the arm. */
  outX: number
  outZ: number
  /** Outer kerb-edge points at the junction mouth. */
  kerbAX: number
  kerbAZ: number
  kerbBX: number
  kerbBZ: number
  width: number
  rank: number
}

function edgeEndDir(edge: RoadEdge, end: 0 | 1): { x: number; z: number; outX: number; outZ: number } {
  const p = edge.points
  if (end === 0) {
    const dx = p[2] - p[0]
    const dz = p[3] - p[1]
    const l = Math.hypot(dx, dz) || 1
    return { x: p[0], z: p[1], outX: dx / l, outZ: dz / l }
  }
  const n = p.length
  const dx = p[n - 4] - p[n - 2]
  const dz = p[n - 3] - p[n - 1]
  const l = Math.hypot(dx, dz) || 1
  return { x: p[n - 2], z: p[n - 1], outX: dx / l, outZ: dz / l }
}

/** Places yellow box junctions, zebra crossings, stop lines, lane/U-turn arrows, and puddles. */
export function placeMarkingsAndPuddles(
  network: RoadNetwork,
  options: { seed?: number; part?: RoadPart; islands?: Island[] } = {},
): RawMarking[] {
  const { seed = 1, part, islands = [] } = options
  const out: RawMarking[] = []

  const add = (
    type: ProcDecalType,
    x: number,
    z: number,
    ux: number,
    uz: number,
    halfU: number,
    halfV: number,
  ) => {
    const l = Math.hypot(ux, uz) || 1
    out.push({ x, z, cos: ux / l, sin: uz / l, halfU, halfV, type, surface: 0 })
  }

  // Precompute junction bounding boxes so edge-end matching is fast.
  const jBoxes = network.junctions.map((j) => {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < j.outline.length; i += 2) {
      const x = j.outline[i],
        z = j.outline[i + 1]
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (z < z0) z0 = z
      if (z > z1) z1 = z
    }
    return { x0: x0 - 1.5, z0: z0 - 1.5, x1: x1 + 1.5, z1: z1 + 1.5 }
  })

  const armsByJunction: ArmLink[][] = network.junctions.map(() => [])
  const edgeJunctions: [number, number][] = network.edges.map(() => [-1, -1])

  network.edges.forEach((edge, e) => {
    if (edge.rank > 3 || edge.points.length < 4 || edge.profile.internal) return
    const chain = chainOf(edge)
    const length = chain[chain.length - 1]
    for (const end of [0, 1] as const) {
      const info = edgeEndDir(edge, end)
      let found = -1
      let best = 1.2
      for (let j = 0; j < network.junctions.length; j++) {
        const b = jBoxes[j]
        if (info.x < b.x0 || info.x > b.x1 || info.z < b.z0 || info.z > b.z1) continue
        const d = distanceToRing(info.x, info.z, network.junctions[j].outline)
        if (d < best) {
          best = d
          found = j
        }
      }
      if (found >= 0) {
        edgeJunctions[e][end] = found
        const w = widthsAt(edge.profile, end === 0 ? 0 : length, length)
        const hm = w.median / 2
        // Edge-local left normal relative to outward direction (outX, outZ).
        const nx = -info.outZ
        const nz = info.outX
        const sideA = end === 0 ? hm + w.left : hm + w.right
        const sideB = end === 0 ? hm + w.right : hm + w.left
        armsByJunction[found].push({
          edge: e,
          end,
          x: info.x,
          z: info.z,
          outX: info.outX,
          outZ: info.outZ,
          kerbAX: info.x + nx * sideA,
          kerbAZ: info.z + nz * sideA,
          kerbBX: info.x - nx * sideB,
          kerbBZ: info.z - nz * sideB,
          width: w.median + w.left + w.right,
          rank: edge.rank,
        })
      }
    }
  })

  // The arms a closed median joins: nothing crosses it, so there is no box, no stop line and no zebra on them.
  const closedArm = (a: { x: number; z: number }) => stripAt(network, a.x, a.z)

  // 1. Yellow diamond box junctions sized to the actual road-overlap rectangle (not corner flares).
  const wantJunction = part ? new Set(part.junctions) : null
  network.junctions.forEach((junction, j) => {
    if (wantJunction && !wantJunction.has(j)) return
    const arms = armsByJunction[j]
    if (junction.rank > 1 || arms.length < 3 || arms.some(closedArm) || roundaboutIn(network, junction)) return
    // Align with the widest / lowest-rank arm.
    const primary = [...arms].sort((a, b) => a.rank - b.rank || b.width - a.width)[0]
    if (!primary) return
    const ux = primary.outX,
      uz = primary.outZ
    const vx = -uz,
      vz = ux
    const ring = junction.outline
    let cx = 0,
      cz = 0
    const n = ring.length / 2
    for (let i = 0; i < ring.length; i += 2) {
      cx += ring[i] / n
      cz += ring[i + 1] / n
    }
    // Split arms into main-road axis (parallel to primary) and crossing-road axis.
    const mainArms = arms.filter((a) => Math.abs(a.outX * ux + a.outZ * uz) > 0.7)
    const crossArms = arms.filter((a) => Math.abs(a.outX * ux + a.outZ * uz) <= 0.7)
    if (!mainArms.length || !crossArms.length) return

    // Average each axis's kerb-to-kerb corridor bounds so corner flares don't expand the box.
    const spanAlong = (group: ArmLink[], ax: number, az: number): [number, number] => {
      let loSum = 0,
        hiSum = 0
      for (const a of group) {
        const pa = (a.kerbAX - cx) * ax + (a.kerbAZ - cz) * az
        const pb = (a.kerbBX - cx) * ax + (a.kerbBZ - cz) * az
        loSum += Math.min(pa, pb)
        hiSum += Math.max(pa, pb)
      }
      return [loSum / group.length, hiSum / group.length]
    }
    // Main road kerbs bound V (across main road); cross road kerbs bound U (along main road).
    let [v0, v1] = spanAlong(mainArms, vx, vz)
    let [u0, u1] = spanAlong(crossArms, ux, uz)

    // Clamp to the junction outline bounds in case of odd/skewed geometry.
    let ju0 = Infinity,
      ju1 = -Infinity,
      jv0 = Infinity,
      jv1 = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      const dx = ring[i] - cx,
        dz = ring[i + 1] - cz
      const pu = dx * ux + dz * uz
      const pv = dx * vx + dz * vz
      if (pu < ju0) ju0 = pu
      if (pu > ju1) ju1 = pu
      if (pv < jv0) jv0 = pv
      if (pv > jv1) jv1 = pv
    }
    u0 = Math.max(u0, ju0)
    u1 = Math.min(u1, ju1)
    v0 = Math.max(v0, jv0)
    v1 = Math.min(v1, jv1)

    const halfU = (u1 - u0) * 0.5
    const halfV = (v1 - v0) * 0.5
    if (halfU < 2.2 || halfV < 2.2) return
    const midU = (u0 + u1) * 0.5
    const midV = (v0 + v1) * 0.5
    add(PROC_DECAL.boxJunction, cx + ux * midU + vx * midV, cz + uz * midU + vz * midV, ux, uz, halfU, halfV)
  })

  // 2. Per-edge zebra crossings, one-sided stop lines, lane arrows, U-turn arrows, and gutter puddles.
  const spansByEdge = part
    ? new Map(part.spans.map((s) => [s.edge, part.spans.filter((o) => o.edge === s.edge)]))
    : null

  const inPart = (e: number, seg: number) => {
    if (!spansByEdge) return true
    const list = spansByEdge.get(e)
    return !!list && list.some((s) => seg >= s.from && seg < s.to)
  }

  network.edges.forEach((edge, e) => {
    if (edge.rank > 2 || edge.points.length < 4 || edge.profile.internal) return
    if (spansByEdge && !spansByEdge.has(e)) return
    const chain = chainOf(edge)
    const length = chain[chain.length - 1]
    if (length < 5) return
    const pr = edge.profile
    const split = pr.median > 0 && pr.medianType !== 'none'
    const who = Math.round(edge.points[0] * 3) * 7 + Math.round(edge.points[1] * 3) * 13 + Math.round(edge.along)

    // Each carriageway: sideSign = +1 (left of point order, travels +tangent toward end 1),
    // or -1 (right of point order, travels -tangent toward end 0).
    const sides: (1 | -1)[] = split ? [1, -1] : [1, -1]
    const spanOf = (c: number, sideSign: 1 | -1): [number, number] => {
      const w = widthsAt(pr, c, length)
      const hm = w.median / 2
      if (split) return sideSign > 0 ? [hm, hm + w.left] : [-(hm + w.right), -hm]
      return sideSign > 0 ? [0, hm + w.left] : [-(hm + w.right), 0]
    }

    // Zebra crossings, stop lines, and approach arrows at each connected junction end.
    for (const end of [0, 1] as const) {
      const j = edgeJunctions[e][end]
      if (j < 0) continue
      const junction = network.junctions[j]
      const arms = armsByJunction[j]
      // Skip tiny 2-arm bends; require a real crossing (3+ arms) and at least one main/secondary road.
      if (arms.length < 3 || (edge.rank > 1 && junction.rank > 1)) continue
      if (length < 9.5) continue
      const closed = arms.some(closedArm)
      if (stripAtEnd(network, edge, end)) continue

      for (const sideSign of sides) {
        // In LHT, sideSign === +1 travels toward end=1; sideSign === -1 travels toward end=0.
        const approaching = (end === 1 && sideSign === 1) || (end === 0 && sideSign === -1)
        const dirSign = sideSign // +1 along edge point order, -1 against

        if (approaching) {
          // Place zebra + stop line right at the junction mouth.
          const cZ = end === 1 ? length - ZEBRA_STOP_HALF_U : ZEBRA_STOP_HALF_U
          const a = sampleAt(edge, chain, cZ)
          const [low, high] = spanOf(cZ, sideSign)
          const width = high - low
          if (width >= 2.2 && inPart(e, a.seg)) {
            const q = lateral(a, (low + high) * 0.5)
            add(PROC_DECAL.zebraStop, q.x, q.z, a.tx * dirSign, a.tz * dirSign, ZEBRA_STOP_HALF_U, width * 0.5)
          }

          // Determine turn possibilities into other arms of junction j.
          const aMouth = sampleAt(edge, chain, end === 1 ? length : 0)
          const dirX = aMouth.tx * dirSign
          const dirZ = aMouth.tz * dirSign
          let hasStraight = false
          let hasLeft = false
          let hasRight = false
          for (const arm of arms) {
            if (arm.edge === e && arm.end === end) continue
            const dot = dirX * arm.outX + dirZ * arm.outZ
            // X-east, Z-south: positive cross means turning RIGHT (toward median in LHT).
            const cross = dirX * arm.outZ - dirZ * arm.outX
            if (dot > 0.55) hasStraight = true
            else if (cross > 0.45 && dot > -0.6) hasRight = true
            else if (cross < -0.45 && dot > -0.6) hasLeft = true
          }

          // Only to the left past a closed median.
          if (closed) hasStraight = hasRight = false

          // Lane arrows on marked roads with enough room upstream of the stop line.
          const arrowRows: number[] = []
          if (pr.marked && length >= 22) arrowRows.push(13.5)
          if (pr.marked && length >= 44) arrowRows.push(31.5)

          arrowRows.forEach((distFromMouth, rowIdx) => {
            const cA = end === 1 ? length - distFromMouth : distFromMouth
            if (cA < 5 || cA > length - 5) return
            const sA = sampleAt(edge, chain, cA)
            if (!inPart(e, sA.seg)) return
            const [lo, hi] = spanOf(cA, sideSign)
            const wA = hi - lo
            if (wA < 2.5) return
            const lanes = Math.max(1, Math.round(wA / LANE))
            const laneW = wA / lanes
            // Order lanes from median side (lane 0) to outer kerb side (lane lanes - 1).
            for (let l = 0; l < lanes; l++) {
              const offset = sideSign > 0 ? lo + (l + 0.5) * laneW : hi - (l + 0.5) * laneW
              const q = lateral(sA, offset)
              let arrowType: ProcDecalType = PROC_DECAL.arrowStraight
              const isMedianLane = l === 0
              const isKerbLane = l === lanes - 1
              if (lanes === 1) {
                if (hasStraight && hasRight) arrowType = PROC_DECAL.arrowStraightRight
                else if (hasStraight && hasLeft) arrowType = PROC_DECAL.arrowStraightLeft
                else if (!hasStraight && hasRight) arrowType = PROC_DECAL.arrowRight
                else if (!hasStraight && hasLeft) arrowType = PROC_DECAL.arrowLeft
              } else if (isMedianLane) {
                if (split && edge.rank <= 1 && rowIdx === 0 && !closed) arrowType = PROC_DECAL.arrowUturn
                else if (hasRight && hasStraight) arrowType = PROC_DECAL.arrowStraightRight
                else if (hasRight) arrowType = PROC_DECAL.arrowRight
                else arrowType = closed && hasLeft ? PROC_DECAL.arrowLeft : PROC_DECAL.arrowStraight
              } else if (isKerbLane) {
                if (hasLeft && hasStraight) arrowType = PROC_DECAL.arrowStraightLeft
                else if (hasLeft) arrowType = PROC_DECAL.arrowLeft
                else arrowType = PROC_DECAL.arrowStraight
              }
              add(arrowType, q.x, q.z, sA.tx * dirSign, sA.tz * dirSign, ARROW_HALF_U, ARROW_HALF_V)
            }
          })
        } else {
          // Exiting carriageway: zebra bars ONLY, NO stop line.
          const cZ = end === 1 ? length - ZEBRA_ONLY_HALF_U : ZEBRA_ONLY_HALF_U
          const a = sampleAt(edge, chain, cZ)
          const [low, high] = spanOf(cZ, sideSign)
          const width = high - low
          if (width >= 2.2 && inPart(e, a.seg)) {
            const q = lateral(a, (low + high) * 0.5)
            add(PROC_DECAL.zebraOnly, q.x, q.z, a.tx * dirSign, a.tz * dirSign, ZEBRA_ONLY_HALF_U, width * 0.5)
          }
        }
      }
    }

    // Occasional gutter puddles with streaks in the vehicle moving direction.
    if (edge.rank <= 1 && length >= 18) {
      for (const sideSign of sides) {
        const dirSign = sideSign
        const step = 46
        for (let k = Math.ceil(edge.along / step); k * step - edge.along <= length; k++) {
          const rand = (n: number) => hash01(seed, 91, sideSign + 2, k, who, n)
          if (rand(1) > 0.24) continue
          const c = k * step - edge.along + (rand(2) - 0.5) * step * 0.7
          if (c < 9 || c > length - 9) continue
          const a = sampleAt(edge, chain, c)
          if (!inPart(e, a.seg)) continue
          const [low, high] = spanOf(c, sideSign)
          const width = high - low
          if (width < 3.0) continue
          const nearMedian = rand(3) < 0.38
          const halfV = 1.0 + rand(4) * 0.75
          const halfU = 4.2 + rand(5) * 3.4 // Includes long downstream tire streaks along +u
          const edgeOffset = nearMedian
            ? sideSign > 0
              ? low + halfV * 0.6
              : high - halfV * 0.6
            : sideSign > 0
              ? high - halfV * 0.6
              : low + halfV * 0.6
          const q = lateral(a, edgeOffset)
          add(PROC_DECAL.puddle, q.x, q.z, a.tx * dirSign, a.tz * dirSign, halfU, halfV)
        }
      }
    }
  })

  // 3. Puddles hugging viaduct pillar islands (Image 7), stretched along nearby traffic direction.
  if (islands.length) {
    const wantIsland = part?.islands ? new Set(part.islands) : null
    // Pre-sample major road directions for cheap nearest-direction lookup.
    const samples: { x: number; z: number; tx: number; tz: number }[] = []
    for (const edge of network.edges) {
      if (edge.rank > 1 || edge.points.length < 4) continue
      const p = edge.points
      for (let i = 0; i + 2 < p.length; i += 4) {
        const dx = p[i + 2] - p[i]
        const dz = p[i + 3] - p[i + 1]
        const l = Math.hypot(dx, dz) || 1
        samples.push({ x: (p[i] + p[i + 2]) * 0.5, z: (p[i + 1] + p[i + 3]) * 0.5, tx: dx / l, tz: dz / l })
      }
    }
    islands.forEach((isl, idx) => {
      if (!isl.pillar || (wantIsland && !wantIsland.has(idx))) return
      const rand = (n: number) => hash01(seed, 92, Math.round(isl.x * 2), Math.round(isl.z * 2), n)
      // Place puddles next to ~55% of pillar islands so they feel natural, not stamped on every pier.
      if (rand(1) > 0.55) return
      let ux = isl.dx,
        uz = isl.dz
      let best = Infinity
      for (const s of samples) {
        const d = (s.x - isl.x) ** 2 + (s.z - isl.z) ** 2
        if (d < best) {
          best = d
          ux = s.tx
          uz = s.tz
        }
      }
      // Compute island half-width across its local normal.
      const nx = -uz,
        nz = ux
      let minN = Infinity,
        maxN = -Infinity
      for (let i = 0; i < isl.ring.length; i += 2) {
        const d = (isl.ring[i] - isl.x) * nx + (isl.ring[i + 1] - isl.z) * nz
        if (d < minN) minN = d
        if (d > maxN) maxN = d
      }
      // Left-hand traffic: pick either side of the median/island and orient +u with that side's travel.
      const side = rand(2) < 0.5 ? 1 : -1
      const halfV = 1.05 + rand(3) * 0.7
      const halfU = 4.6 + rand(4) * 3.0
      const distOut = side > 0 ? maxN + halfV * 0.55 : minN - halfV * 0.55
      const travelSign = -side // Since nx = -uz, nz = ux points RIGHT of (ux, uz): +side is right-hand side of (ux, uz), where LHT moves -(ux, uz).
      const fx = ux * travelSign
      const fz = uz * travelSign
      // Shift puddle downstream so the pool hugs the pier and streaks trail past it.
      const x = isl.x + nx * distOut + fx * (halfU * 0.35)
      const z = isl.z + nz * distOut + fz * (halfU * 0.35)
      add(PROC_DECAL.puddle, x, z, fx, fz, halfU, halfV)
    })
  }

  return out
}
