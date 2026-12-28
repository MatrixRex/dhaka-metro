// The drawn tracks that leave the line, as the viaduct planner takes them (plan-input.ts): each from
// its toe until it is clear of the line's deck and about two bays further. Pure.
import type { MetroGeometry, PlanLink, PlanTrack } from './plan-input.ts'
import { CLEAR } from './tracks.ts'
import { halfAt, TRACK, type Spread } from './spread.ts'
import { footOn, joinGeometry, type Yard } from './yard.ts'

const EVERY = 2
const PAST = 60
/** Further off the line's centre than any track is followed. */
const REACH = 60

export function branchTracks(yard: Yard, g: MetroGeometry, spreads: readonly Spread[] = []): PlanTrack[] {
  const out: PlanTrack[] = []
  for (const j of joinGeometry(yard, REACH, g.centre)) {
    if (typeof j.to !== 'number' || j.s.length < 2) continue
    const s: number[] = [g.chainage(j.toe)],
      u: number[] = [j.u0]
    let last = 0,
      stop = Infinity
    for (let i = 1; i < j.s.length && j.s[i] <= stop; i++) {
      const across = j.u0 + j.u[i]
      if (stop === Infinity && Math.abs(across) >= CLEAR + halfAt(spreads, g.chainage(j.toe + j.dir * j.s[i])) - TRACK) stop = j.s[i] + PAST
      if (j.s[i] - last < EVERY && i < j.s.length - 1) continue
      const chain = g.chainage(j.toe + j.dir * j.s[i])
      if ((chain - s[s.length - 1]) * j.dir <= 0.05) continue
      last = j.s[i]
      s.push(chain)
      u.push(Math.round(across * 1000) / 1000)
    }
    // One that never gets clear of the deck ends on it: at a buffer, or back on a running line.
    let ends: PlanTrack['stop']
    if (stop === Infinity) {
      const t = yard.tracks.get(j.id)!
      const other = t.leads.find((l) => l.end !== j.end)
      ends = other ? (typeof other.to === 'number' ? other.to : undefined) : t.ports ? undefined : 'buffer'
    }
    const twice = out.some((t) => t.id === j.id)
    // and is the line's once
    if (twice && ends !== undefined) continue
    // A track joined to the line at both ends leaves it twice.
    const id = j.end === 'end' && twice ? `${j.id}:end` : j.id
    out.push({ id, to: j.to, dir: j.dir, s, u, ...(ends !== undefined && { stop: ends }) })
  }
  return out
}

/** The links with an end on a running line, each by the chainages of its two ends. */
export function planLinks(yard: Yard, g: MetroGeometry): PlanLink[] {
  return [...yard.links.values()].flatMap((l): PlanLink[] => {
    const curve = l.routes[0]?.curve
    if (!curve || (typeof l.from !== 'number' && typeof l.to !== 'number')) return []
    const at = (i: number) => Math.round(g.chainage(footOn(g.centre, curve.xz[2 * i], curve.xz[2 * i + 1]).s) * 50) / 50
    const s0 = at(0),
      s1 = at(curve.xz.length / 2 - 1)
    return [s0 < s1 ? { id: l.id, kind: l.kind, from: l.from, to: l.to, s0, s1 } : { id: l.id, kind: l.kind, from: l.to, to: l.from, s0: s1, s1: s0 }]
  })
}
