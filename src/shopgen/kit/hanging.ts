// What hangs in the opening: strips of packets.
import { KIND } from '../material.ts'
import { jitter, type Kit, type V } from './ctx.ts'

/** Packets gather dust: none hangs as bright as its picture. */
const DUSTY = '#c9c1b6'

export interface StripSpec {
  /** centre of its top */
  x: number
  top: number
  z: number
  width: number
  height: number
  /** which packet picture */
  kind: number
  /** sideways lean, metres per metre of drop */
  lean: number
  colour?: string
  /** what each packet's own tilt is drawn from */
  key: number
}

/** A hanging strip: one packet of its kind again and again, each sitting a little its own way. */
export function strip(k: Kit, o: StripSpec) {
  const { near, b } = k
  const r = k.meta.items[`packet${o.kind}`]
  // one level down two packets share a quad
  const n = Math.max(1, Math.round(o.height / ((o.width * r.h) / r.w) / (near ? 1 : 2)))
  const each = o.height / n
  // they hang in the shade of the opening, not in front of the picture: the further in, the darker. Those out on
  // the piers get daylight but no more of the lamps than the wall does
  const [lit, deep] = o.z < 0 ? [0.4, Math.min(0.75, 0.5 - o.z * 1.6)] : [0.3, 0.25]
  for (let i = 0; i < n; i++) {
    const cy = o.top - (i + 0.5) * each
    const cx = o.x + o.lean * each * (i + 0.5) + (near ? jitter(o.key, i) * 0.006 : 0)
    const roll = near ? jitter(i, o.key) * 0.07 : 0
    const [c, sn] = [Math.cos(roll), Math.sin(roll)]
    // a touch over, so a rolled packet leaves no gap under its neighbour
    const [hw, hh] = [o.width / 2, (each / 2) * 1.04]
    const corner = (u: number, v: number): V => [cx + u * hw * c - v * hh * sn, cy + u * hw * sn + v * hh * c, o.z + (near ? (i % 2) * 0.004 : 0)]
    b.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), { kind: KIND.sprite, uv: r, colour: o.colour ?? DUSTY, lit, deep })
  }
}
