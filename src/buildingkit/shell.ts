// The cheap forms of a kit building: the distant level of detail (walls, one card an opening, sign boards, no goods)
// and the plain sides and backs that every level in the game uses. Colours follow the floor modules' own picks.
import { Rng, hashSeed } from '../buildinggen/rng.ts'
import { KIND } from '../shopgen/kinds.ts'
import type { Kit, Look } from '../shopgen/kit/ctx.ts'
import { BASE_ATLAS, layerOf, openShop, roof, sideFrame, type Layers } from './assemble.ts'
import { BANKS } from './floors/bank.ts'
import { building, GLASS } from './floors/common.ts'
import { SHOP_KITS } from './shops/index.ts'
import { type BayPlan, type BuildingPlan, type EdgePlan, type FloorUse, type Trade } from './types.ts'

type Origin = { x: number; y: number; z: number }

/** What a shop's opening looks like from across the road: mostly shadow and the goods' own colour. */
const INSIDE: Record<Trade, string> = { grocery: '#6a543c', food: '#5c4434', pharmacy: '#8d9a96', mobile: '#56657a', hardware: '#4c4a44', glassfront: '#5d6b70' }

const flat = (colour: string, extra: Look = {}): Look => ({ colour, lit: 0, ...extra })

function pane(kit: Kit, x0: number, x1: number, y0: number, y1: number, z: number, type: number, colour: string, seed: number, cell = 0) {
  kit.b.card(x0, x1, y0, y1, z, { kind: KIND.glass, tint: type, colour, data: cell, seed, lit: 0 })
}

/** The wall of a whole side, ground to parapet. */
function sideWall(plan: BuildingPlan, edge: EdgePlan, kit: Kit, top: number, from = 0) {
  const half = edge.length / 2
  kit.wall(-half, half, from, top, 0, plan.style.surface, plan.style.wall, { lit: 0 })
}

const topOf = (plan: BuildingPlan) => plan.lift + plan.groundH + plan.floors.length * plan.floorH

/** A side or back: painted wall, a window or two a bay, its sunshade near to. No rooms, no grilles. */
export function plainSide(plan: BuildingPlan, edge: EdgePlan, origin: Origin, kit: Kit) {
  const b = kit.b
  b.unit = 0
  const f = sideFrame(edge, origin)
  const mid = f.at(edge.length / 2)
  const top = topOf(plan)
  b.placed(mid.x, origin.y, mid.z, f.yaw, () => {
    sideWall(plan, edge, kit, top)
    const half = edge.length / 2
    for (const bay of edge.bays) {
      if (bay.width < 1.7) continue
      const x = bay.x - half
      const w = Math.min(1.3, bay.width - 0.9)
      for (let i = 0; i <= plan.floors.length; i++) {
        const y = plan.lift + (i ? plan.groundH + (i - 1) * plan.floorH : 0)
        // some bays are blank, most have a window
        const r = hashSeed(bay.seed, 'side', i)
        if (r % 5 === 0) continue
        pane(kit, x - w / 2, x + w / 2, y + 1.05, y + 2.3, 0.015, GLASS.home, '#9b9e9a', (r % 997) / 997)
        if (!kit.near) continue
        kit.block(x - w / 2 - 0.08, x + w / 2 + 0.08, y + 2.36, y + 2.43, 0, 0.14, 'plaster', plan.style.trim, { lit: 0 }, 'ftb')
        for (let k = 1; k < 5; k++) b.card(x - w / 2 + (w * k) / 5 - 0.012, x - w / 2 + (w * k) / 5 + 0.012, y + 1.05, y + 2.3, 0.03, flat(plan.style.grille))
      }
    }
  })
}

/** Each use's colours, picked as its floor module picks them. */
function dress(plan: BuildingPlan, use: FloorUse): { wall: string; glass: string; band?: string } {
  if (use === 'showroom') {
    const r = building(plan.style, 'showroom')
    const brand = r.pick(['#1b55c4', '#d4202c', '#0d8f6a', '#f07c14', '#6a2bb0'])
    return { wall: r.pick(['#e4e3de', '#2b2f36', '#b9bdc0']), glass: brand, band: brand }
  }
  if (use === 'bank') {
    const r = building(plan.style, 'bank')
    const bank = r.pick(BANKS)
    return { wall: r.pick(['#c9cbc8', '#d8d2c2', '#9ea4a8']), glass: bank.film, band: bank.band }
  }
  if (use === 'office') {
    const r = building(plan.style, 'office')
    r.chance(0.6)
    const film = r.pick(['#3f7f80', '#44627e', '#5a6a70', '#4d7a68'])
    return { wall: r.chance(0.5) ? plan.style.accent : plan.style.wall, glass: film }
  }
  if (use === 'market') {
    const r = building(plan.style, 'market')
    const film = r.pick(['#2f63b0', '#2c8f86', '#9a7a3c', '#3f8a52', '#3a4f9c'])
    r.pick([film, film, '#2c8f86', '#44607c'])
    return { wall: r.chance(0.5) ? r.pick(['#d5d2c8', '#b9bec0']) : plan.style.wall, glass: film }
  }
  return { wall: plan.style.wall, glass: '#9b9e9a' }
}

function upperBay(plan: BuildingPlan, kit: Kit, use: FloorUse, bay: BayPlan, x: number, y: number, floor: number) {
  const b = kit.b
  const w = bay.width / 2
  const h = plan.floorH
  const rng = new Rng(hashSeed(bay.seed, 'floor', floor) % 1000000)
  const d = dress(plan, use)
  if (use === 'residential') {
    if (bay.width > 1.9 && rng.chance(0.4)) {
      // a veranda: the dark of it, and the parapet or rail across
      b.card(x - w + 0.14, x + w - 0.14, y + 0.16, y + 2.72, 0.02, flat('#35302b'))
      b.card(x - w + 0.1, x + w - 0.1, y + 0.16, y + 1.05, 0.05, flat(rng.chance(0.5) ? plan.style.trim : plan.style.grille))
      if (rng.chance(0.5)) b.card(x - w * 0.5, x + w * 0.3, y + 0.55, y + 1.1, 0.07, flat(rng.pick(['#b8323c', '#d8d3c6', '#2f5e8f', '#d99a2b', '#3d7a52'])))
      return
    }
    const ww = Math.min(bay.width - 0.7, rng.pick([1.2, 1.5, 1.8, 2.1]))
    if (ww < 0.4) return
    pane(kit, x - ww / 2, x + ww / 2, y + 1, y + 2.42, 0.02, GLASS.home, '#b9bcb8', rng.next())
    b.card(x - ww / 2, x + ww / 2, y + 1.66, y + 1.74, 0.035, flat(plan.style.grille))
    b.card(x - ww / 2 - 0.1, x + ww / 2 + 0.1, y + 2.49, y + 2.62, 0.04, flat(plan.style.trim))
    return
  }
  b.card(x - w, x + w, y, y + h, 0.012, flat(d.wall))
  if (use === 'showroom') {
    pane(kit, x - w + 0.09, x + w - 0.09, y + 0.2, y + 2.68, 0.025, GLASS.showroom, d.glass, rng.next())
    b.card(x - w, x + w, y + 2.78, y + 2.95, 0.035, flat(d.band!, { inner: 'cool' }))
  } else if (use === 'bank') {
    b.card(x - w, x + w, y, y + 0.78, 0.025, flat(d.band!, { inner: 'cool' }))
    pane(kit, x - w + 0.13, x + w - 0.13, y + 0.78, y + h - 0.14, 0.025, GLASS.bank, d.glass, rng.next(), 0.85)
  } else if (use === 'market') {
    pane(kit, x - w + 0.11, x + w - 0.11, y + 0.2, y + h - 0.38, 0.025, GLASS.market, d.glass, rng.next(), 0.72)
    b.card(x - w + 0.14, x + w - 0.14, y + h - 0.46, y + h - 0.04, 0.05, flat(rng.pick(['#c8262c', '#1d4f9e', '#f0b21c', '#12835a', '#e9e5da']), { inner: 'cool' }))
  } else {
    pane(kit, x - w + 0.07, x + w - 0.07, y + 1.02, y + 2.66, 0.025, GLASS.office, d.glass, rng.next(), 0.8)
  }
}

/** A shop without its room: an opening, the awning and the board. */
function shopBay(plan: BuildingPlan, bay: BayPlan, x: number, at: { x: number; y: number; z: number; yaw: number }, layers: Layers) {
  const layer = layerOf(layers, SHOP_KITS[bay.trade!].atlas)
  const { shop, rect } = openShop(layer, bay)
  const s = shop.sign
  const b = layer.b
  b.unit = 1 + (bay.seed % 15)
  b.seed = (bay.seed % 9973) / 9973
  const [u0, v0, u1, v1] = rect
  b.placed(at.x, at.y, at.z, at.yaw, () => {
    const w = bay.width / 2
    b.card(x - w + 0.18, x + w - 0.18, 0.15, 2.6, 0.02, { colour: INSIDE[bay.trade!], lit: 0.8 })
    // goods along the foot of it
    b.card(x - w + 0.25, x + w - 0.3, 0.15, 0.85, 0.04, { colour: '#8a7a62', lit: 0.8 })
    const sx = x + s.x
    b.card(sx - s.w / 2, sx + s.w / 2, s.y, s.y + s.h, 0.09, { kind: KIND.sign, tile: [u0, v1, u1, v0], data: s.fade, tint: s.lightbox ? 1 : 0, seed: (s.seed % 991) / 991 })
    if (bay.seed % 3) b.quad([x - w + 0.05, s.y - 0.22, 0.5], [x + w - 0.05, s.y - 0.22, 0.5], [x + w - 0.05, s.y - 0.02, 0.02], [x - w + 0.05, s.y - 0.02, 0.02], { colour: ['#285198', '#74394c', '#2f6a72', '#8a9096', '#a4472c'][bay.seed % 5] })
  })
}

/** The whole building at the distance where only its shape, colours, windows and boards read. */
export function buildShell(plan: BuildingPlan, origin: { x: number; y?: number; z: number }, layers: Layers) {
  const o = { x: origin.x, y: origin.y ?? 0, z: origin.z }
  const base = layerOf(layers, BASE_ATLAS)
  const kit = base.kit
  const b = kit.b
  const top = topOf(plan)
  for (const edge of plan.edges) {
    b.unit = 0
    b.seed = (plan.seed % 9973) / 9973
    if (edge.role === 'side' || edge.role === 'back') {
      plainSide(plan, edge, o, kit)
      continue
    }
    const f = sideFrame(edge, o)
    const mid = f.at(edge.length / 2)
    const half = edge.length / 2
    b.placed(mid.x, o.y, mid.z, f.yaw, () => {
      sideWall(plan, edge, kit, top)
      for (const bay of edge.bays) {
        const x = bay.x - half
        const y = plan.lift
        if (bay.kind !== 'shop') {
          const w = Math.min(bay.width - 0.4, bay.kind === 'home' ? 1.4 : 2.6)
          if (w > 0.3) b.card(x - w / 2, x + w / 2, y + (bay.kind === 'home' ? 1 : 0), y + 2.5, 0.02, flat(bay.kind === 'shutter' ? '#8a9096' : '#3a3430'))
        }
        plan.floors.forEach((use, i) => upperBay(plan, kit, use, bay, x, plan.lift + plan.groundH + i * plan.floorH, i))
      }
      // the slab lines running across
      for (let i = 0; i < plan.floors.length; i++) {
        const y = plan.lift + plan.groundH + i * plan.floorH
        b.card(-half, half, y, y + 0.16, 0.06, flat(plan.style.trim))
      }
      if (plan.lift > 0) b.card(-half, half, 0, plan.lift, 0.05, flat('#a39d92'))
    })
    const shopAt = { x: mid.x, y: o.y + plan.lift, z: mid.z, yaw: f.yaw }
    for (const bay of edge.bays) if (bay.kind === 'shop') shopBay(plan, bay, bay.x - half, shopAt, layers)
  }
  b.unit = 0
  b.seed = (plan.seed % 9973) / 9973
  roof(plan, o, kit, top)
  if (plan.setback === 'wall') {
    // the plot's wall as one face
    const s = plan.streetDir
    const local = plan.footprint.map((v) => ({ x: v.x * s.z - v.z * s.x, z: v.x * s.x + v.z * s.z }))
    const x0 = Math.min(...local.map((p) => p.x))
    const x1 = Math.max(...local.map((p) => p.x))
    const front = Math.max(...local.map((p) => p.z)) + plan.offset
    b.placed(o.x, o.y, o.z, Math.atan2(s.x, s.z), () => kit.wall(x0, x1, 0, 1.9, front, plan.style.surface, plan.style.wall, { lit: 0 }))
  }
}

