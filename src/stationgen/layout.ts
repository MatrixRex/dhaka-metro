// The two layouts on MRT Line 6, composed from the same parts.
//   island: Agargaon. The tracks part around one central platform reached by central stairs
//           and escalators (ext024/ext025 show the separated girders; platform-10 the island).
//   side:   every other station. Tracks in the middle at the game's 4.3 m spacing, one platform
//           on each side (src/scenery.ts), stairs and escalators rising along the outer walls.
import { dimsFor, type PlatformKind, type StationNames, type StationSpec, type StationDims } from './types.ts'

export function stationSpec(kind: PlatformKind, names: StationNames, dims: StationDims = dimsFor(kind), liftsPerSide = 1): StationSpec {
  const e = dims.edge
  // Street entrances (Farmgate side elevation): two per road side, the footbridge landing in the
  // middle of the bay just inside each expansion joint (≈ ±42 m), the stair running along the
  // footpath and coming down towards the middle of the station. Exit letters A–D round the station.
  const zEnt = dims.length / 2 - (dims.joints[0] + 0.5) * dims.bay
  const letters: Record<string, string> = { '-1:-1': 'A', '-1:1': 'B', '1:1': 'C', '1:-1': 'D' }
  const entrances = ([-1, 1] as const).flatMap((side) =>
    ([-1, 1] as const).map((end) => ({ side, z: end * zEnt, dir: end, lifts: 0, letter: letters[side + ':' + end] })),
  )
  // Lifts from the street: `liftsPerSide` on each road side (Farmgate shows one), beside a landing.
  for (const side of [-1, 1]) {
    const mine = entrances.filter((en) => en.side === side)
    for (let i = 0; i < liftsPerSide; i++) mine[i % mine.length].lifts++
  }
  if (kind === 'island') {
    const half = 5.5
    const track = half + e
    return {
      kind,
      names,
      dims,
      tracks: [-track, track],
      platforms: [{ x0: -half, x1: half, edges: [-1, 1] }],
      circulation: [
        { x: 0, z: 27, dir: -1, stairWidth: 2.4, escalators: 2, stairSide: -1, running: [1, -1] },
        { x: 0, z: -27, dir: 1, stairWidth: 2.4, escalators: 2, stairSide: 1, running: [-1, 1] },
      ],
      platformLifts: [{ x: 0, z: 0 }],
      entrances,
      roofEdge: 'green',
      roofType: 'vault',
      platformGlazing: false,
      trainTrack: 0,
    }
  }
  const inner = 2.15 + e
  const outer = dims.half - 0.4
  // sets and lifts keep clear of the outer piers (inner face at half - 0.8)
  const cx = dims.half - 2.8,
    lx = dims.half - 1.6
  return {
    kind,
    names,
    dims,
    tracks: [-2.15, 2.15],
    platforms: [
      { x0: -outer, x1: -inner, edges: [1] },
      { x0: inner, x1: outer, edges: [-1] },
    ],
    circulation: [
      // on each platform one escalator runs up and the other down
      { x: -cx, z: 27, dir: -1, stairWidth: 1.8, escalators: 1, stairSide: -1, running: [1] },
      { x: -cx, z: -27, dir: 1, stairWidth: 1.8, escalators: 1, stairSide: -1, running: [-1] },
      { x: cx, z: 27, dir: -1, stairWidth: 1.8, escalators: 1, stairSide: 1, running: [-1] },
      { x: cx, z: -27, dir: 1, stairWidth: 1.8, escalators: 1, stairSide: 1, running: [1] },
    ],
    platformLifts: [
      { x: -lx, z: 0 },
      { x: lx, z: 0 },
    ],
    entrances,
    roofEdge: 'red',
    roofType: 'vault',
    platformGlazing: true,
    // The game's train runs on the x = 0 track with its doors on the platform (-x) side.
    trainTrack: 0,
  }
}
