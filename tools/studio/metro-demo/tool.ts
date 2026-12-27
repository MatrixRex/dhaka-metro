// The Tracks mode's plain names, the overlay both views draw over the line, and the placement
// tools: what a click would add where the pointer is, before anything is added. Pure.
import { nearest } from '../../../src/metro/spline.ts'
import type { ExtraTrack, LaidTrack, TrackEnd, TrackLayout, TrackPoint, TrackRef } from '../../../src/metro/tracks.ts'
import { at, derive } from './edit.ts'
import { addLink, layoutOf, type DemoModel } from './model.ts'

export type ToolKind = 'track' | 'cross' | 'scissors'
/** A click of the track tool: on an existing track it joins it. */
export type Click = { at: number; u: number; on: TrackRef | null }
export type Overlay = { lines: { pts: { x: number; z: number }[]; colour: string; width: number; dashed?: boolean }[]; labels: { x: number; z: number; text: string; colour: string }[] }
export type Placement = { overlay: Overlay; status: 'ok' | 'warn' | 'bad'; text: string; next: DemoModel | null }

export const COLOUR = { left: '#4db8ff', right: '#7ee081', cross: '#f4f4f5', hover: '#00e5ff', ok: '#00e5ff', warn: '#ffd23f', bad: '#ff5c5c' }
const EXTRA = ['#ff9a2e', '#ff6bd0', '#ffd23f', '#b28dff', '#ff7a6b', '#5eead4']

const letter = (i: number) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : '')

/** L and R for the running lines, A, B… for extra tracks, X1, X2… for crossovers. */
export function labelOf(m: DemoModel, ref: TrackRef) {
  if (ref === 0) return 'L'
  if (ref === 1) return 'R'
  const t = m.tracks.findIndex((q) => q.id === ref)
  if (t >= 0) return letter(t)
  const l = m.links.findIndex((q) => q.id === ref)
  return l >= 0 ? `X${l + 1}` : ref
}

export function colourOf(m: DemoModel, ref: TrackRef) {
  if (ref === 0) return COLOUR.left
  if (ref === 1) return COLOUR.right
  const t = m.tracks.findIndex((q) => q.id === ref)
  return t >= 0 ? EXTRA[t % EXTRA.length] : COLOUR.cross
}

/** A layout warning with the names the views show. */
export const plain = (m: DemoModel, warning: string) =>
  warning
    .replace(/\bline ([01])\b/g, (_, k) => `track ${k === '0' ? 'L' : 'R'}`)
    .replace(/\b(track|crossover) ([a-zA-Z]\w*)\b/g, (all, kind, id) => (m.tracks.some((t) => t.id === id) || m.links.some((l) => l.id === id) ? `${kind} ${labelOf(m, id)}` : all))

/** World points of a laid track between s0 and s1. */
export function path(m: DemoModel, t: LaidTrack, s0 = t.s0, s1 = t.s1) {
  const c = derive(m).curve
  const n = Math.max(1, Math.ceil((s1 - s0) / 3))
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = s0 + ((s1 - s0) * i) / n,
      p = at(c, s, t.u(s))
    return { x: p.x, z: p.z }
  })
}

/** The pointer in the line's own terms. */
function along(m: DemoModel, x: number, z: number) {
  const d = derive(m)
  const n = nearest(d.curve, x, z)
  return { s: n.s, at: Math.round((n.s - d.centre) * 2) / 2, u: Math.round(n.side * n.d * 10) / 10 }
}

/** The running lines and extra tracks passing s, left to right. */
const passing = (layout: TrackLayout, s: number) => layout.tracks.filter((t) => !t.link && s >= t.s0 - 0.5 && s <= t.s1 + 0.5).sort((a, b) => a.u(s) - b.u(s))

/** The track (running line, extra track or, if asked, crossover) within `tol` metres. */
export function trackAt(m: DemoModel, x: number, z: number, tol: number, links = false): LaidTrack | null {
  const p = along(m, x, z)
  let best = tol,
    hit: LaidTrack | null = null
  for (const t of derive(m).layout.tracks) {
    if ((!links && t.link) || p.s < t.s0 - 0.5 || p.s > t.s1 + 0.5) continue
    const gap = Math.abs(t.u(p.s) - p.u)
    if (gap < best) {
      best = gap
      hit = t
    }
  }
  return hit
}

const freeId = (used: { id: string }[], prefix: string) => {
  let i = 1
  while (used.some((x) => x.id === `${prefix}${i}`)) i++
  return `${prefix}${i}`
}
const where = (at: number) => `${Math.abs(Math.round(at))} m ${at < 0 ? 'north' : 'south'} of the station`
export { where }

const layoutFor = (m: DemoModel) => layoutOf(m, derive(m).curve, derive(m).centre)

/** Why the new turnouts of `ids` are no good, if they are not; a bend alone is only a caution. */
function verdict(next: DemoModel, layout: TrackLayout, ids: string[]) {
  const own = layout.warnings.filter((w) => ids.some((id) => new RegExp(`(track|crossover) ${id}\\b`).test(w)))
  const bad = own.find((w) => !w.includes('turnout on a curve') && !w.includes('centres only') && !w.includes('bends to a radius') && !w.includes('not parallel'))
  const missing = ids.find((id) => !layout.tracks.some((t) => t.id === id))
  const clean = (w: string) =>
    /not parallel/.test(w)
      ? 'the tracks are spreading apart or closing in here'
      : /past the end of a track/.test(w)
        ? 'a track ends too soon here'
        : plain(next, w)
            .replace(/^(track|crossover) [^:]+: /, '')
            .replace(', not built', '')
  if (missing || bad) return { status: 'bad' as const, why: clean(bad ?? own[0] ?? 'does not fit here') }
  return own.length ? { status: 'warn' as const, why: clean(own[0]) } : { status: 'ok' as const, why: '' }
}

/** Another turnout already uses one of these tracks on this stretch. */
const busy = (layout: TrackLayout, tracks: TrackRef[], s0: number, s1: number) => layout.joins.some((j) => (tracks.includes(j.a) || tracks.includes(j.b)) && j.s0 < s1 - 0.5 && j.s1 > s0 + 0.5)

/** What a crossover or scissors would look like with its start where the pointer is. */
export function planCross(m: DemoModel, kind: 'cross' | 'scissors', x: number, z: number): Placement | null {
  const d = derive(m),
    p = along(m, x, z)
  const here = passing(d.layout, p.s)
  const none: Overlay = { lines: [], labels: [] }
  if (here.length < 2) return { overlay: none, status: 'bad', text: 'There is only one track here', next: null }
  if (Math.abs(p.u) > Math.max(...here.map((t) => Math.abs(t.u(p.s)))) + 8) return null
  // the track nearest the pointer, across to its neighbour on the pointer's side
  let i = 0
  for (let k = 1; k < here.length; k++) if (Math.abs(here[k].u(p.s) - p.u) < Math.abs(here[i].u(p.s) - p.u)) i = k
  let j = p.u >= here[i].u(p.s) ? i + 1 : i - 1
  if (j < 0) j = 1
  if (j >= here.length) j = here.length - 2
  const from = here[i].id,
    to = here[j].id
  let start = p.at
  // beside the opposite crossover it lines up with it, and the two make a scissors
  const partner = m.links.find((l) => l.from === to && l.to === from && Math.abs(l.at - start) < 6)
  if (kind === 'cross' && partner) start = partner.at
  let next = addLink(m, from, to, start)
  const ids = [next.links[next.links.length - 1].id]
  if (kind === 'scissors') {
    next = addLink(next, to, from, start)
    ids.push(next.links[next.links.length - 1].id)
  }
  const layout = layoutFor(next)
  let { status, why } = verdict(next, layout, ids)
  const made = layout.tracks.filter((t) => ids.includes(t.id as string))
  const s0 = d.centre + start,
    s1 = Math.max(s0 + 40, ...made.map((t) => t.s1))
  const half = m.station.length / 2
  if (status !== 'bad' && s0 < d.centre + half && s1 > d.centre - half) [status, why] = ['bad', 'it would run into the station']
  if (status !== 'bad' && !partner && busy(d.layout, [from, to], s0, s1)) [status, why] = ['bad', 'another turnout is already here']
  const names = `${labelOf(m, from)} ${kind === 'scissors' ? 'and' : 'to'} ${labelOf(m, to)}`
  const title = kind === 'scissors' ? `Scissors between ${names}` : `Crossover ${names}, going south`
  const colour = COLOUR[status]
  const lines: Overlay['lines'] = made.map((t) => ({ pts: path(next, t), colour, width: 1.4 }))
  if (!made.length) {
    // a straight stand-in shows what was meant
    const a = at(d.curve, s0, here[i].u(s0)),
      b = at(d.curve, Math.min(d.curve.length, s1), here[j].u(Math.min(d.curve.length, s1)))
    lines.push({ pts: [a, b], colour, width: 1, dashed: true })
  }
  const tip = at(d.curve, s0, here[i].u(s0))
  lines.push({ pts: [at(d.curve, s0, here[i].u(s0) - 1.6), at(d.curve, s0, here[i].u(s0) + 1.6)], colour, width: 0.8 })
  const text = status === 'bad' ? `${title}: ${why}` : `${title}, starting ${where(start)}${why ? ` (${why})` : ''}`
  return { overlay: { lines, labels: [{ x: tip.x, z: tip.z, text: status === 'bad' ? `No: ${why}` : title, colour }] }, status, text, next: status === 'bad' ? null : next }
}

/** The extra track the clicks so far describe, or why they do not make one yet. */
export function trackFrom(m: DemoModel, clicks: Click[]): { next: DemoModel; id: string } | string {
  if (clicks.length < 2) return 'click at least two places'
  const way = Math.sign(clicks[1].at - clicks[0].at)
  if (clicks.some((c, i) => i && Math.sign(c.at - clicks[i - 1].at) !== way)) return 'keep going the same way along the line'
  const run = way > 0 ? clicks : [...clicks].reverse()
  const first = run[0],
    last = run[run.length - 1]
  const own = run.filter((c) => c.on === null)
  if (!own.length) return 'put a point beside the tracks, not only on them'
  const id = freeId(m.tracks, 'x')
  const end = (c: Click, near: Click): TrackEnd => (c.on !== null ? { kind: 'join', to: c.on, at: c.at } : { kind: 'buffer', at: near.at })
  const points: TrackPoint[] = own.map((c) => ({ at: c.at, u: c.u, carry: Math.abs(c.u) < 9 ? 'deck' : 'single' }))
  const track: ExtraTrack = { id, points, start: end(first, own[0]), end: end(last, own[own.length - 1]) }
  return { next: { ...m, tracks: [...m.tracks, track] }, id }
}

/** A click as the track tool takes it: snapped to the track it lands on. */
export function clickAt(m: DemoModel, x: number, z: number, tol: number): Click {
  const p = along(m, x, z)
  const on = trackAt(m, x, z, tol)
  return { at: p.at, u: on ? Math.round(on.u(p.s) * 10) / 10 : p.u, on: on ? on.id : null }
}

/** The track being drawn, with the pointer as its next place. */
export function planTrack(m: DemoModel, clicks: Click[], pointer: Click | null): Placement {
  const d = derive(m)
  const all = pointer && !clicks.some((c) => Math.abs(c.at - pointer.at) < 1.5) ? [...clicks, pointer] : clicks
  const spot = (c: Click) => at(d.curve, d.centre + c.at, c.u)
  const made = trackFrom(m, all)
  let status: Placement['status'] = 'ok',
    why = '',
    next: DemoModel | null = null
  const lines: Overlay['lines'] = []
  if (typeof made === 'string') {
    status = all.length < 2 ? 'ok' : 'bad'
    why = all.length < 2 ? '' : made
  } else {
    const layout = layoutFor(made.next)
    ;({ status, why } = verdict(made.next, layout, [made.id]))
    const laid = layout.tracks.find((t) => t.id === made.id)
    if (laid) lines.push({ pts: path(made.next, laid), colour: COLOUR[status], width: 1.4 })
    if (status !== 'bad') next = made.next
  }
  if (!lines.length && all.length > 1) lines.push({ pts: all.map(spot), colour: COLOUR[status], width: 1, dashed: true })
  for (const c of clicks) {
    const p = spot(c)
    lines.push({ pts: [at(d.curve, d.centre + c.at - 1.2, c.u), at(d.curve, d.centre + c.at + 1.2, c.u)], colour: COLOUR[status], width: 2.4 })
    if (c.on !== null) lines.push({ pts: [p, at(d.curve, d.centre + c.at, c.u + 2)], colour: COLOUR[status], width: 0.8 })
  }
  const labels: Overlay['labels'] = []
  if (pointer) {
    const p = spot(pointer)
    const note = status === 'bad' ? `No: ${why}` : pointer.on !== null ? (clicks.length ? `joins ${labelOf(m, pointer.on)}` : `branches from ${labelOf(m, pointer.on)}`) : clicks.length ? 'next point' : 'start here (buffer stop)'
    labels.push({ x: p.x, z: p.z, text: note, colour: COLOUR[status] })
  }
  const text = !clicks.length
    ? 'New track: click to start it. Click on a track to branch from it. Esc or right-click stops.'
    : status === 'bad'
      ? `Not possible: ${why}. Esc or right-click stops.`
      : 'New track: click the next point, or click a track to join it. Enter or double-click ends with a buffer stop. Backspace removes the last point, Ctrl-click any point. Esc stops.'
  return { overlay: { lines, labels }, status, text, next }
}
