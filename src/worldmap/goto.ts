// Where to look at a map point in a 3D view: the chainage nearest to it and a camera pose that
// frames it the way the game's ?chainage=&x=&z= address does (src/editor/url-view.ts).
import { line6 } from '../route.ts'
import { nearTrack, samples, START, STEP } from './layout.ts'

const clamp = (s: number) => Math.min(line6.length, Math.max(0, s))

/** The chainage nearest to a map point. Works at any distance from the line. */
export function nearestChainage(x: number, z: number): number {
  const near = nearTrack(x, z)
  if (Number.isFinite(near.d)) return clamp(near.s)
  // Over 320 m from the track nothing is indexed: take the closest track sample.
  let at = 0,
    best = Infinity
  for (let i = 0; i < samples.length; i++) {
    const d = (samples[i][0] - x) ** 2 + (samples[i][1] - z) ** 2
    if (d < best) {
      best = d
      at = i
    }
  }
  return clamp(START + at * STEP)
}

export type ViewTarget = { x: number; z: number; chainage: number; span?: number }
export type ViewPose = { eye: [number, number, number]; target: [number, number, number]; fov: number }

/** Behind and above the point (45 m and 30 m, looking at 2 m), backing off as the thing to see grows past 30 m. */
export function viewPose({ x, z, chainage, span = 0 }: ViewTarget): ViewPose {
  const f = line6.frame(clamp(chainage))
  const scale = Math.min(8, Math.max(1, span / 30))
  const back = 45 * scale
  return {
    eye: [x - f.dirX * back, 30 * scale, z - f.dirZ * back],
    target: [x, 2, z],
    fov: 60,
  }
}
