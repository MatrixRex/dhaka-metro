// Dev only (loaded from main.ts behind import.meta.env.DEV): starts the game with the free camera
// somewhere on the line, from the address. The Studio's World Map uses it for "View in game".
//   ?chainage=<m>                     the line at that chainage, 30 m behind it, looking along the track
//   &side=<m>&height=<m>              moved to the right of the track (negative: left) and to that height
//   &x=<m>&z=<m>                      looks at that map point (the camera 45 m behind it along the track)
import { line6 } from '../route'
import { teleport } from './nav'
import type { DevWorld } from './nav'

export function applyUrlView(world: DevWorld, sim: any, search = location.search): boolean {
  const q = new URLSearchParams(search)
  const num = (k: string) => {
    const raw = q.get(k)
    const v = raw === null || raw === '' ? NaN : Number(raw)
    return Number.isFinite(v) ? v : undefined
  }
  const chainage = num('chainage')
  if (chainage === undefined) return false
  const s = Math.min(line6.length, Math.max(0, chainage))
  const f = line6.frame(s)
  const x = num('x'),
    z = num('z')
  const height = num('height')
  const back = x !== undefined && z !== undefined ? 45 : 30
  const side = num('side') ?? 0
  const y = height ?? (x !== undefined && z !== undefined ? 30 : 16)
  const px = x !== undefined && z !== undefined ? x : f.x - f.dirZ * side
  const pz = x !== undefined && z !== undefined ? z : f.z + f.dirX * side
  teleport(world, sim, {
    id: `url-${Math.round(s)}`,
    label: `${(s / 1000).toFixed(2)} km`,
    group: 'preset',
    x: px - f.dirX * back,
    y,
    z: pz - f.dirZ * back,
    yaw: f.heading,
    pitch: x !== undefined && z !== undefined ? -Math.atan((y - 2) / back) : -0.1,
    chainage: s,
  })
  return true
}
