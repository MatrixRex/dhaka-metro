// The drawn tracks above the bank: girders on a solid ramp or on piers, the track on their decks and
// the closed end of the bank below (yard-bays.ts decides what goes where). It comes as parts, each
// at a place with a number for what it shows, for the yard to gather into its cells; heights as in
// the viaduct kit (ground y = -14). Groups used: 'girder', 'piers', 'track'.
import * as T from 'three'
import { girderRun, ramp, seal } from './girder'
import { DIM, V } from './kit'
import type { GirderRun } from './layout'
import type { VCtx } from './lod'
import type { Path } from './path'
import { support } from './piers'
import { commonBox, singleBox } from './sections'
import { seamed, type Seam } from './yard-handover.ts'
import { pathMapper, stationsBetween, type Mapper } from './sweep'
import { baseplates, GAUGE_HALF, plinthRail } from './track'
import type { Support } from './types'
import { crossAt, halfOf, planDecks, subtract, type DeckBay, type DeckPier, type Decks, type Interval, type YardZone } from './yard-bays.ts'
import { heightAt, RAIL_HEIGHT } from '../metro/height.ts'
import { frameAt } from '../metro/spline.ts'
import type { Yard, YardTrack } from '../metro/yard.ts'

export * from './yard-bays.ts'

export type StructurePart = {
  /** where it belongs, for the cell */
  x: number
  z: number
  /** changes when what it draws changes */
  sign: number
  /** into `ctx`, at its level, about (ox, 0, oz) */
  draw(ctx: VCtx, ox: number, oz: number): void
}

export type Structures = Decks & {
  parts: StructurePart[]
  /** the parts of a..b of a track that lie on the bank: rails, ballast and sleepers go there only */
  bankRuns(id: string, a: number, b: number): Interval[]
  onDeck(id: string, s: number): boolean
}

/** The bank's top half-width, its top under the rail head and its batter, as in yard-build.ts. */
const TOP = 1.6,
  UNDER = 0.2,
  BATTER = 1.5
const GAP = DIM.jointGap / 2

/** A deck rail's mapper where a turnout zone ends on it, sheared onto the zone's end plane, and what that shows. */
export type DeckRails = {
  map(t: YardTrack, side: 0 | 1, a: number, b: number, ox: number, oz: number): Mapper
  sign(id: string, a: number, b: number): number[]
}

function pathOf(t: YardTrack, ox: number, oz: number, seams?: readonly Seam[]): Path {
  return {
    frame(s, out = { x: 0, y: 0, z: 0, dx: 0, dz: -1 }) {
      const f = seamed(t, s, seams)
      out.x = f.x - ox
      out.y = heightAt(t.curve, s) - RAIL_HEIGHT
      out.z = f.z - oz
      out.dx = f.dx
      out.dz = f.dz
      return out
    },
  }
}

function signOf(...values: (number | string)[]): number {
  let h = 2166136261
  for (const v of values)
    if (typeof v === 'number') h = Math.imul(h ^ Math.round(v * 100), 16777619)
    else for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619)
  return h
}

/** The course of a track from a to b, for a sign. */
function course(t: YardTrack, a: number, b: number): number[] {
  const out = [a, b]
  for (let i = 0; i <= 10; i++) {
    const s = a + ((b - a) * i) / 10,
      f = frameAt(t.curve, s)
    out.push(f.x, f.z, heightAt(t.curve, s))
  }
  return out
}

function girderOf(bay: DeckBay): GirderRun {
  return {
    a: bay.a,
    b: bay.b,
    from: bay.a + (bay.joinA ? GAP : 0),
    to: bay.b - (bay.joinB ? GAP : 0),
    capA: true,
    capB: true,
    params: (s) => {
      const c = crossAt(bay, s),
        mid = (c.l + c.r) / 2
      if (!bay.shared) return singleBox(mid)
      const e = halfOf(bay, c)
      return { ...commonBox(), c: mid, e, b: e - 2.485, w: e - 1.485 }
    },
  }
}

function bayPart(yard: Yard, decks: Decks, bay: DeckBay, seed: number, deckRails?: DeckRails, seams?: ReadonlyMap<string, Seam[]>): StructurePart {
  const owner = yard.tracks.get(bay.owner)!
  const mid = frameAt(owner.curve, (bay.a + bay.b) / 2)
  // Does a girder of the same owner and section meet this end? (`band`: of that band only.)
  const sameAt = (s: number, band?: DeckBay['band']) => {
    const at = crossAt(bay, s)
    return decks.bays.some((o) => {
      if (o === bay || o.owner !== bay.owner || (band && o.band !== band) || o.shared !== bay.shared) return false
      if (Math.abs(o.a - s) > 0.01 && Math.abs(o.b - s) > 0.01) return false
      const c = crossAt(o, s)
      return Math.abs(c.l - at.l) < 0.01 && Math.abs(c.r - at.r) < 0.01
    })
  }
  // A ramp runs on into the next without a face between. A seal of one section would show beside another.
  const caps: [boolean, boolean] = bay.band === 'ramp' ? [!sameAt(bay.a, 'ramp'), !sameAt(bay.b, 'ramp')] : [true, true]
  const sealed = bay.joinA && sameAt(bay.a)
  return {
    x: mid.x,
    z: mid.z,
    sign: signOf(
      bay.owner,
      bay.band,
      +bay.joinA,
      +bay.joinB,
      +caps[0],
      +caps[1],
      +bay.shared,
      +sealed,
      seed,
      ...course(owner, bay.a, bay.b),
      ...[bay.owner, ...bay.members.map((m) => m.id)].flatMap((id) => (seams?.get(id) ?? []).flatMap((e) => [e.s, e.x, e.z, e.dx, e.dz])),
      ...bay.cross.flatMap((c) => [c.l, c.r]),
      ...bay.members.flatMap((m) => [m.id, ...m.rails.flat(), ...m.rails.flatMap(([a, b]) => deckRails?.sign(m.id, a, b) ?? []), ...course(yard.tracks.get(m.id)!, m.a, m.b)]),
    ),
    draw(ctx, ox, oz) {
      const path = pathOf(owner, ox, oz, seams?.get(owner.id)),
        g = girderOf(bay)
      ctx.group = 'girder'
      girderRun(ctx, path, g, seed)
      if (bay.band === 'ramp') ramp(ctx, path, { ...g, from: bay.a, to: bay.b }, caps)
      if (sealed && ctx.lod < 2) seal(ctx, path, g)
      ctx.group = 'track'
      for (const m of bay.members) {
        const t = yard.tracks.get(m.id)!,
          own = pathOf(t, ox, oz, seams?.get(t.id)),
          map = pathMapper(own)
        for (const [a, b] of m.rails) {
          const st = stationsBetween(a, b, [2, 4, 8][ctx.lod])
          const ends: [boolean, boolean] = [a < 1e-3, b > t.curve.length - 1e-3]
          for (const side of [0, 1] as const) plinthRail(ctx, deckRails?.map(t, side, a, b, ox, oz) ?? map, () => (side ? GAUGE_HALF : -GAUGE_HALF), st, ends)
          baseplates(ctx, own, a, b, () => 0)
        }
      }
    },
  }
}

function pierPart(yard: Yard, pier: DeckPier): StructurePart {
  const t = yard.tracks.get(pier.owner)!
  const us = pier.bearings.map((b) => b.u)
  return {
    x: pier.x,
    z: pier.z,
    sign: signOf(pier.owner, pier.s, heightAt(t.curve, pier.s), pier.x, pier.z, ...pier.bearings.flatMap((b) => [b.s, b.u, b.depth])),
    draw(ctx, ox, oz) {
      const sup: Support = {
        s: pier.s,
        kind: 'common',
        pier: 'street',
        legs: 2,
        joint: true,
        piece: 0,
        choice: 'auto',
        bearings: pier.bearings.map((b) => ({ s: b.s, u: b.u, y: DIM.deckTop - b.depth, w: 0.8 })),
      }
      // Past this one head would reach too far: a frame.
      support(ctx, pathOf(t, ox, oz), sup, null, Math.max(...us) - Math.min(...us) > 12 ? 'portal' : 'auto')
    },
  }
}

/** The bank's end where the track goes on to a deck; dir +1 when the bank is before s. */
function endPart(t: YardTrack, s: number, dir: 1 | -1): StructurePart {
  const f = frameAt(t.curve, s),
    h = heightAt(t.curve, s)
  return {
    x: f.x,
    z: f.z,
    sign: signOf('end', t.id, s, f.x, f.z, h, dir),
    draw(ctx, ox, oz) {
      const map = pathMapper(pathOf(t, ox, oz))
      const top = Math.max(-UNDER, 0.05 - h),
        foot = TOP + BATTER * (top + h)
      const face = (
        [
          [foot, -h],
          [TOP, top],
          [-TOP, top],
          [-foot, -h],
        ] as const
      ).map(([u, y]) => map(s, u, y, new T.Vector3()))
      ctx.group = 'track'
      ctx.anchor = 0
      // In this order it faces back along the track.
      ctx.poly(dir > 0 ? face.reverse() : face, V.ballast)
    },
  }
}

/** Everything of the yard that stands above the bank. Rails of zone tracks are left to the turnout plan. */
export function planStructures(yard: Yard, zones: readonly YardZone[] = [], gone?: ReadonlyMap<string, readonly Interval[]>, deckRails?: DeckRails, seams?: ReadonlyMap<string, Seam[]>): Structures {
  const decks = planDecks(yard, zones, gone)
  const parts = decks.bays.map((bay, i) => bayPart(yard, decks, bay, signOf(bay.owner) + i, deckRails, seams))
  for (const pier of decks.piers) parts.push(pierPart(yard, pier))
  for (const [id, list] of decks.deck) {
    const t = yard.tracks.get(id)!
    if (t.link) continue
    for (const [a, b] of list) {
      if (a > 0.01) parts.push(endPart(t, a, 1))
      if (b < t.curve.length - 0.01) parts.push(endPart(t, b, -1))
    }
  }
  return {
    ...decks,
    parts,
    bankRuns: (id, a, b) => subtract([a, b], decks.deck.get(id) ?? []).filter(([p, q]) => q - p > 0.01),
    onDeck: (id, s) => (decks.deck.get(id) ?? []).some(([a, b]) => s >= a - 0.01 && s <= b + 0.01),
  }
}
