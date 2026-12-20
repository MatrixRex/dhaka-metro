// Police phases, demand and queue length, all as pure functions of time (seconds since midnight).

import { hash } from './types.ts'
import type { Control, CreateControl, Junction, Link, Signal } from './types.ts'

/** Times each arm group is released in one super-cycle. */
const ROUNDS = 6
/** Opposite arms are released together if within this many degrees of straight across. */
const PAIR_TOLERANCE = 40
/** Arms this close in bearing are released together. */
const ABREAST = 20
/** Road surface one queued vehicle takes, m². Dhaka packing: several abreast, no lanes. */
const VEHICLE_AREA = 9
/** Vehicles per second released per metre of carriageway width. */
const DISCHARGE = 0.06
/** Queue history: full weight up to HISTORY / 2 seconds old, fading to nothing at HISTORY. */
const HISTORY = 600
const SPILL_HOPS = 3

type Plan = { id: number; groupOfArm: number[]; priority: boolean[] }
/** group -1: all stop. */
type Segment = { group: number; start: number; end: number }

function groupArms(junction: Junction, priorityArms: number[]): Plan {
  const arms = junction.arms.filter((a) => a.in >= 0).sort((a, b) => a.bearing - b.bearing)
  const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)
  // Side by side roads (a merged crossing has them) are one approach and move together.
  const approaches: (typeof arms)[] = []
  for (const arm of arms) {
    const own = approaches.find((g) => apart(g[0].bearing, arm.bearing) <= ABREAST)
    if (own) own.push(arm)
    else approaches.push([arm])
  }
  const pairs: { off: number; a: number; b: number }[] = []
  for (let i = 0; i < approaches.length; i++) {
    for (let j = i + 1; j < approaches.length; j++) {
      const off = 180 - apart(approaches[i][0].bearing, approaches[j][0].bearing)
      if (off <= PAIR_TOLERANCE) pairs.push({ off, a: i, b: j })
    }
  }
  pairs.sort((p, q) => p.off - q.off || p.a - q.a || p.b - q.b)
  const mate = new Map<number, number>()
  for (const { a, b } of pairs) {
    if (mate.has(a) || mate.has(b)) continue
    mate.set(a, b)
    mate.set(b, a)
  }
  const groupOfArm: number[] = junction.arms.map(() => -1)
  const priority: boolean[] = []
  approaches.forEach((approach, i) => {
    if (groupOfArm[approach[0].index] >= 0) return
    const members = mate.has(i) ? [...approach, ...approaches[mate.get(i)!]] : approach
    for (const m of members) groupOfArm[m.index] = priority.length
    priority.push(members.some((m) => priorityArms.includes(m.index)))
  })
  return { id: junction.id, groupOfArm, priority }
}

export const createControl: CreateControl = (graph, routes, params, hour): Control => {
  const { police, demand: rates, seed } = params
  const links = new Map(graph.links.map((l) => [l.id, l]))
  const junctions = new Map(graph.junctions.map((j) => [j.id, j]))
  const plans = new Map<number, Plan>()
  const schedules = new Map<string, Segment[]>()

  function planOf(junction: Junction): Plan {
    let plan = plans.get(junction.id)
    if (!plan) {
      plan = groupArms(junction, routes.priority.get(junction.id) ?? [])
      plans.set(junction.id, plan)
    }
    return plan
  }

  function bounds(plan: Plan, group: number): [number, number] {
    const mixed = plan.priority.includes(true) && plan.priority.includes(false)
    const f = !mixed ? 1 : plan.priority[group] ? police.priorityGreenFactor : police.priorityStopFactor
    return [police.minPhase * f, police.maxPhase * f]
  }

  const allStops = (plan: Plan) =>
    police.allStopChance > 0 ? Math.max(1, Math.round(ROUNDS * plan.priority.length * police.allStopChance)) : 0

  // The same for every cycle of a junction, so any time is found directly.
  function cycleLength(plan: Plan): number {
    let sum = 0
    for (let g = 0; g < plan.priority.length; g++) {
      const [lo, hi] = bounds(plan, g)
      sum += (lo + hi) / 2
    }
    return ROUNDS * sum + allStops(plan) * police.allStopSeconds
  }

  function schedule(plan: Plan, k: number): Segment[] {
    const key = `${plan.id}:${k}`
    const cached = schedules.get(key)
    if (cached) return cached

    const groups = plan.priority.length
    const phases: { group: number; lo: number; hi: number; d: number }[] = []
    for (let i = 0; i < ROUNDS * groups; i++) {
      const group = i % groups
      const [lo, hi] = bounds(plan, group)
      phases.push({ group, lo, hi, d: lo + hash(seed, plan.id, k, i, 2) * (hi - lo) })
    }
    // Stretch or squeeze towards the bounds so the phases add up to the fixed cycle length.
    let total = 0
    let target = 0
    let low = 0
    let high = 0
    for (const p of phases) {
      total += p.d
      target += (p.lo + p.hi) / 2
      low += p.d - p.lo
      high += p.hi - p.d
    }
    const room = total > target ? low : high
    const a = room > 0 ? (target - total) / room : 0
    for (const p of phases) p.d += a * (a > 0 ? p.hi - p.d : p.d - p.lo)

    // All-stop holds follow chosen phases; ones that would delay a priority group are less likely.
    const held = new Set(
      phases
        .map((_, i) => {
          const next = plan.priority[(i + 1) % groups]
          const mixed = plan.priority.includes(false)
          return { i, score: hash(seed, plan.id, k, i, 3) / (next && mixed ? police.priorityStopFactor : 1) }
        })
        .sort((x, y) => x.score - y.score)
        .slice(0, allStops(plan))
        .map((x) => x.i),
    )

    const segments: Segment[] = []
    let at = 0
    const push = (group: number, d: number) => {
      segments.push({ group, start: at, end: at + d })
      at += d
    }
    phases.forEach((p, i) => {
      push(p.group, p.d)
      if (held.has(i)) push(-1, police.allStopSeconds)
    })

    if (schedules.size > 4000) schedules.clear()
    schedules.set(key, segments)
    return segments
  }

  /** The segment holding t, with cycle number, position and seconds already spent in it. */
  function locate(plan: Plan, t: number) {
    const length = cycleLength(plan)
    const local = t + hash(seed, plan.id, 1) * length
    const k = Math.floor(local / length)
    const tau = local - k * length
    const segments = schedule(plan, k)
    let i = 0
    while (i < segments.length - 1 && tau >= segments[i].end) i++
    return { k, i, into: tau - segments[i].start }
  }

  function signal(junction: number, arm: number, t: number): Signal {
    const j = junctions.get(junction)
    if (!j || j.control === 'free') return 'go'
    const plan = planOf(j)
    const group = plan.groupOfArm[arm] ?? -1
    if (group < 0) return 'stop'
    const { k, i, into } = locate(plan, t)
    const segments = schedule(plan, k)
    if (segments[i].group === group) return 'go'
    if (into >= police.creepSeconds) return 'stop'
    const before = i > 0 ? segments[i - 1] : schedule(plan, k - 1).at(-1)!
    return before.group === group ? 'creep' : 'stop'
  }

  function demand(link: number, t: number): number {
    const l = links.get(link)
    if (!l) return 0
    const hours = ((((hour?.() ?? t / 3600) % 24) + 24) % 24)
    const h = Math.floor(hours)
    const a = rates.byHour[h % 24]
    const b = rates.byHour[(h + 1) % 24]
    return (rates.rankPerSecond[l.rank] ?? 0) * (a + (b - a) * (hours - h))
  }

  function widthOf(link: Link): number {
    const i = link.outer.length - 1
    return Math.max(2, link.outer[i] - link.inner[i])
  }

  /** Queue made by this link's own signal, not capped at its length. */
  function ownQueue(link: Link, t: number): number {
    const j = junctions.get(link.to)
    if (!j || j.control === 'free') return 0
    const arm = j.arms.find((a) => a.in === link.id)
    if (!arm) return 0
    const plan = planOf(j)
    const group = plan.groupOfArm[arm.index]
    const rate = demand(link.id, t)
    if (rate <= 0) return 0

    const past: { go: boolean; time: number }[] = []
    let { k, i, into } = locate(plan, t)
    let segments = schedule(plan, k)
    let age = 0
    let span = into
    while (age < HISTORY) {
      past.push({ go: segments[i].group === group, time: weight(age + span) - weight(age) })
      age += span
      if (--i < 0) {
        segments = schedule(plan, --k)
        i = segments.length - 1
      }
      span = segments[i].end - segments[i].start
    }

    const width = widthOf(link)
    const release = Math.max(DISCHARGE * width, rate * 1.25)
    let vehicles = 0
    for (let n = past.length - 1; n >= 0; n--) {
      const { go, time } = past[n]
      vehicles = Math.max(0, vehicles + (go ? rate - release : rate) * time)
    }
    return (vehicles * VEHICLE_AREA) / width
  }

  /** Weighted seconds of history between now and `age` seconds ago. */
  function weight(age: number): number {
    const half = HISTORY / 2
    if (age <= half) return age
    const x = Math.min(age, HISTORY) - half
    return half + x - (x * x) / (2 * half)
  }

  function downstream(link: Link): number[] {
    const j = junctions.get(link.to)
    if (!j) return link.next
    const arm = j.arms.find((a) => a.in === link.id)
    if (!arm) return []
    return j.moves
      .filter((m) => m.from === arm.index && m.turn !== 'uturn' && m.weight > 0)
      .map((m) => j.arms[m.to].out)
      .filter((id) => id >= 0)
  }

  function raw(link: Link, t: number, hops: number): number {
    let spill = 0
    if (hops > 0) {
      for (const id of downstream(link)) {
        const d = links.get(id)
        if (d && d !== link && id !== link.twin) spill = Math.max(spill, raw(d, t, hops - 1) - d.length)
      }
    }
    return ownQueue(link, t) + spill
  }

  function queue(link: number, t: number): number {
    const l = links.get(link)
    return l ? Math.min(l.length, raw(l, t, SPILL_HOPS)) : 0
  }

  return { signal, demand, queue }
}
