# Bevel Sub Shader

A fake bevel for hard edges, convex and concave, that any master shader can chain. Edges under
about 3 cm are not worth geometry (see `AGENTS.md`); this rolls the shading normal across a
narrow band on each face instead, so the edge catches a highlight and a concave corner holds a
soft contact line. Colour, roughness and AO stay the master's.

| File | Role |
|---|---|
| `src/bevel/bake.ts` | `bakeBevel(geometry)`: finds hard edges, writes the per-vertex data |
| `src/bevel/shader.ts` | `compileBevel(shader)`, `withBevel(compile)`, shared uniforms |
| `src/bevel/params.json` | Width, strength, profile, fade (Studio: **Shaders → Bevel**, game inspector too) |
| `tools/studio/adapters/bevel.ts` | Test shapes, each plain next to bevelled; "Show bevel band" debug |

## How it works

**Bake.** Hard edges are found the way `toCreasedNormals` finds them: two faces meeting at more
than 35° (vertices are welded by position, so edges are found across split vertices). Each is
convex or concave (is the neighbour's far corner behind this face's plane?). For every triangle
near a hard edge, each vertex stores its distance to that edge's line. That distance is affine
across a plane, so the interpolated value is exact per fragment, at any triangle size. Coplanar
triangles are grouped into one flat face, so a quad's two triangles both carry all four of the
quad's edges (that is why there are 4 slots, not 3).

**Shader.** The direction to the edge is minus the screen-space gradient of that distance. Inside
the band the normal rotates toward the neighbouring face by `half the dihedral × falloff`, so at
the edge both faces meet on the same bisector normal and there is no seam. Convex tilts toward
the edge, concave away from it. The band fades out when it is only a pixel or two wide, so it
does not shimmer at distance.

Attributes (written by the bake, read by the shader):

| Attribute | Type | Meaning |
|---|---|---|
| `aBevelD` | float32 ×4 | distance to up to 4 edge lines, model units (metres) |
| `aBevelA` | int8 ×4, normalised | signed dihedral / π: + convex, − concave, 0 = slot unused |

Meshes without the attributes are untouched (zero angle = no bevel).

## Using it in a master shader

```ts
import { bakeBevel } from '../bevel/bake'
import { withBevel } from '../bevel/shader'

geometry = bakeBevel(geometry).geometry            // last step, after normals and merging
attachHotCompile('my-master-bevel', material, 'my-master-bevel', withBevel(compileMyMaster))
```

`compileBevel` runs after the master's own replacements, adds its attributes, varyings and the
shared uniforms, and sets the normal just before `#include <emissivemap_fragment>`, so the master
must have set `normal` by then (it is the stock `MeshStandardMaterial` chunk order). Give it its
own hot-reload scope so a reload of either shader keeps both; `src/architecture/material.ts`
(`createArchitectureMaterial({ bevel: true })`) is the reference.

## Rules and limits

- Two fades multiply. The pixel fade (`minPixels`) removes the band when it is only a pixel or
  two wide. The distance fade (`uBevelFadeStart` / `uBevelFadeEnd`, view-space depth in metres)
  removes it by distance; end <= 0 turns it off, which is the default in `bevelUniforms`, so the
  architecture is unchanged. Where the combined weight is 0 the shader returns before the edge
  loop, so faded fragments only pay for the screen derivatives.

- Bake **LOD0/LOD1 only**. Far LODs skip it; the fade already hides it there.
- Cost: 20 bytes per vertex, and every triangle near a hard edge gets its own 3 vertices (a box
  goes from 24 to 36). Smooth curved surfaces stay shared. `bakeBevel` returns `stats`.
- Uniform scale only (object and instance scale are applied to the distance). Non-uniform scale
  skews the band.
- Front faces only. A concave edge seen through a `DoubleSide` back face is not corrected.
- Edges shared by more than two triangles, and boundary edges (a wall bottom with no mesh
  below), get no bevel. Two parts that only overlap rather than share an edge are not seen as an
  edge.
- On a non-convex flat face (an L-shaped slab top) the band can show past the end of an edge,
  within one band width.
- Widths over ~3 cm start to read as a fake. Round those in geometry.
- The band is a normal change only: it needs a light and a highlight to show. At a flat overcast
  hour on a rough surface it is subtle, by design.

## Where it is used

- Architecture master (`createArchitectureMaterial({ bevel: true })`), width `width` (3 cm).
- The MRT 6 train: exterior, driving cab and passenger saloon, through `src/train-bevel.ts`,
  with its own width `trainWidth` (1 cm) in `trainBevelUniforms` and the other sliders shared.
  The exterior (`trainBevelUniforms`) also fades by view depth, `trainFadeStart` 2 m to
  `trainFadeEnd` 8 m; the cab and saloon (`trainInteriorBevelUniforms`) do not.
  It bakes with `maxWidth` 0.04, drops the vertices the bake leaves unused, and leaves back faces
  alone. Details and costs: [tools/train/README.md](../../tools/train/README.md).

`bakeBevel(g, { smoothNormals: true })` leaves edges unbevelled where the mesh's own normals
are continuous (shaded smooth), even past `creaseAngle`. Without it a low-segment tube or ring
gets a band on every facet and reads as twisted rope. The train uses it; the default is off.

The bake copies attributes by raw value, so normalized integer attributes (vertex colour, AO)
survive on the copied vertices; `getComponent()` would have zeroed them.

- The Uttara North station variant at LOD0 (`surfaceBevel` in `src/stationgen/materials.ts`), in the Studio
  and the game (`BEVEL` in `src/stations.ts` turns it off), with the shared `width`. It is baked once per master piece (below), so it costs no more than about 0.3 s of
  extra build time when nothing is cached and the geometry is smaller than before the bevel.

The station material adds two things of its own (`compileBevelled` in `materials.ts`): the baked face
shade follows the bevelled normal, and where the bevel turns the normal sideways (vertical edges) the
surroundings are reflected rougher (0.55), or everything round the horizon shows as stripes in the band.

## Station masters and copies

The station kit marks every closed piece it writes (`Ctx.solid` in `src/stationgen/geom.ts`; the
primitives do it themselves). `src/stationgen/instancing.ts` keeps pieces that differ only in where
they stand as one master, bakes it once and caches it for every station after. With
`BuildOptions.copies` (the Studio's Stations adapter) the masters that save the most triangles
(`COPIES`: at most 40, at least 1000 triangles saved) are `InstancedMesh` draws that share the cached
geometry; every other copy is written out from the baked master into its group's merged mesh.
Copies are only moved, never turned, mirrored or stretched: each mirrored or other-sized piece is its
own master. The shader moves a copy's world-projected UVs with it (`aAxis`).

Without `copies` the meshes are as before, one merged mesh per group and material. The game
(`src/stations.ts`) and the Metro Editor's worker need that, because they bend every vertex along the
line; drawing copies there would mean placing each one on the curve instead.

## Not done yet

The sub shader is not wired into the building generator or the other station layouts. For those it
is the same two steps: `bakeBevel` on each merged LOD0 part and `withBevel` on the material's compile
function (`src/buildinggen/materials.ts`; the stations already have `surfaceBevel`).
