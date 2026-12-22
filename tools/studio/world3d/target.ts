// Where World 3D should look when it opens: handed over by another adapter (the World Map's
// "View in 3D") or written in the address (?chainage=<m>, or ?x=<m>&z=<m>).
import { line6 } from '../../../src/route'
import { nearestChainage, type ViewTarget } from '../../../src/worldmap/goto.ts'

let pending: ViewTarget | null = null

/** Keeps a view for the next time World 3D mounts. */
export function requestView(target: ViewTarget) {
  pending = target
}

/** The view waiting for World 3D, once: from requestView, else from the address, which is cleaned. */
export function takeView(): ViewTarget | null {
  if (pending) {
    const target = pending
    pending = null
    return target
  }
  const query = new URLSearchParams(location.search)
  const num = (key: string) => {
    const raw = query.get(key)
    const value = raw === null || raw === '' ? NaN : Number(raw)
    return Number.isFinite(value) ? value : undefined
  }
  const chainage = num('chainage'),
    x = num('x'),
    z = num('z')
  let found: ViewTarget | null = null
  if (x !== undefined && z !== undefined) found = { x, z, chainage: chainage ?? nearestChainage(x, z) }
  else if (chainage !== undefined) {
    const f = line6.frame(Math.min(line6.length, Math.max(0, chainage)))
    found = { x: f.x, z: f.z, chainage }
  }
  if (chainage !== undefined || x !== undefined || z !== undefined) {
    try {
      const url = new URL(location.href)
      for (const key of ['chainage', 'x', 'z']) url.searchParams.delete(key)
      history.replaceState(null, '', url)
    } catch {
      // Ignore history restrictions.
    }
  }
  return found
}

type StudioShell = { switchAdapter(id: string): Promise<void>; getActive(): string }
const shell = () => (window as unknown as { __studio?: StudioShell }).__studio

/** The adapter the Studio shows now. */
export const activeAdapterId = () => shell()?.getActive()

/** Switches the Studio to another adapter. */
export const switchStudioAdapter = (id: string) => shell()?.switchAdapter(id)

let onMap: { x: number; z: number } | null = null

/** The point the World Map was asked to show, once. */
export function takeMapView() {
  const point = onMap
  onMap = null
  return point
}

/** Opens the World Map at a map point (World 3D's "View on map"), after the current event has finished. */
export function requestMapView(point: { x: number; z: number }) {
  onMap = point
  setTimeout(() => void switchStudioAdapter('worldmap'), 0)
}

/** Opens World 3D at a map point, after the current event has finished. */
export function openWorld3d(target: ViewTarget) {
  requestView(target)
  setTimeout(() => void switchStudioAdapter('world3d'), 0)
}
