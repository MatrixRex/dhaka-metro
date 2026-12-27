// The drawn tracks that leave the line, as the viaduct planner takes them (plan-input.ts): each from
// its toe until it is clear of the line's deck and about two bays further. Pure.
import type { MetroGeometry, PlanTrack } from './plan-input.ts'
import { CLEAR } from './tracks.ts'
import { joinGeometry, type Yard } from './yard.ts'

const EVERY = 2
const PAST = 60
/** Further off the line's centre than any track is followed. */
const REACH = 60

export function branchTracks(yard: Yard, g: MetroGeometry): PlanTrack[] {
  const out: PlanTrack[] = []
  for (const j of joinGeometry(yard, REACH)) {
    if (typeof j.to !== 'number' || j.s.length < 2) continue
    const s: number[] = [g.chainage(j.toe)],
      u: number[] = [j.u0]
    let last = 0,
      stop = Infinity
    for (let i = 1; i < j.s.length && j.s[i] <= stop; i++) {
      const across = j.u0 + j.u[i]
      if (stop === Infinity && Math.abs(across) >= CLEAR) stop = j.s[i] + PAST
      if (j.s[i] - last < EVERY && i < j.s.length - 1) continue
      const chain = g.chainage(j.toe + j.dir * j.s[i])
      if ((chain - s[s.length - 1]) * j.dir <= 0.05) continue
      last = j.s[i]
      s.push(chain)
      u.push(Math.round(across * 1000) / 1000)
    }
    // A track joined to the line at both ends leaves it twice.
    const id = j.end === 'end' && out.some((t) => t.id === j.id) ? `${j.id}:end` : j.id
    out.push({ id, to: j.to, dir: j.dir, s, u })
  }
  return out
}
