// Paths the viaduct is swept along. A path maps chainage s (metres along the line) to the
// position of the line centre (half-way between the two tracks, at rail level) and the direction
// of travel. Game convention (src/guideway.ts): x across the line, y up with rail top = 0,
// z = -chainage; right of travel is (-dirZ, dirX), so on a straight line running to -z the
// northbound track (u = +2.15) is at x = 4.3 and the southbound (u = -2.15) at x = 0.
import type { Route } from '../route'

export interface Frame {
  x: number
  /** rail level of the line centre (gradient) */
  y: number
  z: number
  /** unit direction of travel */
  dx: number
  dz: number
}

export interface Path {
  frame(s: number, out?: Frame): Frame
}

const blank = (): Frame => ({ x: 0, y: 0, z: 0, dx: 0, dz: -1 })

/** Heading for T.Object3D.rotation.y / Ctx.rotateY: local -z points along travel, local +x right. */
export function heading(f: Frame) {
  return Math.atan2(-f.dx, -f.dz)
}

/** World point of (u across, h up) at chainage s. */
export function pointAt(path: Path, s: number, u: number, h: number, out: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
  const f = path.frame(s, scratch)
  out.x = f.x - f.dz * u
  out.y = f.y + h
  out.z = f.z + f.dx * u
  return out
}
const scratch = blank()

/** Straight line to -z through (x0, y0, z0) at s = 0: the game's layout (centre x = 2.15). */
export function straightPath(x0 = 2.15, z0 = 0, grade: (s: number) => number = () => 0): Path {
  return {
    frame(s, out = blank()) {
      out.x = x0
      out.z = z0 - s
      out.y = grade(s)
      out.dx = 0
      out.dz = -1
      return out
    },
  }
}

/** A run of the composed path: straight (no radius) or a circular arc; radius > 0 turns right. */
export interface PathRun {
  length: number
  radius?: number
}

/**
 * Straights and circular arcs joined end to end (tangent at every join), starting at (x0, z0)
 * heading along -z. `grade(s)` gives the rail level of the centre line (0 = game level).
 */
export function composedPath(runs: PathRun[], x0 = 2.15, z0 = 0, grade: (s: number) => number = () => 0): Path {
  // start state of each run
  const starts: { s: number; x: number; z: number; a: number }[] = []
  let x = x0,
    z = z0,
    a = 0, // angle of travel: dir = (sin a, -cos a)
    s = 0
  for (const r of runs) {
    starts.push({ s, x, z, a })
    if (!r.radius) {
      x += Math.sin(a) * r.length
      z += -Math.cos(a) * r.length
    } else {
      const k = 1 / r.radius
      const a1 = a + r.length * k
      // integrate the arc exactly
      x += (-Math.cos(a1) + Math.cos(a)) / k
      z += (-Math.sin(a1) + Math.sin(a)) / k
      a = a1
    }
    s += r.length
  }
  const total = s
  return {
    frame(q, out = blank()) {
      let i = runs.length - 1
      while (i > 0 && q < starts[i].s) i--
      const st = starts[i],
        r = runs[i]
      // past either end the path carries straight on
      const t = q - st.s
      if (!r.radius || q < 0 || q > total) {
        const aa = q > total ? endAngle() : st.a
        if (q > total) {
          const e = endState()
          out.x = e.x + Math.sin(aa) * (q - total)
          out.z = e.z - Math.cos(aa) * (q - total)
        } else {
          out.x = st.x + Math.sin(aa) * t
          out.z = st.z - Math.cos(aa) * t
        }
        out.dx = Math.sin(aa)
        out.dz = -Math.cos(aa)
      } else {
        const k = 1 / r.radius
        const aa = st.a + t * k
        out.x = st.x + (-Math.cos(aa) + Math.cos(st.a)) / k
        out.z = st.z + (-Math.sin(aa) + Math.sin(st.a)) / k
        out.dx = Math.sin(aa)
        out.dz = -Math.cos(aa)
      }
      out.y = grade(q)
      return out
    },
  }
  function endAngle() {
    const st = starts[runs.length - 1],
      r = runs[runs.length - 1]
    return st.a + (r.radius ? r.length / r.radius : 0)
  }
  function endState() {
    return { x, z }
  }
}

/**
 * The surveyed route (src/route.ts) from chainage `from`, shifted so that chainage `from` sits at
 * (x0, z0). The line centre sits 2.15 m right of the surveyed track along (-dirZ, dirX), matching
 * src/roads/section.ts lineToWorld. Frames are interpolated across each 5 m sample so direction
 * turns smoothly.
 */
export function routePath(route: Route, from: number, grade: (s: number) => number = (s) => route.grade(from + s), x0 = 2.15, z0 = 0): Path {
  const h = route.step / 2
  const a = { x: 0, z: 0, dirX: 0, dirZ: 0, heading: 0 },
    b = { x: 0, z: 0, dirX: 0, dirZ: 0, heading: 0 }
  const lineOffset = 2.15
  const sampleCentre = (q: number, out: Frame) => {
    route.frame(q - h, a)
    route.frame(q + h, b)
    const c = route.frame(q)
    const dx = a.dirX + b.dirX,
      dz = a.dirZ + b.dirZ,
      l = Math.hypot(dx, dz) || 1
    const dirX = dx / l,
      dirZ = dz / l
    out.x = c.x - dirZ * lineOffset
    out.z = c.z + dirX * lineOffset
    out.dx = dirX
    out.dz = dirZ
    out.y = 0
    return out
  }
  const f0 = sampleCentre(from, blank())
  // The sweeps ask for the same places over and over, once for every point across.
  const known = new Map<number, Frame>()
  return {
    frame(s, out = blank()) {
      let f = known.get(s)
      if (!f) {
        f = sampleCentre(from + s, blank())
        f.x = f.x - f0.x + x0
        f.z = f.z - f0.z + z0
        f.y = grade(s)
        known.set(s, f)
      }
      out.x = f.x
      out.y = f.y
      out.z = f.z
      out.dx = f.dx
      out.dz = f.dz
      return out
    },
  }
}

/** Surveyed-world path along `route` starting at chainage `from`, matching lineToWorld exactly. */
export function worldRoutePath(route: Route, from = 0, grade: (s: number) => number = (s) => route.grade(from + s), offset = 2.15): Path {
  const h = route.step / 2
  const a = { x: 0, z: 0, dirX: 0, dirZ: 0, heading: 0 },
    b = { x: 0, z: 0, dirX: 0, dirZ: 0, heading: 0 }
  return {
    frame(s, out = blank()) {
      const q = from + s
      route.frame(q - h, a)
      route.frame(q + h, b)
      const c = route.frame(q)
      const dx = a.dirX + b.dirX,
        dz = a.dirZ + b.dirZ,
        l = Math.hypot(dx, dz) || 1
      const dirX = dx / l,
        dirZ = dz / l
      out.x = c.x - dirZ * offset
      out.z = c.z + dirX * offset
      out.dx = dirX
      out.dz = dirZ
      out.y = grade(s)
      return out
    },
  }
}
