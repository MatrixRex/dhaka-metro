// The metro layers as the game is baked from them until it has island platforms (phase 6 deletes
// this): islands become side stations, and what stands on a widened deck is left out. Pure.
import type { MetroLink, MetroPoint, MetroSpan, MetroStation, MetroTrack } from '../worldmap/types.ts'
import { heightAt } from './height.ts'
import { frameAt, type Sampled } from './spline.ts'
import { halfAt, TRACK } from './spread.ts'
import { EDGE } from './tracks.ts'
import { portsOf } from './ports.ts'
import { footOn, layYard } from './yard.ts'
import { lineSpreads } from './plan-input.ts'
import { lineCurve } from './yard-edit.ts'

export type GameLayers = { stations: MetroStation[]; tracks: MetroTrack[]; links: MetroLink[]; /** what was left out or changed, a line each */ left: string[] }

export function forGame({ points, spans, stations, tracks = [], links = [] }: { points: readonly MetroPoint[]; spans: readonly MetroSpan[]; stations: readonly MetroStation[]; tracks?: readonly MetroTrack[]; links?: readonly MetroLink[] }): GameLayers {
  const islands = stations.filter((s) => s.kind === 'island' && !s.model)
  const side = stations.map((s) => {
    if (!islands.includes(s)) return s
    const { split, ...rest } = s
    return { ...rest, kind: 'side' as const }
  })
  const left = islands.map((s) => `${s.en}: island in the map, side platforms in the game until phase 6`)
  const line = islands.length && (tracks.length || links.length) ? lineCurve(points, spans, stations) : undefined
  if (!line) return { stations: side, tracks: [...tracks], links: [...links], left }
  const { spreads, chainage } = lineSpreads(points, spans, stations)
  const yard = layYard(tracks, undefined, line, true, links, portsOf(stations, line))
  /** Whether a curve runs on the deck where a station has it widened. */
  const onSpread = (c: Sampled) => {
    for (let s = 0; s <= c.length; s += 4) {
      const i = Math.round(s / c.step)
      const f = footOn(line, c.xz[2 * i], c.xz[2 * i + 1])
      const half = halfAt(spreads, chainage(f.s))
      if (half < TRACK + 0.05 || Math.abs(f.along) > 1 || Math.abs(f.u) > half + EDGE.lone) continue
      // one that passes below stays
      if (Math.abs(heightAt(c, i * c.step) - heightAt(line, f.s)) < 3) return true
    }
    return false
  }
  const gone = new Set<string>()
  for (const [id, t] of yard.tracks) if (onSpread(t.curve)) gone.add(id)
  for (const [id, l] of yard.links) if (l.routes.some((r) => onSpread(r.curve))) gone.add(id)
  // and what joins any of those
  for (let more = true; more; ) {
    more = false
    const add = (id: string) => {
      gone.add(id)
      more = true
    }
    for (const t of tracks) if (!gone.has(t.id) && [t.start, t.end].some((j) => typeof j?.to === 'string' && gone.has(j.to))) add(t.id)
    for (const l of links) if (!gone.has(l.id) && [l.from, l.to].some((to) => typeof to === 'string' && gone.has(to))) add(l.id)
  }
  left.push(...[...gone].map((id) => `${id} lies on a widened deck: left out of the game until phase 6`))
  return { stations: side, tracks: tracks.filter((t) => !gone.has(t.id)), links: links.filter((l) => !gone.has(l.id)), left }
}
